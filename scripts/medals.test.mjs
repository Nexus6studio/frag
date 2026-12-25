import assert from "node:assert/strict";
import test from "node:test";
import { shareText } from "../src/challenge.ts";
import { DAILY_KEY, dailySession, utcDateKey } from "../src/daily.ts";
import { MEDAL_COLOR, MEDAL_TABLE, medalFor, medalGapLine, medalPaceLine, medalPaceRank, medalStamp } from "../src/medals.ts";
import { RECORD_KEY, awardMedal, createRecordBook, parseRecord, serviceLines } from "../src/record.ts";
import { CONSENT_KEY } from "../src/consent.ts";
import { SCORES_KEY, scoreLine } from "../src/scores.ts";
import { SETTINGS_KEY } from "../src/settings.ts";

const ATRIUM = [0, 14, 15, 34, 35, 59, 60];
const ATRIUM_MEDALS = [null, null, "bronze", "bronze", "silver", "silver", "gold"];
const YARD = [11, 12, 29, 30, 49, 50];
const YARD_MEDALS = [null, "bronze", "bronze", "silver", "silver", "gold"];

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

function dailyStored(day, streak) {
  return JSON.stringify({
    day,
    best: { frags: 2, wave: 1, time: 5 },
    currentStreak: streak,
    longestStreak: streak,
  });
}

function snapshot(storage) {
  return {
    scores: storage.getItem(SCORES_KEY),
    daily: storage.getItem(DAILY_KEY),
    settings: storage.getItem(SETTINGS_KEY),
    consent: storage.getItem(CONSENT_KEY),
  };
}

test("the recap names the next medal gap on Atrium and Coolant Yard", () => {
  assert.equal(medalGapLine("atrium", 0), "15 frags to Bronze");
  assert.equal(medalGapLine("atrium", 14), "1 frag to Bronze");
  assert.equal(medalGapLine("atrium", 15), "20 frags to Silver");
  assert.equal(medalGapLine("atrium", 34), "1 frag to Silver");
  assert.equal(medalGapLine("atrium", 35), "25 frags to Gold");
  assert.equal(medalGapLine("atrium", 59), "1 frag to Gold");
  assert.equal(medalGapLine("atrium", 60), "Gold earned");
  assert.equal(medalGapLine("atrium", 61), "Gold earned");
  assert.equal(medalGapLine("yard", 0), "12 frags to Bronze");
  assert.equal(medalGapLine("yard", 11), "1 frag to Bronze");
  assert.equal(medalGapLine("yard", 12), "18 frags to Silver");
  assert.equal(medalGapLine("yard", 29), "1 frag to Silver");
  assert.equal(medalGapLine("yard", 30), "20 frags to Gold");
  assert.equal(medalGapLine("yard", 49), "1 frag to Gold");
  assert.equal(medalGapLine("yard", 50), "Gold earned");
  assert.equal(medalGapLine("yard", 80), "Gold earned");
});

test("the live HUD medal-pace line follows the same table on Atrium and Coolant Yard", () => {
  const atrium = [
    [0, "0/15 BRONZE", "bronze"],
    [14, "14/15 BRONZE", "bronze"],
    [15, "15/35 SILVER", "silver"],
    [34, "34/35 SILVER", "silver"],
    [35, "35/60 GOLD", "gold"],
    [59, "59/60 GOLD", "gold"],
    [60, "GOLD", "gold"],
    [61, "GOLD", "gold"],
  ];
  const yard = [
    [0, "0/12 BRONZE", "bronze"],
    [11, "11/12 BRONZE", "bronze"],
    [12, "12/30 SILVER", "silver"],
    [29, "29/30 SILVER", "silver"],
    [30, "30/50 GOLD", "gold"],
    [49, "49/50 GOLD", "gold"],
    [50, "GOLD", "gold"],
    [51, "GOLD", "gold"],
  ];
  for (const [frags, line, rank] of atrium) {
    assert.equal(medalPaceLine("atrium", frags), line);
    assert.equal(medalPaceRank("atrium", frags), rank);
  }
  for (const [frags, line, rank] of yard) {
    assert.equal(medalPaceLine("yard", frags), line);
    assert.equal(medalPaceRank("yard", frags), rank);
  }
  assert.equal(medalPaceLine("atrium", Number.NaN), "0/15 BRONZE");
  assert.equal(medalPaceLine("yard", -3), "0/12 BRONZE");
  assert.equal(MEDAL_TABLE.atrium.bronze, 15);
  assert.equal(MEDAL_TABLE.yard.bronze, 12);
});

