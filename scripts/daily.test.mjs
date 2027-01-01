import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PROD_ORIGIN, challengeLine, shareText } from "../src/challenge.ts";
import {
  DAILY_KEY,
  countdownLabel,
  createDailyBook,
  dailyBestLine,
  dailyChrome,
  dailyCompletedToday,
  dailyNavigation,
  dailyQuery,
  dailyRoll,
  dailySession,
  dailyStreakLine,
  dailyTitle,
  isPastDailyLink,
  msUntilNextUtcMinute,
  nextDailyLine,
  nextUtcMidnight,
  onDailyUrl,
  paintOptionalLine,
  playDailyVisible,
  previousUtcDay,
  recapHook,
  recordIfDaily,
  startDailyClock,
  streakAtRiskLine,
  utcDateKey,
} from "../src/daily.ts";
import { deathRecapText, fragsLabel, paintRecap } from "../src/hud/model.ts";
import { SEED_MAX } from "../src/challenge.ts";
import { mutatorLabel } from "../src/mutator.ts";
import { formatFrags, scoreLine } from "../src/scores.ts";

const root = path.resolve(import.meta.dirname, "..");

function memory(initial) {
  const values = new Map(initial ?? []);
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

function host(storage) {
  return { localStorage: storage };
}

function silence(run) {
  const errors = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args) => {
    errors.push(args.join(" "));
  };
  console.warn = (...args) => {
    errors.push(args.join(" "));
  };
  try {
    run();
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
  }
  assert.deepEqual(errors, []);
}

test("the same UTC date rolls the same seed and level, including a year boundary and an ET offset", () => {
  const dec31 = "2026-12-31";
  const jan1 = "2027-01-01";
  assert.deepEqual(dailyRoll(dec31), dailyRoll(dec31));
  assert.deepEqual(dailyRoll(jan1), dailyRoll(jan1));
  assert.notDeepEqual(dailyRoll(dec31), dailyRoll(jan1));
  assert.equal(previousUtcDay(jan1), dec31);

  const lateEt = new Date("2026-12-04T23:30:00-05:00");
  const morningUtc = new Date("2026-12-05T08:00:00Z");
  assert.equal(utcDateKey(lateEt), "2026-12-05");
  assert.equal(utcDateKey(new Date("2026-12-04T23:30:00Z")), "2026-12-04");
  assert.deepEqual(dailyRoll(utcDateKey(lateEt)), dailyRoll(utcDateKey(morningUtc)));
  assert.notDeepEqual(dailyRoll(utcDateKey(lateEt)), dailyRoll("2026-12-04"));

  const nye = new Date("2026-12-31T23:30:00-05:00");
  assert.equal(utcDateKey(nye), jan1);
  assert.deepEqual(dailyRoll(utcDateKey(nye)), dailyRoll(jan1));

  const seen = new Set();
  for (let n = 0; n < 400; n += 1) {
    const day = utcDateKey(new Date(Date.UTC(2026, 0, 1 + n)));
    const roll = dailyRoll(day);
    assert.deepEqual(dailyRoll(day), roll);
    assert.ok(roll.seed >= 1 && roll.seed <= SEED_MAX, `${day} seed ${roll.seed}`);
    assert.ok(roll.level === "atrium" || roll.level === "yard");
    seen.add(roll.level);
  }
  assert.equal(seen.size, 2);

  assert.equal(dailyTitle(new Date("2026-12-04T15:00:00Z"), 3), "Daily · Fri Dec 4 · streak 3");
  assert.equal(dailyTitle(lateEt, 0), "Daily · Sat Dec 5 · streak 0");
  assert.equal(dailyTitle(new Date("2026-12-31T12:00:00Z"), 1), "Daily · Thu Dec 31 · streak 1");
  assert.equal(dailyTitle(new Date("2027-01-01T00:30:00Z"), 2), "Daily · Fri Jan 1 · streak 2");
});

