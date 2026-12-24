// Today's run. The seed and level are a hash of the UTC date, so every
// browser plays the same arena that day. The streak lives in one
// localStorage key and is written only when a daily run ends. A load does
// not write. A missing or corrupt record becomes an empty streak and does
// not log. A link for any other day plays that seed as a normal challenge.
// The countdown and the streak nudge are read from that same record and the
// same UTC clock. They are not stored, and a past-day link does not show them.

import { PROD_ORIGIN, clampSeed, parseChallenge, resolveRun, SEED_MAX, type ResolvedRun } from "./challenge.ts";
import type { LevelId } from "./level.ts";
import {
  fnv1a,
  mutatorForDay,
  mutatorFromHash,
  parseMutatorId,
  type MutatorId,
} from "./mutator.ts";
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

const PROD_HOST = new URL(PROD_ORIGIN).hostname;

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
  /** A run has already been recorded for this UTC day. */
  playedToday: boolean;
  /** `Next daily in 14h 22m`, once today has been played. */
  countdown: string | null;
  /** Come-back copy once a streak of 2 or more has been played today. */
  keep: string | null;
}

export interface DailyChrome {
  title: string;
  countdown: string | null;
  keep: string | null;
}

export interface DailySession {
  run: ResolvedRun;
  /** Today's daily updates the streak. A past day, an override, or no day, does not. */
  record: boolean;
  day: string | null;
  /** Active mutator. Null on free play and on a challenge link that names none. */
  mutator: MutatorId | null;
  /** False for a past-day link or a dev/staging `?mutator=` override. Death writes nothing. */
  persist: boolean;
}

export interface MutatorHost {
  dev?: boolean;
  hostname?: string;
}

