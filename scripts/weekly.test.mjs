import assert from "node:assert/strict";
import test from "node:test";
import { DAILY_KEY } from "../src/daily.ts";
import { RECORD_KEY } from "../src/record.ts";
import { SCORES_KEY } from "../src/scores.ts";
import {
  ROUND_BANNER_SECONDS,
  ROUND_SECONDS,
  WEEKLY_KEY,
  WEEKLY_LEVELS,
  WEEKLY_MEDALS,
  createWeeklyBook,
  createWeeklyRun,
  isoWeekId,
  isoWeekMonday,
  levelsForWeek,
  parseWeeklyId,
  recordIfWeekly,
  roundBannerText,
  tickWeeklyRun,
  weeklyChallengeLine,
  weeklyChallengeUrl,
  weeklyGapLine,
  weeklyMedalFor,
  weeklyPlan,
  weeklyQuery,
  weeklyRoundLine,
  weeklySession,
  weeklyShareText,
  weeklyTitleLine,
  weeklyTotal,
} from "../src/weekly.ts";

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
    snapshot() {
      return Object.fromEntries(values);
    },
  };
}

function host(storage) {
  return { localStorage: storage };
}

test("ISO week ids follow UTC at the Sunday/Monday boundary and the year cut", () => {
  assert.equal(isoWeekId(new Date("2027-01-03T23:59:59Z")), "2026-W53");
  assert.equal(isoWeekId(new Date("2027-01-04T00:00:00Z")), "2027-W01");
  assert.equal(isoWeekId(new Date("2026-12-31T23:59:59Z")), "2026-W53");
  assert.equal(isoWeekId(new Date("2027-01-01T00:00:00Z")), "2026-W53");
  assert.equal(isoWeekId(new Date("2026-01-01T00:00:00Z")), "2026-W01");
  assert.equal(isoWeekId(new Date("2025-12-28T23:59:59Z")), "2025-W52");
  assert.equal(isoWeekId(new Date("2025-12-29T00:00:00Z")), "2026-W01");
  const lateEt = new Date("2027-01-03T23:30:00-05:00");
  assert.equal(isoWeekId(lateEt), "2027-W01");
  assert.equal(parseWeeklyId("2027-W01"), "2027-W01");
  assert.equal(parseWeeklyId("2026-W53"), "2026-W53");
  assert.equal(parseWeeklyId("2027-W53"), null);
  assert.equal(parseWeeklyId("2027-W00"), null);
  assert.equal(parseWeeklyId("2027-01"), null);
  assert.equal(parseWeeklyId("nope"), null);
  assert.equal(isoWeekMonday("2027-W01")?.toISOString(), "2027-01-04T00:00:00.000Z");
  assert.equal(isoWeekMonday("2026-W53")?.toISOString(), "2026-12-28T00:00:00.000Z");
});

test("the same week rolls the same rounds and seeds, and a later level leaves past weeks unchanged", () => {
  const a = weeklyPlan("2027-W01");
  const b = weeklyPlan("2027-W01");
  assert.deepEqual(a, b);
  assert.equal(a.rounds[0].level, "atrium");
  assert.equal(a.rounds[1].level, "yard");
  assert.equal(a.rounds[0].mutator, null);
  assert.equal(a.rounds[1].mutator, null);
  assert.ok(a.rounds[2].mutator);
  assert.ok(a.rounds[2].level === "atrium" || a.rounds[2].level === "yard");
  assert.notDeepEqual(weeklyPlan("2027-W01").rounds, weeklyPlan("2027-W02").rounds);
  assert.equal(weeklyPlan("2026-W53").week, "2026-W53");

  const seen = new Set();
  for (let n = 1; n <= 20; n += 1) {
    const week = `2027-W${String(n).padStart(2, "0")}`;
    const plan = weeklyPlan(week);
    assert.deepEqual(weeklyPlan(week), plan);
    seen.add(plan.rounds[2].level);
    seen.add(plan.rounds[2].mutator);
  }
  assert.equal(seen.has("atrium") || seen.has("yard"), true);

  const delayedYard = [
    { id: "atrium", since: "2020-W01" },
    { id: "yard", since: "2027-W10" },
  ];
  const pastBefore = weeklyPlan("2027-W01", [{ id: "atrium", since: "2020-W01" }]);
  const pastAfter = weeklyPlan("2027-W01", delayedYard);
  assert.deepEqual(
    pastAfter.rounds.map((round) => round.level),
    pastBefore.rounds.map((round) => round.level),
  );
  assert.deepEqual(levelsForWeek("2027-W01", delayedYard), ["atrium"]);
  assert.deepEqual(levelsForWeek("2027-W10", delayedYard), ["atrium", "yard"]);
  assert.equal(weeklyPlan("2027-W10", delayedYard).rounds[1].level, "yard");
  const livePast = weeklyPlan("2027-W01", WEEKLY_LEVELS);
  const livePastAgain = weeklyPlan("2027-W01", [
    ...WEEKLY_LEVELS,
    { id: "yard", since: "2027-W10" },
  ]);
  assert.deepEqual(livePast.rounds, livePastAgain.rounds);
});

