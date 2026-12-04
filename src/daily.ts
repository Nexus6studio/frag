// Today's run. The seed and level are a hash of the UTC date, so every
// browser plays the same arena that day. The streak lives in one
// localStorage key and is written only when a daily run ends. A load does
// not write. A missing or corrupt record becomes an empty streak and does
// not log. A link for any other day plays that seed as a normal challenge.

import { clampSeed, parseChallenge, resolveRun, SEED_MAX, type ResolvedRun } from "./challenge.ts";
import type { LevelId } from "./level.ts";
import {
  BEST_PLACEHOLDER,
  countsAsRun,
  formatFrags,
  scoreFromRecap,
  type RunScore,
  type ScoreHost,
  type ScoreStorage,
} from "./scores.ts";
import { mulberry32 } from "./seed.ts";
import { formatClock } from "./waves.ts";

export const DAILY_KEY = "frag:daily:v1";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export interface DailyBest {
  frags: number;
  wave: number;
  time: number;
}

interface StoredDaily {
  day: string;
  best: DailyBest | null;
  currentStreak: number;
  longestStreak: number;
}

export interface DailyView {
  day: string;
  best: DailyBest | null;
  currentStreak: number;
  longestStreak: number;
  title: string;
}

export interface DailySession {
  run: ResolvedRun;
  /** Today's daily updates the streak. A past day, or no day, does not. */
  record: boolean;
  day: string | null;
}

export interface DailyBook {
  view(): DailyView;
  record(run: RunScore): DailyView;
}

export function utcDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** A real UTC calendar day, or null when the text is not one. */
export function parseDailyDay(raw: string | null | undefined): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [year, month, date] = raw.split("-").map(Number);
  if (year === undefined || month === undefined || date === undefined) return null;
  const utc = new Date(Date.UTC(year, month - 1, date));
  return utcDateKey(utc) === raw ? raw : null;
}

export function previousUtcDay(day: string): string {
  const parsed = parseDailyDay(day);
  if (!parsed) return "";
  const [year, month, date] = parsed.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, date!));
  utc.setUTCDate(utc.getUTCDate() - 1);
  return utcDateKey(utc);
}

export function dailyTitle(date: Date, streak: number): string {
  const weekday = WEEKDAYS[date.getUTCDay()] ?? "Sun";
  const month = MONTHS[date.getUTCMonth()] ?? "Jan";
  const day = date.getUTCDate();
  const n = Math.floor(streak);
  const shown = Number.isFinite(n) && n > 0 ? n : 0;
  return `Daily · ${weekday} ${month} ${day} · streak ${shown}`;
}

function hashDay(day: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < day.length; i += 1) {
    h ^= day.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Same UTC date, same level and seed. Seed 0 stays the unseeded table, so a daily never uses it. */
export function dailyRoll(day: string): { level: LevelId; seed: number } {
  const unit = mulberry32(hashDay(day))();
  const rolled = clampSeed(Math.floor(unit * (SEED_MAX + 1)));
  const seed = rolled === 0 ? 1 : rolled;
  const level: LevelId = mulberry32((seed ^ 0x9e3779b9) >>> 0)() < 0.5 ? "atrium" : "yard";
  return { level, seed };
}

export function dailyQuery(day: string): string {
  const roll = dailyRoll(day);
  const params = new URLSearchParams();
  params.set("level", roll.level);
  params.set("seed", String(roll.seed));
  params.set("daily", day);
  return params.toString();
}

function paramsOf(search: string): URLSearchParams | null {
  try {
    return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return null;
  }
}

export function onDailyUrl(search: string, now: Date): boolean {
  const params = paramsOf(search);
  if (!params) return false;
  const today = utcDateKey(now);
  if (params.get("daily") !== today) return false;
  const roll = dailyRoll(today);
  return params.get("level") === roll.level && params.get("seed") === String(roll.seed);
}

export function dailyNavigation(
  search: string,
  pathname: string,
  now: Date,
): { play: true } | { play: false; href: string } {
  if (onDailyUrl(search, now)) return { play: true };
  const path = pathname && pathname.startsWith("/") ? pathname : "/";
  return { play: false, href: `${path}?${dailyQuery(utcDateKey(now))}` };
}

export function dailySession(search: string, now: Date, fallbackSeed: number): DailySession {
  const base = resolveRun(search, fallbackSeed);
  const params = paramsOf(search);
  const day = parseDailyDay(params?.get("daily"));
  if (!day) return { run: base, record: false, day: null };
  const today = utcDateKey(now);
  if (day === today) {
    const roll = dailyRoll(today);
    return {
      run: { level: roll.level, seed: roll.seed, beat: base.beat, wave: base.wave },
      record: true,
      day: today,
    };
  }
  const roll = dailyRoll(day);
  const parsed = parseChallenge(search);
  const levelParam = params?.get("level");
  const level = levelParam === "yard" || levelParam === "atrium" ? parsed.level : roll.level;
  return {
    run: {
      level,
      seed: parsed.seed === null ? roll.seed : parsed.seed,
      beat: base.beat,
      wave: base.wave,
    },
    record: false,
    day,
  };
}

export function dailyBestLine(best: DailyBest | null): string {
  if (!best) return `Daily best · ${BEST_PLACEHOLDER}`;
  return `Daily best · ${formatFrags(best.frags)} · wave ${best.wave} · ${formatClock(best.time)}`;
}

export function dailyStreakLine(streak: number): string {
  const n = Math.floor(streak);
  const shown = Number.isFinite(n) && n > 0 ? n : 0;
  return `streak ${shown}`;
}

function whole(value: unknown, min: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) return null;
  return value;
}

