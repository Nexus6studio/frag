import assert from "node:assert/strict";
import test from "node:test";
import {
  CONTRACTS,
  CONTRACTS_KEY,
  WEEKLY_CONTRACTS_ON_BUILD,
  applyContractRun,
  contractCompleteLines,
  contractPanelGroups,
  contractRowText,
  contractsSummary,
  contractsUiEnabled,
  emptyCounts,
  listedContracts,
  loadContracts,
  migrateContracts,
  parseContracts,
} from "../src/contracts.ts";
import { DAILY_KEY } from "../src/daily.ts";
import { RECORD_KEY } from "../src/record.ts";
import { SCORES_KEY } from "../src/scores.ts";
import { SETTINGS_KEY } from "../src/settings.ts";
import { CONSENT_KEY } from "../src/consent.ts";
import { WEEKLY_KEY } from "../src/weekly.ts";
import { noteKill, noteKnockback, resetRunTally, setFragSource, snapshotRunTally } from "../src/run-tally.ts";

const DAY = "2027-01-01";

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

function emptyTally() {
  return { carbine: 0, scatter: 0, burst: 0, knockbacks: 0, wisp: 0, hound: 0, rusher: 0 };
}

function run(storage, patch = {}) {
  return applyContractRun(host(storage), {
    day: DAY,
    level: "atrium",
    run: { wave: 1, frags: 1, time: 8 },
    mutator: null,
    standardFreePlay: true,
    daily: false,
    streak: 0,
    weeklyFinished: false,
    weeklyTotal: 0,
    weeklyRounds: [],
    wave: 1,
    tally: emptyTally(),
    ...patch,
  });
}

function otherKeys(storage) {
  return {
    scores: storage.getItem(SCORES_KEY),
    daily: storage.getItem(DAILY_KEY),
    record: storage.getItem(RECORD_KEY),
    weekly: storage.getItem(WEEKLY_KEY),
    settings: storage.getItem(SETTINGS_KEY),
    consent: storage.getItem(CONSENT_KEY),
  };
}

test("the table lists 24 contracts, and Weekly UI shows all 24", () => {
  assert.equal(CONTRACTS.length, 24);
  assert.equal(listedContracts(false).length, 22);
  assert.equal(listedContracts(true).length, 24);
  assert.equal(WEEKLY_CONTRACTS_ON_BUILD, true);
  assert.equal(contractsSummary({ done: {}, counts: emptyCounts() }).line, "Contracts 0 of 24");
  assert.equal(contractsSummary({ done: {}, counts: emptyCounts() }, true).line, "Contracts 0 of 24");
  assert.deepEqual(
    CONTRACTS.map((row) => row.name),
    [
      "Atrium Bronze",
      "Atrium Gold",
      "Coolant Yard Bronze",
      "Coolant Yard Gold",
      "Silver on both levels",
      "Gold on both levels",
      "Gold with Low Grav",
      "Gold with Glass Cannon",
      "Gold with Rusher Rush",
      "Gold with Overcharge",
      "Gold with Blackout",
      "First Daily",
      "3-day streak",
      "7-day streak",
      "Finish a Weekly Gauntlet",
      "Weekly Gold",
      "100 carbine frags",
      "100 scattergun frags",
      "25 charged burst frags",
      "50 scattergun knockbacks",
      "100 WISP-4 drones",
      "50 UNIT-7 Hounds",
      "50 Cyber-Ganger Rushers",
      "Reach wave 10",
    ],
  );
});

