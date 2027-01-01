// Shareable 1200×630 run card. Drawn on a 2D canvas in the page. No network,
// no web font, and no extra dependency. Save card is offered only when the
// run counts (at least one frag).

import { levelName } from "./challenge.ts";
import type { LevelId } from "./level.ts";
import { MEDAL_COLOR, medalStamp, type MedalRank } from "./medals.ts";
import { contractsSummary, contractsUiEnabled, loadContracts } from "./contracts.ts";
import { countsAsRun, formatFrags, type RunScore } from "./scores.ts";
import { formatClock } from "./waves.ts";

export const RUN_CARD_WIDTH = 1200;
export const RUN_CARD_HEIGHT = 630;
export const SAVE_CARD_LABEL = "Save card";
export const SAVED_LABEL = "Saved";

const VOID = "#0A0B10";
const PANEL = "#14151C";
const CYAN = "#00E5FF";
const MAGENTA = "#FF2E9F";
const INK = "#F4F6FB";
const MUTED = "#D5D8E2";
const FONT = "ui-sans-serif, system-ui, sans-serif";

export interface RunCardInput {
  level: LevelId;
  wave: number;
  frags: number;
  time: number;
  medal?: MedalRank | null;
  daily?: string | null;
  mutatorName?: string | null;
  streak?: number;
  challengeBeaten?: boolean;
  weekly?: { week: string; rounds: readonly number[]; total: number } | null;
  contracts?: boolean;
}

export interface RunCardFields {
  wordmark: "FRAG";
  studio: "Nexus6Studio";
  level: string;
  wave: string;
  frags: string;
  clock: string;
  medal: string | null;
  medalColor: string | null;
  daily: string | null;
  mutator: string | null;
  streak: string | null;
  challenge: "Challenge beaten" | null;
  weekly: string | null;
  weeklyRounds: string | null;
  contracts: string | null;
  footer: "frag.n6s.ai";
}

export interface RunCardCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): RunCardContext | null;
}

export interface RunCardContext {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  letterSpacing?: string;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
}

export interface DownloadCanvas {
  toBlob?: ((callback: (blob: Blob | null) => void, type?: string) => void) | undefined;
}

export interface DownloadHost {
  createObjectURL?(blob: Blob): string;
  revokeObjectURL?(url: string): void;
  clickDownload?(href: string, filename: string): void;
  /** Milliseconds to keep the object URL alive after the click. Default 2000. */
  revokeDelayMs?: number;
}