function duration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function parseBest(value: unknown): DailyBest | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { frags?: unknown; wave?: unknown; time?: unknown };
  const frags = whole(record.frags, 1);
  const wave = whole(record.wave, 1);
  const time = duration(record.time);
  if (frags === null || wave === null || time === null) return null;
  return { frags, wave, time };
}

function parseStored(raw: string): StoredDaily | null {
  try {
    const value = JSON.parse(raw) as {
      day?: unknown;
      best?: unknown;
      currentStreak?: unknown;
      longestStreak?: unknown;
    } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const day = typeof value.day === "string" ? parseDailyDay(value.day) : null;
    const currentStreak = whole(value.currentStreak, 1);
    const longestStreak = whole(value.longestStreak, 1);
    if (!day || currentStreak === null || longestStreak === null || longestStreak < currentStreak) return null;
    if (value.best === null) return { day, best: null, currentStreak, longestStreak };
    const best = parseBest(value.best);
    if (!best) return null;
    return { day, best, currentStreak, longestStreak };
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

function readStored(store: ScoreHost): StoredDaily | null {
  const storage = storageOf(store);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(DAILY_KEY);
  } catch {
    return null;
  }
  if (raw == null || raw === "") return null;
  const parsed = parseStored(raw);
  if (parsed) return parsed;
  try {
    storage.removeItem(DAILY_KEY);
  } catch {
    // The book keeps an empty streak in memory.
  }
  return null;
}

function writeStored(store: ScoreHost, stored: StoredDaily): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.setItem(
      DAILY_KEY,
      JSON.stringify({
        day: stored.day,
        best: stored.best
          ? { frags: stored.best.frags, wave: stored.best.wave, time: stored.best.time }
          : null,
        currentStreak: stored.currentStreak,
        longestStreak: stored.longestStreak,
      }),
    );
  } catch {
    // The book keeps the in-memory streak. Storage is optional.
  }
}

function project(stored: StoredDaily | null, today: string, now: Date): DailyView {
  const yesterday = previousUtcDay(today);
  const live = stored !== null && (stored.day === today || stored.day === yesterday);
  const streak = live && stored ? stored.currentStreak : 0;
  return {
    day: today,
    best: stored && stored.day === today ? stored.best : null,
    currentStreak: streak,
    longestStreak: stored?.longestStreak ?? 0,
    title: dailyTitle(now, streak),
  };
}

function applyRun(stored: StoredDaily | null, today: string, run: RunScore): StoredDaily {
  const yesterday = previousUtcDay(today);
  let currentStreak = 1;
  if (stored && stored.day === today) currentStreak = stored.currentStreak;
  else if (stored && stored.day === yesterday) currentStreak = stored.currentStreak + 1;
  const longestStreak = Math.max(stored?.longestStreak ?? 0, currentStreak);
  let best = stored && stored.day === today ? stored.best : null;
  const clean = scoreFromRecap({ wave: run.wave, frags: run.frags, timeAlive: run.time });
  if (countsAsRun(clean)) {
    best = best
      ? {
          wave: Math.max(best.wave, clean.wave),
          frags: Math.max(best.frags, clean.frags),
          time: Math.max(best.time, clean.time),
        }
      : { wave: clean.wave, frags: clean.frags, time: clean.time };
  }
  return { day: today, best, currentStreak, longestStreak };
}

function defaultHost(): ScoreHost {
  return globalThis as unknown as ScoreHost;
}

export function createDailyBook(store: ScoreHost = defaultHost(), now: () => Date = () => new Date()): DailyBook {
  let memory = readStored(store);
  return {
    view(): DailyView {
      const clock = now();
      return project(memory, utcDateKey(clock), clock);
    },
    record(run: RunScore): DailyView {
      const clock = now();
      const today = utcDateKey(clock);
      memory = applyRun(memory, today, run);
      writeStored(store, memory);
      return project(memory, today, clock);
    },
  };
}

/** A past-day link and an ordinary run leave the stored streak where it is. */
export function recordIfDaily(book: DailyBook, session: DailySession, run: RunScore): DailyView | null {
  if (!session.record) return null;
  return book.record(run);
}