test("each of the 24 rules completes from a counted run", () => {
  const cases = [
    ["atrium-bronze", { run: { wave: 1, frags: 15, time: 8 } }],
    ["atrium-gold", { run: { wave: 1, frags: 60, time: 8 } }],
    ["yard-bronze", { level: "yard", run: { wave: 1, frags: 12, time: 8 } }],
    ["yard-gold", { level: "yard", run: { wave: 1, frags: 50, time: 8 } }],
    ["gold-low-grav", { mutator: "low-grav", standardFreePlay: false, run: { wave: 1, frags: 60, time: 8 } }],
    ["gold-glass", { mutator: "glass", standardFreePlay: false, run: { wave: 1, frags: 60, time: 8 } }],
    ["gold-rushers", { mutator: "rushers", standardFreePlay: false, run: { wave: 1, frags: 60, time: 8 } }],
    ["gold-overcharge", { mutator: "overcharge", standardFreePlay: false, run: { wave: 1, frags: 60, time: 8 } }],
    ["gold-blackout", { mutator: "blackout", standardFreePlay: false, run: { wave: 1, frags: 60, time: 8 } }],
    ["first-daily", { daily: true, standardFreePlay: false }],
    ["streak-3", { daily: true, standardFreePlay: false, streak: 3 }],
    ["streak-7", { daily: true, standardFreePlay: false, streak: 7 }],
    [
      "weekly-finish",
      {
        weeklyFinished: true,
        weeklyTotal: 4,
        weeklyRounds: [
          { level: "atrium", frags: 2, mutator: null },
          { level: "yard", frags: 1, mutator: null },
          { level: "atrium", frags: 1, mutator: "glass" },
        ],
        run: { wave: 2, frags: 4, time: 8 },
        standardFreePlay: false,
      },
    ],
    [
      "weekly-gold",
      {
        weeklyFinished: true,
        weeklyTotal: 48,
        weeklyRounds: [
          { level: "atrium", frags: 16, mutator: null },
          { level: "yard", frags: 16, mutator: null },
          { level: "atrium", frags: 16, mutator: "glass" },
        ],
        run: { wave: 2, frags: 48, time: 8 },
        standardFreePlay: false,
      },
    ],
    ["carbine-100", { tally: { ...emptyTally(), carbine: 100 } }],
    ["scatter-100", { tally: { ...emptyTally(), scatter: 100 } }],
    ["burst-25", { tally: { ...emptyTally(), burst: 25, carbine: 25 } }],
    ["knockback-50", { tally: { ...emptyTally(), knockbacks: 50 } }],
    ["wisp-100", { tally: { ...emptyTally(), wisp: 100 } }],
    ["hound-50", { tally: { ...emptyTally(), hound: 50 } }],
    ["rusher-50", { tally: { ...emptyTally(), rusher: 50 } }],
    ["wave-10", { run: { wave: 10, frags: 1, time: 8 }, wave: 10 }],
  ];

  for (const [id, patch] of cases) {
    const storage = memory();
    const result = run(storage, patch);
    assert.equal(result.state.done[id], DAY, id);
  }

  const silver = memory();
  run(silver, { run: { wave: 1, frags: 35, time: 8 } });
  const bothSilver = run(silver, { level: "yard", run: { wave: 1, frags: 30, time: 8 } });
  assert.equal(bothSilver.state.done["silver-both"], DAY);

  const gold = memory();
  run(gold, { run: { wave: 1, frags: 60, time: 8 }, standardFreePlay: false, daily: true });
  const bothGold = run(gold, {
    level: "yard",
    run: { wave: 1, frags: 50, time: 8 },
    standardFreePlay: false,
    daily: true,
  });
  assert.equal(bothGold.state.done["gold-both"], DAY);
});

test("Silver on both levels needs Standard Free Play, and a Daily silver does not count", () => {
  const storage = memory();
  run(storage, { run: { wave: 1, frags: 35, time: 8 }, standardFreePlay: false, daily: true });
  const yard = run(storage, {
    level: "yard",
    run: { wave: 1, frags: 30, time: 8 },
    standardFreePlay: false,
    daily: true,
  });
  assert.equal(yard.state.done["silver-both"], undefined);
  assert.equal(yard.state.done["atrium-bronze"], DAY);
});

test("a 0-frag run adds nothing and writes no contracts key", () => {
  const storage = memory();
  const result = run(storage, { run: { wave: 10, frags: 0, time: 8 }, wave: 10, tally: { ...emptyTally(), wisp: 4 } });
  assert.deepEqual(result.newly, []);
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
  const weekly = run(storage, {
    weeklyFinished: true,
    weeklyTotal: 0,
    run: { wave: 3, frags: 0, time: 8 },
    tally: { ...emptyTally(), wisp: 2 },
  });
  assert.equal(weekly.state.done["weekly-finish"], undefined);
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
});

