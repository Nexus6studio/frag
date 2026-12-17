// Coolant Yard wave table.
//
// Drones stay the early roster. The first enforcer arrives on wave 2, the same
// as the atrium, and the first rusher waits until wave 3. The caps match the
// shared pools: 4 drones, 2 enforcers, 2 rushers.

import { wave1RusherBonus } from "./mutator.ts";
import { DRONE_CAP, ENFORCER_CAP, RUSHER_CAP, type WavePlan } from "./waves.ts";

/**
 * Wave-1 drones on this roof have a clear lane, so the first bolts land sooner
 * than they do in the atrium. This opening keeps an idle player on the atrium clock.
 * Later waves keep the shared 2 s grace.
 */
export const YARD_OPENING_GRACE = 5.45;

export function yardWavePlan(wave: number): WavePlan {
  const n = Math.max(1, Math.floor(wave));
  const baseRushers = n < 3 ? 0 : Math.min(RUSHER_CAP, n >= 5 ? 2 : 1);
  return {
    drones: Math.min(DRONE_CAP, n + 1),
    enforcers: n <= 1 ? 0 : Math.min(ENFORCER_CAP, n >= 4 ? 2 : 1),
    rushers: Math.min(RUSHER_CAP, baseRushers + (n === 1 ? wave1RusherBonus() : 0)),
  };
}
