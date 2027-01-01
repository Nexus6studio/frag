// ARC-4 Scattergun tuning and the close-range blast.
//
// One table holds the live numbers. Left click spends ARC4.cost rounds and
// traces ARC4.pellets hitscan pellets inside a tight cone. Damage is full
// through ARC4.falloffStart and falls linearly to ARC4.damageMin at
// ARC4.falloffEnd and beyond. A hit inside ARC4.knockbackRange shoves the
// enemy along the pellet. Overcharge does not change the cooldown.

import type { ArenaBounds } from "./bounds.ts";
import type { HitboxSweep, HitboxWorld } from "./hitbox.ts";
import { playerHitboxes } from "./hitbox.ts";
import type { Hull, Vec3 } from "./move.ts";
import { QUILL_RADIUS } from "./quill.ts";
import { setFragSource } from "./run-tally.ts";
import { traceSegment, type TraceHit } from "./trace.ts";

/** Live ARC-4 numbers. Docs and tests read this table. */
export const ARC4 = {
  cooldown: 0.7,
  cost: 3,
  pellets: 6,
  coneDeg: 6,
  damage: 6,
  damageMin: 2,
  falloffStart: 8,
  falloffEnd: 18,
  range: 70,
  knockbackRange: 8,
  knockbackMeters: 2.6,
  swap: 0.18,
} as const;

const DEG = Math.PI / 180;

export function arc4PelletDamage(distance: number): number {
  if (!Number.isFinite(distance) || distance <= ARC4.falloffStart) return ARC4.damage;
  if (distance >= ARC4.falloffEnd) return ARC4.damageMin;
  const t = (distance - ARC4.falloffStart) / (ARC4.falloffEnd - ARC4.falloffStart);
  return ARC4.damage + (ARC4.damageMin - ARC4.damage) * t;
}

export function arc4KnockbackMeters(distance: number): number {
  if (!Number.isFinite(distance) || distance >= ARC4.knockbackRange) return 0;
  if (distance <= 0) return ARC4.knockbackMeters;
  return ARC4.knockbackMeters * (1 - distance / ARC4.knockbackRange);
}

/**
 * Writes `count` pellet directions into `out`. Index 0 stays on the bore.
 * The rest sit on a ring at the cone half-angle so every pellet stays inside
 * `coneDeg`.
 */
export function arc4PelletDirections(
  direction: Vec3,
  out: Vec3[],
  coneDeg: number = ARC4.coneDeg,
  count: number = ARC4.pellets,
): void {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  const fx = len > 1e-8 ? direction.x / len : 0;
  const fy = len > 1e-8 ? direction.y / len : 0;
  const fz = len > 1e-8 ? direction.z / len : -1;
  let rx = 0;
  let ry = 1;
  let rz = 0;
  if (Math.abs(fy) > 0.92) {
    rx = 1;
    ry = 0;
    rz = 0;
  }
  let ux = ry * fz - rz * fy;
  let uy = rz * fx - rx * fz;
  let uz = rx * fy - ry * fx;
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = fy * uz - fz * uy;
  const vy = fz * ux - fx * uz;
  const vz = fx * uy - fy * ux;
  const half = Math.tan((coneDeg * 0.5) * DEG);
  for (let i = 0; i < count; i += 1) {
    const slot = out[i] ?? { x: 0, y: 0, z: 0 };
    if (i === 0) {
      slot.x = fx;
      slot.y = fy;
      slot.z = fz;
    } else {
      const ring = i - 1;
      const spokes = Math.max(1, count - 1);
      const yaw = (ring / spokes) * Math.PI * 2;
      const ox = Math.cos(yaw) * half;
      const oy = Math.sin(yaw) * half;
      let dx = fx + ux * ox + vx * oy;
      let dy = fy + uy * ox + vy * oy;
      let dz = fz + uz * ox + vz * oy;
      const dl = Math.hypot(dx, dy, dz) || 1;
      slot.x = dx / dl;
      slot.y = dy / dl;
      slot.z = dz / dl;
    }
    out[i] = slot;
  }
}

export interface ScatterHit {
  damage: number;
  distance: number;
  point: Vec3;
  direction: Vec3;
}

export interface ScatterTraceOptions {
  hull?: Hull | null;
  hitboxes?: HitboxWorld;
  bounds?: ArenaBounds;
}

const from: Vec3 = { x: 0, y: 0, z: 0 };
const to: Vec3 = { x: 0, y: 0, z: 0 };
const worldScratch: TraceHit = {
  t: 0,
  distance: 0,
  point: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 0 },
};
const sweepScratch: HitboxSweep = { t: 0, onHit() {} };

/** Trace one pellet. Applies damage on the first enemy or stops on the hull. */
export function traceArc4Pellet(
  origin: Vec3,
  direction: Vec3,
  options: ScatterTraceOptions,
  onHit?: (hit: ScatterHit) => void,
): ScatterHit | null {
  const dx = direction.x;
  const dy = direction.y;
  const dz = direction.z;
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 1e-8)) return null;
  const inv = 1 / len;
  from.x = origin.x;
  from.y = origin.y;
  from.z = origin.z;
  to.x = origin.x + dx * inv * ARC4.range;
  to.y = origin.y + dy * inv * ARC4.range;
  to.z = origin.z + dz * inv * ARC4.range;

  let hitT = 1;
  let enemy = false;
  const hull = options.hull ?? null;
  if (hull) {
    const world = traceSegment(from, to, hull, worldScratch);
    if (world && world.t <= hitT) hitT = world.t;
  }
  const targets = options.hitboxes ?? playerHitboxes;
  if (targets.sweep(from, to, QUILL_RADIUS, sweepScratch) && sweepScratch.t <= hitT) {
    hitT = sweepScratch.t;
    enemy = true;
  }
  if (!enemy) return null;

  const distance = ARC4.range * hitT;
  const damage = arc4PelletDamage(distance);
  const point = {
    x: from.x + (to.x - from.x) * hitT,
    y: from.y + (to.y - from.y) * hitT,
    z: from.z + (to.z - from.z) * hitT,
  };
  setFragSource("scatter");
  sweepScratch.onHit(damage);
  const hit: ScatterHit = {
    damage,
    distance,
    point,
    direction: { x: dx * inv, y: dy * inv, z: dz * inv },
  };
  onHit?.(hit);
  return hit;
}

export function fireArc4Blast(
  origin: Vec3,
  direction: Vec3,
  options: ScatterTraceOptions,
  onHit?: (hit: ScatterHit) => void,
): ScatterHit[] {
  const dirs: Vec3[] = [];
  arc4PelletDirections(direction, dirs);
  const hits: ScatterHit[] = [];
  for (let i = 0; i < dirs.length; i += 1) {
    const hit = traceArc4Pellet(origin, dirs[i]!, options, onHit);
    if (hit) hits.push(hit);
  }
  return hits;
}