test("the streak increments on consecutive UTC days, resets after a miss, and ignores extra runs and past-day links", () => {
  const clock = { t: new Date("2026-12-31T12:00:00Z") };
  const storage = memory();
  const book = createDailyBook(host(storage), () => clock.t);

  book.record({ wave: 1, frags: 2, time: 10 });
  assert.equal(book.view().currentStreak, 1);
  assert.equal(book.view().longestStreak, 1);
  assert.equal(book.view().best.frags, 2);

  book.record({ wave: 3, frags: 4, time: 8 });
  assert.equal(book.view().currentStreak, 1, "a second run on the same day grew the streak");
  assert.equal(book.view().best.frags, 4);
  assert.equal(book.view().best.wave, 3);
  assert.equal(book.view().best.time, 10);

  clock.t = new Date("2027-01-01T03:00:00Z");
  assert.equal(book.view().currentStreak, 1, "the new year dropped a streak that was still live");
  assert.equal(book.view().best, null);
  book.record({ wave: 1, frags: 1, time: 4 });
  assert.equal(book.view().currentStreak, 2);
  assert.equal(book.view().longestStreak, 2);
  assert.equal(book.view().title, "Daily · Fri Jan 1 · streak 2");

  clock.t = new Date("2027-01-03T12:00:00Z");
  assert.equal(book.view().currentStreak, 0, "a missed day still showed the old streak");
  book.record({ wave: 2, frags: 0, time: 40 });
  assert.equal(book.view().currentStreak, 1);
  assert.equal(book.view().best, null, "a 0-frag run stored a daily best");
  assert.equal(book.view().longestStreak, 2);
  assert.equal(dailyBestLine(null), "Daily best · —");
  assert.equal(dailyStreakLine(1), "streak 1");
  const saved = JSON.parse(storage.getItem(DAILY_KEY));
  assert.equal(saved.day, "2027-01-03");
  assert.equal(saved.best, null);
  assert.equal(saved.currentStreak, 1);
  assert.equal(saved.longestStreak, 2);

  const before = storage.getItem(DAILY_KEY);
  const past = dailySession("?level=yard&seed=8&beat=14&wave=5&daily=2026-12-03", clock.t, 99);
  assert.equal(past.record, false);
  assert.equal(past.run.level, "yard");
  assert.equal(past.run.seed, 8);
  assert.equal(past.run.beat, 14);
  assert.equal(past.run.wave, 5);
  assert.equal(recordIfDaily(book, past, { wave: 9, frags: 9, time: 9 }), null);
  assert.equal(storage.getItem(DAILY_KEY), before);
  assert.equal(book.view().currentStreak, 1);

  const today = "2027-01-03";
  const roll = dailyRoll(today);
  const live = dailySession(`?level=yard&seed=1&beat=3&wave=2&daily=${today}`, clock.t, 99);
  assert.equal(live.record, true);
  assert.equal(live.run.level, roll.level);
  assert.equal(live.run.seed, roll.seed);
  assert.equal(live.run.beat, 3);
  assert.equal(live.day, today);
  const plain = dailySession("?seed=4", clock.t, 9);
  assert.equal(plain.record, false);
  assert.equal(plain.run.seed, 4);

  const reloaded = createDailyBook(host(storage), () => clock.t);
  assert.equal(reloaded.view().currentStreak, 1);
  assert.equal(reloaded.view().longestStreak, 2);
  assert.equal(reloaded.view().best, null);
});

test("a corrupt or missing daily record resets without an error", () => {
  silence(() => {
    const missing = memory();
    const empty = createDailyBook(host(missing), () => new Date("2026-12-04T12:00:00Z"));
    assert.equal(empty.view().currentStreak, 0);
    assert.equal(empty.view().best, null);
    assert.equal(empty.view().longestStreak, 0);
    assert.equal(missing.getItem(DAILY_KEY), null);
    assert.equal(empty.view().title, "Daily · Fri Dec 4 · streak 0");

    for (const raw of ["{", "nope", "[]", "null", '{"day":"2026-02-31","currentStreak":1,"longestStreak":1,"best":null}']) {
      const storage = memory();
      storage.setItem(DAILY_KEY, raw);
      const book = createDailyBook(host(storage), () => new Date("2026-12-04T12:00:00Z"));
      assert.equal(book.view().currentStreak, 0, raw);
      assert.equal(book.view().best, null, raw);
      assert.equal(storage.getItem(DAILY_KEY), null, raw);
    }

    const throwing = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
      removeItem() {
        throw new Error("denied");
      },
    };
    assert.doesNotThrow(() => {
      const book = createDailyBook(host(throwing), () => new Date("2026-12-04T12:00:00Z"));
      assert.equal(book.view().currentStreak, 0);
      book.record({ wave: 1, frags: 1, time: 1 });
      assert.equal(book.view().currentStreak, 1);
      assert.equal(book.view().best.frags, 1);
    });
  });
});