export interface DailyBook {
  view(at?: Date): DailyView;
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

/** Same UTC date, same level and seed. Seed 0 stays the unseeded table, so a daily never uses it. */
export function dailyRoll(day: string): { level: LevelId; seed: number; mutator: MutatorId } {
  const hashed = fnv1a(day);
  const unit = mulberry32(hashed)();
  const rolled = clampSeed(Math.floor(unit * (SEED_MAX + 1)));
  const seed = rolled === 0 ? 1 : rolled;
  const level: LevelId = mulberry32((seed ^ 0x9e3779b9) >>> 0)() < 0.5 ? "atrium" : "yard";
  return { level, seed, mutator: mutatorFromHash(hashed) };
}

function overrideAllowed(host: MutatorHost): boolean {
  return host.dev === true || (host.hostname ?? "") !== PROD_HOST;
}

/**
 * The mutator a URL should play. A valid `?mutator=` on dev or staging is an
 * override. On prod that param is a challenge mutator only when the link also
 * has a seed and is not a daily. A daily, including a past day, uses the date.
 */
export function runMutator(search: string, host: MutatorHost = {}): { id: MutatorId | null; override: boolean } {
  const params = paramsOf(search);
  const parsed = parseMutatorId(params?.get("mutator"));
  if (parsed && overrideAllowed(host)) return { id: parsed, override: true };
  const day = parseDailyDay(params?.get("daily"));
  if (day) return { id: mutatorForDay(day), override: false };
  if (parsed && parseChallenge(search).seed !== null) return { id: parsed, override: false };
  return { id: null, override: false };
}

/** Title line. An override shows that mutator. Otherwise the line follows today's UTC date. */
export function titleMutatorId(search: string, now: Date, host: MutatorHost = {}): MutatorId {
  const mod = runMutator(search, host);
  if (mod.override && mod.id) return mod.id;
  return dailyRoll(utcDateKey(now)).mutator;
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

export function dailySession(
  search: string,
  now: Date,
  fallbackSeed: number,
  host: MutatorHost = {},
): DailySession {
  const base = resolveRun(search, fallbackSeed);
  const params = paramsOf(search);
  const day = parseDailyDay(params?.get("daily"));
  const mod = runMutator(search, host);
  if (!day) return { run: base, record: false, day: null, mutator: mod.id, persist: !mod.override };
  const today = utcDateKey(now);
  if (day === today) {
    const roll = dailyRoll(today);
    return {
      run: { level: roll.level, seed: roll.seed, beat: base.beat, wave: base.wave },
      record: !mod.override,
      day: today,
      mutator: mod.override ? mod.id : roll.mutator,
      persist: !mod.override,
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
    mutator: mod.override ? mod.id : roll.mutator,
    persist: false,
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

function shownStreak(streak: number): number {
  const n = Math.floor(streak);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The next UTC midnight. That is the following UTC date, including across a year. */
export function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/**
 * Time until the next UTC midnight.
 * `Xh Ym` at an hour or more, `Ym` under an hour, `<1m` under a minute.
 */
export function countdownLabel(now: Date): string {
  const ms = nextUtcMidnight(now).getTime() - now.getTime();
  if (!(ms >= 60_000)) return "<1m";
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 1) return `${rest}m`;
  return `${hours}h ${rest}m`;
}

export function nextDailyLine(now: Date): string {
  return `Next daily in ${countdownLabel(now)}`;
}

/** Streak copy. Null below 2, so a new streak and a missed day stay quiet. */
export function streakAtRiskLine(streak: number, playedToday: boolean): string | null {
  const n = shownStreak(streak);
  if (n < 2) return null;
  if (playedToday) return `Come back tomorrow to keep your ${n}-day streak`;
  return `Streak ${n} · play today to keep it`;
}

/** Delay until the next UTC minute. Exactly on a minute, the next one is a full minute away. */
export function msUntilNextUtcMinute(now: Date): number {
  const ms = now.getTime();
  if (!Number.isFinite(ms)) return 60_000;
  const into = ((ms % 60_000) + 60_000) % 60_000;
  if (into === 0) return 60_000;
  return 60_000 - into;
}

export interface DailyClock {
  stop(): void;
}

/**
 * Paint immediately, then once per UTC minute. The callback is not tied to
 * the frame loop. Stopping cancels the pending minute.
 */
export function startDailyClock(
  paint: (now: Date) => void,
  now: () => Date = () => new Date(),
  schedule: (fn: () => void, delayMs: number) => number = (fn, delayMs) => setTimeout(fn, delayMs) as unknown as number,
  cancel: (id: number) => void = (id) => clearTimeout(id),
): DailyClock {
  let timer = 0;
  let stopped = false;
  const arm = (): void => {
    if (stopped) return;
    const date = now();
    paint(date);
    timer = schedule(() => {
      arm();
    }, msUntilNextUtcMinute(date));
  };
  arm();
  return {
    stop(): void {
      stopped = true;
      cancel(timer);
    },
  };
}

/** A daily link for any day other than this one. An ordinary URL is not one. */
export function isPastDailyLink(search: string, today: string): boolean {
  const day = parseDailyDay(paramsOf(search)?.get("daily"));
  return day !== null && day !== today;
}

/** Title copy. A past-day link keeps the date line and hides both nudges. */
export function dailyChrome(view: DailyView, search: string): DailyChrome {
  if (isPastDailyLink(search, view.day)) {
    return { title: view.title, countdown: null, keep: null };
  }
  if (!view.playedToday) {
    const risk = streakAtRiskLine(view.currentStreak, false);
    if (risk) return { title: risk, countdown: null, keep: null };
    return { title: view.title, countdown: null, keep: null };
  }
  return { title: view.title, countdown: view.countdown, keep: view.keep };
}

/** Recap copy after a recording daily. A past day and a rolled-over clock hide it. */
export function recapHook(recorded: boolean, view: DailyView): { countdown: string | null; keep: string | null } {
  if (!recorded || !view.playedToday) return { countdown: null, keep: null };
  return { countdown: view.countdown, keep: view.keep };
}

/** Write a line only when the text or the hidden flag changed. */
export function paintOptionalLine(
  el: { hidden: boolean | string; textContent: string | null },
  text: string | null,
): boolean {
  const shown = text ?? "";
  const hide = shown === "";
  const hiddenNow = el.hidden === true || el.hidden === "";
  if ((el.textContent ?? "") === shown && hiddenNow === hide) return false;
  if ((el.textContent ?? "") !== shown) el.textContent = shown;
  if (hiddenNow !== hide) el.hidden = hide;
  return true;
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
  const playedToday = stored !== null && stored.day === today;
  return {
    day: today,
    best: stored && stored.day === today ? stored.best : null,
    currentStreak: streak,
    longestStreak: stored?.longestStreak ?? 0,
    title: dailyTitle(now, streak),
    playedToday,
    countdown: playedToday ? nextDailyLine(now) : null,
    keep: playedToday ? streakAtRiskLine(streak, true) : null,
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
    view(at?: Date): DailyView {
      const clock = at ?? now();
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

/**
 * Today's UTC Daily already has a completed run (`>= 1` frag). Missing,
 * unreadable, or corrupt `frag:daily:v1` is unplayed and does not throw.
 */
export function dailyCompletedToday(store: ScoreHost = defaultHost(), at: Date = new Date()): boolean {
  try {
    const storage = storageOf(store);
    if (!storage) return false;
    let raw: string | null;
    try {
      raw = storage.getItem(DAILY_KEY);
    } catch {
      return false;
    }
    if (raw == null || raw === "") return false;
    const parsed = parseStored(raw);
    if (!parsed || parsed.day !== utcDateKey(at)) return false;
    return parsed.best !== null && parsed.best.frags >= 1;
  } catch {
    return false;
  }
}

/** Play Daily sits beside Play again only after a non-daily death while today is still open. */
export function playDailyVisible(input: { endedTodayDaily: boolean; completedToday: boolean }): boolean {
  return input.endedTodayDaily !== true && input.completedToday !== true;
}
