// Personal bests. One localStorage key, written on death and never before it.
// A load does not write. A tie is not a new best. A throwing or missing
// localStorage keeps the bests in memory for this page and does not log.

import { formatClock, reachedWave } from "./waves.ts";

export const SCORES_KEY = "frag:scores:v1";

export const COPY_LABEL = "Copy score";
export const COPY_LINK_LABEL = "Copy link";
export const COPIED_LABEL = "Copied";
export const UNRECORDED_LINE = "No frags — no best recorded";

export interface PersonalBests {
  wave: number;
  frags: number;
  time: number;
}

export interface RunScore {
  wave: number;
  frags: number;
  time: number;
}

export interface NewBestFlags {
  wave: boolean;
  frags: boolean;
  time: boolean;
}

export const NO_NEW_BESTS: NewBestFlags = { wave: false, frags: false, time: false };

export interface ScoreStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ScoreHost {
  readonly localStorage: ScoreStorage;
}

export interface ScoreBook {
  bests(): PersonalBests | null;
  record(run: RunScore): { bests: PersonalBests | null; fresh: NewBestFlags };
}

export interface ClipboardWriter {
  writeText(text: string): Promise<void> | void;
}

interface ScoreSource {
  wave: number;
  frags: number;
  timeAlive: number;
}

function storageOf(store: ScoreHost): ScoreStorage | null {
  try {
    return store.localStorage;
  } catch {
    return null;
  }
}

function whole(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

function duration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

export function parseBests(raw: string): PersonalBests | null {
  try {
    const value = JSON.parse(raw) as { wave?: unknown; frags?: unknown; time?: unknown } | null;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    const wave = whole(value.wave);
    const frags = whole(value.frags);
    const time = duration(value.time);
    if (wave === null || frags === null || time === null) return null;
    return { wave, frags, time };
  } catch {
    return null;
  }
}

export function scoreFromRecap(recap: ScoreSource): RunScore {
  const frags = Math.floor(recap.frags);
  const time = recap.timeAlive;
  return {
    wave: reachedWave(recap.wave),
    frags: Number.isFinite(frags) && frags >= 0 ? frags : 0,
    time: Number.isFinite(time) && time >= 0 ? time : 0,
  };
}

/** Shown for a best that has never been stored. */
export const BEST_PLACEHOLDER = "—";

export function formatBestReadout(bests: PersonalBests | null): {
  wave: string;
  frags: string;
  time: string;
} {
  if (!bests) {
    return { wave: BEST_PLACEHOLDER, frags: BEST_PLACEHOLDER, time: BEST_PLACEHOLDER };
  }
  return {
    wave: String(bests.wave),
    frags: String(bests.frags),
    time: formatClock(bests.time),
  };
}

/** Read the stored bests. Does not write, including when the record is missing. */
export function loadBests(store: ScoreHost = window): PersonalBests | null {
  return readBests(store);
}

/** 0 and every count but one are plural. The recap, the run card, and the copy line share this. */
export function formatFrags(count: number): string {
  const n = Math.floor(count);
  const shown = Number.isFinite(n) && n >= 0 ? n : 0;
  return `${shown} ${shown === 1 ? "frag" : "frags"}`;
}

export function scoreLine(run: RunScore, medal?: string | null): string {
  const base = `FRAG — Wave ${reachedWave(run.wave)} | ${formatFrags(run.frags)} | ${formatClock(run.time)}`;
  return medal ? `${base} | ${medal}` : base;
}

function readBests(store: ScoreHost): PersonalBests | null {
  try {
    const storage = storageOf(store);
    if (!storage) return null;
    const raw = storage.getItem(SCORES_KEY);
    if (raw == null || raw === "") return null;
    return parseBests(raw);
  } catch {
    return null;
  }
}

function writeBests(store: ScoreHost, bests: PersonalBests): void {
  try {
    const storage = storageOf(store);
    if (!storage) return;
    storage.setItem(
      SCORES_KEY,
      JSON.stringify({ wave: bests.wave, frags: bests.frags, time: bests.time }),
    );
  } catch {
    // The book keeps the in-memory bests. Storage is optional.
  }
}

function cleanRun(run: RunScore): RunScore {
  return scoreFromRecap({ wave: run.wave, frags: run.frags, timeAlive: run.time });
}

/** At least one frag. There is no time floor. A later daily board uses this same gate. */
export function countsAsRun(run: RunScore): boolean {
  return cleanRun(run).frags >= 1;
}

export function unrecordedLine(run: RunScore): string | null {
  return countsAsRun(run) ? null : UNRECORDED_LINE;
}

export function copyLabel(run: RunScore): string {
  return countsAsRun(run) ? COPY_LABEL : COPY_LINK_LABEL;
}

export function createScoreBook(store: ScoreHost = window): ScoreBook {
  let memory = readBests(store);
  return {
    bests(): PersonalBests | null {
      return memory ? { ...memory } : null;
    },
    record(run: RunScore): { bests: PersonalBests | null; fresh: NewBestFlags } {
      const next = cleanRun(run);
      if (!countsAsRun(next)) {
        return { bests: memory ? { ...memory } : null, fresh: { ...NO_NEW_BESTS } };
      }
      const previous = memory;
      const fresh: NewBestFlags = {
        wave: previous === null || next.wave > previous.wave,
        frags: previous === null || next.frags > previous.frags,
        time: previous === null || next.time > previous.time,
      };
      memory = {
        wave: previous === null ? next.wave : Math.max(previous.wave, next.wave),
        frags: previous === null ? next.frags : Math.max(previous.frags, next.frags),
        time: previous === null ? next.time : Math.max(previous.time, next.time),
      };
      writeBests(store, memory);
      return { bests: { ...memory }, fresh };
    },
  };
}

export function readClipboard(host: {
  readonly clipboard?: { writeText?: unknown } | null;
}): ClipboardWriter | null {
  try {
    const clipboard = host.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") return null;
    return clipboard as ClipboardWriter;
  } catch {
    return null;
  }
}

export async function writeScoreLine(
  line: string,
  clipboard: ClipboardWriter | null | undefined,
): Promise<"copied" | "fallback"> {
  if (!clipboard || typeof clipboard.writeText !== "function") return "fallback";
  try {
    await clipboard.writeText(line);
    return "copied";
  } catch {
    return "fallback";
  }
}

export interface CopyFeedback {
  button: { textContent: string | null };
  line: { hidden: boolean | string; value: string };
}

/** Clipboard success reads Copied. A miss puts the line in the field. No throw. */
export function applyCopyFeedback(
  ui: CopyFeedback,
  result: "copied" | "fallback",
  line: string,
  idle: string = COPY_LABEL,
): void {
  if (result === "copied") {
    ui.line.hidden = true;
    ui.line.value = "";
    ui.button.textContent = COPIED_LABEL;
    return;
  }
  ui.button.textContent = idle;
  ui.line.hidden = false;
  ui.line.value = line;
}
