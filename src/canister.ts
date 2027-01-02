// Hazard plasma canisters at the north ramp mouths.
//
// Four canisters, two beside each ramp choke. They are not hulls. A flechette
// spends its own damage on the canister it hits. Two charged flechettes, 18
// each, empty the 36 HP and detonate it. The blast is 4.5 m. Enemies inside
// take 55 at the center and nothing at the edge. The player takes a flat 20
// inside that same radius, through the armor rule. Another armed canister
// inside the blast detonates too. A new wave and a restart arm all four again.
// Shockwaves and sparks are fixed pools. Nothing here is loaded from a file.

import { GROUND_Y } from "./atrium.ts";
import type { CueListener } from "./cues.ts";
import type { HitboxWorld } from "./hitbox.ts";
import { CAPSULE_HEIGHT, type Vec3 } from "./move.ts";
import { damagePlayer } from "./player/hurt.ts";
import type { PlayerStore } from "./player/state.ts";
import { QUILL_BURST_DAMAGE } from "./quill.ts";
import { setFragSource } from "./run-tally.ts";

export const CANISTER_COUNT = 4;
/** Two charged flechettes. Primary shots are 9, so four of those also empty it. */
export const CANISTER_HP = QUILL_BURST_DAMAGE * 2;
export const CANISTER_SPLASH_RADIUS = 4.5;
export const CANISTER_SPLASH_DAMAGE = 55;
export const CANISTER_SELF_DAMAGE = 20;
/** Sphere a flechette has to meet. The drawn body sits inside it. */
export const CANISTER_HIT_RADIUS = 0.4;
export const CANISTER_SHOCK_CAP = 4;
export const CANISTER_SPARK_CAP = 32;
export const CANISTER_SPARKS_PER_BLAST = 8;
// Longer than a clamped 250 ms frame, so a hitch still draws the blast once.
const SHOCK_LIFE = 0.4;
const SPARK_LIFE = 0.48;
const SPARK_SPEED = 7.5;

export interface CanisterPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
}

/**
 * Two canisters flank each north ramp mouth, on the concourse, south of the
 * ramp toe. A pair is 2.1 m apart, so one blast chains the other. The ramps
 * are far enough apart that a blast does not cross the atrium. The armor pad
 * on the north-west approach sits between that pair, not inside either body.
 */
export const CANISTER_PLACEMENTS: readonly CanisterPlacement[] = [
  { id: "ne-west", x: 7.85, y: GROUND_Y + 0.46, z: -4.85 },
  { id: "ne-east", x: 9.95, y: GROUND_Y + 0.46, z: -4.85 },
  { id: "nw-east", x: -7.85, y: GROUND_Y + 0.46, z: -4.85 },
  { id: "nw-west", x: -9.95, y: GROUND_Y + 0.46, z: -4.85 },
];

/** Where a capture stands to see the north-east pair without taking the blast. */
export function canisterViewStand(): Vec3 {
  const west = CANISTER_PLACEMENTS[0]!;
  const east = CANISTER_PLACEMENTS[1]!;
  return { x: (west.x + east.x) / 2, y: GROUND_Y, z: west.z + 4.9 };
}

/** 55 at the center, 0 at 4.5 m. Negative and non-finite distances deal nothing. */
export function canisterEnemyDamage(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0 || distance >= CANISTER_SPLASH_RADIUS) return 0;
  return CANISTER_SPLASH_DAMAGE * (1 - distance / CANISTER_SPLASH_RADIUS);
}

/** Flat 20 inside the blast. The edge deals nothing, same as an enemy at 4.5 m. */
export function canisterSelfDamage(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0 || distance >= CANISTER_SPLASH_RADIUS) return 0;
  return CANISTER_SELF_DAMAGE;
}

export interface CanisterShockwave {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
}

