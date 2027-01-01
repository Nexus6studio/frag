// Weekly Gauntlet. One ISO week in UTC picks three rounds, the same way the
// Daily picks a seed from the UTC date. A load does not write. A missing or
// corrupt record becomes an empty week and does not log. A past or future
// week link plays that week's rounds and writes nothing.

import type { LevelId } from "./level.ts";
import type { MedalRank } from "./medals.ts";
import type { MutatorId } from "./mutator.ts";
import type { ScoreHost, ScoreStorage } from "./scores.ts";

// Keep runtime imports off the shared analytics chunk so static pages stay
// byte-identical to main. These helpers match the Daily and mutator tables.
const PROD_ORIGIN = "https://frag.n6s.ai";
const SEED_MAX = 2_147_483_647;
const BEAT_MAX = 9_999;
const MUTATOR_SALT = 0x6a09e667;
const MUTATOR_IDS = ["low-grav", "glass", "rushers", "overcharge", "blackout"] as const;
const RANK_ORDER: Record<MedalRank, number> = { bronze: 1, silver: 2, gold: 3 };

function clampSeed(value: number): number {
  if (value < 0) return 0;
  if (value > SEED_MAX) return SEED_MAX;
  return value;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mutatorFromHash(hashed: number): MutatorId {
  const unit = mulberry32((hashed ^ MUTATOR_SALT) >>> 0)();
  const index = Math.min(MUTATOR_IDS.length - 1, Math.floor(unit * MUTATOR_IDS.length));
  return MUTATOR_IDS[index]!;
}

function higherMedal(current: MedalRank | null, next: MedalRank | null): MedalRank | null {
  if (!next) return current;
  if (!current) return next;
  return RANK_ORDER[next] > RANK_ORDER[current] ? next : current;
}

function countsAsWeekly(total: number): boolean {
  return total >= 1;
}

export const WEEKLY_KEY = "frag:weekly:v1";

export const ROUND_COUNT = 3;
export const ROUND_SECONDS = 90;
export const ROUND_BANNER_SECONDS = 2;

/** Weekly medal totals. PO sets the final numbers; keep them in this one table. */
export const WEEKLY_MEDALS = { bronze: 15, silver: 30, gold: 48 } as const;

const WEEKLY_LEVEL_SALT = 0x51ed270b;
const WEEKLY_ROUND_SALT = 0x2c1b3c6d;

export interface WeeklyLevelEntry {
  id: LevelId;
  /** First ISO week this level is on the list. Earlier weeks ignore it. */
  since: string;
}

/**
 * Gauntlet level list. Round 1 and 2 take entries 0 and 1 of the week's
 * filtered list. Round 3 picks from the whole filtered list. A later level
 * joins with a cutover week so past weeks keep their rounds.
 */
export const WEEKLY_LEVELS: readonly WeeklyLevelEntry[] = [
  { id: "atrium", since: "2020-W01" },
  { id: "yard", since: "2020-W01" },
];

export interface WeeklyRound {
  index: 1 | 2 | 3;
  level: LevelId;
  seed: number;
  mutator: MutatorId | null;
}

export interface WeeklyPlan {
  week: string;
  seed: number;
  rounds: [WeeklyRound, WeeklyRound, WeeklyRound];
}

export interface WeeklyBest {
  total: number;
  rounds: [number, number, number];
}

export interface StoredWeekly {
  week: string;
  best: WeeklyBest | null;
  medal: MedalRank | null;
  weeksPlayed: number;
}

export interface WeeklyView {
  week: string;
  best: WeeklyBest | null;
  medal: MedalRank | null;
  weeksPlayed: number;
}

export interface WeeklySession {
  active: boolean;
  malformed: boolean;
  week: string | null;
  /** Current ISO week records. A past or future week writes nothing. */
  record: boolean;
  persist: boolean;
  beat: number | null;
  plan: WeeklyPlan | null;
}

export interface WeeklyRunScore {
  total: number;
  rounds: [number, number, number];
}

export interface WeeklyBook {
  view(at?: Date): WeeklyView;
  record(run: WeeklyRunScore): WeeklyView;
}

export interface WeeklyRunState {
  week: string;
  round: 1 | 2 | 3;
  elapsed: number;
  rounds: [number, number, number];
  ended: boolean;
  bannerLeft: number;
}

function paramsOf(search: string): URLSearchParams | null {
  try {
    return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return null;
  }
}

function utcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** ISO 8601 week id in UTC, `YYYY-Www`. */
export function isoWeekId(date: Date): string {
  const utc = utcDay(date);
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const year = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Monday 00:00 UTC of that ISO week, or null when the id is not a real week. */
export function isoWeekMonday(id: string): Date | null {
  if (!/^\d{4}-W\d{2}$/.test(id)) return null;
  const year = Number(id.slice(0, 4));
  const week = Number(id.slice(6, 8));
  if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const day = jan4.getUTCDay() || 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
  return isoWeekId(monday) === id ? monday : null;
}

export function parseWeeklyId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return isoWeekMonday(raw) ? raw : null;
}

export function weekAtLeast(week: string, since: string): boolean {
  return week >= since;
}

export function levelsForWeek(
  week: string,
  list: readonly WeeklyLevelEntry[] = WEEKLY_LEVELS,
): LevelId[] {
  const ids: LevelId[] = [];
  for (const entry of list) {
    if (weekAtLeast(week, entry.since) && !ids.includes(entry.id)) ids.push(entry.id);
  }
  return ids;
}

function seedFromHash(hashed: number): number {
  const unit = mulberry32(hashed)();
  const rolled = clampSeed(Math.floor(unit * (SEED_MAX + 1)));
  return rolled === 0 ? 1 : rolled;
}

function roundSeed(weekSeed: number, round: number): number {
  const mixed = mulberry32((weekSeed ^ Math.imul(round, WEEKLY_ROUND_SALT)) >>> 0)();
  const rolled = clampSeed(Math.floor(mixed * (SEED_MAX + 1)));
  return rolled === 0 ? 1 : rolled;
}

function pickLevel(levels: readonly LevelId[], hashed: number): LevelId {
  if (levels.length === 0) return "atrium";
  const unit = mulberry32((hashed ^ WEEKLY_LEVEL_SALT) >>> 0)();
  const index = Math.min(levels.length - 1, Math.floor(unit * levels.length));
  return levels[index] ?? "atrium";
}

/** Same ISO week, same three rounds. */
export function weeklyPlan(week: string, list: readonly WeeklyLevelEntry[] = WEEKLY_LEVELS): WeeklyPlan {
  const id = parseWeeklyId(week) ?? week;
  const hashed = fnv1a(id);
  const seed = seedFromHash(hashed);
  const levels = levelsForWeek(id, list);
  const first = levels[0] ?? "atrium";
  const second = levels[1] ?? first;
  const third = pickLevel(levels, hashed);
  return {
    week: id,
    seed,
    rounds: [
      { index: 1, level: first, seed: roundSeed(seed, 1), mutator: null },
      { index: 2, level: second, seed: roundSeed(seed, 2), mutator: null },
      { index: 3, level: third, seed: roundSeed(seed, 3), mutator: mutatorFromHash(hashed) },
    ],
  };
}

export function weeklyQuery(week: string): string {
  const params = new URLSearchParams();
  params.set("weekly", week);
  return params.toString();
}

export function weeklyChallengeUrl(week: string, beat: number): string {
  const params = new URLSearchParams();
  params.set("weekly", week);
  const n = Math.floor(beat);
  params.set("beat", String(Number.isFinite(n) && n > 0 ? Math.min(n, BEAT_MAX) : 0));
  return `${PROD_ORIGIN}/?${params.toString()}`;
}

export function weeklyChallengeLine(beat: number, week: string): string {
  const n = Math.floor(beat);
  const shown = Number.isFinite(n) && n > 0 ? n : 0;
  return `Beat ${shown} · Weekly ${week}`;
}

function parseBeat(raw: string | null): number | null {
  if (raw == null || !/^-?\d+$/.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) return null;
  return Math.min(value, BEAT_MAX);
}

export function weeklySession(search: string, now: Date): WeeklySession {
  const params = paramsOf(search);
  if (!params || !params.has("weekly")) {
    return { active: false, malformed: false, week: null, record: false, persist: false, beat: null, plan: null };
  }
  const week = parseWeeklyId(params.get("weekly"));
  if (!week) {
    return { active: false, malformed: true, week: null, record: false, persist: false, beat: null, plan: null };
  }
  const current = isoWeekId(now);
  const record = week === current;
  return {
    active: true,
    malformed: false,
    week,
    record,
    persist: record,
    beat: parseBeat(params.get("beat")),
    plan: weeklyPlan(week),
  };
}

export function weeklyTitleLine(view: WeeklyView): string {
  if (!view.best) return `Weekly · ${view.week} · not played`;
  const medal = view.medal ? ` · ${medalTitle(view.medal)}` : "";
  return `Weekly · ${view.week} · best ${view.best.total}${medal}`;
}

export function weeklyGapLine(total: number): string {
  const n = Math.floor(total);
  const frags = Number.isFinite(n) && n > 0 ? n : 0;
  if (frags >= WEEKLY_MEDALS.gold) return "Gold earned";
  if (frags >= WEEKLY_MEDALS.silver) return gapWeekly(WEEKLY_MEDALS.gold - frags, "Gold");
  if (frags >= WEEKLY_MEDALS.bronze) return gapWeekly(WEEKLY_MEDALS.silver - frags, "Silver");
  return gapWeekly(WEEKLY_MEDALS.bronze - frags, "Bronze");
}

function gapWeekly(remaining: number, rank: "Bronze" | "Silver" | "Gold"): string {
  return remaining === 1 ? `1 frag to ${rank}` : `${remaining} frags to ${rank}`;
}

function medalTitle(rank: MedalRank): string {
  if (rank === "gold") return "Gold";
  if (rank === "silver") return "Silver";
  return "Bronze";
}

export function weeklyLevelName(level: LevelId): string {
  return level === "yard" ? "the Coolant Yard" : "the Atrium";
}

export function weeklyRoundLine(round: WeeklyRound): string {
  const mutator = round.mutator ? ` · ${mutatorTitle(round.mutator)}` : "";
  return `Round ${round.index} · ${weeklyLevelName(round.level)}${mutator}`;
}

function mutatorTitle(id: MutatorId): string {
  if (id === "low-grav") return "Low Grav";
  if (id === "glass") return "Glass Cannon";
  if (id === "rushers") return "Rusher Rush";
  if (id === "overcharge") return "Overcharge";
  return "Blackout";
}

function fragCount(value: number): string {
  const n = Math.floor(value);
  const shown = Number.isFinite(n) && n > 0 ? n : 0;
  return `${shown} ${shown === 1 ? "frag" : "frags"}`;
}

export function weeklyShareText(week: string, rounds: readonly number[], total: number, medal: MedalRank | null): string {
  const lines = [
    weeklyChallengeUrl(week, total),
    `Weekly ${week}`,
    `Round 1 · ${fragCount(rounds[0] ?? 0)}`,
    `Round 2 · ${fragCount(rounds[1] ?? 0)}`,
    `Round 3 · ${fragCount(rounds[2] ?? 0)}`,
    `Total · ${fragCount(total)}`,
  ];
  if (medal) lines.push(medalTitle(medal));
  return lines.join("\n");
}

export function weeklyMedalFor(total: number): MedalRank | null {
  const n = Math.floor(total);
  if (!Number.isFinite(n) || n < WEEKLY_MEDALS.bronze) return null;
  if (n >= WEEKLY_MEDALS.gold) return "gold";
  if (n >= WEEKLY_MEDALS.silver) return "silver";
  return "bronze";
}

export function roundBannerText(round: 1 | 2 | 3, level: LevelId): string {
  const name = level === "yard" ? "the Coolant Yard" : "the Atrium";
  return `Round ${round} of 3 · ${name}`;
}

export function createWeeklyRun(week: string): WeeklyRunState {
  return {
    week,
    round: 1,
    elapsed: 0,
    rounds: [0, 0, 0],
    ended: false,
    bannerLeft: 0,
  };
}

export function weeklyTotal(rounds: readonly number[]): number {
  let total = 0;
  for (const value of rounds) {
    const n = Math.floor(value);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Advance the round clock. `dead` ends the round early. Banner time does not
 * count toward the 90 s. Returns the event the engine should apply.
 */
export function tickWeeklyRun(
  state: WeeklyRunState,
  dt: number,
  dead: boolean,
  frags: number,
): { state: WeeklyRunState; event: "none" | "advance" | "end" } {
  if (state.ended) return { state, event: "none" };
  const next: WeeklyRunState = {
    week: state.week,
    round: state.round,
    elapsed: state.elapsed,
    rounds: [state.rounds[0], state.rounds[1], state.rounds[2]],
    ended: false,
    bannerLeft: state.bannerLeft,
  };
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (next.bannerLeft > 0) {
    next.bannerLeft = Math.max(0, next.bannerLeft - step);
    return { state: next, event: "none" };
  }
  next.elapsed += step;
  const timedOut = next.elapsed >= ROUND_SECONDS - 1e-9;
  if (!dead && !timedOut) return { state: next, event: "none" };
  const gained = Math.floor(frags);
  next.rounds[next.round - 1] = Number.isFinite(gained) && gained > 0 ? gained : 0;
  if (next.round >= ROUND_COUNT) {
    next.ended = true;
    next.elapsed = Math.min(next.elapsed, ROUND_SECONDS);
    return { state: next, event: "end" };
  }
  next.round = (next.round + 1) as 2 | 3;
  next.elapsed = 0;
  next.bannerLeft = ROUND_BANNER_SECONDS;
  return { state: next, event: "advance" };
}

function whole(value: unknown, min: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) return null;
  return value;
}

function isRank(value: unknown): value is MedalRank {
  return value === "bronze" || value === "silver" || value === "gold";
}

function parseBest(value: unknown): WeeklyBest | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { total?: unknown; rounds?: unknown };
  const total = whole(record.total, 1);
  if (total === null || !Array.isArray(record.rounds) || record.rounds.length !== 3) return null;
  const a = whole(record.rounds[0], 0);
  const b = whole(record.rounds[1], 0);
  const c = whole(record.rounds[2], 0);
  if (a === null || b === null || c === null) return null;
  if (a + b + c !== total) return null;
  return { total, rounds: [a, b, c] };
}

function parseStored(raw: string): StoredWeekly | null {
  try {
    const value = JSON.parse(raw) as {
      week?: unknown;
      best?: unknown;
      medal?: unknown;
      weeksPlayed?: unknown;
    } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const week = typeof value.week === "string" ? parseWeeklyId(value.week) : null;
    const weeksPlayed = whole(value.weeksPlayed, 0);
    if (!week || weeksPlayed === null) return null;
    const medal = value.medal === null ? null : isRank(value.medal) ? value.medal : undefined;
    if (medal === undefined) return null;
    if (value.best === null) {
      if (medal !== null) return null;
      return { week, best: null, medal: null, weeksPlayed };
    }
    const best = parseBest(value.best);
    if (!best) return null;
    const earned = weeklyMedalFor(best.total);
    if (medal !== earned) return null;
    return { week, best, medal, weeksPlayed };
  } catch {
    return null;
  }
}

function storageOf(store: ScoreHost): ScoreStorage | null {
  try {
    return store.localStorage;
  } catch {
    return null;
  }
}

function readStored(store: ScoreHost): StoredWeekly | null {
  const storage = storageOf(store);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(WEEKLY_KEY);
  } catch {
    return null;
  }
  if (raw == null || raw === "") return null;
  const parsed = parseStored(raw);
  if (parsed) return parsed;
  try {
    storage.removeItem(WEEKLY_KEY);
  } catch {
    // The book keeps an empty week in memory.
  }
  return null;
}