test("medal thresholds are one table and ignore mutators", () => {
  assert.deepEqual(MEDAL_TABLE.atrium, { bronze: 15, silver: 35, gold: 60 });
  assert.deepEqual(MEDAL_TABLE.yard, { bronze: 12, silver: 30, gold: 50 });
  assert.deepEqual(
    ATRIUM.map((frags) => medalFor("atrium", frags)),
    ATRIUM_MEDALS,
  );
  assert.deepEqual(
    YARD.map((frags) => medalFor("yard", frags)),
    YARD_MEDALS,
  );
  assert.equal(medalFor("atrium", 60), "gold");
  assert.equal(medalFor("yard", 50), "gold");
  assert.equal(medalStamp("bronze"), "BRONZE");
  assert.equal(medalStamp("silver"), "SILVER");
  assert.equal(medalStamp("gold"), "GOLD");
  assert.equal(MEDAL_COLOR.bronze, "#f5a623");
  assert.equal(MEDAL_COLOR.silver, "#b7bdc9");
  assert.equal(MEDAL_COLOR.gold, "#f0c36a");
});

test("free play, daily, and challenge runs award medals, and a 0-frag run earns nothing", () => {
  const now = new Date("2026-12-17T15:00:00Z");
  const day = utcDateKey(now);
  const stage = { hostname: "staging.example", dev: false };
  const free = dailySession("", now, 1, stage);
  const daily = dailySession(`?daily=${day}`, now, 1, stage);
  const challenge = dailySession("?level=yard&seed=8", now, 1, stage);
  assert.equal(free.persist, true);
  assert.equal(daily.persist, true);
  assert.equal(daily.record, true);
  assert.equal(challenge.persist, true);

  const storage = memory();
  const book = createRecordBook(host(storage));
  for (const session of [free, daily, challenge]) {
    const level = session.run.level;
    const frags = level === "yard" ? 12 : 15;
    const rank = awardMedal(book, {
      persist: session.persist,
      level,
      run: { wave: 2, frags, time: 9 },
      day,
    });
    assert.equal(rank, "bronze");
  }
  const stored = parseRecord(storage.getItem(RECORD_KEY));
  assert.equal(stored.medals.atrium, "bronze");
  assert.equal(stored.medals.yard, "bronze");
  assert.deepEqual(stored.days, [day]);

  const quiet = awardMedal(book, {
    persist: true,
    level: "atrium",
    run: { wave: 4, frags: 0, time: 30 },
    day,
  });
  assert.equal(quiet, null);
  assert.equal(medalFor("atrium", 0), null);
  assert.equal(parseRecord(storage.getItem(RECORD_KEY)).wave, 2);
  const card = shareText("atrium", 4, { wave: 1, frags: 0, time: 3 });
  assert.equal(card.includes("BRONZE"), false);
  assert.equal(card.includes("SILVER"), false);
  assert.equal(card.includes("GOLD"), false);
  const bronze = shareText("yard", 8, { wave: 3, frags: 12, time: 10 });
  assert.equal(bronze.endsWith("\nBRONZE"), true);
  assert.equal(bronze.split("\n")[1], scoreLine({ wave: 3, frags: 12, time: 10 }));
  assert.equal(scoreLine({ wave: 3, frags: 12, time: 10 }, "BRONZE"), "FRAG — Wave 3 | 12 frags | 00:10 | BRONZE");
});

