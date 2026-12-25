// Level medals. One table owns the frag targets. A mutator does not move them.
// The stamp colors are brand tokens: amber, muted text, and the enforcer brass.

import type { LevelId } from "./level.ts";

export const MEDAL_TABLE = {
  atrium: { bronze: 15, silver: 35, gold: 60 },
  yard: { bronze: 12, silver: 30, gold: 50 },
} as const;

export type MedalRank = "bronze" | "silver" | "gold";

/** color.accent.amber. The bronze-like amber. */
export const MEDAL_BRONZE = "#f5a623";
/** color.text.muted. The cool gray nearest #c0c8d4. */
export const MEDAL_SILVER = "#b7bdc9";
/** Enforcer brass from the brand tokens. The gold nearest #ffd24a. */
export const MEDAL_GOLD = "#f0c36a";

export const MEDAL_COLOR: Record<MedalRank, string> = {
  bronze: MEDAL_BRONZE,
  silver: MEDAL_SILVER,
  gold: MEDAL_GOLD,
};

const RANK_ORDER: Record<MedalRank, number> = { bronze: 1, silver: 2, gold: 3 };

/** Highest medal whose frag target the run meets. Below bronze, none. */
export function medalFor(level: LevelId, frags: number): MedalRank | null {
  const row = MEDAL_TABLE[level];
  const n = Math.floor(frags);
  if (!Number.isFinite(n) || n < row.bronze) return null;
  if (n >= row.gold) return "gold";
  if (n >= row.silver) return "silver";
  return "bronze";
}

export function medalStamp(rank: MedalRank): string {
  if (rank === "gold") return "GOLD";
  if (rank === "silver") return "SILVER";
  return "BRONZE";
}

function fragCount(frags: number): number {
  const n = Math.floor(frags);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function gapLine(remaining: number, rank: "Bronze" | "Silver" | "Gold"): string {
  return remaining === 1 ? `1 frag to ${rank}` : `${remaining} frags to ${rank}`;
}

/** Rank whose color the live HUD pace line uses. Gold stays gold after it is earned. */
export function medalPaceRank(level: LevelId, frags: number): MedalRank {
  const row = MEDAL_TABLE[level];
  const n = fragCount(frags);
  if (n >= row.silver) return "gold";
  if (n >= row.bronze) return "silver";
  return "bronze";
}

/**
 * Live HUD pace toward the next medal on this level.
 * Below bronze: `0/15 BRONZE`. After bronze: silver target. After silver: gold target.
 * Gold earned stays `GOLD`.
 */
export function medalPaceLine(level: LevelId, frags: number): string {
  const row = MEDAL_TABLE[level];
  const n = fragCount(frags);
  if (n >= row.gold) return "GOLD";
  if (n >= row.silver) return `${n}/${row.gold} GOLD`;
  if (n >= row.bronze) return `${n}/${row.silver} SILVER`;
  return `${n}/${row.bronze} BRONZE`;
}

/** Recap line for the next medal on this level. Gold already earned stays quiet of a gap. */
export function medalGapLine(level: LevelId, frags: number): string {
  const row = MEDAL_TABLE[level];
  const n = fragCount(frags);
  if (n >= row.gold) return "Gold earned";
  if (n >= row.silver) return gapLine(row.gold - n, "Gold");
  if (n >= row.bronze) return gapLine(row.silver - n, "Silver");
  return gapLine(row.bronze - n, "Bronze");
}

export function medalTitle(rank: MedalRank): string {
  if (rank === "gold") return "Gold";
  if (rank === "silver") return "Silver";
  return "Bronze";
}

/** Keep the better medal. A miss or a tie does not replace a stored one. */
export function higherMedal(current: MedalRank | null, next: MedalRank | null): MedalRank | null {
  if (!next) return current;
  if (!current) return next;
  return RANK_ORDER[next] > RANK_ORDER[current] ? next : current;
}
