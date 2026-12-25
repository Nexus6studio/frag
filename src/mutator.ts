// One mutator per UTC day. The table is the only place the multipliers live.
// The daily seed and level stay on their own draws. This file salts a second
// mulberry32 stream so those two values do not move.

import { mulberry32 } from "./seed.ts";

export const MUTATOR_SALT = 0x6a09e667;

export const MUTATORS = [
  { id: "low-grav", name: "Low Grav", jump: 1.5, gravity: 0.6 },
  { id: "glass", name: "Glass Cannon", playerDamage: 1.5, enemyDamage: 2 },
  { id: "rushers", name: "Rusher Rush", wave1Rushers: 1, speed: 1.2 },
  { id: "overcharge", name: "Overcharge", charge: 0.5 },
  { id: "blackout", name: "Blackout", light: 0.35, outline: 1.5 },
] as const;

export type MutatorId = (typeof MUTATORS)[number]["id"];

const IDS = new Set<string>(MUTATORS.map((row) => row.id));

let active: MutatorId | null = null;

/** FNV-1a of a UTF-16 string, the same mix the daily seed uses. */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mutatorFromHash(hashed: number): MutatorId {
  const unit = mulberry32((hashed ^ MUTATOR_SALT) >>> 0)();
  const index = Math.min(MUTATORS.length - 1, Math.floor(unit * MUTATORS.length));
  return MUTATORS[index]!.id;
}

export function mutatorForDay(day: string): MutatorId {
  return mutatorFromHash(fnv1a(day));
}

export function parseMutatorId(raw: string | null | undefined): MutatorId | null {
  if (raw == null || raw === "") return null;
  return IDS.has(raw) ? (raw as MutatorId) : null;
}

export function setActiveMutator(id: MutatorId | null): void {
  active = id;
}

export function activeMutator(): MutatorId | null {
  return active;
}

export function mutatorName(id: MutatorId | null | undefined): string | null {
  if (!id) return null;
  for (const row of MUTATORS) if (row.id === id) return row.name;
  return null;
}

/** `Daily: Low Grav`. Null when the run has no mutator. */
export function mutatorLabel(id: MutatorId | null | undefined): string | null {
  const name = mutatorName(id);
  return name ? `Daily: ${name}` : null;
}

/** Daily runs keep the Daily prefix. Free Play and challenge runs use the table name. */
export function runMutatorLine(id: MutatorId | null | undefined, daily: boolean): string | null {
  return daily ? mutatorLabel(id) : mutatorName(id);
}

function activeRow(): (typeof MUTATORS)[number] | null {
  if (!active) return null;
  for (const row of MUTATORS) if (row.id === active) return row;
  return null;
}

export function jumpScale(): number {
  const row = activeRow();
  return row && "jump" in row ? row.jump : 1;
}

export function gravityScale(): number {
  const row = activeRow();
  return row && "gravity" in row ? row.gravity : 1;
}

/**
 * Pad launch speeds share the lower gravity. Scaling both axes by sqrt(g'/g)
 * keeps the same arc, so a pad still lands on the rail or the booth.
 */
export function padLaunchScale(): number {
  return Math.sqrt(gravityScale());
}

/** Hits on the player. Glass Cannon sets this. Every other mutator is 1. */
export function playerDamageScale(): number {
  const row = activeRow();
  return row && "playerDamage" in row ? row.playerDamage : 1;
}

/** Hits on enemies. Glass Cannon sets this. Every other mutator is 1. */
export function damageScale(): number {
  const row = activeRow();
  return row && "enemyDamage" in row ? row.enemyDamage : 1;
}

export function scaledDamage(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return amount;
  return amount * damageScale();
}

export function scaledPlayerDamage(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return amount;
  return amount * playerDamageScale();
}

export function wave1RusherBonus(): number {
  const row = activeRow();
  return row && "wave1Rushers" in row ? row.wave1Rushers : 0;
}

export function rusherSpeedScale(): number {
  const row = activeRow();
  return row && "speed" in row ? row.speed : 1;
}

export function chargeScale(): number {
  const row = activeRow();
  return row && "charge" in row ? row.charge : 1;
}

export function lightScale(): number {
  const row = activeRow();
  return row && "light" in row ? row.light : 1;
}

export function outlineScale(): number {
  const row = activeRow();
  return row && "outline" in row ? row.outline : 1;
}

export function brightenHex(hex: number): number {
  const scale = outlineScale();
  if (scale === 1) return hex;
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * scale));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * scale));
  const b = Math.min(255, Math.round((hex & 255) * scale));
  return (r << 16) | (g << 8) | b;
}

export function brightenRgb(
  rgb: readonly [number, number, number],
  scale = outlineScale(),
): readonly [number, number, number] {
  if (scale === 1) return rgb;
  return [Math.min(1, rgb[0] * scale), Math.min(1, rgb[1] * scale), Math.min(1, rgb[2] * scale)];
}
