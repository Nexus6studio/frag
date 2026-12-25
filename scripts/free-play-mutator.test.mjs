import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  challengeLine,
  challengeUrl,
  parseChallenge,
  shareText,
} from "../src/challenge.ts";
import { dailyRoll, dailySession, utcDateKey } from "../src/daily.ts";
import { MUTATORS, mutatorName, parseMutatorId } from "../src/mutator.ts";
import { RECORD_KEY, awardMedal, createRecordBook } from "../src/record.ts";
import {
  RUN_CARD_HEIGHT,
  RUN_CARD_WIDTH,
  formatRunCard,
  renderRunCard,
} from "../src/run-card.ts";
import { SCORES_KEY, createScoreBook } from "../src/scores.ts";
import {
  FREE_PLAY_STANDARD,
  applyMutatorChoice,
  freePlayMutatorChoices,
  mutatorChoice,
  mutatorUrl,
} from "../src/title-menu.ts";

const root = path.resolve(import.meta.dirname, "..");
const prod = { hostname: "frag.n6s.ai", dev: false };
const stage = { hostname: "staging.example", dev: false };
const now = new Date("2026-12-17T12:00:00Z");

function memory(initial) {
  const values = new Map(initial ?? []);
  const writes = [];
  return {
    writes,
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      writes.push(key);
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
  const originalLog = console.log;
  console.error = (...args) => {
    errors.push(args.join(" "));
  };
  console.warn = (...args) => {
    errors.push(args.join(" "));
  };
  console.log = (...args) => {
    errors.push(args.join(" "));
  };
  try {
    return run();
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
    console.log = originalLog;
    assert.deepEqual(errors, []);
  }
}

function recordingCanvas() {
  const texts = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext(type) {
      if (type !== "2d") return null;
      return ctx;
    },
  };
  const ctx = {
    canvas,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    fillRect() {},
    strokeRect() {},
    fillText(text) {
      texts.push(String(text));
    },
    measureText(text) {
      return { width: String(text).length * 12 };
    },
  };
  return { canvas, texts };
}