function writeStored(store: ScoreHost, stored: StoredWeekly): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.setItem(
      WEEKLY_KEY,
      JSON.stringify({
        week: stored.week,
        best: stored.best ? { total: stored.best.total, rounds: stored.best.rounds } : null,
        medal: stored.medal,
        weeksPlayed: stored.weeksPlayed,
      }),
    );
  } catch {
    // The book keeps the in-memory week. Storage is optional.
  }
}

function project(stored: StoredWeekly | null, week: string): WeeklyView {
  const live = stored !== null && stored.week === week;
  return {
    week,
    best: live && stored ? stored.best : null,
    medal: live && stored ? stored.medal : null,
    weeksPlayed: stored?.weeksPlayed ?? 0,
  };
}

function cleanRounds(run: WeeklyRunScore): WeeklyRunScore {
  const rounds: [number, number, number] = [
    Math.max(0, Math.floor(run.rounds[0] ?? 0) || 0),
    Math.max(0, Math.floor(run.rounds[1] ?? 0) || 0),
    Math.max(0, Math.floor(run.rounds[2] ?? 0) || 0),
  ];
  return { total: weeklyTotal(rounds), rounds };
}

function applyRun(stored: StoredWeekly | null, week: string, run: WeeklyRunScore): StoredWeekly {
  const clean = cleanRounds(run);
  const sameWeek = stored !== null && stored.week === week;
  const weeksPlayed = sameWeek ? stored.weeksPlayed : (stored?.weeksPlayed ?? 0) + 1;
  let best = sameWeek ? stored.best : null;
  let medal = sameWeek ? stored.medal : null;
  if (countsAsWeekly(clean.total)) {
    if (!best || clean.total > best.total) {
      best = { total: clean.total, rounds: clean.rounds };
      medal = higherMedal(medal, weeklyMedalFor(clean.total));
    }
  }
  return { week, best, medal, weeksPlayed };
}

function defaultHost(): ScoreHost {
  return globalThis as unknown as ScoreHost;
}

export function createWeeklyBook(store: ScoreHost = defaultHost(), now: () => Date = () => new Date()): WeeklyBook {
  let memory = readStored(store);
  return {
    view(at?: Date): WeeklyView {
      return project(memory, isoWeekId(at ?? now()));
    },
    record(run: WeeklyRunScore): WeeklyView {
      const week = isoWeekId(now());
      memory = applyRun(memory, week, run);
      writeStored(store, memory);
      return project(memory, week);
    },
  };
}

/** A past or future week leaves the stored best where it is. */
export function recordIfWeekly(book: WeeklyBook, session: WeeklySession, run: WeeklyRunScore): WeeklyView | null {
  if (!session.record) return null;
  return book.record(run);
}