export interface CanisterSpark {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

export interface BlastTarget {
  x: number;
  y: number;
  z: number;
  hurt(amount: number): void;
}

export interface CanisterSim {
  readonly placements: readonly CanisterPlacement[];
  readonly shockwaves: readonly CanisterShockwave[];
  readonly sparks: readonly CanisterSpark[];
  armed(index: number): boolean;
  armedCount(): number;
  /** Damage this canister has taken since it was last armed. */
  damageTaken(index: number): number;
  strike(index: number, damage: number): void;
  /** Body center used for the flat self-damage check. */
  setFocus(point: Vec3): void;
  update(dt: number): void;
  /** Arm every canister and drop live effects. A wave spawn and a restart call this. */
  reset(): void;
  /** Re-register canister hitboxes after the shared world was cleared. */
  bindHitboxes(): void;
}

const SPARK_DIR: readonly (readonly [number, number, number])[] = [
  [1, 0.45, 0.15],
  [-0.85, 0.55, 0.25],
  [0.2, 0.9, 0.85],
  [-0.25, 0.7, -1],
  [0.75, 0.25, 0.7],
  [-0.9, 0.35, -0.45],
  [0.05, 1, 0.1],
  [-0.15, 0.4, 0.95],
];

export function createCanisterSim(options: {
  hitboxes: HitboxWorld;
  placements?: readonly CanisterPlacement[];
  player?: PlayerStore | null;
  onEvent?: CueListener;
  targets?: () => readonly BlastTarget[];
}): CanisterSim {
  const placements = options.placements ?? CANISTER_PLACEMENTS;
  const count = placements.length;
  const armed = new Array<boolean>(count).fill(true);
  const hp = new Array<number>(count).fill(CANISTER_HP);
  const taken = new Array<number>(count).fill(0);
  const centers: Vec3[] = [];
  for (let i = 0; i < count; i += 1) {
    const place = placements[i]!;
    centers.push({ x: place.x, y: place.y, z: place.z });
  }
  const handles = centers.map((center, index) =>
    options.hitboxes.register({
      center,
      radius: CANISTER_HIT_RADIUS,
      onHit(damage: number) {
        strike(index, damage);
      },
    }),
  );
  const shockwaves: CanisterShockwave[] = [];
  for (let i = 0; i < CANISTER_SHOCK_CAP; i += 1) {
    shockwaves.push({ alive: false, x: 0, y: 0, z: 0, age: 0, life: SHOCK_LIFE });
  }
  const sparks: CanisterSpark[] = [];
  for (let i = 0; i < CANISTER_SPARK_CAP; i += 1) {
    sparks.push({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: SPARK_LIFE });
  }
  const focus: Vec3 = { x: 0, y: CAPSULE_HEIGHT * 0.5, z: 8 };

  function strike(index: number, damage: number): void {
    if (!armed[index] || !Number.isFinite(damage) || damage <= 0) return;
    taken[index] = (taken[index] ?? 0) + damage;
    hp[index] = (hp[index] ?? 0) - damage;
    if ((hp[index] ?? 0) <= 0) detonate(index);
  }

  function detonate(index: number): void {
    const queue = [index];
    let guard = 0;
    while (queue.length > 0 && guard < count + 1) {
      guard += 1;
      const current = queue.pop();
      if (current === undefined || !armed[current]) continue;
      armed[current] = false;
      hp[current] = 0;
      handles[current]?.setActive(false);
      const origin = centers[current];
      if (!origin) continue;
      emitBlast(origin);
      options.onEvent?.({ type: "canister-boom" });
      splash(origin);
      for (let other = 0; other < count; other += 1) {
        if (!armed[other]) continue;
        const there = centers[other];
        if (!there) continue;
        if (distance(origin, there) < CANISTER_SPLASH_RADIUS) queue.push(other);
      }
    }
  }

  function splash(origin: Vec3): void {
    const list = options.targets?.() ?? [];
    for (let i = 0; i < list.length; i += 1) {
      const target = list[i]!;
      const amount = canisterEnemyDamage(distance(origin, target));
      if (amount > 0) {
        setFragSource("other");
        target.hurt(amount);
      }
    }
    const player = options.player;
    if (!player) return;
    const self = canisterSelfDamage(distance(origin, focus));
    if (self > 0) damagePlayer(player, self, origin);
  }

  function emitBlast(origin: Vec3): void {
    const wave = claim(shockwaves);
    wave.alive = true;
    wave.x = origin.x;
    wave.y = origin.y;
    wave.z = origin.z;
    wave.age = 0;
    wave.life = SHOCK_LIFE;
    for (let i = 0; i < CANISTER_SPARKS_PER_BLAST; i += 1) {
      const dir = SPARK_DIR[i % SPARK_DIR.length]!;
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      const spark = claim(sparks);
      spark.alive = true;
      spark.x = origin.x;
      spark.y = origin.y;
      spark.z = origin.z;
      spark.vx = (dir[0] / len) * SPARK_SPEED;
      spark.vy = (dir[1] / len) * SPARK_SPEED;
      spark.vz = (dir[2] / len) * SPARK_SPEED;
      spark.age = 0;
      spark.life = SPARK_LIFE;
    }
  }

  function update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (let i = 0; i < shockwaves.length; i += 1) {
      const wave = shockwaves[i]!;
      if (!wave.alive) continue;
      wave.age += dt;
      if (wave.age >= wave.life) wave.alive = false;
    }
    for (let i = 0; i < sparks.length; i += 1) {
      const spark = sparks[i]!;
      if (!spark.alive) continue;
      spark.age += dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.z += spark.vz * dt;
      spark.vy -= 12 * dt;
      if (spark.age >= spark.life) spark.alive = false;
    }
  }

  function reset(): void {
    for (let i = 0; i < count; i += 1) {
      armed[i] = true;
      hp[i] = CANISTER_HP;
      taken[i] = 0;
      handles[i]?.setActive(true);
    }
    for (let i = 0; i < shockwaves.length; i += 1) shockwaves[i]!.alive = false;
    for (let i = 0; i < sparks.length; i += 1) sparks[i]!.alive = false;
  }

  return {
    placements,
    shockwaves,
    sparks,
    armed(index: number): boolean {
      return armed[index] === true;
    },
    armedCount(): number {
      let n = 0;
      for (let i = 0; i < count; i += 1) if (armed[i]) n += 1;
      return n;
    },
    damageTaken(index: number): number {
      return taken[index] ?? 0;
    },
    strike,
    setFocus(point: Vec3): void {
      focus.x = point.x;
      focus.y = point.y;
      focus.z = point.z;
    },
    update,
    reset,
    bindHitboxes(): void {
      for (let i = 0; i < count; i += 1) {
        const index = i;
        handles[index] = options.hitboxes.register({
          center: centers[index]!,
          radius: CANISTER_HIT_RADIUS,
          onHit(damage: number) {
            strike(index, damage);
          },
        });
        handles[index]!.setActive(armed[index] === true);
      }
    },
  };
}

function distance(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function claim<T extends { alive: boolean; age: number }>(pool: T[]): T {
  for (let i = 0; i < pool.length; i += 1) {
    const slot = pool[i]!;
    if (!slot.alive) return slot;
  }
  let oldest = pool[0]!;
  for (let i = 1; i < pool.length; i += 1) {
    const slot = pool[i]!;
    if (slot.age > oldest.age) oldest = slot;
  }
  return oldest;
}