function whole(value: number, fallback: number): number {
  const n = Math.floor(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function datedDay(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return day;
}

export function runCardFilename(level: LevelId, wave: number, frags: number): string {
  const id = level === "yard" ? "yard" : "atrium";
  return `frag-run-${id}-w${Math.max(1, whole(wave, 1))}-${whole(frags, 0)}f.png`;
}

export function saveCardVisible(run: RunScore): boolean {
  return countsAsRun(run);
}

export function formatRunCard(input: RunCardInput): RunCardFields {
  const frags = whole(input.frags, 0);
  const wave = Math.max(1, whole(input.wave, 1));
  const rank = input.medal ?? null;
  const day = datedDay(input.daily);
  const mutator = input.mutatorName?.trim() ? input.mutatorName.trim() : null;
  const streakN = whole(input.streak ?? 0, 0);
  return {
    wordmark: "FRAG",
    studio: "Nexus6Studio",
    level: levelName(input.level === "yard" ? "yard" : "atrium"),
    wave: `WAVE ${wave}`,
    frags: formatFrags(frags),
    clock: formatClock(input.time),
    medal: rank ? medalStamp(rank) : null,
    medalColor: rank ? MEDAL_COLOR[rank] : null,
    daily: day && mutator ? `Daily · ${day} · ${mutator}` : day ? `Daily · ${day}` : null,
    mutator: !day && mutator ? mutator : null,
    streak: day && streakN >= 1 ? `Streak ${streakN}` : null,
    challenge: input.challengeBeaten ? "Challenge beaten" : null,
    weekly: input.weekly ? `Weekly ${input.weekly.week}` : null,
    weeklyRounds: input.weekly
      ? `Round 1 · ${formatFrags(input.weekly.rounds[0] ?? 0)} · Round 2 · ${formatFrags(input.weekly.rounds[1] ?? 0)} · Round 3 · ${formatFrags(input.weekly.rounds[2] ?? 0)}`
      : null,
    contracts: input.contracts && contractsUiEnabled() ? contractsSummary(loadContracts()).line : null,
    footer: "frag.n6s.ai",
  };
}

const CARD_INNER_LEFT = 48;
const CARD_INNER_RIGHT = 1152;
const CARD_INNER_WIDTH = CARD_INNER_RIGHT - CARD_INNER_LEFT;

function fillWeeklyRounds(ctx: RunCardContext, text: string, cx: number, y: number): void {
  let size = 36;
  setType(ctx, size, 700, "0.1em", INK);
  while (size > 16 && ctx.measureText(text).width > CARD_INNER_WIDTH) {
    size -= 1;
    setType(ctx, size, 700, "0.1em", INK);
  }
  if (ctx.measureText(text).width <= CARD_INNER_WIDTH) {
    ctx.fillText(text, cx, y);
    return;
  }
  const parts = text.split(" · ");
  const lines: string[] = [];
  let current = "";
  for (const part of parts) {
    const next = current ? `${current} · ${part}` : part;
    if (current && ctx.measureText(next).width > CARD_INNER_WIDTH) {
      lines.push(current);
      current = part;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  const start = y - ((lines.length - 1) * (size + 4)) / 2;
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i]!, cx, start + i * (size + 4));
  }
}

function paintBar(ctx: RunCardContext, x: number, y: number, width: number): void {
  const split = x + width * 0.68;
  ctx.fillStyle = CYAN;
  ctx.fillRect(x, y, split - x, 3);
  ctx.fillStyle = MAGENTA;
  ctx.fillRect(split, y, x + width - split, 3);
}

function setType(
  ctx: RunCardContext,
  size: number,
  weight: number,
  tracking: string,
  color: string,
): void {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) ctx.letterSpacing = tracking;
}

export function renderRunCard(canvas: HTMLCanvasElement | RunCardCanvas, card: RunCardFields): void {
  canvas.width = RUN_CARD_WIDTH;
  canvas.height = RUN_CARD_HEIGHT;
  const ctx = canvas.getContext("2d") as RunCardContext | null;
  if (!ctx) return;

  ctx.fillStyle = VOID;
  ctx.fillRect(0, 0, RUN_CARD_WIDTH, RUN_CARD_HEIGHT);

  const left = 48;
  const top = 36;
  const width = RUN_CARD_WIDTH - 96;
  const height = RUN_CARD_HEIGHT - 72;
  ctx.fillStyle = PANEL;
  ctx.fillRect(left, top, width, height);
  paintBar(ctx, left, top, width);
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);

  const cx = RUN_CARD_WIDTH / 2;
  setType(ctx, 72, 800, "0.12em", INK);
  ctx.fillText(card.wordmark, cx, 118);
  paintBar(ctx, cx - 92, 158, 184);

  setType(ctx, 22, 700, "0.04em", MUTED);
  ctx.fillText(card.studio, cx, 196);

  setType(ctx, 28, 700, "0.08em", MUTED);
  ctx.fillText(card.weekly ?? card.level, cx, 248);

  setType(ctx, 36, 700, "0.1em", INK);
  if (card.weeklyRounds) {
    fillWeeklyRounds(ctx, card.weeklyRounds, cx, 300);
    setType(ctx, 36, 700, "0.1em", INK);
    ctx.fillText(card.frags, cx, 348);
  } else {
    ctx.fillText(card.wave, cx, 300);
    ctx.fillText(card.frags, cx, 348);
    ctx.fillText(card.clock, cx, 396);
  }

  paintLowerLines(ctx, card, cx, card.weeklyRounds ? 366 : 414, top + height);
}

const LOWER_GAP = 12;
const LOWER_GAP_MIN = 4;
const FOOTER_SIZE = 20;
const FOOTER_CLEARANCE = 8;

interface LowerLine {
  text: string;
  size: number;
  tracking: string;
  color: string;
  height: number;
  medal: boolean;
}

