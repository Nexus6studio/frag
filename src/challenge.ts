// Challenge links and the crawl card. The prod origin is a build constant:
// staging pages still name https://frag.n6s.ai so a shared link does not
// point at the staging host.

import { levelId, type LevelId } from "./level.ts";
import { medalFor, medalStamp } from "./medals.ts";
import { mutatorForDay, mutatorLabel, mutatorName, parseMutatorId, type MutatorId } from "./mutator.ts";
import { countsAsRun, formatFrags, scoreLine, type RunScore } from "./scores.ts";
import { reachedWave } from "./waves.ts";

export const PROD_ORIGIN = "https://frag.n6s.ai";

export const SHARE_DESCRIPTION =
  "FRAG is a free browser FPS. Fight in a cyberpunk arena with no install. Two levels come with it: the Atrium and the Coolant Yard.";

export const SEED_MAX = 2_147_483_647;
export const BEAT_MAX = 9_999;
export const WAVE_MAX = 99;

export interface ChallengeTarget {
  beat: number;
  wave: number;
}

export interface ParsedChallenge {
  level: LevelId;
  seed: number | null;
  beat: number | null;
  wave: number | null;
  mutator: MutatorId | null;
}

export interface ResolvedRun {
  level: LevelId;
  seed: number;
  beat: number | null;
  wave: number | null;
}

export interface RunShare {
  level: LevelId;
  seed: number;
  /** Set on today's daily so the copied challenge link names that UTC day. */
  daily?: string | null;
  /** Set when the run has a mutator. A daily link also carries that day's id. */
  mutator?: string | null;
}

