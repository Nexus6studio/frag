// Local long-term contracts. One localStorage key. A load migrates from the
// existing record, daily, and scores keys in memory and does not rewrite those
// keys. The contracts key is written when a counted run ends. A 0-frag run
// writes nothing. Corrupt data is dropped. Challenge links, past-day links,
// and staging mutator overrides still count. A past or future weekly link
// writes nothing.

import { DAILY_KEY, parseDailyDay, utcDateKey } from "./daily.ts";
import type { LevelId } from "./level.ts";
import { medalFor, type MedalRank } from "./medals.ts";
import type { MutatorId } from "./mutator.ts";
import { RECORD_KEY, parseRecord } from "./record.ts";
import { SCORES_KEY, countsAsRun, parseBests, scoreFromRecap, type RunScore, type ScoreHost, type ScoreStorage } from "./scores.ts";
import { weeklyMedalFor } from "./weekly.ts";
import type { RunTally } from "./run-tally.ts";

export const CONTRACTS_KEY = "frag:contracts:v1";

const PROD_HOST = "frag.n6s.ai";

/**
 * Contracts UI stays off on prod until PO accepts it. Tracking still runs
 * everywhere. Turning prod on later is a one-line change in this function.
 */
export function contractsUiEnabled(
  host: { hostname?: string; search?: string } = {
    hostname: globalThis.location?.hostname ?? "",
    search: globalThis.location?.search ?? "",
  },
): boolean {
  const hostname = host.hostname ?? "";
  if (hostname === PROD_HOST) return false;
  const params = new URLSearchParams((host.search ?? "").replace(/^\?/, ""));
  if (params.get("contracts") === "1") return true;
  if (hostname === "localhost" || hostname === "127.0.0.1") return true;
  return hostname.endsWith(".azurestaticapps.net");
}

/**
 * Weekly Gauntlet UI is on this build. The two weekly contracts are shown,
 * so the shown total is 24.
 */
export const WEEKLY_CONTRACTS_ON_BUILD = true;

export type ContractId =
  | "atrium-bronze"
  | "atrium-gold"
  | "yard-bronze"
  | "yard-gold"
  | "silver-both"
  | "gold-both"
  | "gold-low-grav"
  | "gold-glass"
  | "gold-rushers"
  | "gold-overcharge"
  | "gold-blackout"
  | "first-daily"
  | "streak-3"
  | "streak-7"
  | "weekly-finish"
  | "weekly-gold"
  | "carbine-100"
  | "scatter-100"
  | "burst-25"
  | "knockback-50"
  | "wisp-100"
  | "hound-50"
  | "rusher-50"
  | "wave-10";

export interface ContractDef {
  id: ContractId;
  name: string;
  weekly: boolean;
  counter: keyof StoredCounts | null;
  target: number | null;
}

export interface StoredCounts {
  carbine: number;
  scatter: number;
  burst: number;
  knockbacks: number;
  wisp: number;
  hound: number;
  rusher: number;
  atriumStandard: number;
  yardStandard: number;
  atriumGold: number;
  yardGold: number;
}

export interface StoredContracts {
  done: Partial<Record<ContractId, string>>;
  counts: StoredCounts;
}

export interface ContractRun {
  day: string;
  level: LevelId;
  run: RunScore;
  mutator: MutatorId | null;
  standardFreePlay: boolean;
  daily: boolean;
  streak: number;
  weeklyFinished: boolean;
  /** Only the current ISO week writes weekly contracts. */
  weeklyRecord?: boolean;
  weeklyTotal: number;
  weeklyRounds: readonly { level: LevelId; frags: number; mutator: MutatorId | null }[];
  wave: number;
  tally: RunTally;
}

export interface ContractApplyResult {
  state: StoredContracts;
  newly: ContractId[];
}