test("round timer is 90 s, death ends a round early, and the run ends after round 3", () => {
  assert.equal(ROUND_SECONDS, 90);
  assert.equal(ROUND_BANNER_SECONDS, 2);
  let state = createWeeklyRun("2027-W01");
  let step = tickWeeklyRun(state, 89.9, false, 4);
  assert.equal(step.event, "none");
  assert.equal(step.state.round, 1);
  step = tickWeeklyRun(step.state, 0.1, false, 4);
  assert.equal(step.event, "advance");
  assert.equal(step.state.round, 2);
  assert.deepEqual(step.state.rounds, [4, 0, 0]);
  assert.equal(step.state.bannerLeft, ROUND_BANNER_SECONDS);

  step = tickWeeklyRun(step.state, 2, false, 0);
  assert.equal(step.event, "none");
  assert.equal(step.state.bannerLeft, 0);
  assert.equal(step.state.elapsed, 0);

  step = tickWeeklyRun(step.state, 1, true, 7);
  assert.equal(step.event, "advance");
  assert.equal(step.state.round, 3);
  assert.deepEqual(step.state.rounds, [4, 7, 0]);

  step = tickWeeklyRun(step.state, ROUND_BANNER_SECONDS, false, 0);
  step = tickWeeklyRun(step.state, 12, true, 3);
  assert.equal(step.event, "end");
  assert.equal(step.state.ended, true);
  assert.deepEqual(step.state.rounds, [4, 7, 3]);
  assert.equal(weeklyTotal(step.state.rounds), 14);
  assert.equal(roundBannerText(2, "yard"), "Round 2 of 3 · the Coolant Yard");
  assert.equal(roundBannerText(1, "atrium"), "Round 1 of 3 · the Atrium");
});

test("frag:weekly:v1 stores best, medal, and weeksPlayed, and leaves the other keys alone", () => {
  const clock = { t: new Date("2027-01-06T12:00:00Z") };
  const storage = memory([
    [SCORES_KEY, JSON.stringify({ wave: 4, frags: 19, time: 158 })],
    [RECORD_KEY, JSON.stringify({ medals: { atrium: "bronze", yard: null }, wave: 4, days: ["2027-01-05"] })],
    [DAILY_KEY, JSON.stringify({ day: "2027-01-06", best: { frags: 8, wave: 2, time: 40 }, currentStreak: 2, longestStreak: 3 })],
  ]);
  const before = storage.snapshot();
  const book = createWeeklyBook(host(storage), () => clock.t);

  assert.equal(book.view().best, null);
  assert.equal(book.view().weeksPlayed, 0);
  book.record({ total: 0, rounds: [0, 0, 0] });
  assert.equal(book.view().best, null, "a 0-frag total stored a weekly best");
  assert.equal(book.view().medal, null);
  assert.equal(book.view().weeksPlayed, 1);

  book.record({ total: 20, rounds: [8, 7, 5] });
  assert.equal(book.view().best.total, 20);
  assert.deepEqual(book.view().best.rounds, [8, 7, 5]);
  assert.equal(book.view().medal, weeklyMedalFor(20));
  assert.equal(book.view().weeksPlayed, 1);

  book.record({ total: 12, rounds: [4, 4, 4] });
  assert.equal(book.view().best.total, 20, "a lower total replaced the weekly best");

  clock.t = new Date("2027-01-11T00:00:00Z");
  assert.equal(isoWeekId(clock.t), "2027-W02");
  assert.equal(book.view().best, null, "a new week kept last week's best");
  assert.equal(book.view().medal, null);
  assert.equal(book.view().weeksPlayed, 1);
  book.record({ total: 9, rounds: [3, 3, 3] });
  assert.equal(book.view().weeksPlayed, 2);
  assert.equal(book.view().best.total, 9);

  const after = storage.snapshot();
  assert.equal(after[SCORES_KEY], before[SCORES_KEY]);
  assert.equal(after[RECORD_KEY], before[RECORD_KEY]);
  assert.equal(after[DAILY_KEY], before[DAILY_KEY]);
  const saved = JSON.parse(storage.getItem(WEEKLY_KEY));
  assert.equal(saved.week, "2027-W02");
  assert.equal(saved.best.total, 9);
  assert.equal(saved.weeksPlayed, 2);

  storage.setItem(WEEKLY_KEY, "{");
  const reset = createWeeklyBook(host(storage), () => clock.t);
  assert.equal(reset.view().best, null);
  assert.equal(reset.view().weeksPlayed, 0);
  assert.equal(storage.getItem(WEEKLY_KEY), null);
});

