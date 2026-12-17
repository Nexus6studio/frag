// Service record. One localStorage key, written when a persisted run ends
// with at least one frag, and never before it. A past-day link and a mutator
// override do not call record. Longest streak stays in frag:daily:v1. A load
// of a missing record does not write. A corrupt record is dropped.

import { DAILY_KEY, parseDailyDay } from "./daily.ts";
import type { LevelId } from "./level.ts";
import { higherMedal, medalFor, medalTitle, type MedalRank } from "./medals.ts";
import {
  BEST_PLACEHOLDER,
  countsAsRun,
  loadBests,
  scoreFromRecap,
  type RunScore,
  type ScoreHost,
  type ScoreStorage,
} from "./scores.ts";

export const RECORD_KEY = "frag:record:v1";

export interface StoredMedals {
  atrium: MedalRank | null;
  yard: MedalRank | null;
}

export interface StoredRecord {
  medals: StoredMedals;
  wave: number;
  days: string[];
}

export interface ServiceLines {
  atrium: string;
  yard: string;
  wave: string;
  streak: string;
  days: string;
}

export interface RecordBook {
  read(): StoredRecord | null;
  record(input: { level: LevelId; run: RunScore; day: string }): StoredRecord | null;
}

function storageOf(store: ScoreHost): ScoreStorage | null {
  try {
    return store.localStorage;
  } catch {
    return null;
  }
}

function defaultHost(): ScoreHost {
  return globalThis as unknown as ScoreHost;
}

function isRank(value: unknown): value is MedalRank {
  return value === "bronze" || value === "silver" || value === "gold";
}

function parseMedals(value: unknown): StoredMedals | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as { atrium?: unknown; yard?: unknown };
  const atrium = row.atrium === null ? null : isRank(row.atrium) ? row.atrium : undefined;
  const yard = row.yard === null ? null : isRank(row.yard) ? row.yard : undefined;
  if (atrium === undefined || yard === undefined) return null;
  return { atrium, yard };
}

export function parseRecord(raw: string): StoredRecord | null {
  try {
    const value = JSON.parse(raw) as { medals?: unknown; wave?: unknown; days?: unknown } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const medals = parseMedals(value.medals);
    if (!medals || typeof value.wave !== "number" || !Number.isInteger(value.wave) || value.wave < 0) return null;
    if (!Array.isArray(value.days)) return null;
    const days: string[] = [];
    for (const day of value.days) {
      const parsed = typeof day === "string" ? parseDailyDay(day) : null;
      if (!parsed || days.includes(parsed)) return null;
      days.push(parsed);
    }
    return { medals, wave: value.wave, days };
  } catch {
    return null;
  }
}

function clone(record: StoredRecord): StoredRecord {
  return {
    medals: { atrium: record.medals.atrium, yard: record.medals.yard },
    wave: record.wave,
    days: record.days.slice(),
  };
}

function readRaw(store: ScoreHost): StoredRecord | null {
  const storage = storageOf(store);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(RECORD_KEY);
  } catch {
    return null;
  }
  if (raw == null || raw === "") return null;
  const parsed = parseRecord(raw);
  if (parsed) return parsed;
  try {
    storage.removeItem(RECORD_KEY);
  } catch {
    // The book keeps an empty record in memory.
  }
  return null;
}

function writeRecord(store: ScoreHost, record: StoredRecord): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.setItem(
      RECORD_KEY,
      JSON.stringify({
        medals: { atrium: record.medals.atrium, yard: record.medals.yard },
        wave: record.wave,
        days: record.days,
      }),
    );
  } catch {
    // The book keeps the in-memory record. Storage is optional.
  }
}

/** Read the daily streak. Does not write, including when the record is bad. */
function readLongestStreak(store: ScoreHost): number | null {
  const storage = storageOf(store);
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(DAILY_KEY);
  } catch {
    return null;
  }
  if (raw == null || raw === "") return null;
  try {
    const value = JSON.parse(raw) as { longestStreak?: unknown } | null;
    const n = value && typeof value === "object" && !Array.isArray(value) ? value.longestStreak : null;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return null;
    return n;
  } catch {
    return null;
  }
}

function levelLine(level: LevelId, rank: MedalRank | null): string {
  const name = level === "yard" ? "Coolant Yard" : "Atrium";
  return `${name}: ${rank ? medalTitle(rank) : BEST_PLACEHOLDER}`;
}

/**
 * Panel copy. A missing record borrows best wave from frag:scores:v1 and
 * leaves medals and days empty. Longest streak always comes from frag:daily:v1.
 */
export function serviceLines(store: ScoreHost = defaultHost()): ServiceLines {
  const record = readRaw(store);
  const scores = loadBests(store);
  const streak = readLongestStreak(store);
  const wave = record ? record.wave : (scores?.wave ?? 0);
  const days = record ? record.days.length : 0;
  return {
    atrium: levelLine("atrium", record?.medals.atrium ?? null),
    yard: levelLine("yard", record?.medals.yard ?? null),
    wave: wave > 0 ? `Best wave: ${wave}` : `Best wave: ${BEST_PLACEHOLDER}`,
    streak: streak ? `Longest streak: ${streak}` : `Longest streak: ${BEST_PLACEHOLDER}`,
    days: days > 0 ? `Days played: ${days}` : `Days played: ${BEST_PLACEHOLDER}`,
  };
}

export function createRecordBook(store: ScoreHost = defaultHost()): RecordBook {
  let memory = readRaw(store);
  return {
    read(): StoredRecord | null {
      return memory ? clone(memory) : null;
    },
    record(input): StoredRecord | null {
      const clean = scoreFromRecap({ wave: input.run.wave, frags: input.run.frags, timeAlive: input.run.time });
      if (!countsAsRun(clean)) return memory ? clone(memory) : null;
      const scores = loadBests(store);
      const previous = memory;
      const medals: StoredMedals = {
        atrium: previous?.medals.atrium ?? null,
        yard: previous?.medals.yard ?? null,
      };
      const earned = medalFor(input.level, clean.frags);
      if (input.level === "yard") medals.yard = higherMedal(medals.yard, earned);
      else medals.atrium = higherMedal(medals.atrium, earned);
      const days = previous ? previous.days.slice() : [];
      const day = parseDailyDay(input.day);
      if (day && !days.includes(day)) days.push(day);
      days.sort();
      memory = {
        medals,
        wave: Math.max(previous?.wave ?? 0, scores?.wave ?? 0, clean.wave),
        days,
      };
      writeRecord(store, memory);
      return clone(memory);
    },
  };
}

/**
 * Show the medal for this run. Write the record only when the run counts and
 * the session is allowed to persist. A past day and a mutator override pass
 * persist false, so they still return a medal and write nothing.
 */
export function awardMedal(
  book: RecordBook,
  input: { persist: boolean; level: LevelId; run: RunScore; day: string },
): MedalRank | null {
  const clean = scoreFromRecap({ wave: input.run.wave, frags: input.run.frags, timeAlive: input.run.time });
  const rank = countsAsRun(clean) ? medalFor(input.level, clean.frags) : null;
  if (input.persist && countsAsRun(clean)) book.record({ level: input.level, run: clean, day: input.day });
  return rank;
}