export const CONTRACTS: readonly ContractDef[] = [
  { id: "atrium-bronze", name: "Atrium Bronze", weekly: false, counter: null, target: null },
  { id: "atrium-gold", name: "Atrium Gold", weekly: false, counter: null, target: null },
  { id: "yard-bronze", name: "Coolant Yard Bronze", weekly: false, counter: null, target: null },
  { id: "yard-gold", name: "Coolant Yard Gold", weekly: false, counter: null, target: null },
  { id: "silver-both", name: "Silver on both levels", weekly: false, counter: null, target: null },
  { id: "gold-both", name: "Gold on both levels", weekly: false, counter: null, target: null },
  { id: "gold-low-grav", name: "Gold with Low Grav", weekly: false, counter: null, target: null },
  { id: "gold-glass", name: "Gold with Glass Cannon", weekly: false, counter: null, target: null },
  { id: "gold-rushers", name: "Gold with Rusher Rush", weekly: false, counter: null, target: null },
  { id: "gold-overcharge", name: "Gold with Overcharge", weekly: false, counter: null, target: null },
  { id: "gold-blackout", name: "Gold with Blackout", weekly: false, counter: null, target: null },
  { id: "first-daily", name: "First Daily", weekly: false, counter: null, target: null },
  { id: "streak-3", name: "3-day streak", weekly: false, counter: null, target: 3 },
  { id: "streak-7", name: "7-day streak", weekly: false, counter: null, target: 7 },
  { id: "weekly-finish", name: "Finish a Weekly Gauntlet", weekly: true, counter: null, target: null },
  { id: "weekly-gold", name: "Weekly Gold", weekly: true, counter: null, target: null },
  { id: "carbine-100", name: "100 carbine frags", weekly: false, counter: "carbine", target: 100 },
  { id: "scatter-100", name: "100 scattergun frags", weekly: false, counter: "scatter", target: 100 },
  { id: "burst-25", name: "25 charged burst frags", weekly: false, counter: "burst", target: 25 },
  { id: "knockback-50", name: "50 scattergun knockbacks", weekly: false, counter: "knockbacks", target: 50 },
  { id: "wisp-100", name: "100 WISP-4 drones", weekly: false, counter: "wisp", target: 100 },
  { id: "hound-50", name: "50 UNIT-7 Hounds", weekly: false, counter: "hound", target: 50 },
  { id: "rusher-50", name: "50 Cyber-Ganger Rushers", weekly: false, counter: "rusher", target: 50 },
  { id: "wave-10", name: "Reach wave 10", weekly: false, counter: null, target: 10 },
];

const IDS = new Set<string>(CONTRACTS.map((row) => row.id));

const MUTATOR_GOLD: Record<MutatorId, ContractId> = {
  "low-grav": "gold-low-grav",
  glass: "gold-glass",
  rushers: "gold-rushers",
  overcharge: "gold-overcharge",
  blackout: "gold-blackout",
};

const COUNT_KEYS: (keyof StoredCounts)[] = [
  "carbine",
  "scatter",
  "burst",
  "knockbacks",
  "wisp",
  "hound",
  "rusher",
  "atriumStandard",
  "yardStandard",
  "atriumGold",
  "yardGold",
];

const RANK: Record<MedalRank, number> = { bronze: 1, silver: 2, gold: 3 };

export function emptyCounts(): StoredCounts {
  return {
    carbine: 0,
    scatter: 0,
    burst: 0,
    knockbacks: 0,
    wisp: 0,
    hound: 0,
    rusher: 0,
    atriumStandard: 0,
    yardStandard: 0,
    atriumGold: 0,
    yardGold: 0,
  };
}

export function emptyContracts(): StoredContracts {
  return { done: {}, counts: emptyCounts() };
}

export function listedContracts(weeklyOnBuild = WEEKLY_CONTRACTS_ON_BUILD): ContractDef[] {
  return CONTRACTS.filter((row) => weeklyOnBuild || !row.weekly);
}

export const CONTRACT_GROUPS: readonly { name: string; ids: readonly ContractId[] }[] = [
  { name: "Levels", ids: ["atrium-bronze", "atrium-gold", "yard-bronze", "yard-gold", "silver-both", "gold-both"] },
  { name: "Mutators", ids: ["gold-low-grav", "gold-glass", "gold-rushers", "gold-overcharge", "gold-blackout"] },
  { name: "Daily", ids: ["first-daily", "streak-3", "streak-7"] },
  { name: "Weekly", ids: ["weekly-finish", "weekly-gold"] },
  { name: "Weapons", ids: ["carbine-100", "scatter-100", "burst-25", "knockback-50"] },
  { name: "Enemies", ids: ["wisp-100", "hound-50", "rusher-50"] },
  { name: "Runs", ids: ["wave-10"] },
];