test("frag counts read 0 frags, 1 frag, and 2 frags on the recap, the run card, and the copy line", () => {
  assert.equal(formatFrags(0), "0 frags");
  assert.equal(formatFrags(1), "1 frag");
  assert.equal(formatFrags(2), "2 frags");
  assert.equal(formatFrags(1.9), "1 frag");
  assert.equal(fragsLabel(0), "0 frags");
  assert.equal(fragsLabel(1), "1 frag");
  assert.equal(fragsLabel(2), "2 frags");
  assert.equal(scoreLine({ wave: 1, frags: 0, time: 0 }), "FRAG — Wave 1 | 0 frags | 00:00");
  assert.equal(scoreLine({ wave: 1, frags: 1, time: 0 }), "FRAG — Wave 1 | 1 frag | 00:00");
  assert.equal(scoreLine({ wave: 2, frags: 2, time: 61 }), "FRAG — Wave 2 | 2 frags | 01:01");
  assert.equal(
    deathRecapText({ wave: 1, wavesCleared: 0, frags: 1, timeAlive: 0 }),
    "Reached wave 1\n1 frag\n00:00\nclick to restart",
  );
  const fields = {
    wave: { textContent: "" },
    frags: { textContent: "" },
    time: { textContent: "" },
    waveBadge: { hidden: true },
    fragsBadge: { hidden: true },
    timeBadge: { hidden: true },
  };
  paintRecap(fields, { wave: 1, wavesCleared: 0, frags: 1, timeAlive: 3 });
  assert.equal(fields.frags.textContent, "1 frag");
  paintRecap(fields, { wave: 1, wavesCleared: 0, frags: 2, timeAlive: 3 });
  assert.equal(fields.frags.textContent, "2 frags");
  assert.equal(challengeLine("atrium", 0, 1), "Beat 0 frags · wave 1 · Atrium");
  assert.equal(challengeLine("atrium", 1, 1), "Beat 1 frag · wave 1 · Atrium");
  assert.equal(challengeLine("yard", 2, 3), "Beat 2 frags · wave 3 · Coolant Yard");
  assert.equal(dailyBestLine({ frags: 1, wave: 2, time: 5 }), "Daily best · 1 frag · wave 2 · 00:05");
  assert.equal(dailyBestLine({ frags: 2, wave: 2, time: 5 }), "Daily best · 2 frags · wave 2 · 00:05");

  const day = "2026-12-04";
  const roll = dailyRoll(day);
  const text = shareText(roll.level, roll.seed, { wave: 2, frags: 1, time: 5 }, day);
  const [url, line, modLine] = text.split("\n");
  assert.equal(
    url,
    `${PROD_ORIGIN}/?level=${roll.level}&seed=${roll.seed}&beat=1&wave=2&daily=${day}&mutator=${roll.mutator}`,
  );
  assert.equal(line, "FRAG — Wave 2 | 1 frag | 00:05");
  assert.equal(modLine, mutatorLabel(roll.mutator));
  assert.equal(shareText("atrium", 3, { wave: 1, frags: 0, time: 4 }, day).includes("daily="), false);
  assert.equal(dailyQuery(day), `level=${roll.level}&seed=${roll.seed}&daily=${day}`);
  const now = new Date(`${day}T12:00:00Z`);
  assert.equal(onDailyUrl(`?${dailyQuery(day)}`, now), true);
  assert.deepEqual(dailyNavigation(`?${dailyQuery(day)}`, "/", now), { play: true });
  assert.equal(dailyNavigation("", "/", now).href, `/?${dailyQuery(day)}`);
});

