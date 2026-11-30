// Axis-aligned limits for a play space.
//
// The atrium numbers are the default. A caller that passes the yard bounds
// keeps the same comparisons, with a rectangle instead of the 32 m square.
// Particle and projectile culling use the same edges.

import { CEILING_Y, KILL_Y, MAP_HALF } from "./atrium.ts";
import { CAPSULE_HEIGHT, CAPSULE_RADIUS, type Vec3 } from "./move.ts";

export interface ArenaBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  ceilingY: number;
  killY: number;
}

export const ATRIUM_BOUNDS: ArenaBounds = {
  minX: -MAP_HALF,
  maxX: MAP_HALF,
  minZ: -MAP_HALF,
  maxZ: MAP_HALF,
  ceilingY: CEILING_Y,
  killY: KILL_Y,
};

/** Feet of a ground body. Matches the atrium volume check when given ATRIUM_BOUNDS. */
export function feetInside(feet: Vec3, bounds: ArenaBounds): boolean {
  return (
    feet.x + CAPSULE_RADIUS <= bounds.maxX + 0.08 &&
    feet.x - CAPSULE_RADIUS >= bounds.minX - 0.08 &&
    feet.z + CAPSULE_RADIUS <= bounds.maxZ + 0.08 &&
    feet.z - CAPSULE_RADIUS >= bounds.minZ - 0.08 &&
    feet.y >= -0.05 &&
    feet.y + CAPSULE_HEIGHT <= bounds.ceilingY + 0.08
  );
}

/** A spark, bolt, or flechette that has left the play space. */
export function leftArena(x: number, y: number, z: number, bounds: ArenaBounds): boolean {
  return x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ || y < bounds.killY || y > bounds.ceilingY;
}