/** Done rows show the date. Open counter rows show `38 / 100`. */
export function contractRowText(state: StoredContracts, id: ContractId): string {
  const name = contractName(id);
  const done = state.done[id];
  if (done) return `${name} · ${done}`;
  const row = CONTRACTS.find((item) => item.id === id);
  if (row?.counter && row.target !== null) {
    const progress = contractProgress(state, id);
    return `${name} · ${progress.current} / ${progress.target}`;
  }
  return name;
}

export function contractPanelGroups(
  state: StoredContracts,
  weeklyOnBuild = WEEKLY_CONTRACTS_ON_BUILD,
): { name: string; rows: { id: ContractId; text: string }[] }[] {
  const listed = new Set(listedContracts(weeklyOnBuild).map((row) => row.id));
  const groups: { name: string; rows: { id: ContractId; text: string }[] }[] = [];
  for (const group of CONTRACT_GROUPS) {
    const rows = group.ids.filter((id) => listed.has(id)).map((id) => ({ id, text: contractRowText(state, id) }));
    if (rows.length > 0) groups.push({ name: group.name, rows });
  }
  return groups;
}

let lastNewly: ContractId[] = [];

export function rememberContractResult(newly: readonly ContractId[]): void {
  lastNewly = newly.slice();
}

export function lastContractCompleteLines(): string[] {
  return contractCompleteLines(lastNewly);
}

export function contractName(id: ContractId): string {
  for (const row of CONTRACTS) if (row.id === id) return row.name;
  return id;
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

function whole(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function clone(state: StoredContracts): StoredContracts {
  return { done: { ...state.done }, counts: { ...state.counts } };
}

export function parseContracts(raw: string): StoredContracts | null {
  try {
    const value = JSON.parse(raw) as { done?: unknown; counts?: unknown } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.done === null || typeof value.done !== "object" || Array.isArray(value.done)) return null;
    if (value.counts === null || typeof value.counts !== "object" || Array.isArray(value.counts)) return null;
    const done: Partial<Record<ContractId, string>> = {};
    for (const [id, day] of Object.entries(value.done as Record<string, unknown>)) {
      if (!IDS.has(id)) return null;
      const parsed = typeof day === "string" ? parseDailyDay(day) : null;
      if (!parsed) return null;
      done[id as ContractId] = parsed;
    }
    const counts = emptyCounts();
    const row = value.counts as Record<string, unknown>;
    for (const key of COUNT_KEYS) {
      if (!(key in row)) continue;
      const n = whole(row[key]);
      if (n === null) return null;
      counts[key] = n;
    }
    for (const key of Object.keys(row)) {
      if (!COUNT_KEYS.includes(key as keyof StoredCounts)) return null;
    }
    return { done, counts };
  } catch {
    return null;
  }
}

function readRaw(store: ScoreHost, key: string): string | null {
  const storage = storageOf(store);
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeContracts(store: ScoreHost, state: StoredContracts): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.setItem(CONTRACTS_KEY, JSON.stringify({ done: state.done, counts: state.counts }));
  } catch {
    // The book keeps the in-memory record. Storage is optional.
  }
}

function dropCorrupt(store: ScoreHost): void {
  const storage = storageOf(store);
  if (!storage) return;
  try {
    storage.removeItem(CONTRACTS_KEY);
  } catch {
    // The book keeps an empty record in memory.
  }
}

function rankOf(rank: MedalRank | null): number {
  return rank ? RANK[rank] : 0;
}

function mark(state: StoredContracts, id: ContractId, day: string, newly: ContractId[]): void {
  if (state.done[id]) return;
  state.done[id] = day;
  newly.push(id);
}