function integerParam(raw: string | null): number | null {
  if (raw == null || !/^-?\d+$/.test(raw)) return null;
  const negative = raw.startsWith("-");
  const digits = (negative ? raw.slice(1) : raw).replace(/^0+(?=\d)/, "");
  if (digits.length > 15) return negative ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  const value = Number(negative ? `-${digits}` : digits);
  if (!Number.isSafeInteger(value)) return negative ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  return value;
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clampSeed(value: number): number {
  return clampInt(value, 0, SEED_MAX);
}

function searchParams(search: string): URLSearchParams | null {
  try {
    return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return null;
  }
}

export function parseChallenge(search: string): ParsedChallenge {
  const params = searchParams(search);
  if (!params) return { level: "atrium", seed: null, beat: null, wave: null, mutator: null };
  const seed = integerParam(params.get("seed"));
  const beat = integerParam(params.get("beat"));
  const wave = integerParam(params.get("wave"));
  return {
    level: levelId(search),
    seed: seed === null ? null : clampSeed(seed),
    beat: beat === null ? null : clampInt(beat, 0, BEAT_MAX),
    wave: wave === null ? null : clampInt(wave, 1, WAVE_MAX),
    mutator: parseMutatorId(params.get("mutator")),
  };
}

export function randomSeed(random: () => number = Math.random): number {
  const roll = random();
  const n = Math.floor((Number.isFinite(roll) && roll > 0 ? roll : 0) * (SEED_MAX + 1));
  return clampSeed(n);
}

export function harnessSeed(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return clampSeed(value);
}

export function resolveRun(search: string, fallbackSeed: number): ResolvedRun {
  const parsed = parseChallenge(search);
  return {
    level: parsed.level,
    seed: parsed.seed ?? clampSeed(fallbackSeed),
    beat: parsed.beat,
    wave: parsed.wave,
  };
}

export function levelName(level: LevelId): string {
  return level === "yard" ? "Coolant Yard" : "Atrium";
}

export function challengeLine(level: LevelId, beat: number, wave: number, mutator?: string | null): string {
  const base = `Beat ${formatFrags(beat)} · wave ${wave} · ${levelName(level)}`;
  const name = mutator?.trim() ? mutator.trim() : null;
  return name ? `${base} · ${name}` : base;
}

/** beat=0 is an old or hand-made link, not a challenge. The level and seed still apply. */
export function activeChallenge(parsed: { beat: number | null; wave: number | null }): ChallengeTarget | null {
  if (parsed.beat === null || parsed.wave === null || parsed.beat < 1) return null;
  return { beat: parsed.beat, wave: parsed.wave };
}

export type PlayMode = "free" | "daily" | "challenge" | "weekly";

/** A recording daily wins. A valid `seed` is a challenge. Otherwise the run is free. */
export function playMode(search: string, daily: boolean): PlayMode {
  if (daily) return "daily";
  return parseChallenge(search).seed === null ? "free" : "challenge";
}

export function paintChallenge(search: string, root: ParentNode = document): void {
  const line = root.querySelector("#challenge-line");
  if (!(line instanceof HTMLElement)) return;
  const parsed = parseChallenge(search);
  const active = activeChallenge(parsed);
  if (!active) {
    line.hidden = true;
    line.textContent = "";
    return;
  }
  line.hidden = false;
  line.textContent = challengeLine(parsed.level, active.beat, active.wave, mutatorName(parsed.mutator));
}

function datedDay(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [year, month, date] = day.split("-").map(Number);
  if (year === undefined || month === undefined || date === undefined) return null;
  const utc = new Date(Date.UTC(year, month - 1, date));
  const key = `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}-${String(utc.getUTCDate()).padStart(2, "0")}`;
  return key === day ? day : null;
}

export function challengeUrl(
  level: LevelId,
  seed: number,
  beat: number,
  wave: number,
  daily?: string | null,
  mutator?: string | null,
): string {
  const params = new URLSearchParams();
  params.set("level", level);
  params.set("seed", String(clampSeed(seed)));
  params.set("beat", String(clampInt(Math.floor(beat), 0, BEAT_MAX)));
  params.set("wave", String(clampInt(Math.floor(wave), 1, WAVE_MAX)));
  const day = datedDay(daily);
  if (day) params.set("daily", day);
  const mod = parseMutatorId(mutator) ?? (day ? mutatorForDay(day) : null);
  if (mod) params.set("mutator", mod);
  return `${PROD_ORIGIN}/?${params.toString()}`;
}

export function shareText(
  level: LevelId,
  seed: number,
  run: RunScore,
  daily?: string | null,
  mutator?: string | null,
): string {
  const day = datedDay(daily);
  const mod = parseMutatorId(mutator) ?? (day ? mutatorForDay(day) : null);
  const rank = countsAsRun(run) ? medalFor(level, run.frags) : null;
  const body = !countsAsRun(run)
    ? `${PROD_ORIGIN}/?level=${level}\nTry FRAG — ${levelName(level)}`
    : `${challengeUrl(level, seed, run.frags, reachedWave(run.wave), daily, mod)}\n${scoreLine(run)}`;
  const line = day ? mutatorLabel(mod) : mutatorName(mod);
  const withMod = line ? `${body}\n${line}` : body;
  return rank ? `${withMod}\n${medalStamp(rank)}` : withMod;
}

export function challengeVerdict(
  run: { frags: number; wave: number },
  target: ChallengeTarget | null,
): string | null {
  if (!target || target.beat < 1) return null;
  const frags = Math.floor(run.frags);
  const wave = reachedWave(run.wave);
  const shownFrags = Number.isFinite(frags) && frags >= 0 ? frags : 0;
  return shownFrags >= target.beat && wave >= target.wave ? "Challenge beaten" : "Challenge missed";
}

export interface ShareMeta {
  title: string;
  description: string;
  url: string;
  image: string;
}

export function shareMeta(level: LevelId): ShareMeta {
  const yard = level === "yard";
  return {
    title: yard ? "FRAG — Coolant Yard" : "FRAG",
    description: SHARE_DESCRIPTION,
    url: yard ? `${PROD_ORIGIN}/?level=yard` : `${PROD_ORIGIN}/`,
    image: `${PROD_ORIGIN}/og/${level}.png`,
  };
}

function setMeta(root: ParentNode, attr: "property" | "name", key: string, content: string): void {
  const el = root.querySelector(`meta[${attr}="${key}"]`);
  if (el) el.setAttribute("content", content);
}

export function applyShareMeta(level: LevelId, root: ParentNode = document): void {
  const meta = shareMeta(level);
  setMeta(root, "property", "og:title", meta.title);
  setMeta(root, "property", "og:description", meta.description);
  setMeta(root, "property", "og:url", meta.url);
  setMeta(root, "property", "og:image", meta.image);
  setMeta(root, "name", "description", meta.description);
  setMeta(root, "name", "twitter:title", meta.title);
  setMeta(root, "name", "twitter:description", meta.description);
  setMeta(root, "name", "twitter:image", meta.image);
  const link = root.querySelector('link[rel="canonical"]');
  if (link) link.setAttribute("href", meta.url);
}
