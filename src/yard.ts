// Coolant Yard. A wide rooftop, 40 m east-west by 30 m north-south.
//
// World scale is 1 unit = 1 meter. +X is east, +Z is south. The deck sits at
// 1.5 m so the two coolant trenches can use the implicit floor at y = 0,
// 1.5 m below the deck. The movement step does not walk a surface under y = 0.
// There is no ceiling: the sky is open. A low parapet keeps the body on the roof.
//
// The north end is a raised control booth. One ramp climbs onto it. One jump
// pad, using the atrium launch speeds, lands on that booth. Enemies do not
// take the pad. They climb the ramp, and the trench ramps, on the shared walker.
//
// Surfaces of different heights do not share a column. Equal-height overlaps
// are only the seams where a ramp meets a deck.

import { ATRIUM_BOUNDS, type ArenaBounds } from "./bounds.ts";
import {
  launchFromPads,
  type AtriumJumpPad,
  type AtriumPad,
} from "./atrium.ts";
import {
  CAPSULE_RADIUS,
  createMoveState,
  createMover,
  stepMovement,
  type BoxSolid,
  type Hull,
  type MoveIntent,
  type MoveState,
  type RampSolid,
  type Vec3,
} from "./move.ts";

export const YARD_HALF_X = 20;
export const YARD_HALF_Z = 15;
export const YARD_DECK_Y = 1.5;
export const YARD_TRENCH_Y = 0;
export const YARD_BOOTH_Y = 4.5;
export const YARD_KILL_Y = -1;
/** Soft cap for drones and shots. The sky itself is not a hull. */
export const YARD_CEILING_Y = 14;
export const YARD_PARAPET_TOP = 2.7;
/** A pad on the deck launches. A body on the booth does not. */
export const YARD_PAD_MAX_FEET_Y = YARD_DECK_Y + 0.4;

export const YARD_SPAWN: Vec3 = { x: 0, y: YARD_DECK_Y, z: 12.8 };

export const YARD_BOUNDS: ArenaBounds = {
  minX: -YARD_HALF_X,
  maxX: YARD_HALF_X,
  minZ: -YARD_HALF_Z,
  maxZ: YARD_HALF_Z,
  ceilingY: YARD_CEILING_Y,
  killY: YARD_KILL_Y,
};

export interface YardProp {
  id: string;
  kind: "tank" | "container";
  x: number;
  z: number;
  /** Base of the prop, on the deck or the trench floor. */
  y: number;
  hx: number;
  hy: number;
  hz: number;
}

/** Four coolant tanks and two cargo containers. Centers are the cover points. */
export const YARD_PROPS: readonly YardProp[] = [
  { id: "tank-west", kind: "tank", x: -5.6, z: 2, y: YARD_DECK_Y, hx: 0.9, hy: 1.15, hz: 0.9 },
  { id: "tank-east", kind: "tank", x: 5.6, z: -1.2, y: YARD_DECK_Y, hx: 0.9, hy: 1.15, hz: 0.9 },
  { id: "tank-south", kind: "tank", x: -8.5, z: 10.2, y: YARD_TRENCH_Y, hx: 0.85, hy: 0.85, hz: 0.7 },
  { id: "tank-booth", kind: "tank", x: 3.1, z: -13.35, y: YARD_BOOTH_Y, hx: 0.75, hy: 0.8, hz: 0.75 },
  { id: "box-east", kind: "container", x: 5.8, z: 4, y: YARD_DECK_Y, hx: 1.55, hy: 0.72, hz: 0.62 },
  { id: "box-south", kind: "container", x: -6.6, z: 13.05, y: YARD_DECK_Y, hx: 1.5, hy: 0.68, hz: 0.62 },
];

export const YARD_SPAWNS: readonly Vec3[] = [
  { x: -8.6, y: YARD_DECK_Y, z: 2 },
  { x: 8.8, y: YARD_DECK_Y, z: -1.2 },
  { x: -6.2, y: YARD_TRENCH_Y, z: 9.7 },
  { x: 7.4, y: YARD_TRENCH_Y, z: -6.7 },
  { x: -1.6, y: YARD_BOOTH_Y, z: -13.4 },
  { x: 3.6, y: YARD_DECK_Y, z: 5.4 },
  { x: -10.4, y: YARD_DECK_Y, z: 13 },
  { x: 8.4, y: YARD_DECK_Y, z: 4.6 },
  { x: -12.2, y: YARD_TRENCH_Y, z: 9.9 },
  { x: 8.2, y: YARD_TRENCH_Y, z: -6.55 },
];