test("past or future week links write nothing, malformed weekly falls back, and challenge links round-trip", () => {
  const now = new Date("2027-01-06T12:00:00Z");
  const current = weeklySession("?weekly=2027-W01", now);
  assert.equal(current.active, true);
  assert.equal(current.record, true);
  assert.equal(current.plan.rounds[0].level, "atrium");

  const past = weeklySession("?weekly=2026-W53", now);
  assert.equal(past.active, true);
  assert.equal(past.record, false);
  const future = weeklySession("?weekly=2027-W02", now);
  assert.equal(future.record, false);

  const bad = weeklySession("?weekly=nope", now);
  assert.equal(bad.active, false);
  assert.equal(bad.malformed, true);
  const empty = weeklySession("?weekly=", now);
  assert.equal(empty.malformed, true);
  const plain = weeklySession("", now);
  assert.equal(plain.active, false);
  assert.equal(plain.malformed, false);

  const storage = memory();
  const book = createWeeklyBook(host(storage), () => now);
  assert.equal(recordIfWeekly(book, past, { total: 22, rounds: [8, 8, 6] }), null);
  assert.equal(recordIfWeekly(book, future, { total: 22, rounds: [8, 8, 6] }), null);
  assert.equal(storage.getItem(WEEKLY_KEY), null);
  const recorded = recordIfWeekly(book, current, { total: 22, rounds: [8, 8, 6] });
  assert.equal(recorded.best.total, 22);

  const href = weeklyChallengeUrl("2027-W01", 41);
  assert.equal(href, "https://frag.n6s.ai/?weekly=2027-W01&beat=41");
  const opened = weeklySession("?weekly=2027-W01&beat=41", now);
  assert.equal(opened.beat, 41);
  assert.equal(weeklyChallengeLine(opened.beat, opened.week), "Beat 41 · Weekly 2027-W01");
  assert.equal(weeklyQuery("2027-W01"), "weekly=2027-W01");
  assert.equal(WEEKLY_MEDALS.bronze < WEEKLY_MEDALS.silver && WEEKLY_MEDALS.silver < WEEKLY_MEDALS.gold, true);
  assert.deepEqual(WEEKLY_MEDALS, { bronze: 15, silver: 30, gold: 48 });
});

test("weekly title, recap gap, round lines, and share text stay on the medal table", () => {
  assert.equal(weeklyTitleLine({ week: "2027-W01", best: null, medal: null, weeksPlayed: 0 }), "Weekly · 2027-W01 · not played");
  assert.equal(
    weeklyTitleLine({ week: "2027-W01", best: { total: 22, rounds: [8, 8, 6] }, medal: "bronze", weeksPlayed: 1 }),
    "Weekly · 2027-W01 · best 22 · Bronze",
  );
  assert.equal(weeklyGapLine(12), "3 frags to Bronze");
  assert.equal(weeklyGapLine(15), "15 frags to Silver");
  assert.equal(weeklyGapLine(48), "Gold earned");
  const plan = weeklyPlan("2027-W01");
  assert.equal(weeklyRoundLine(plan.rounds[0]), "Round 1 · the Atrium");
  assert.equal(weeklyRoundLine(plan.rounds[1]), "Round 2 · the Coolant Yard");
  assert.match(weeklyRoundLine(plan.rounds[2]), /^Round 3 · the (Atrium|Coolant Yard) · /);
  const share = weeklyShareText("2027-W01", [4, 5, 3], 12, null);
  assert.equal(
    share,
    "https://frag.n6s.ai/?weekly=2027-W01&beat=12\nWeekly 2027-W01\nRound 1 · 4 frags\nRound 2 · 5 frags\nRound 3 · 3 frags\nTotal · 12 frags",
  );
  assert.equal(weeklyShareText("2027-W01", [8, 8, 6], 22, "bronze").endsWith("\nBronze"), true);
  assert.equal(
    weeklyShareText("2027-W01", [1, 0, 0], 1, null),
    "https://frag.n6s.ai/?weekly=2027-W01&beat=1\nWeekly 2027-W01\nRound 1 · 1 frag\nRound 2 · 0 frags\nRound 3 · 0 frags\nTotal · 1 frag",
  );
});