test("Play Daily shows after a free-play death while today is open, and hides after a completed Daily", () => {
  const now = new Date("2026-12-24T15:00:00Z");
  const today = utcDateKey(now);
  assert.equal(playDailyVisible({ endedTodayDaily: false, completedToday: false }), true);
  assert.equal(playDailyVisible({ endedTodayDaily: true, completedToday: false }), false);
  assert.equal(playDailyVisible({ endedTodayDaily: false, completedToday: true }), false);
  assert.equal(playDailyVisible({ endedTodayDaily: true, completedToday: true }), false);

  const empty = memory();
  assert.equal(dailyCompletedToday(host(empty), now), false);

  const zero = memory([
    [
      DAILY_KEY,
      JSON.stringify({
        day: today,
        best: null,
        currentStreak: 1,
        longestStreak: 1,
      }),
    ],
  ]);
  assert.equal(dailyCompletedToday(host(zero), now), false, "a 0-frag Daily is not a completed run");

  const done = memory([
    [
      DAILY_KEY,
      JSON.stringify({
        day: today,
        best: { frags: 1, wave: 1, time: 4 },
        currentStreak: 1,
        longestStreak: 1,
      }),
    ],
  ]);
  assert.equal(dailyCompletedToday(host(done), now), true);

  const yesterday = memory([
    [
      DAILY_KEY,
      JSON.stringify({
        day: "2026-12-23",
        best: { frags: 4, wave: 2, time: 8 },
        currentStreak: 2,
        longestStreak: 2,
      }),
    ],
  ]);
  assert.equal(dailyCompletedToday(host(yesterday), now), false);

  silence(() => {
    for (const raw of ["{", "nope", "[]", "null", '{"day":"2026-02-31","currentStreak":1,"longestStreak":1,"best":null}']) {
      const storage = memory();
      storage.setItem(DAILY_KEY, raw);
      assert.equal(dailyCompletedToday(host(storage), now), false, raw);
      assert.equal(
        playDailyVisible({
          endedTodayDaily: false,
          completedToday: dailyCompletedToday(host(storage), now),
        }),
        true,
        raw,
      );
    }
    const throwing = {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
      removeItem() {
        throw new Error("denied");
      },
    };
    assert.equal(dailyCompletedToday(host(throwing), now), false);
  });
});

test("the Daily button is in the title menu and keyboard-reachable", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const button = html.match(/<button id="title-daily"[\s\S]*?<\/button>/);
  assert.ok(button, "Daily button missing");
  assert.match(button[0], /data-title-focus/);
  assert.match(button[0], />\s*Daily\s*</);
  const menu = html.slice(html.indexOf('class="title-menu"'), html.indexOf('id="title-settings-panel"'));
  assert.match(menu, /id="title-daily"/);
  assert.match(html, /id="daily-line"/);
  assert.match(html, /id="daily-title"/);
  assert.match(html, /id="daily-countdown"/);
  assert.match(html, /id="daily-keep"/);
  assert.match(html, /id="daily-sep"/);
});

test("countdown text hits 23:59:30, midnight, noon, and a year boundary", () => {
  const late = new Date("2026-06-15T23:59:30.000Z");
  const midnight = new Date("2026-06-15T00:00:00.000Z");
  const noon = new Date("2026-06-15T12:00:00.000Z");
  assert.equal(countdownLabel(late), "<1m");
  assert.equal(nextDailyLine(late), "Next daily in <1m");
  assert.equal(countdownLabel(midnight), "24h 0m");
  assert.equal(nextDailyLine(midnight), "Next daily in 24h 0m");
  assert.equal(countdownLabel(noon), "12h 0m");
  assert.equal(nextDailyLine(noon), "Next daily in 12h 0m");
  assert.equal(countdownLabel(new Date("2026-12-04T09:38:00.000Z")), "14h 22m");
  assert.equal(nextDailyLine(new Date("2026-12-04T09:38:00.000Z")), "Next daily in 14h 22m");
  assert.equal(countdownLabel(new Date("2026-12-04T23:15:00.000Z")), "45m");
  assert.equal(countdownLabel(new Date("2026-12-04T23:00:00.000Z")), "1h 0m");
  assert.equal(countdownLabel(new Date("2026-12-04T23:59:00.000Z")), "1m");
  assert.equal(countdownLabel(new Date("2026-12-04T23:59:59.999Z")), "<1m");

  const nye = new Date("2026-12-31T23:59:30.000Z");
  const newYear = new Date("2027-01-01T00:00:00.000Z");
  assert.equal(utcDateKey(nye), "2026-12-31");
  assert.equal(countdownLabel(nye), "<1m");
  assert.equal(nextUtcMidnight(nye).toISOString(), "2027-01-01T00:00:00.000Z");
  assert.equal(utcDateKey(newYear), "2027-01-01");
  assert.equal(countdownLabel(newYear), "24h 0m");
  assert.equal(nextUtcMidnight(newYear).toISOString(), "2027-01-02T00:00:00.000Z");
  assert.equal(msUntilNextUtcMinute(nye), 30_000);
  assert.equal(msUntilNextUtcMinute(newYear), 60_000);
  assert.equal(msUntilNextUtcMinute(new Date("2026-06-15T12:00:00.500Z")), 59_500);
});

