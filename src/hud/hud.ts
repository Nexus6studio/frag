import "./hud.css";
import { ARC_CAP, seatArcPeak, type FeedbackSample, type ScreenRect } from "../feel.ts";
import type { PlayerStore } from "../player/state";
import type { DeathRecap } from "../waves.ts";
import { acceptRestartClick, bindHud, recapAcceptsInput, recapClickAction, recapEnterAction, recapTargetAt, type HudElements } from "./model";
import { announcementView, type CalloutSample } from "./callouts";
import { speedReadout, type PlanarVelocity } from "./speed";
import { challengeVerdict, shareText, type ChallengeTarget, type RunShare } from "../challenge.ts";
import {
  createDailyBook,
  dailyBestLine,
  dailyCompletedToday,
  dailyNavigation,
  dailyStreakLine,
  paintOptionalLine,
  playDailyVisible,
  recapHook,
  recordIfDaily,
  utcDateKey,
  type DailySession,
  type DailyView,
} from "../daily.ts";
import { MEDAL_COLOR, medalFor, medalGapLine, medalPaceLine, medalPaceRank, medalStamp, type MedalRank } from "../medals.ts";
import { mutatorName, parseMutatorId, runMutatorLine } from "../mutator.ts";
import {
  SAVE_CARD_LABEL,
  SAVED_LABEL,
  downloadRunCard,
  formatRunCard,
  renderRunCard,
  runCardFilename,
  saveCardVisible,
} from "../run-card.ts";
import { applyContractRun, contractsUiEnabled, lastContractCompleteLines, rememberContractResult } from "../contracts.ts";
import { snapshotRunTally } from "../run-tally.ts";
import { awardMedal, createRecordBook } from "../record.ts";
import { COPY_LABEL, COPIED_LABEL, NO_NEW_BESTS, applyCopyFeedback, copyLabel, countsAsRun, createScoreBook, readClipboard, scoreFromRecap, scoreLine, unrecordedLine, writeScoreLine } from "../scores.ts";
import { isPauseResume } from "../shell";
import { weeklyGapLine, weeklyShareText } from "../weekly.ts";