/** Preferred drone seeds. Wave 1 takes the first two that clear the hull. */
export const YARD_WISP_SEEDS: readonly { x: number; z: number }[] = [
  // North of a tank, so the opening burst meets the tank and the second does not.
  { x: -5.6, z: 0.15 },
  { x: 5.6, z: -3.15 },
  { x: 2.2, z: 4.8 },
  { x: -2.2, z: 5.4 },
  { x: 0.4, z: -2.2 },
];

export const YARD_PADS: readonly AtriumPad[] = [
  { kind: "health", position: { x: 4.2, y: YARD_DECK_Y, z: 13.35 } },
  { kind: "armor", position: { x: -3.2, y: YARD_BOOTH_Y, z: -13.35 } },
  { kind: "ammo", position: { x: 0, y: YARD_DECK_Y, z: 2.4 } },
];

/**
 * One pad on the center deck, launching north. 8.5 m/s and 15.6 m/s up, the
 * atrium speeds, land near z = -13 on the booth when the pad sits at z = -1.15.
 */
export const YARD_JUMP_PADS: readonly AtriumJumpPad[] = [
  {
    id: "north",
    x: 0,
    z: -1.15,
    dirX: 0,
    dirZ: -1,
    minX: -0.85,
    maxX: 0.85,
    minZ: -1.9,
    maxZ: -0.4,
  },
];

export interface YardRamp extends RampSolid {
  id: string;
}

export const YARD_RAMPS: readonly YardRamp[] = [
  // Wide slopes, so a body steering toward the trench does not step off a narrow ramp.
  // Gentle slopes. The capsule meets the deck face 0.35 m downslope, so a steep
  // ramp leaves a step taller than 0.30 m and the body stops on the face.
  { id: "south-west", minX: -16.5, maxX: -4.2, minZ: 6.5, maxZ: 10.5, yAtMaxZ: YARD_TRENCH_Y, rise: YARD_DECK_Y },
  { id: "south-east", minX: 4.2, maxX: 16.5, minZ: 6.5, maxZ: 10.5, yAtMaxZ: YARD_TRENCH_Y, rise: YARD_DECK_Y },
  { id: "north-west", minX: -16.5, maxX: -4.2, minZ: -8.4, maxZ: -3.6, yAtMaxZ: YARD_DECK_Y, rise: -YARD_DECK_Y },
  { id: "north-east", minX: 4.2, maxX: 16.5, minZ: -8.4, maxZ: -3.6, yAtMaxZ: YARD_DECK_Y, rise: -YARD_DECK_Y },
  { id: "booth", minX: -2.15, maxX: 2.15, minZ: -12.15, maxZ: -8.05, yAtMaxZ: YARD_DECK_Y, rise: YARD_BOOTH_Y - YARD_DECK_Y },
];

/** Polylines a player walks: the spine, both trenches, and the booth. */
export const YARD_PATH: readonly (readonly { x: number; z: number }[])[] = [
  [
    { x: 0, z: 13.6 },
    { x: 0, z: -13.4 },
  ],
  [
    { x: 0, z: 7.4 },
    { x: -8.2, z: 9.7 },
    { x: -14.5, z: 9.7 },
  ],
  [
    { x: 0, z: 7.4 },
    { x: 8.2, z: 9.7 },
    { x: 14.5, z: 9.7 },
  ],
  [
    { x: 0, z: -4.6 },
    { x: -8.2, z: -7 },
    { x: -14.5, z: -7 },
  ],
  [
    { x: 0, z: -4.6 },
    { x: 8.2, z: -7 },
    { x: 14.5, z: -7 },
  ],
];

export const YARD_VIEWS = {
  spawn: { x: YARD_SPAWN.x, y: YARD_SPAWN.y, z: YARD_SPAWN.z, yaw: 0 },
  booth: { x: -0.4, y: YARD_BOOTH_Y, z: -13.45, yaw: 180 },
  trench: { x: -11.2, y: YARD_TRENCH_Y, z: 9.75, yaw: -90 },
} as const;

const INNER_X = 18.9;
const INNER_Z = 14.5;
const WALL = 0.55;

function box(boxes: BoxSolid[], x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  boxes.push({
    min: { x: Math.min(x0, x1), y: Math.min(y0, y1), z: Math.min(z0, z1) },
    max: { x: Math.max(x0, x1), y: Math.max(y0, y1), z: Math.max(z0, z1) },
  });
}

