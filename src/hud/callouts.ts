// Arcade momentum. A wave banner and a streak callout are timed in sim seconds.
// Restart drops the kill window so a new run cannot inherit the last one.

export const BANNER_SECONDS = 1.5;
export const ROUND_BANNER_SECONDS = 2;
export const CALLOUT_SECONDS = 1.2;
export const DOUBLE_FRAG_WINDOW = 3;
export const TRIPLE_FRAG_WINDOW = 4;

export type Streak = "double" | "triple";

export type CalloutSample = {
  banner: string | null;
  callouts: string[];
  /** Daily mutator line. Null when the run has none, or after the opening plate. */
  mutator: string | null;
};

export type AnnouncementView = {
  banner: string | null;
  /** False while the banner is the headline, so the HUD counter is not a second copy. */
  showWaveCounter: boolean;
  /** Streak copy. Null when no streak is live. */
  streak: string | null;
  /** WAVE CLEAR, painted heavier than the streak. Null while the wave is still up. */
  clear: string | null;
};

/** Split a sample so WAVE CLEAR never shares the streak's weight. */
export function announcementView(sample: CalloutSample): AnnouncementView {
  let streak: string | null = null;
  let clear: string | null = null;
  for (let i = 0; i < sample.callouts.length; i += 1) {
    const line = sample.callouts[i]!;
    if (line === "WAVE CLEAR") clear = line;
    else streak = line;
  }
  return {
    banner: sample.banner,
    showWaveCounter: sample.banner === null,
    streak,
    clear,
  };
}

/** Top-center copy for a wave that just started. Wave 3 and later bring reinforcements. */
export function waveBannerText(wave: number): string {
  const n = Math.floor(wave);
  const shown = Number.isFinite(n) && n >= 1 ? n : 1;
  if (shown >= 3) return `WAVE ${shown} — REINFORCEMENTS`;
  return `WAVE ${shown}`;
}

type TimedLine = {
  text: string;
  until: number;
};

export function createCallouts(opening?: string | null): {
  startWave(wave: number): void;
  showRound(text: string): void;
  noteFrag(): Streak | null;
  noteWaveClear(): void;
  step(dt: number): void;
  restart(): void;
  sample(): CalloutSample;
} {
  let time = 0;
  const kills: number[] = [];
  let banner: TimedLine | null = null;
  let streak: TimedLine | null = null;
  let clear: TimedLine | null = null;
  const openingText = opening ?? null;
  let mutatorArmed = openingText !== null;
  let mutatorUntil = -1;

  function live(line: TimedLine | null): string | null {
    if (!line || time >= line.until) return null;
    return line.text;
  }

  return {
    startWave(wave: number): void {
      banner = { text: waveBannerText(wave), until: time + BANNER_SECONDS };
      if (mutatorArmed) {
        mutatorUntil = time + BANNER_SECONDS;
        mutatorArmed = false;
      }
    },
    showRound(text: string): void {
      banner = { text, until: time + ROUND_BANNER_SECONDS };
    },
    noteFrag(): Streak | null {
      kills.push(time);
      let kept = 0;
      for (let i = 0; i < kills.length; i += 1) {
        const at = kills[i]!;
        if (time - at <= TRIPLE_FRAG_WINDOW) {
          kills[kept] = at;
          kept += 1;
        }
      }
      kills.length = kept;
      let inDouble = 0;
      for (let i = 0; i < kills.length; i += 1) {
        if (time - kills[i]! <= DOUBLE_FRAG_WINDOW) inDouble += 1;
      }
      let kind: Streak | null = null;
      if (kills.length >= 3) kind = "triple";
      else if (inDouble >= 2) kind = "double";
      if (kind === "triple") streak = { text: "TRIPLE FRAG", until: time + CALLOUT_SECONDS };
      else if (kind === "double") streak = { text: "DOUBLE FRAG", until: time + CALLOUT_SECONDS };
      return kind;
    },
    noteWaveClear(): void {
      clear = { text: "WAVE CLEAR", until: time + CALLOUT_SECONDS };
    },
    step(dt: number): void {
      if (Number.isFinite(dt) && dt > 0) time += dt;
    },
    restart(): void {
      kills.length = 0;
      banner = null;
      streak = null;
      clear = null;
      mutatorArmed = openingText !== null;
      mutatorUntil = -1;
    },
    sample(): CalloutSample {
      const callouts: string[] = [];
      const streakText = live(streak);
      const clearText = live(clear);
      if (streakText) callouts.push(streakText);
      if (clearText) callouts.push(clearText);
      const mutator = openingText !== null && time < mutatorUntil ? openingText : null;
      return { banner: live(banner), callouts, mutator };
    },
  };
}