export function mountHud(
  player: PlayerStore,
  hooks?: {
    onRestart?: () => void;
    getRecap?: () => DeathRecap;
    share?: () => RunShare;
    challenge?: ChallengeTarget | null;
    /** Today's daily records a streak. A past day is a normal challenge. */
    daily?: DailySession | null;
    weekly?: () => {
      week: string;
      rounds: readonly number[];
      total: number;
      best: number | null;
      medal: MedalRank | null;
    } | null;
    standardFreePlay?: boolean;
    /** One window mousedown already exists for fire. Death tracking uses that. */
    trackPointer?: (down: () => void, up: () => void) => void;
    /** Once per death. Streak is the daily streak after this run, otherwise 0. */
    onRunEnd?: (stats: { wave: number; frags: number; streak: number }) => void;
    /** Clipboard copy succeeded. */
    onShare?: () => void;
  },
): {
  setWave(wave: number): void;
  setMedalPace(frags: number): void;
  setMuted(muted: boolean): void;
  setCombat(sample: FeedbackSample): void;
  paintAnnouncements(sample: CalloutSample): void;
  setSpeed(velocity: PlanarVelocity): void;
  setSpeedometer(on: boolean): void;
  setWeapon(slot: "carbine" | "scatter"): void;
  refreshDaily(at?: Date): void;
} {
  const root = document.createElement("div");
  root.id = "hud";
  root.dataset.mode = "hidden";

  const crosshair = document.createElement("div");
  crosshair.id = "crosshair";
  crosshair.setAttribute("aria-hidden", "true");
  for (const side of ["n", "e", "s", "w"]) {
    const tick = document.createElement("span");
    tick.className = `crosshair-${side}`;
    crosshair.appendChild(tick);
  }

  const marker = document.createElement("div");
  marker.id = "hitmarker";
  marker.dataset.kind = "none";
  marker.hidden = true;
  marker.setAttribute("aria-hidden", "true");
  marker.append(document.createElement("span"), document.createElement("span"));

  const arcs = document.createElement("div");
  arcs.id = "damage-arcs";
  arcs.setAttribute("aria-hidden", "true");
  const arcEls: HTMLDivElement[] = [];
  for (let i = 0; i < ARC_CAP; i += 1) {
    const arc = document.createElement("div");
    arc.className = "damage-arc";
    arc.hidden = true;
    arcs.append(arc);
    arcEls.push(arc);
  }

  const bar = document.createElement("div");
  bar.id = "hud-bar";
  const hpStat = stat("hud-hp-stat", "HP", "hud-hp");
  const armorStat = stat("hud-armor-stat", "Armor", "hud-armor");
  const ammoStat = stat("hud-ammo-stat", "Ammo", "hud-ammo");
  const cue = document.createElement("span");
  cue.id = "hud-ammo-cue";
  cue.className = "hud-cue";
  cue.hidden = true;
  ammoStat.root.append(cue);
  const weapons = document.createElement("div");
  weapons.id = "hud-weapons";
  weapons.setAttribute("aria-hidden", "true");
  const slot1 = document.createElement("span");
  slot1.id = "hud-weapon-1";
  slot1.className = "hud-weapon";
  slot1.dataset.active = "true";
  slot1.textContent = "1 CARBINE";
  const slot2 = document.createElement("span");
  slot2.id = "hud-weapon-2";
  slot2.className = "hud-weapon";
  slot2.dataset.active = "false";
  slot2.textContent = "2 ARC-4";
  weapons.append(slot1, slot2);
  bar.append(hpStat.root, armorStat.root, weapons, ammoStat.root);

  const waveEl = document.createElement("p");
  waveEl.id = "hud-wave";
  waveEl.textContent = "WAVE 1";

  const medalLevel = hooks?.share?.().level ?? "atrium";
  const medalPace = document.createElement("p");
  medalPace.id = "hud-medal-pace";
  medalPace.dataset.medal = "bronze";
  medalPace.textContent = medalPaceLine(medalLevel, 0);
  medalPace.style.color = MEDAL_COLOR.bronze;

  const banner = document.createElement("p");
  banner.id = "wave-banner";
  banner.hidden = true;
  banner.setAttribute("aria-hidden", "true");
  const mutatorBanner = document.createElement("p");
  mutatorBanner.id = "mutator-banner";
  mutatorBanner.hidden = true;
  mutatorBanner.setAttribute("aria-hidden", "true");
  const runMutator = runMutatorLine(hooks?.daily?.mutator ?? null, hooks?.daily?.day != null);
  const callout = document.createElement("p");
  callout.id = "streak-callout";
  callout.hidden = true;
  callout.setAttribute("aria-hidden", "true");
  const streakLine = document.createElement("span");
  streakLine.className = "callout-streak";
  streakLine.hidden = true;
  const clearLine = document.createElement("span");
  clearLine.className = "callout-clear";
  clearLine.hidden = true;
  callout.append(streakLine, clearLine);

  const death = document.createElement("div");
  death.id = "death-recap";
  death.hidden = true;
  const mutatorRecap = document.createElement("p");
  mutatorRecap.id = "recap-mutator";
  mutatorRecap.hidden = runMutator === null;
  mutatorRecap.textContent = runMutator ?? "";
  const waveStat = recapStat("recap-wave");
  const fragsStat = recapStat("recap-frags");
  const timeStat = recapStat("recap-time");
  const medalEl = document.createElement("p");
  medalEl.id = "recap-medal";
  medalEl.className = "medal-stamp";
  medalEl.hidden = true;
  const medalGap = document.createElement("p");
  medalGap.id = "recap-medal-gap";
  medalGap.hidden = true;
  const hint = document.createElement("p");
  hint.className = "recap-hint";
  hint.textContent = "click to restart";
  const note = document.createElement("p");
  note.id = "recap-unrecorded";
  note.hidden = true;
  const verdict = document.createElement("p");
  verdict.id = "recap-challenge";
  verdict.hidden = true;
  const dailyBest = document.createElement("p");
  dailyBest.id = "recap-daily";
  dailyBest.hidden = true;
  const dailyStreak = document.createElement("p");
  dailyStreak.id = "recap-streak";
  dailyStreak.hidden = true;
  const dailyNext = document.createElement("p");
  dailyNext.id = "recap-next";
  dailyNext.hidden = true;
  const dailyKeep = document.createElement("p");
  dailyKeep.id = "recap-keep";
  dailyKeep.hidden = true;
  const weeklyRounds = document.createElement("p");
  weeklyRounds.id = "recap-weekly-rounds";
  weeklyRounds.hidden = true;
  const weeklyBest = document.createElement("p");
  weeklyBest.id = "recap-weekly-best";
  weeklyBest.hidden = true;
  const contractLines = [0, 1, 2].map((index) => {
    const line = document.createElement("p");
    line.id = `recap-contract-${index}`;
    line.hidden = true;
    return line;
  });
  const paintContractRecap = (): void => {
    const complete = contractsUiEnabled() ? lastContractCompleteLines() : [];
    for (let i = 0; i < contractLines.length; i += 1) {
      paintOptionalLine(contractLines[i]!, complete[i] ?? null);
    }
  };
  const playAgain = document.createElement("button");
  playAgain.type = "button";
  playAgain.id = "play-again";
  playAgain.textContent = "Play again";
  const playDaily = document.createElement("button");
  playDaily.type = "button";
  playDaily.id = "play-daily";
  playDaily.textContent = "Play Daily";
  playDaily.hidden = true;
  const playRow = document.createElement("div");
  playRow.className = "recap-play";
  playRow.append(playAgain, playDaily);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.id = "copy-score";
  copy.textContent = COPY_LABEL;
  const save = document.createElement("button");
  save.type = "button";
  save.id = "save-card";
  save.textContent = SAVE_CARD_LABEL;
  save.hidden = true;
  const titleBack = document.createElement("button");
  titleBack.type = "button";
  titleBack.id = "recap-title";
  titleBack.textContent = "Title";
  const actions = document.createElement("div");
  actions.className = "recap-actions";
  actions.append(copy, save, titleBack);
  const fallback = document.createElement("input");
  fallback.id = "copy-score-line";
  fallback.type = "text";
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.spellcheck = false;
  fallback.autocomplete = "off";
  fallback.setAttribute("aria-label", "Score");
  death.append(
    mutatorRecap,
    waveStat.row,
    fragsStat.row,
    timeStat.row,
    medalEl,
    medalGap,
    note,
    verdict,
    dailyBest,
    dailyStreak,
    dailyNext,
    dailyKeep,
    weeklyRounds,
    weeklyBest,
    ...contractLines,
    hint,
    playRow,
    actions,
    fallback,
  );

  const mute = document.createElement("p");
  mute.id = "hud-mute";
  mute.hidden = true;
  mute.textContent = "MUTE";

  const speed = document.createElement("p");
  speed.id = "hud-speed";
  speed.dataset.pace = "cruise";
  speed.textContent = "0.0 m/s";
  const lines = document.createElement("div");
  lines.id = "speed-lines";
  lines.hidden = true;
  lines.setAttribute("aria-hidden", "true");
  for (const corner of ["nw", "ne", "sw", "se"]) {
    const line = document.createElement("span");
    line.className = `speed-line speed-line-${corner}`;
    lines.append(line);
  }
  let showSpeed = true;

  root.append(crosshair, marker, arcs, lines, waveEl, medalPace, mutatorBanner, banner, callout, bar, speed, mute, death);

  const els: HudElements = {
    root,
    hp: hpStat.value,
    armor: armorStat.value,
    ammo: ammoStat.value,
    armorStat: armorStat.root,
    death,
    cue,
    recap: {
      wave: waveStat.value,
      frags: fragsStat.value,
      time: timeStat.value,
      waveBadge: waveStat.badge,
      fragsBadge: fragsStat.badge,
      timeBadge: timeStat.badge,
    },
  };

  const shell = document.querySelector<HTMLElement>("#app-shell");

  const syncCursor = (): void => {
    const locked = document.pointerLockElement !== null;
    const playing = root.dataset.mode === "play";
    if (playing || locked) document.documentElement.dataset.cursor = "none";
    else delete document.documentElement.dataset.cursor;
  };

  const scores = createScoreBook();
  const recordBook = createRecordBook();
  const dailyBook = hooks?.daily ? createDailyBook() : null;
  let dailyView: DailyView | null = null;
  let recordedDaily = false;

  const refreshDaily = (at?: Date): void => {
    if (!recordedDaily || !dailyBook) {
      paintOptionalLine(dailyNext, null);
      paintOptionalLine(dailyKeep, null);
      return;
    }
    const hook = recapHook(true, dailyBook.view(at));
    paintOptionalLine(dailyNext, hook.countdown);
    paintOptionalLine(dailyKeep, hook.keep);
  };
  const bound = bindHud(player, els, () => shell?.getAttribute("data-phase") ?? null, syncCursor, {
    getRecap: hooks?.getRecap,
    onDeath: (recap) => {
      const scored = scoreFromRecap(recap);
      const keep = hooks?.daily?.persist !== false;
      // Apply contracts before medals, scores, and the daily streak write.
      // A first-load migration after those writes would mark this run's medals
      // done and hide the recap line.
      let streak = 0;
      if (keep && dailyBook && hooks?.daily?.record) {
        const view = dailyBook.view();
        const current = Math.floor(view.currentStreak);
        const live = Number.isFinite(current) && current > 0 ? current : 0;
        streak = view.playedToday ? live : live + 1;
      }
      if (!hooks?.weekly?.()) {
        const applied = applyContractRun(globalThis as unknown as { localStorage: Storage }, {
          day: utcDateKey(new Date()),
          level: hooks?.share?.().level ?? "atrium",
          run: scored,
          mutator: parseMutatorId(hooks?.share?.().mutator ?? null),
          standardFreePlay: hooks?.standardFreePlay === true,
          daily: hooks?.daily?.day != null,
          streak,
          weeklyFinished: false,
          weeklyTotal: 0,
          weeklyRounds: [],
          wave: scored.wave,
          tally: snapshotRunTally(),
        });
        rememberContractResult(applied.newly);
      }
      const fresh = keep ? scores.record(scored).fresh : { ...NO_NEW_BESTS };
      dailyView = keep && dailyBook && hooks?.daily ? recordIfDaily(dailyBook, hooks.daily, scored) : null;
      awardMedal(recordBook, {
        persist: keep,
        level: hooks?.share?.().level ?? "atrium",
        run: scored,
        day: utcDateKey(new Date()),
      });
      const n = dailyView ? Math.floor(dailyView.currentStreak) : streak;
      streak = Number.isFinite(n) && n > 0 ? n : 0;
      paintContractRecap();
      hooks?.onRunEnd?.({ wave: scored.wave, frags: scored.frags, streak });
      return fresh;
    },
  });

  const observer = new MutationObserver(() => {
    bound.update();
  });
  if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["data-phase"] });

  document.addEventListener("pointerlockchange", syncCursor);
  // A blur can deliver the visibility event and a click in the same turn, before
  // the pause observer hides the recap. That click is not a restart.
  let blurred = false;
  document.addEventListener("visibilitychange", () => {
    blurred = true;
    window.setTimeout(() => {
      blurred = false;
    }, 0);
  });
  let deathAt = 0;
  let heldThroughDeath = false;
  let pointerDown = false;
  let copyTicket = 0;
  let saveTicket = 0;
  player.subscribe(() => {
    const dead = player.get().hp <= 0;
    if (dead && deathAt === 0) {
      deathAt = performance.now();
      heldThroughDeath = pointerDown;
      const opening = hooks?.getRecap?.();
      const openingScore = scoreFromRecap(opening ?? { wave: 1, frags: 0, timeAlive: 0 });
      copy.textContent = copyLabel(openingScore);
      const openingWeekly = hooks?.weekly?.() ?? null;
      save.hidden = openingWeekly ? openingWeekly.total < 1 : !saveCardVisible(openingScore);
      save.textContent = SAVE_CARD_LABEL;
      // Pointer lock retargets every click at the canvas and reports 0,0, so
      // the cursor cannot land on Copy score. Release it. A dead player does
      // not pause on that release. Restart asks for the lock again.
      if (document.pointerLockElement) document.exitPointerLock();
    }
    if (!dead) {
      deathAt = 0;
      heldThroughDeath = false;
      copyTicket += 1;
      saveTicket += 1;
      copy.textContent = COPY_LABEL;
      save.hidden = true;
      save.textContent = SAVE_CARD_LABEL;
      fallback.hidden = true;
      fallback.value = "";
      verdict.hidden = true;
      verdict.textContent = "";
      note.hidden = true;
      note.textContent = "";
      dailyView = null;
      recordedDaily = false;
      dailyBest.hidden = true;
      dailyBest.textContent = "";
      dailyStreak.hidden = true;
      dailyStreak.textContent = "";
      paintOptionalLine(dailyNext, null);
      paintOptionalLine(dailyKeep, null);
      paintMedal(medalEl, null);
      paintOptionalLine(medalGap, null);
      playDaily.hidden = true;
      for (const line of contractLines) paintOptionalLine(line, null);
    } else {
      const recap = hooks?.getRecap?.();
      const quiet = unrecordedLine(scoreFromRecap(recap ?? { wave: 1, frags: 0, timeAlive: 0 }));
      note.hidden = quiet === null;
      note.textContent = quiet ?? "";
      const text = challengeVerdict(recap ?? { frags: 0, wave: 1 }, hooks?.challenge ?? null);
      verdict.hidden = text === null;
      verdict.textContent = text ?? "";
      dailyBest.hidden = dailyView === null;
      dailyBest.textContent = dailyView ? dailyBestLine(dailyView.best) : "";
      dailyStreak.hidden = dailyView === null;
      dailyStreak.textContent = dailyView ? dailyStreakLine(dailyView.currentStreak) : "";
      if (!recordedDaily && dailyView) {
        recordedDaily = true;
        refreshDaily();
      }
      const scored = scoreFromRecap(recap ?? { wave: 1, frags: 0, timeAlive: 0 });
      const level = hooks?.share?.().level ?? "atrium";
      const rank = countsAsRun(scored) ? medalFor(level, scored.frags) : null;
      paintMedal(medalEl, rank);
      const weekly = hooks?.weekly?.() ?? null;
      if (weekly) {
        paintOptionalLine(
          weeklyRounds,
          `Round 1 · ${weekly.rounds[0] ?? 0} · Round 2 · ${weekly.rounds[1] ?? 0} · Round 3 · ${weekly.rounds[2] ?? 0} · Total · ${weekly.total}`,
        );
        const best = weekly.best == null ? "not played" : String(weekly.best);
        const medal = weekly.medal ? ` · ${weekly.medal === "gold" ? "Gold" : weekly.medal === "silver" ? "Silver" : "Bronze"}` : "";
        paintOptionalLine(weeklyBest, `Weekly best · ${best}${medal}`);
        paintMedal(medalEl, weekly.medal);
        paintOptionalLine(medalGap, weeklyGapLine(weekly.total));
      } else {
        paintMedal(medalEl, rank);
        paintOptionalLine(medalGap, medalGapLine(level, scored.frags));
        paintOptionalLine(weeklyRounds, null);
        paintOptionalLine(weeklyBest, null);
      }
      const today = utcDateKey(new Date());
      playDaily.hidden = !playDailyVisible({
        endedTodayDaily: hooks?.daily?.day === today,
        completedToday: dailyCompletedToday(),
      });
      save.hidden = weekly ? weekly.total < 1 : !saveCardVisible(scored);
      paintContractRecap();
    }
  });

  const armed = (): boolean => deathAt !== 0 && recapAcceptsInput((performance.now() - deathAt) / 1000);

  const restartFromRecap = (event: Event): void => {
    const phase = shell?.getAttribute("data-phase") ?? null;
    if (
      !acceptRestartClick({
        mode: root.dataset.mode ?? null,
        phase,
        hidden: document.hidden || blurred,
      })
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (hooks?.onRestart) hooks.onRestart();
    else player.restart();
  };

  hooks?.trackPointer?.(
    () => {
      pointerDown = true;
      if (armed()) heldThroughDeath = false;
    },
    () => {
      pointerDown = false;
    },
  );
  const copyReady = (): boolean => armed() && !heldThroughDeath;

  const confirmCopy = (): void => {
    if (!copyReady() || player.get().hp > 0) return;
    const recap = hooks?.getRecap?.();
    if (!recap) return;
    const scored = scoreFromRecap(recap);
    const shared = hooks?.share?.();
    const weekly = hooks?.weekly?.() ?? null;
    const line = weekly
      ? weeklyShareText(weekly.week, weekly.rounds, weekly.total, weekly.medal)
      : shared
        ? shareText(shared.level, shared.seed, scored, shared.daily, shared.mutator)
        : scoreLine(scored);
    const idle = copyLabel(scored);
    const ticket = ++copyTicket;
    void writeScoreLine(line, readClipboard(navigator)).then(
      (result) => {
        if (ticket !== copyTicket || player.get().hp > 0) return;
        applyCopyFeedback({ button: copy, line: fallback }, result, line, idle);
        if (result === "copied") {
          window.setTimeout(() => {
            if (ticket !== copyTicket) return;
            if (copy.textContent === COPIED_LABEL) copy.textContent = idle;
          }, 2000);
          hooks?.onShare?.();
          return;
        }
        try {
          fallback.focus();
          fallback.select();
        } catch {
          // The line is already in the field.
        }
      },
      () => {
        if (ticket !== copyTicket || player.get().hp > 0) return;
        applyCopyFeedback({ button: copy, line: fallback }, "fallback", line, idle);
        try {
          fallback.focus();
          fallback.select();
        } catch {
          // The line is already in the field.
        }
      },
    );
  };

  copy.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    confirmCopy();
  });

  const confirmSave = (): void => {
    if (!copyReady() || player.get().hp > 0 || save.hidden) return;
    const recap = hooks?.getRecap?.();
    if (!recap) return;
    const scored = scoreFromRecap(recap);
    const weekly = hooks?.weekly?.() ?? null;
    if (!weekly && !saveCardVisible(scored)) return;
    if (weekly && weekly.total < 1) return;
    const level = hooks?.share?.().level ?? "atrium";
    const rank = weekly ? weekly.medal : medalFor(level, scored.frags);
    const verdictText = challengeVerdict(recap, hooks?.challenge ?? null);
    const day = hooks?.daily?.day ?? null;
    const ticket = ++saveTicket;
    try {
      const canvas = document.createElement("canvas");
      renderRunCard(
        canvas,
        formatRunCard({
          level,
          wave: scored.wave,
          frags: weekly ? weekly.total : scored.frags,
          time: scored.time,
          medal: rank,
          daily: day,
          mutatorName: mutatorName(hooks?.daily?.mutator ?? null),
          streak: dailyView ? dailyView.currentStreak : 0,
          challengeBeaten: verdictText === "Challenge beaten",
          weekly: weekly
            ? { week: weekly.week, rounds: weekly.rounds, total: weekly.total }
            : null,
          contracts: contractsUiEnabled(),
        }),
      );
      void downloadRunCard(canvas, runCardFilename(level, scored.wave, scored.frags)).then((result) => {
        if (ticket !== saveTicket || player.get().hp > 0) return;
        if (result !== "saved") return;
        save.textContent = SAVED_LABEL;
        window.setTimeout(() => {
          if (ticket !== saveTicket) return;
          if (save.textContent === SAVED_LABEL) save.textContent = SAVE_CARD_LABEL;
        }, 2000);
      });
    } catch {
      // A missing canvas or a blocked download leaves the recap as it is.
    }
  };

  save.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    confirmSave();
  });

  const confirmDaily = (): void => {
    if (!copyReady() || player.get().hp > 0 || playDaily.hidden) return;
    const next = dailyNavigation(location.search, location.pathname, new Date());
    if (next.play) return;
    location.assign(next.href);
  };

  playAgain.addEventListener("click", (event) => {
    restartFromRecap(event);
  });
  playDaily.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    confirmDaily();
  });
  const returnToTitle = (): void => {
    if (!copyReady() || player.get().hp > 0) return;
    location.assign(`${location.pathname}${location.search}${location.hash}`);
  };
  titleBack.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    returnToTitle();
  });

  const targetOf = (event: MouseEvent | KeyboardEvent): ReturnType<typeof recapTargetAt> =>
    recapTargetAt(
      event.target,
      "clientX" in event ? event.clientX : Number.NaN,
      "clientY" in event ? event.clientY : Number.NaN,
      (x, y) => document.elementFromPoint(x, y),
      copy,
      fallback,
      save,
      playDaily,
      titleBack,
    );

  window.addEventListener(
    "click",
    (event) => {
      // Save card clicks a temporary download link. That click is untrusted and
      // must not count as a recap restart.
      if (!event.isTrusted) return;
      if (root.dataset.mode !== "dead") return;
      const action = recapClickAction({
        armed: copyReady(),
        target: targetOf(event),
        restartable: acceptRestartClick({
          mode: root.dataset.mode ?? null,
          phase: shell?.getAttribute("data-phase") ?? null,
          hidden: document.hidden || blurred,
        }),
      });
      if (action === "keep") {
        event.preventDefault();
        event.stopPropagation();
        const hit = targetOf(event);
        if (hit === "save") confirmSave();
        else if (hit === "daily") confirmDaily();
        else if (hit === "title") returnToTitle();
        else confirmCopy();
        return;
      }
      if (action === "restart") {
        restartFromRecap(event);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      const action = recapEnterAction({
        code: event.code,
        repeat: event.repeat,
        pauseResume: isPauseResume(event),
        hp: player.get().hp,
        phase: shell?.getAttribute("data-phase") ?? null,
        armed: armed(),
        target: targetOf(event),
      });
      if (action === "keep" && targetOf(event) === "title") {
        event.preventDefault();
        event.stopPropagation();
        returnToTitle();
        return;
      }
      if (action === "ignore" || action === "keep") return;
      if (action === "swallow") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      restartFromRecap(event);
    },
    true,
  );

  document.body.appendChild(root);
  return {
    setWave(wave: number): void {
      const n = Math.max(1, Math.floor(Number.isFinite(wave) ? wave : 1));
      const text = `WAVE ${n}`;
      if (waveEl.textContent !== text) waveEl.textContent = text;
    },
    setMedalPace(frags: number): void {
      const text = medalPaceLine(medalLevel, frags);
      const rank = medalPaceRank(medalLevel, frags);
      if (medalPace.textContent !== text) medalPace.textContent = text;
      if (medalPace.dataset.medal !== rank) medalPace.dataset.medal = rank;
      const color = MEDAL_COLOR[rank];
      if (medalPace.style.color !== color) medalPace.style.color = color;
    },
    setMuted(muted: boolean): void {
      mute.hidden = !muted;
    },
    paintAnnouncements(sample: CalloutSample): void {
      const view = announcementView(sample);
      paintLine(banner, view.banner);
      paintLine(mutatorBanner, sample.mutator);
      waveEl.hidden = !view.showWaveCounter;
      paintLine(streakLine, view.streak);
      paintLine(clearLine, view.clear);
      callout.hidden = view.streak === null && view.clear === null;
    },
    setSpeedometer(on: boolean): void {
      showSpeed = on;
      speed.hidden = !on;
      if (!on) lines.hidden = true;
    },
    setWeapon(slot: "carbine" | "scatter"): void {
      const scatter = slot === "scatter";
      slot1.dataset.active = scatter ? "false" : "true";
      slot2.dataset.active = scatter ? "true" : "false";
      crosshair.dataset.spread = scatter ? "arc4" : "carbine";
    },
    setSpeed(velocity: PlanarVelocity): void {
      const view = speedReadout(velocity);
      const text = `${view.text} m/s`;
      if (speed.textContent !== text) speed.textContent = text;
      const high = showSpeed && view.high;
      const pace = high ? "high" : "cruise";
      if (speed.dataset.pace !== pace) speed.dataset.pace = pace;
      speed.hidden = !showSpeed;
      lines.hidden = !high;
    },
    refreshDaily,
    setCombat(sample: FeedbackSample): void {
      const flash = sample.marker;
      marker.dataset.kind = flash.kind;
      marker.hidden = flash.kind === "none";
      marker.style.opacity = flash.opacity.toFixed(3);
      let obstacles: ScreenRect[] | null = null;
      for (let i = 0; i < arcEls.length; i += 1) {
        const el = arcEls[i]!;
        const arc = sample.arcs[i];
        if (!arc || arc.opacity <= 0.01) {
          el.hidden = true;
          continue;
        }
        if (!obstacles) obstacles = hudEdgeObstacles([bar, waveEl, medalPace, mute]);
        const seated = seatArcPeak(arc, obstacles);
        el.hidden = false;
        el.style.left = `${(seated.x * 100).toFixed(2)}%`;
        el.style.top = `${(seated.y * 100).toFixed(2)}%`;
        el.style.opacity = arc.opacity.toFixed(3);
        // seated x/y is the outer peak. translate(-50%, 0) plus center-top origin parks that peak on the edge.
        el.style.transform = `translate(-50%, 0) rotate(${seated.rotation.toFixed(4)}rad)`;
      }
    },
  };
}