test("the record keeps the best medal, the best wave, and UTC days, and leaves old keys alone", () => {
  const storage = memory([
    [SCORES_KEY, JSON.stringify({ wave: 8, frags: 4, time: 20 })],
    [DAILY_KEY, dailyStored("2026-12-16", 4)],
    [SETTINGS_KEY, JSON.stringify({ mute: false })],
    [CONSENT_KEY, JSON.stringify({ analytics: "denied" })],
  ]);
  const before = snapshot(storage);
  const book = createRecordBook(host(storage));
  const first = book.record({ level: "atrium", run: { wave: 2, frags: 60, time: 11 }, day: "2026-12-17" });
  assert.equal(first.medals.atrium, "gold");
  assert.equal(first.wave, 8);
  assert.deepEqual(first.days, ["2026-12-17"]);
  const later = book.record({ level: "atrium", run: { wave: 3, frags: 15, time: 4 }, day: "2026-12-17" });
  assert.equal(later.medals.atrium, "gold");
  assert.deepEqual(later.days, ["2026-12-17"]);
  const nextDay = book.record({ level: "yard", run: { wave: 9, frags: 30, time: 6 }, day: "2026-12-18" });
  assert.equal(nextDay.medals.yard, "silver");
  assert.equal(nextDay.medals.atrium, "gold");
  assert.equal(nextDay.wave, 9);
  assert.deepEqual(nextDay.days, ["2026-12-17", "2026-12-18"]);
  const reloaded = createRecordBook(host(storage)).read();
  assert.deepEqual(reloaded, nextDay);
  assert.deepEqual(snapshot(storage), before);
  const lines = serviceLines(host(storage));
  assert.equal(lines.atrium, "Atrium: Gold");
  assert.equal(lines.yard, "Coolant Yard: Silver");
  assert.equal(lines.wave, "Best wave: 9");
  assert.equal(lines.streak, "Longest streak: 4");
  assert.equal(lines.days, "Days played: 2");
});

test("a store with only the old keys derives wave and streak and shows no medals", () => {
  const storage = memory([
    [SCORES_KEY, JSON.stringify({ wave: 6, frags: 4, time: 12 })],
    [DAILY_KEY, dailyStored("2026-12-16", 5)],
  ]);
  const before = snapshot(storage);
  let lines;
  silence(() => {
    lines = serviceLines(host(storage));
  });
  assert.equal(lines.atrium, "Atrium: —");
  assert.equal(lines.yard, "Coolant Yard: —");
  assert.equal(lines.wave, "Best wave: 6");
  assert.equal(lines.streak, "Longest streak: 5");
  assert.equal(lines.days, "Days played: —");
  assert.equal(storage.getItem(RECORD_KEY), null);
  assert.deepEqual(snapshot(storage), before);
});

test("a corrupt record resets cleanly and a past day or mutator override writes nothing", () => {
  const storage = memory([
    [RECORD_KEY, "{not json"],
    [SCORES_KEY, JSON.stringify({ wave: 3, frags: 2, time: 8 })],
    [DAILY_KEY, dailyStored("2026-12-16", 2)],
    [SETTINGS_KEY, "kept"],
    [CONSENT_KEY, "kept"],
  ]);
  const before = snapshot(storage);
  let lines;
  silence(() => {
    lines = serviceLines(host(storage));
  });
  assert.equal(storage.getItem(RECORD_KEY), null);
  assert.equal(lines.wave, "Best wave: 3");
  assert.equal(lines.atrium, "Atrium: —");
  assert.deepEqual(snapshot(storage), before);

  const now = new Date("2026-12-17T15:00:00Z");
  const day = utcDateKey(now);
  const stage = { hostname: "staging.example", dev: false };
  const past = dailySession("?daily=2020-01-02&level=atrium&seed=3", now, 1, stage);
  const override = dailySession("?mutator=glass&seed=4", now, 1, stage);
  assert.equal(past.persist, false);
  assert.equal(override.persist, false);
  const book = createRecordBook(host(storage));
  for (const session of [past, override]) {
    const rank = awardMedal(book, {
      persist: session.persist,
      level: session.run.level,
      run: { wave: 1, frags: 60, time: 4 },
      day,
    });
    assert.equal(rank, "gold");
  }
  assert.equal(storage.getItem(RECORD_KEY), null);
  assert.deepEqual(snapshot(storage), before);
  assert.equal(shareText("atrium", 3, { wave: 1, frags: 60, time: 4 }).endsWith("\nGOLD"), true);
  assert.equal(shareText("atrium", 3, { wave: 1, frags: 14, time: 4 }).includes("BRONZE"), false);
});