test("a past or future weekly finish writes no contracts, and other keys stay put", () => {
  const storage = memory([
    [SCORES_KEY, JSON.stringify({ wave: 2, frags: 3, time: 9 })],
    [WEEKLY_KEY, JSON.stringify({ week: "2026-W53", best: null, medal: null, weeksPlayed: 1 })],
  ]);
  const before = otherKeys(storage);
  const result = run(storage, {
    weeklyFinished: true,
    weeklyRecord: false,
    weeklyTotal: 5,
    weeklyRounds: [
      { level: "atrium", frags: 2, mutator: null },
      { level: "yard", frags: 2, mutator: null },
      { level: "yard", frags: 1, mutator: "blackout" },
    ],
    run: { wave: 2, frags: 5, time: 8 },
    standardFreePlay: false,
  });
  assert.equal(result.state.done["weekly-finish"], undefined);
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
  assert.deepEqual(otherKeys(storage), before);
});

test("challenge, past-day, and mutator override runs still count", () => {
  const challenge = memory();
  const challenged = run(challenge, { standardFreePlay: false, run: { wave: 1, frags: 15, time: 8 } });
  assert.equal(challenged.state.done["atrium-bronze"], DAY);

  const past = memory();
  const pastDay = run(past, { daily: true, standardFreePlay: false, run: { wave: 1, frags: 2, time: 8 } });
  assert.equal(pastDay.state.done["first-daily"], DAY);

  const over = memory();
  const gold = run(over, {
    mutator: "low-grav",
    standardFreePlay: false,
    run: { wave: 1, frags: 60, time: 8 },
  });
  assert.equal(gold.state.done["gold-low-grav"], DAY);
});

test("migration marks medals, streak, and best wave, and leaves other keys byte-identical", () => {
  const storage = memory([
    [
      RECORD_KEY,
      JSON.stringify({
        medals: { atrium: "gold", yard: "silver" },
        wave: 6,
        days: ["2026-12-30"],
      }),
    ],
    [SCORES_KEY, JSON.stringify({ wave: 10, frags: 40, time: 90 })],
    [
      DAILY_KEY,
      JSON.stringify({
        day: "2026-12-31",
        best: { frags: 8, wave: 2, time: 20 },
        currentStreak: 7,
        longestStreak: 7,
      }),
    ],
    [SETTINGS_KEY, JSON.stringify({ mute: false })],
    [CONSENT_KEY, JSON.stringify({ analytics: "denied" })],
    [WEEKLY_KEY, JSON.stringify({ week: "2026-W53", best: null, medal: null, weeksPlayed: 1 })],
  ]);
  const before = otherKeys(storage);
  const migrated = migrateContracts(host(storage), DAY);
  assert.equal(migrated.done["atrium-bronze"], DAY);
  assert.equal(migrated.done["atrium-gold"], DAY);
  assert.equal(migrated.done["yard-bronze"], DAY);
  assert.equal(migrated.done["yard-gold"], undefined);
  assert.equal(migrated.done["gold-both"], undefined);
  assert.equal(migrated.done["silver-both"], undefined);
  assert.equal(migrated.done["first-daily"], DAY);
  assert.equal(migrated.done["streak-3"], DAY);
  assert.equal(migrated.done["streak-7"], DAY);
  assert.equal(migrated.done["wave-10"], DAY);
  assert.equal(migrated.counts.carbine, 0);
  assert.equal(migrated.counts.wisp, 0);
  const loaded = loadContracts(host(storage));
  assert.ok(loaded.done["wave-10"]);
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
  assert.deepEqual(otherKeys(storage), before);

  const bothGold = memory([
    [RECORD_KEY, JSON.stringify({ medals: { atrium: "gold", yard: "gold" }, wave: 4, days: [] })],
  ]);
  assert.equal(migrateContracts(host(bothGold), DAY).done["gold-both"], DAY);
});