function paintMedal(el: HTMLElement, rank: MedalRank | null): void {
  if (!rank) {
    el.hidden = true;
    el.textContent = "";
    el.style.color = "";
    el.style.textShadow = "";
    delete el.dataset.medal;
    return;
  }
  const color = MEDAL_COLOR[rank];
  el.hidden = false;
  el.dataset.medal = rank;
  el.textContent = medalStamp(rank);
  el.style.color = color;
  el.style.textShadow = `0 0 8px ${color}`;
}

function paintLine(el: HTMLElement, text: string | null): void {
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  if (el.textContent !== text) el.textContent = text;
}

/** Live HUD boxes that sit on a screen edge, in viewport fractions. Hidden chrome is skipped. */
function hudEdgeObstacles(elements: readonly HTMLElement[]): ScreenRect[] {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const rects: ScreenRect[] = [];
  for (let i = 0; i < elements.length; i += 1) {
    const el = elements[i]!;
    if (el.hidden) continue;
    const box = el.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) continue;
    rects.push({
      left: box.left / width,
      top: box.top / height,
      right: box.right / width,
      bottom: box.bottom / height,
    });
  }
  return rects;
}

function recapStat(id: string): {
  row: HTMLParagraphElement;
  value: HTMLSpanElement;
  badge: HTMLSpanElement;
} {
  const row = document.createElement("p");
  row.className = "recap-stat";
  const value = document.createElement("span");
  value.id = id;
  const badge = document.createElement("span");
  badge.className = "recap-badge";
  badge.hidden = true;
  badge.textContent = "NEW BEST";
  row.append(value, badge);
  return { row, value, badge };
}

function stat(
  id: string,
  label: string,
  valueId: string,
): { root: HTMLDivElement; value: HTMLSpanElement } {
  const root = document.createElement("div");
  root.id = id;
  root.className = "hud-stat";
  const labelEl = document.createElement("span");
  labelEl.className = "hud-label";
  labelEl.textContent = label;
  const value = document.createElement("span");
  value.id = valueId;
  value.className = "hud-value";
  root.append(labelEl, value);
  return { root, value };
}