test("streak-at-risk copy is quiet at 0 and 1, names 2, and drops after a missed day", () => {
  assert.equal(streakAtRiskLine(0, false), null);
  assert.equal(streakAtRiskLine(0, true), null);
  assert.equal(streakAtRiskLine(1, false), null);
  assert.equal(streakAtRiskLine(1, true), null);
  assert.equal(streakAtRiskLine(2, false), "Streak 2 · play today to keep it");
  assert.equal(streakAtRiskLine(2, true), "Come back tomorrow to keep your 2-day streak");
  assert.equal(streakAtRiskLine(3, true), "Come back tomorrow to keep your 3-day streak");

  const clock = { t: new Date("2026-12-31T12:00:00.000Z") };
  const storage = memory();
  const book = createDailyBook(host(storage), () => clock.t);
  assert.equal(book.view().playedToday, false);
  assert.equal(dailyChrome(book.view(), "").countdown, null);
  assert.equal(dailyChrome(book.view(), "").keep, null);
  assert.equal(streakAtRiskLine(book.view().currentStreak, false), null);

  book.record({ wave: 1, frags: 1, time: 4 });
  const first = book.view();
  assert.equal(first.playedToday, true);
  assert.equal(first.currentStreak, 1);
  assert.equal(first.countdown, "Next daily in 12h 0m");
  assert.equal(first.keep, null);
  assert.equal(dailyChrome(first, "").title, "Daily · Thu Dec 31 · streak 1");
  assert.equal(recapHook(true, first).countdown, "Next daily in 12h 0m");
  assert.equal(recapHook(true, first).keep, null);
  assert.equal(recapHook(false, first).countdown, null);

  clock.t = new Date("2027-01-01T00:00:00.000Z");
  const rolled = book.view();
  assert.equal(rolled.playedToday, false, "midnight still counted as played");
  assert.equal(rolled.currentStreak, 1);
  assert.equal(rolled.countdown, null);
  assert.equal(dailyChrome(rolled, "").title, "Daily · Fri Jan 1 · streak 1");
  assert.equal(dailyChrome(rolled, "").countdown, null);
  assert.equal(storage.getItem(DAILY_KEY).includes("2026-12-31"), true);

  book.record({ wave: 1, frags: 2, time: 5 });
  const second = book.view();
  assert.equal(second.currentStreak, 2);
  assert.equal(second.keep, "Come back tomorrow to keep your 2-day streak");
  assert.equal(dailyChrome(second, "").countdown, "Next daily in 24h 0m");

  clock.t = new Date("2027-01-02T15:00:00.000Z");
  const due = book.view();
  assert.equal(due.playedToday, false);
  assert.equal(due.currentStreak, 2);
  assert.equal(dailyChrome(due, "").title, "Streak 2 · play today to keep it");
  assert.equal(dailyChrome(due, "").countdown, null);
  assert.equal(dailyChrome(due, "").keep, null);

  clock.t = new Date("2027-01-04T12:00:00.000Z");
  const missed = book.view();
  assert.equal(missed.currentStreak, 0, "a missed day still nudged");
  assert.equal(missed.playedToday, false);
  assert.equal(streakAtRiskLine(missed.currentStreak, false), null);
  assert.equal(dailyChrome(missed, "").title, "Daily · Mon Jan 4 · streak 0");
  assert.equal(dailyChrome(missed, "").countdown, null);
  assert.equal(missed.keep, null);
});

test("a past-day link shows no countdown or streak nudge and does not touch storage", () => {
  const clock = { t: new Date("2027-01-03T12:00:00.000Z") };
  const storage = memory([
    [
      DAILY_KEY,
      JSON.stringify({
        day: "2027-01-02",
        best: { frags: 4, wave: 2, time: 9 },
        currentStreak: 3,
        longestStreak: 3,
      }),
    ],
  ]);
  const book = createDailyBook(host(storage), () => clock.t);
  const before = storage.getItem(DAILY_KEY);
  const view = book.view();
  assert.equal(view.currentStreak, 3);
  assert.equal(view.playedToday, false);
  assert.equal(isPastDailyLink("?daily=2026-12-03", view.day), true);
  assert.equal(isPastDailyLink("", view.day), false);
  assert.equal(isPastDailyLink(`?daily=${view.day}`, view.day), false);
  const open = dailyChrome(view, "");
  assert.equal(open.title, "Streak 3 · play today to keep it");
  assert.equal(open.countdown, null);
  const past = dailyChrome(view, "?level=yard&seed=8&daily=2026-12-03");
  assert.equal(past.title, "Daily · Sun Jan 3 · streak 3");
  assert.equal(past.countdown, null);
  assert.equal(past.keep, null);
  assert.equal(recapHook(false, view).countdown, null);
  assert.equal(recapHook(false, view).keep, null);
  const session = dailySession("?level=yard&seed=8&daily=2026-12-03", clock.t, 99);
  assert.equal(session.record, false);
  assert.equal(recordIfDaily(book, session, { wave: 2, frags: 6, time: 8 }), null);
  assert.equal(storage.getItem(DAILY_KEY), before);

  clock.t = new Date("2027-01-03T09:38:00.000Z");
  storage.setItem(
    DAILY_KEY,
    JSON.stringify({
      day: "2027-01-03",
      best: { frags: 3, wave: 1, time: 6 },
      currentStreak: 3,
      longestStreak: 4,
    }),
  );
  const played = createDailyBook(host(storage), () => clock.t);
  const live = played.view();
  assert.equal(live.countdown, "Next daily in 14h 22m");
  assert.equal(live.keep, "Come back tomorrow to keep your 3-day streak");
  const hidden = dailyChrome(live, "?daily=2026-12-01");
  assert.equal(hidden.countdown, null);
  assert.equal(hidden.keep, null);
  assert.equal(hidden.title, live.title);
  const saved = storage.getItem(DAILY_KEY);
  for (let i = 0; i < 4; i += 1) dailyChrome(played.view(), "?daily=2026-12-01");
  assert.equal(storage.getItem(DAILY_KEY), saved);
});