test("corrupt contracts reset cleanly and other keys stay byte-identical", () => {
  const storage = memory([
    [CONTRACTS_KEY, "{not json"],
    [SCORES_KEY, JSON.stringify({ wave: 3, frags: 2, time: 8 })],
    [DAILY_KEY, JSON.stringify({ day: "2027-01-01", best: { frags: 2, wave: 1, time: 5 }, currentStreak: 1, longestStreak: 1 })],
    [RECORD_KEY, JSON.stringify({ medals: { atrium: "bronze", yard: null }, wave: 2, days: ["2027-01-01"] })],
  ]);
  const before = otherKeys(storage);
  const loaded = loadContracts(host(storage));
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
  assert.ok(loaded.done["atrium-bronze"]);
  assert.ok(loaded.done["first-daily"]);
  assert.deepEqual(otherKeys(storage), before);
  assert.equal(parseContracts("{nope"), null);
  assert.equal(parseContracts(JSON.stringify({ done: { "no-such": DAY }, counts: emptyCounts() })), null);
});

test("a reload mid-run cannot double count, and a second finished run adds again", () => {
  resetRunTally();
  setFragSource("carbine");
  noteKill("wisp");
  noteKnockback();
  const live = snapshotRunTally();
  assert.equal(live.carbine, 1);
  assert.equal(live.wisp, 1);
  assert.equal(live.knockbacks, 1);

  const storage = memory();
  assert.equal(storage.getItem(CONTRACTS_KEY), null);
  resetRunTally();
  const afterReload = loadContracts(host(storage));
  assert.equal(afterReload.counts.carbine, 0);
  assert.equal(storage.getItem(CONTRACTS_KEY), null);

  const first = run(storage, { tally: live, run: { wave: 1, frags: 1, time: 8 } });
  assert.equal(first.state.counts.carbine, 1);
  const second = run(storage, { tally: live, run: { wave: 1, frags: 1, time: 8 } });
  assert.equal(second.state.counts.carbine, 2);
});

test("the panel lists every shown contract with a date or a counter", () => {
  const state = {
    done: { "atrium-bronze": DAY },
    counts: { ...emptyCounts(), carbine: 38 },
  };
  assert.equal(contractRowText(state, "atrium-bronze"), `Atrium Bronze · ${DAY}`);
  assert.equal(contractRowText(state, "carbine-100"), "100 carbine frags · 38 / 100");
  assert.equal(contractRowText(state, "wave-10"), "Reach wave 10");
  const groups = contractPanelGroups(state, true);
  assert.deepEqual(
    groups.map((group) => group.name),
    ["Levels", "Mutators", "Daily", "Weekly", "Weapons", "Enemies", "Runs"],
  );
  assert.equal(groups.reduce((n, group) => n + group.rows.length, 0), 24);
  assert.equal(contractPanelGroups(state, false).reduce((n, group) => n + group.rows.length, 0), 22);
});

test("contracts UI is on for local and staging hosts, and off on prod", () => {
  assert.equal(contractsUiEnabled({ hostname: "localhost", search: "" }), true);
  assert.equal(contractsUiEnabled({ hostname: "127.0.0.1", search: "" }), true);
  assert.equal(contractsUiEnabled({ hostname: "blue-rock.azurestaticapps.net", search: "" }), true);
  assert.equal(contractsUiEnabled({ hostname: "preview.azurestaticapps.net", search: "" }), true);
  assert.equal(contractsUiEnabled({ hostname: "frag.n6s.ai", search: "" }), false);
  assert.equal(contractsUiEnabled({ hostname: "frag.n6s.ai", search: "?contracts=1" }), false);
  assert.equal(contractsUiEnabled({ hostname: "example.com", search: "?contracts=1" }), true);
  assert.equal(contractsUiEnabled({ hostname: "example.com", search: "" }), false);
});

test("burst frags count as carbine frags, and recap lines cap at two names", () => {
  resetRunTally();
  setFragSource("burst");
  noteKill("hound");
  const tally = snapshotRunTally();
  assert.equal(tally.burst, 1);
  assert.equal(tally.carbine, 1);
  assert.equal(tally.hound, 1);
  assert.deepEqual(contractCompleteLines(["atrium-bronze"]), ["Contract complete: Atrium Bronze"]);
  assert.deepEqual(contractCompleteLines(["atrium-bronze", "wave-10", "first-daily"]), [
    "Contract complete: Atrium Bronze",
    "Contract complete: Reach wave 10",
    "and 1 more",
  ]);
});
