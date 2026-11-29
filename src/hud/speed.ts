// Horizontal speed for the HUD. Vertical velocity is a jump, not travel.

/** Bunny-hop, air-strafe, and jump-pad speeds above this tint the readout. */
export const HIGH_SPEED_MPS = 8.2;

export interface PlanarVelocity {
  x: number;
  y: number;
  z: number;
}

export interface SpeedReadout {
  /** Meters per second along the floor. The vertical axis is not included. */
  speed: number;
  /** One decimal place, without the unit. */
  text: string;
  /** True only when `speed` is strictly above {@link HIGH_SPEED_MPS}. */
  high: boolean;
}

function axis(value: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Floor speed in meters per second. `y` is ignored, including a jump-pad lift. */
export function horizontalSpeed(velocity: PlanarVelocity): number {
  return Math.hypot(axis(velocity.x), axis(velocity.z));
}

export function speedReadout(velocity: PlanarVelocity): SpeedReadout {
  const speed = horizontalSpeed(velocity);
  return {
    speed,
    text: speed.toFixed(1),
    high: speed > HIGH_SPEED_MPS,
  };
}