function applyMedalContracts(
  state: StoredContracts,
  input: { level: LevelId; frags: number; mutator: MutatorId | null; standardFreePlay: boolean },
  day: string,
  newly: ContractId[],
): void {
  const rank = medalFor(input.level, input.frags);
  if (!rank) return;
  if (input.level === "yard") {
    if (rankOf(rank) >= RANK.bronze) mark(state, "yard-bronze", day, newly);
    if (rank === "gold") {
      mark(state, "yard-gold", day, newly);
      state.counts.yardGold = 1;
    }
    if (input.standardFreePlay && rankOf(rank) >= RANK.silver) state.counts.yardStandard = 1;
  } else {
    if (rankOf(rank) >= RANK.bronze) mark(state, "atrium-bronze", day, newly);
    if (rank === "gold") {
      mark(state, "atrium-gold", day, newly);
      state.counts.atriumGold = 1;
    }
    if (input.standardFreePlay && rankOf(rank) >= RANK.silver) state.counts.atriumStandard = 1;
  }
  if (rank === "gold" && input.mutator) mark(state, MUTATOR_GOLD[input.mutator], day, newly);
  if (state.counts.atriumStandard >= 1 && state.counts.yardStandard >= 1) mark(state, "silver-both", day, newly);
  if (state.counts.atriumGold >= 1 && state.counts.yardGold >= 1) mark(state, "gold-both", day, newly);
}

function applyCountContracts(state: StoredContracts, day: string, newly: ContractId[]): void {
  for (const row of CONTRACTS) {
    if (!row.counter || row.target === null) continue;
    if (state.counts[row.counter] >= row.target) mark(state, row.id, day, newly);
  }
}

function readLongestStreak(store: ScoreHost): number {
  const raw = readRaw(store, DAILY_KEY);
  if (raw == null || raw === "") return 0;
  try {
    const value = JSON.parse(raw) as { longestStreak?: unknown } | null;
    const n = value && typeof value === "object" && !Array.isArray(value) ? whole(value.longestStreak) : null;
    return n ?? 0;
  } catch {
    return 0;
  }
}

/** Mark contracts that existing keys already prove. Lifetime counters stay 0. */
export function migrateContracts(store: ScoreHost = defaultHost(), day = utcDateKey(new Date())): StoredContracts {
  const state = emptyContracts();
  const newly: ContractId[] = [];
  const recordRaw = readRaw(store, RECORD_KEY);
  const record = recordRaw ? parseRecord(recordRaw) : null;
  if (record) {
    if (rankOf(record.medals.atrium) >= RANK.bronze) mark(state, "atrium-bronze", day, newly);
    if (record.medals.atrium === "gold") {
      mark(state, "atrium-gold", day, newly);
      state.counts.atriumGold = 1;
    }
    if (rankOf(record.medals.yard) >= RANK.bronze) mark(state, "yard-bronze", day, newly);
    if (record.medals.yard === "gold") {
      mark(state, "yard-gold", day, newly);
      state.counts.yardGold = 1;
    }
    if (state.counts.atriumGold >= 1 && state.counts.yardGold >= 1) mark(state, "gold-both", day, newly);
    if (record.wave >= 10) mark(state, "wave-10", day, newly);
  }
  const scoresRaw = readRaw(store, SCORES_KEY);
  const scores = scoresRaw ? parseBests(scoresRaw) : null;
  if (scores && scores.wave >= 10) mark(state, "wave-10", day, newly);
  const streak = readLongestStreak(store);
  if (streak >= 1) mark(state, "first-daily", day, newly);
  if (streak >= 3) mark(state, "streak-3", day, newly);
  if (streak >= 7) mark(state, "streak-7", day, newly);
  return state;
}

function loadState(store: ScoreHost): StoredContracts {
  const raw = readRaw(store, CONTRACTS_KEY);
  if (raw == null || raw === "") return migrateContracts(store);
  const parsed = parseContracts(raw);
  if (parsed) return parsed;
  dropCorrupt(store);
  return migrateContracts(store);
}

export function loadContracts(store: ScoreHost = defaultHost()): StoredContracts {
  return clone(loadState(store));
}

