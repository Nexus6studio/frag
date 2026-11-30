// One mulberry32 stream per run. Seed 0 is the original table and the
// original farthest-first picks, so an unseeded checkpoint stays put.
// Every other seed replays the same waves, spawn order, and drone seeds.

import { DRONE_CAP, ENFORCER_CAP, RUSHER_CAP, type WavePlan } from "./waves.ts";

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(seed: number, wave: number, salt: number): number {
  let h = (seed >>> 0) ^ Math.imul(wave >>> 0, 0x9e3779b1) ^ Math.imul(salt >>> 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = (h ^ (h >>> 16)) >>> 0;
  return h === 0 ? 1 : h;
}

function unit(seed: number, wave: number, salt: number): number {
  return mulberry32(mix(seed, wave, salt))();
}

export function rollWavePlan(base: WavePlan, seed: number, wave: number): WavePlan {
  if ((seed >>> 0) === 0) return { drones: base.drones, enforcers: base.enforcers, rushers: base.rushers };
  const rng = mulberry32(mix(seed, wave, 0xc0ffee));
  const roll = (count: number, cap: number, floor: number): number => {
    const next = count + (Math.floor(rng() * 3) - 1);
    if (next < floor) return floor;
    if (next > cap) return cap;
    return next;
  };
  if (wave <= 1) return { drones: base.drones, enforcers: base.enforcers, rushers: base.rushers };
  return {
    drones: roll(base.drones, DRONE_CAP, 1),
    enforcers: roll(base.enforcers, ENFORCER_CAP, 0),
    rushers: roll(base.rushers, RUSHER_CAP, 0),
  };
}

export function orderBySeed<T>(items: readonly T[], seed: number, wave: number, salt: number): T[] {
  const copy = items.slice();
  if ((seed >>> 0) === 0 || copy.length < 2) return copy;
  const rng = mulberry32(mix(seed, wave, salt));
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const swap = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = swap;
  }
  return copy;
}

export function compareSpawns(
  a: { d: number; i: number },
  b: { d: number; i: number },
  seed: number,
  wave: number,
): number {
  if ((seed >>> 0) === 0) return b.d - a.d || a.i - b.i;
  return unit(seed, wave, a.i + 1) - unit(seed, wave, b.i + 1) || a.i - b.i;
}