test("Free Play mutator choices are Standard plus the mutator table", () => {
  const choices = freePlayMutatorChoices();
  assert.equal(choices[0]?.id, FREE_PLAY_STANDARD);
  assert.equal(choices[0]?.name, "Standard");
  assert.deepEqual(
    choices.slice(1).map((row) => ({ id: row.id, name: row.name })),
    MUTATORS.map((row) => ({ id: row.id, name: row.name })),
  );
  assert.equal(mutatorChoice(""), FREE_PLAY_STANDARD);
  assert.equal(mutatorChoice("?mutator=glass"), "glass");
  assert.equal(mutatorChoice("?mutator=nope"), FREE_PLAY_STANDARD);
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const menu = html.slice(html.indexOf('class="title-menu"'), html.indexOf('id="title-settings-panel"'));
  assert.match(menu, /id="title-level"/);
  const levelPanel = html.slice(html.indexOf('id="title-level-panel"'), html.indexOf('class="title-credits"'));
  assert.match(levelPanel, /id="title-mutator-choices"/);
  assert.match(html, /#title-mutator-choices button[\s\S]*border:\s*1px solid #00e5ff/i);
  assert.match(html, /#title-mutator-choices button\[aria-pressed="true"\][\s\S]*#ff2e9f/i);
  assert.match(html, /#title-play[\s\S]*#f5a623/i);
  assert.match(html, /#title-mutator-choices\s*\{[^}]*grid-template-columns:\s*repeat\(3,/);
  assert.match(html, /@media \(max-width: 720px\)[\s\S]*#title-mutator-choices[\s\S]*repeat\(2,/);
});

test("picking a Free Play mutator writes the url and Standard clears it", () => {
  assert.equal(mutatorUrl("", "/", "glass"), "/?mutator=glass");
  assert.equal(mutatorUrl("?level=yard", "/", "low-grav"), "/?level=yard&mutator=low-grav");
  assert.equal(mutatorUrl("?mutator=glass&level=yard", "/", FREE_PLAY_STANDARD), "/?level=yard");
  const visits = [];
  const location = {
    search: "",
    pathname: "/",
    assign(url) {
      visits.push(url);
    },
  };
  applyMutatorChoice(FREE_PLAY_STANDARD, location);
  assert.deepEqual(visits, []);
  applyMutatorChoice("rushers", location);
  assert.deepEqual(visits, ["/?mutator=rushers"]);
});

test("Standard Free Play still writes frag:scores:v1 and frag:record:v1", () => {
  const storage = memory();
  const session = dailySession("", now, 1, prod);
  assert.equal(session.mutator, null);
  assert.equal(session.persist, true);
  const scores = createScoreBook(host(storage));
  const record = createRecordBook(host(storage));
  const run = { wave: 3, frags: 15, time: 12 };
  if (session.persist) scores.record(run);
  awardMedal(record, { persist: session.persist, level: "atrium", run, day: utcDateKey(now) });
  assert.equal(storage.getItem(SCORES_KEY) !== null, true);
  assert.equal(storage.getItem(RECORD_KEY) !== null, true);
});

test("mutated Free Play does not overwrite Standard scores or medals", () => {
  const priorScores = JSON.stringify({ wave: 4, frags: 20, time: 30 });
  const priorRecord = JSON.stringify({
    medals: { atrium: "silver", yard: null },
    wave: 4,
    days: ["2026-12-16"],
  });
  const storage = memory([
    [SCORES_KEY, priorScores],
    [RECORD_KEY, priorRecord],
  ]);
  const session = dailySession("?mutator=glass", now, 1, prod);
  assert.equal(session.mutator, "glass");
  assert.equal(session.persist, false);
  const scores = createScoreBook(host(storage));
  const record = createRecordBook(host(storage));
  const run = { wave: 9, frags: 60, time: 40 };
  if (session.persist) scores.record(run);
  const rank = awardMedal(record, {
    persist: session.persist,
    level: "atrium",
    run,
    day: utcDateKey(now),
  });
  assert.equal(rank, "gold");
  assert.equal(storage.getItem(SCORES_KEY), priorScores);
  assert.equal(storage.getItem(RECORD_KEY), priorRecord);
  assert.deepEqual(storage.writes, []);
});

test("challenge urls round-trip a mutator and Standard omits it", () => {
  const mutated = challengeUrl("atrium", 7, 12, 3, null, "overcharge");
  assert.equal(mutated, "https://frag.n6s.ai/?level=atrium&seed=7&beat=12&wave=3&mutator=overcharge");
  const parsed = parseChallenge(new URL(mutated).search);
  assert.equal(parsed.mutator, "overcharge");
  const standard = challengeUrl("yard", 8, 4, 2);
  assert.equal(standard.includes("mutator="), false);
  assert.equal(parseChallenge(new URL(standard).search).mutator, null);
  const copied = shareText("atrium", 7, { wave: 3, frags: 12, time: 9 }, null, "overcharge");
  assert.equal(copied.split("\n")[0], mutated);
});

test("incoming mutated challenge banner names the mutator", () => {
  assert.equal(
    challengeLine("atrium", 12, 3, "Glass Cannon"),
    "Beat 12 frags · wave 3 · Atrium · Glass Cannon",
  );
  const parsed = parseChallenge("?level=yard&seed=8&beat=14&wave=5&mutator=blackout");
  assert.equal(
    challengeLine(parsed.level, parsed.beat, parsed.wave, mutatorName(parsed.mutator)),
    "Beat 14 frags · wave 5 · Coolant Yard · Blackout",
  );
  const plain = parseChallenge("?level=yard&seed=8&beat=14&wave=5");
  assert.equal(challengeLine(plain.level, plain.beat, plain.wave, mutatorName(plain.mutator)), "Beat 14 frags · wave 5 · Coolant Yard");
});

test("malformed mutator values fall back to Standard with no console output", () => {
  for (const raw of ["", "nope", "<script>", "Glass", "low grav", "standard"]) {
    silence(() => {
      assert.equal(parseMutatorId(raw), null, raw);
      assert.equal(mutatorChoice(`?mutator=${encodeURIComponent(raw)}`), FREE_PLAY_STANDARD, raw);
      const session = dailySession(`?mutator=${encodeURIComponent(raw)}`, now, 1, prod);
      assert.equal(session.mutator, null, raw);
      assert.equal(session.persist, true, raw);
      const challenge = dailySession(`?seed=4&mutator=${encodeURIComponent(raw)}`, now, 1, stage);
      assert.equal(challenge.mutator, null, raw);
    });
  }
});

test("a valid mutator applies on prod and staging Free Play and challenge links", () => {
  for (const hostName of [prod, stage]) {
    const free = dailySession("?mutator=low-grav", now, 1, hostName);
    assert.equal(free.mutator, "low-grav");
    const challenge = dailySession("?level=yard&seed=8&beat=3&wave=2&mutator=rushers", now, 1, hostName);
    assert.equal(challenge.mutator, "rushers");
    assert.equal(challenge.run.seed, 8);
  }
});

test("Daily on prod ignores ?mutator= and keeps the UTC day's mutator", () => {
  const day = utcDateKey(now);
  const roll = dailyRoll(day);
  const forced = dailySession(
    `?level=${roll.level}&seed=${roll.seed}&daily=${day}&mutator=glass`,
    now,
    1,
    prod,
  );
  assert.equal(forced.mutator, roll.mutator);
  assert.notEqual(forced.mutator, "glass");
  assert.equal(forced.record, true);
  assert.equal(forced.persist, true);
});

test("shareText and the PNG run card include the mutator only when one is active", () => {
  const run = { wave: 3, frags: 12, time: 9 };
  const plain = shareText("atrium", 7, run);
  assert.equal(plain.includes("Glass Cannon"), false);
  assert.equal(plain.includes("mutator="), false);
  const mutated = shareText("atrium", 7, run, null, "glass");
  assert.match(mutated, /mutator=glass/);
  assert.match(mutated, /Glass Cannon/);
  assert.equal(mutated.includes("Daily:"), false);

  const standardCard = formatRunCard({ level: "atrium", wave: 3, frags: 12, time: 9 });
  assert.equal(standardCard.mutator, null);
  const mutatedCard = formatRunCard({
    level: "atrium",
    wave: 3,
    frags: 12,
    time: 9,
    medal: "bronze",
    mutatorName: mutatorName("glass"),
  });
  assert.equal(mutatedCard.mutator, "Glass Cannon");
  const { canvas, texts } = recordingCanvas();
  renderRunCard(canvas, mutatedCard);
  assert.equal(canvas.width, RUN_CARD_WIDTH);
  assert.equal(canvas.height, RUN_CARD_HEIGHT);
  assert.equal(texts.includes("Glass Cannon"), true);
  const quiet = recordingCanvas();
  renderRunCard(quiet.canvas, standardCard);
  assert.equal(quiet.texts.includes("Glass Cannon"), false);
});