export function applyContractRun(
  store: ScoreHost,
  input: ContractRun,
): ContractApplyResult {
  const memory = loadState(store);
  const clean = scoreFromRecap({ wave: input.run.wave, frags: input.run.frags, timeAlive: input.run.time });
  const weeklyFrags = Math.max(0, Math.floor(input.weeklyTotal) || 0);
  if (input.weeklyFinished && input.weeklyRecord === false) {
    return { state: clone(memory), newly: [] };
  }
  const counted = input.weeklyFinished ? weeklyFrags >= 1 : countsAsRun(clean);
  if (!counted) return { state: clone(memory), newly: [] };

  const day = parseDailyDay(input.day) ?? utcDateKey(new Date());
  const newly: ContractId[] = [];
  const next = clone(memory);

  if (input.weeklyFinished) {
    for (const round of input.weeklyRounds) {
      applyMedalContracts(
        next,
        { level: round.level, frags: round.frags, mutator: round.mutator, standardFreePlay: false },
        day,
        newly,
      );
    }
    mark(next, "weekly-finish", day, newly);
    if (weeklyMedalFor(weeklyFrags) === "gold") mark(next, "weekly-gold", day, newly);
  } else {
    applyMedalContracts(
      next,
      {
        level: input.level,
        frags: clean.frags,
        mutator: input.mutator,
        standardFreePlay: input.standardFreePlay,
      },
      day,
      newly,
    );
  }

  if (input.daily) mark(next, "first-daily", day, newly);
  if (input.streak >= 3) mark(next, "streak-3", day, newly);
  if (input.streak >= 7) mark(next, "streak-7", day, newly);

  const wave = Math.max(clean.wave, Math.floor(input.wave) || 0);
  if (wave >= 10) mark(next, "wave-10", day, newly);

  next.counts.carbine += Math.max(0, Math.floor(input.tally.carbine) || 0);
  next.counts.scatter += Math.max(0, Math.floor(input.tally.scatter) || 0);
  next.counts.burst += Math.max(0, Math.floor(input.tally.burst) || 0);
  next.counts.knockbacks += Math.max(0, Math.floor(input.tally.knockbacks) || 0);
  next.counts.wisp += Math.max(0, Math.floor(input.tally.wisp) || 0);
  next.counts.hound += Math.max(0, Math.floor(input.tally.hound) || 0);
  next.counts.rusher += Math.max(0, Math.floor(input.tally.rusher) || 0);
  applyCountContracts(next, day, newly);

  writeContracts(store, next);
  return { state: clone(next), newly };
}

export function contractProgress(
  state: StoredContracts,
  id: ContractId,
): { done: string | null; current: number; target: number | null } {
  const row = CONTRACTS.find((item) => item.id === id);
  const done = state.done[id] ?? null;
  if (!row) return { done, current: 0, target: null };
  if (row.counter && row.target !== null) {
    return { done, current: Math.min(state.counts[row.counter], row.target), target: row.target };
  }
  return { done, current: done ? 1 : 0, target: row.target };
}

export function contractsSummary(
  state: StoredContracts,
  weeklyOnBuild = WEEKLY_CONTRACTS_ON_BUILD,
): { done: number; total: number; line: string } {
  const listed = listedContracts(weeklyOnBuild);
  let done = 0;
  for (const row of listed) if (state.done[row.id]) done += 1;
  return { done, total: listed.length, line: `Contracts ${done} of ${listed.length}` };
}

/** Recap copy for newly completed contracts. PR B paints these lines. */
export function contractCompleteLines(newly: readonly ContractId[]): string[] {
  if (newly.length === 0) return [];
  const names = newly.map((id) => contractName(id));
  if (names.length === 1) return [`Contract complete: ${names[0]}`];
  if (names.length === 2) return [`Contract complete: ${names[0]}`, `Contract complete: ${names[1]}`];
  return [
    `Contract complete: ${names[0]}`,
    `Contract complete: ${names[1]}`,
    `and ${names.length - 2} more`,
  ];
}

export interface ContractBook {
  read(): StoredContracts;
  record(input: ContractRun): ContractApplyResult;
}

export function createContractBook(store: ScoreHost = defaultHost()): ContractBook {
  let memory = loadState(store);
  return {
    read(): StoredContracts {
      return clone(memory);
    },
    record(input: ContractRun): ContractApplyResult {
      const result = applyContractRun(store, input);
      memory = result.state;
      return { state: clone(result.state), newly: result.newly.slice() };
    },
  };
}
