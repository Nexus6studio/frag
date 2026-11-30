// Slow title-screen camera path. Wall-clock only: the sim does not step
// until Play, and this pose never writes the player's aim.

import { ATRIUM_SPAWN, GROUND_Y } from "./atrium.ts";
import type { LevelId } from "./level.ts";
import { EYE_HEIGHT } from "./move.ts";
import { YARD_DECK_Y, YARD_SPAWN } from "./yard.ts";

export interface DriftPose {
  x: number;
  y: number;
  z: number;
  /** Degrees. Zero looks toward -Z, the same facing as spawn. */
  yaw: number;
  pitch: number;
}

/** Radians per second. A full sway takes about 80 seconds. */
const DRIFT_OMEGA = 0.08;

/**
 * A short sway around the level's spawn eye. The path stays on the south
 * concourse (atrium) or the south deck (yard) so the title keeps the same
 * meshes in view as the wave-1 checkpoint.
 */
export function driftPose(level: LevelId, seconds: number): DriftPose {
  const t = Number.isFinite(seconds) ? seconds : 0;
  const along = Math.sin(t * DRIFT_OMEGA);
  const across = Math.cos(t * DRIFT_OMEGA) - 1;
  if (level === "yard") {
    return {
      x: YARD_SPAWN.x + along * 2.4,
      y: YARD_DECK_Y + EYE_HEIGHT,
      z: YARD_SPAWN.z + across * 0.45,
      yaw: along * 8,
      pitch: -4,
    };
  }
  return {
    x: ATRIUM_SPAWN.x + along * 2.2,
    y: GROUND_Y + EYE_HEIGHT,
    z: ATRIUM_SPAWN.z + across * 0.4,
    yaw: along * 8,
    pitch: -3,
  };
}