test("the daily clock paints once a minute and rolls the title over at 00:00 UTC", () => {
  const storage = memory([
    [
      DAILY_KEY,
      JSON.stringify({
        day: "2026-12-31",
        best: { frags: 2, wave: 1, time: 4 },
        currentStreak: 3,
        longestStreak: 3,
      }),
    ],
  ]);
  let now = new Date("2026-12-31T23:59:30.000Z");
  const book = createDailyBook(host(storage), () => now);
  const seen = [];
  let queued = null;
  let paints = 0;
  const clock = startDailyClock(
    (date) => {
      paints += 1;
      seen.push(dailyChrome(book.view(date), ""));
    },
    () => now,
    (fn, ms) => {
      queued = { fn, ms };
      return 7;
    },
    (id) => {
      assert.equal(id, 7);
      queued = null;
    },
  );
  assert.equal(paints, 1);
  assert.equal(queued.ms, 30_000);
  assert.equal(seen[0].title, "Daily · Thu Dec 31 · streak 3");
  assert.equal(seen[0].countdown, "Next daily in <1m");
  assert.equal(seen[0].keep, "Come back tomorrow to keep your 3-day streak");
  const before = storage.getItem(DAILY_KEY);
  for (let frame = 0; frame < 400; frame += 1) now = new Date(now.getTime() + 16);
  assert.equal(paints, 1, "frames repainted the countdown");
  assert.equal(storage.getItem(DAILY_KEY), before);
  now = new Date("2027-01-01T00:00:00.000Z");
  queued.fn();
  assert.equal(paints, 2);
  assert.equal(seen[1].title, "Streak 3 · play today to keep it");
  assert.equal(seen[1].countdown, null);
  assert.equal(seen[1].keep, null);
  assert.equal(queued.ms, 60_000);
  assert.equal(storage.getItem(DAILY_KEY), before);
  const noon = new Date("2026-06-15T12:00:00.000Z");
  assert.equal(dailyChrome(book.view(noon), "?daily=2020-01-01").countdown, null);
  const pending = queued.fn;
  clock.stop();
  assert.equal(queued, null);
  pending();
  assert.equal(paints, 2, "a stopped clock painted again");

  const line = { hidden: true, textContent: "" };
  assert.equal(paintOptionalLine(line, null), false);
  assert.equal(paintOptionalLine(line, "Next daily in 12h 0m"), true);
  assert.equal(line.hidden, false);
  assert.equal(paintOptionalLine(line, "Next daily in 12h 0m"), false);
  assert.equal(paintOptionalLine(line, null), true);
  assert.equal(line.textContent, "");
  assert.equal(line.hidden, true);
});

test("the frame loop does not paint the daily clock", () => {
  const main = fs.readFileSync(path.join(root, "src/main.ts"), "utf8");
  const start = main.indexOf("function frame(");
  const end = main.lastIndexOf("requestAnimationFrame(frame);");
  assert.ok(start > 0 && end > start);
  const body = main.slice(start, end);
  assert.equal(body.includes("refreshDaily"), false);
  assert.equal(body.includes("startDailyClock"), false);
  assert.equal(body.includes("dailyChrome"), false);
  assert.equal(body.includes("textContent"), false);
  assert.match(main, /startDailyClock\(/);
});