function buildHull(): Hull {
  const boxes: BoxSolid[] = [];
  const ramps: RampSolid[] = YARD_RAMPS.map((ramp) => ({
    minX: ramp.minX,
    maxX: ramp.maxX,
    minZ: ramp.minZ,
    maxZ: ramp.maxZ,
    yAtMaxZ: ramp.yAtMaxZ,
    rise: ramp.rise,
  }));

  // South deck, the spawn roof.
  box(boxes, -INNER_X, INNER_X, 0, YARD_DECK_Y, 11.05, INNER_Z);
  // Narrow spine over the south trench. The slopes sit outside it, clear of this face.
  box(boxes, -2.4, 2.4, 0, YARD_DECK_Y, 6.6, 11.25);
  // Center deck.
  box(boxes, -INNER_X, INNER_X, 0, YARD_DECK_Y, -4.05, 6.9);
  // Narrow spine over the north trench, out to the booth ramp.
  box(boxes, -2.4, 2.4, 0, YARD_DECK_Y, -8.2, -3.7);
  // Plaza flanks. The booth and its ramp are not part of this deck.
  box(boxes, -INNER_X, -2.35, 0, YARD_DECK_Y, -INNER_Z, -8.15);
  box(boxes, 2.35, INNER_X, 0, YARD_DECK_Y, -INNER_Z, -8.15);
  // Booth. Solid up to the platform so the body stands on 4.5 m.
  box(boxes, -7.6, 7.6, 0, YARD_BOOTH_Y, -INNER_Z, -12);
  // North rail. The roof parapet is below the booth, so this lip keeps a walk north on the platform.
  box(boxes, -7.6, 7.6, YARD_BOOTH_Y, YARD_BOOTH_Y + 1.15, -INNER_Z, -INNER_Z + 0.28);

  for (const prop of YARD_PROPS) {
    box(boxes, prop.x - prop.hx, prop.x + prop.hx, prop.y, prop.y + prop.hy * 2, prop.z - prop.hz, prop.z + prop.hz);
  }

  box(boxes, -YARD_HALF_X, YARD_HALF_X, 0, YARD_PARAPET_TOP, INNER_Z, INNER_Z + WALL);
  box(boxes, -YARD_HALF_X, YARD_HALF_X, 0, YARD_PARAPET_TOP, -(INNER_Z + WALL), -INNER_Z);
  box(boxes, INNER_X, INNER_X + WALL, 0, YARD_PARAPET_TOP, -INNER_Z, INNER_Z);
  box(boxes, -(INNER_X + WALL), -INNER_X, 0, YARD_PARAPET_TOP, -INNER_Z, INNER_Z);

  return { boxes, ramps };
}

const HULL = buildHull();

export function createYardHull(): Hull {
  return HULL;
}

export function yardNeedsRespawn(position: Vec3): boolean {
  return (
    position.y < YARD_KILL_Y ||
    Math.abs(position.x) > YARD_HALF_X + 1.25 ||
    Math.abs(position.z) > YARD_HALF_Z + 1.25
  );
}

export function stepYard(state: MoveState, intent: MoveIntent, dt: number, onLaunch?: () => void): MoveState {
  if (yardNeedsRespawn(state.position)) return createMoveState(YARD_SPAWN);
  const next = stepMovement(state, intent, dt, HULL);
  if (yardNeedsRespawn(next.position)) return createMoveState(YARD_SPAWN);
  const launched = launchFromPads(state, next, YARD_JUMP_PADS, YARD_PAD_MAX_FEET_Y);
  if (!launched) return next;
  onLaunch?.();
  return launched;
}

export function createYardMover(initial?: MoveState, onLaunch?: () => void) {
  return createMover(HULL, initial, (state, intent, dt) => stepYard(state, intent, dt, onLaunch));
}

/** Distance from a point to the nearest player-path segment. */
export function distanceToYardPath(x: number, z: number): number {
  let best = Infinity;
  for (const line of YARD_PATH) {
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1]!;
      const b = line[i]!;
      best = Math.min(best, segmentDistance(x, z, a.x, a.z, b.x, b.z));
    }
  }
  return best;
}

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  if (len2 < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.min(1, Math.max(0, ((px - ax) * abx + (pz - az) * abz) / len2));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

export function yardCoverNear(x: number, z: number, reach = 6): YardProp | null {
  let best: YardProp | null = null;
  let bestD = reach;
  for (const prop of YARD_PROPS) {
    const d = Math.hypot(prop.x - x, prop.z - z);
    if (d <= bestD) {
      best = prop;
      bestD = d;
    }
  }
  return best;
}

/** The pad plate is clear of the capsule at spawn. */
export function yardSpawnClear(): boolean {
  const feet = YARD_SPAWN;
  return Math.hypot(feet.x - YARD_JUMP_PADS[0]!.x, feet.z - YARD_JUMP_PADS[0]!.z) > CAPSULE_RADIUS + 1;
}

/** Atrium bounds stay the documented square. The yard is the wider rectangle. */
export function yardBoundsDiffer(): boolean {
  return YARD_BOUNDS.maxX > ATRIUM_BOUNDS.maxX && YARD_BOUNDS.maxZ < YARD_BOUNDS.maxX;
}