function lowerLines(card: RunCardFields): LowerLine[] {
  const lines: LowerLine[] = [];
  if (card.medal && card.medalColor) {
    lines.push({ text: card.medal, size: 22, tracking: "0.14em", color: card.medalColor, height: 40, medal: true });
  }
  if (card.daily) lines.push({ text: card.daily, size: 22, tracking: "0.04em", color: MUTED, height: 22, medal: false });
  if (card.mutator) lines.push({ text: card.mutator, size: 22, tracking: "0.04em", color: MUTED, height: 22, medal: false });
  if (card.streak) lines.push({ text: card.streak, size: 22, tracking: "0.04em", color: MUTED, height: 22, medal: false });
  if (card.challenge) lines.push({ text: card.challenge, size: 22, tracking: "0.04em", color: INK, height: 22, medal: false });
  if (card.contracts) {
    lines.push({ text: card.contracts, size: 22, tracking: "0.04em", color: MUTED, height: 22, medal: false });
  }
  return lines;
}

function stackHeight(lines: readonly LowerLine[], gap: number): number {
  if (lines.length === 0) return 0;
  return lines.reduce((sum, line) => sum + line.height, 0) + gap * (lines.length - 1);
}

/** Lower lines share one stack. Each y follows the previous height plus a gap, and the stack stops above the footer. */
function paintLowerLines(
  ctx: RunCardContext,
  card: RunCardFields,
  cx: number,
  upperBottom: number,
  panelBottom: number,
): void {
  const lines = lowerLines(card);
  const minTop = upperBottom + FOOTER_CLEARANCE;
  let gap = LOWER_GAP;
  let footerY = panelBottom - 36;
  const heightOf = () => stackHeight(lines, gap);
  const footerTop = () => footerY - FOOTER_SIZE / 2;
  const limit = () => footerTop() - FOOTER_CLEARANCE;
  while (lines.length > 0 && minTop + heightOf() > limit() && gap > LOWER_GAP_MIN) gap -= 1;
  if (lines.length > 0 && minTop + heightOf() > limit()) {
    const need = minTop + heightOf() + FOOTER_CLEARANCE + FOOTER_SIZE / 2;
    footerY = Math.min(panelBottom - FOOTER_SIZE / 2, Math.max(footerY, need));
  }
  let top = lines.length === 0 ? minTop : limit() - heightOf();
  if (top < minTop) top = minTop;
  for (const line of lines) {
    const y = top + line.height / 2;
    if (line.medal) {
      const stampW = Math.max(160, ctx.measureText(line.text).width + 48);
      ctx.strokeStyle = line.color;
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - stampW / 2 + 0.5, top + 0.5, stampW - 1, line.height - 1);
    }
    setType(ctx, line.size, 700, line.tracking, line.color);
    ctx.fillText(line.text, cx, y);
    top += line.height + gap;
  }

  setType(ctx, FOOTER_SIZE, 700, "0.06em", CYAN);
  ctx.fillText(card.footer, cx, footerY);
}

function defaultClick(href: string, filename: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  // Keep the helper link off the recap. A click on a node inside the card
  // would otherwise look like a restart if it were trusted.
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
  }, 2000);
}

/** Download a PNG. Missing toBlob, a null blob, or a blocked click returns failed. */
export function downloadRunCard(
  canvas: DownloadCanvas,
  filename: string,
  host: DownloadHost = {},
): Promise<"saved" | "failed"> {
  return new Promise((resolve) => {
    try {
      if (typeof canvas.toBlob !== "function") {
        resolve("failed");
        return;
      }
      canvas.toBlob((blob) => {
        try {
          if (!blob) {
            resolve("failed");
            return;
          }
          const create = host.createObjectURL ?? ((value: Blob) => URL.createObjectURL(value));
          const revoke = host.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url));
          const click = host.clickDownload ?? defaultClick;
          const url = create(blob);
          try {
            click(url, filename);
            resolve("saved");
            // Revoking in the same turn can cancel the download before the
            // browser reads the blob, which showed up as a missed download on CI.
            const delay = host.revokeDelayMs ?? 2000;
            if (delay <= 0) revoke(url);
            else {
              setTimeout(() => {
                try {
                  revoke(url);
                } catch {
                  // The page is already leaving the blob behind.
                }
              }, delay);
            }
          } catch (error) {
            try {
              revoke(url);
            } catch {
              // Click failed; drop the URL.
            }
            throw error;
          }
        } catch {
          resolve("failed");
        }
      }, "image/png");
    } catch {
      resolve("failed");
    }
  });
}
