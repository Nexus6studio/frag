import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ATRIUM_JUMP_PADS, ATRIUM_SPAWN, createAtriumHull, needsRespawn, stepAtrium } from "../src/atrium.ts";
import { challengeUrl, parseChallenge, shareText } from "../src/challenge.ts";
import { createFight } from "../src/fight.ts";
import { createCallouts } from "../src/hud/callouts.ts";
import { deathRecapText } from "../src/hud/model.ts";
import { createHitboxWorld } from "../src/hitbox.ts";
import {
  DAILY_KEY,
  createDailyBook,
  dailyRoll,
  dailySession,
  paintOptionalLine,
  recordIfDaily,
  titleMutatorId,
  utcDateKey,
} from "../src/daily.ts";
import {
  GRAVITY,
  JUMP_SPEED,
  SIM_DT,
  createMoveState,
  flatHull,
  stepMovement,
} from "../src/move.ts";
import {
  MUTATORS,
  brightenHex,
  brightenRgb,
  lightScale,
  mutatorLabel,
  outlineScale,
  padLaunchScale,
  setActiveMutator,
} from "../src/mutator.ts";
import { applyDamage } from "../src/pickups.ts";
import { damagePlayer } from "../src/player/hurt.ts";
import { createPlayerState } from "../src/player/state.ts";
import { QUILL_BURST_COOLDOWN, QUILL_BURST_COST, QUILL_BURST_DAMAGE, QUILL_CHARGE, createQuill } from "../src/quill.ts";
import { RUSHER_LUNGE_SPEED, RUSHER_SPEED, createRusherSim } from "../src/rusher.ts";
import { SCORES_KEY, createScoreBook } from "../src/scores.ts";
import { canisterEnemyDamage, canisterSelfDamage } from "../src/canister.ts";
import { WISP_HP, WISP_VISOR_AGGRO, WISP_VISOR_IDLE, createWispSim } from "../src/wisp.ts";
import { createEnforcerSim } from "../src/enforcer.ts";
import { ENFORCER_ARMOR, ENFORCER_HP } from "../src/enforcer.ts";
import { waveSpawnCounts } from "../src/waves.ts";
import { yardWavePlan } from "../src/yard-waves.ts";
import {
  YARD_BOUNDS,
  YARD_DECK_Y,
  YARD_JUMP_PADS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_WISP_SEEDS,
  createYardHull,
  stepYard,
  yardNeedsRespawn,
} from "../src/yard.ts";
import { YARD_OPENING_GRACE } from "../src/yard-waves.ts";

const root = path.resolve(import.meta.dirname, "..");

const MAIN_ROLLS = {
  "2026-12-17": { level: "atrium", seed: 1670654741, mutator: "blackout" },
  "2026-12-31": { level: "atrium", seed: 162019164, mutator: "rushers" },
  "2027-01-01": { level: "yard", seed: 1396624253, mutator: "overcharge" },
  "2028-02-29": { level: "yard", seed: 686823142, mutator: "glass" },
};

function use(id) {
  setActiveMutator(id);
}

function memory() {
  const values = new Map();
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
    return run();
  } finally {
    console.error = originalError;
    console.warn = originalWarn;
    assert.deepEqual(errors, []);
  }
}

test("fixed dates pick one mutator, and seed and level match main", () => {
  for (const [day, want] of Object.entries(MAIN_ROLLS)) {
    const roll = dailyRoll(day);
    assert.equal(roll.level, want.level, day);
    assert.equal(roll.seed, want.seed, day);
    assert.equal(roll.mutator, want.mutator, day);
    assert.deepEqual(dailyRoll(day), roll);
  }

  const lateEt = new Date("2026-12-17T20:30:00-05:00");
  const morningUtc = new Date("2026-12-18T01:30:00Z");
  assert.equal(utcDateKey(lateEt), "2026-12-18");
  assert.deepEqual(dailyRoll(utcDateKey(lateEt)), dailyRoll(utcDateKey(morningUtc)));
  assert.equal(dailyRoll("2026-12-17").mutator, "blackout");

  const script = `
    import { dailyRoll, utcDateKey } from "./src/daily.ts";
    const days = ["2026-12-17", "2026-12-31", "2027-01-01", "2028-02-29"];
    const out = {};
    for (const day of days) {
      const roll = dailyRoll(day);
      out[day] = { level: roll.level, seed: roll.seed, mutator: roll.mutator };
    }
    const boundary = new Date("2026-12-31T23:30:00-05:00");
    out.boundary = utcDateKey(boundary);
    process.stdout.write(JSON.stringify(out));
  `;
  const rolls = ["UTC", "America/New_York", "Pacific/Kiritimati"].map((tz) => {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, TZ: tz },
    });
    assert.equal(result.status, 0, `${tz}\n${result.stderr}`);
    return JSON.parse(result.stdout);
  });
  assert.deepEqual(rolls[1], rolls[0]);
  assert.deepEqual(rolls[2], rolls[0]);
  assert.equal(rolls[0].boundary, "2027-01-01");
});

test("sixty UTC days use every mutator and none takes more than 40 percent", () => {
  const counts = new Map(MUTATORS.map((row) => [row.id, 0]));
  for (let n = 0; n < 60; n += 1) {
    const day = utcDateKey(new Date(Date.UTC(2026, 11, 17 + n)));
    const id = dailyRoll(day).mutator;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const row of MUTATORS) {
    const count = counts.get(row.id) ?? 0;
    assert.ok(count >= 1, `${row.id} missing in 60 days`);
    assert.ok(count / 60 <= 0.4, `${row.id} is ${count}/60`);
  }
});

test("the title mutator follows the UTC clock and an override replaces it", () => {
  const nye = new Date("2026-12-31T23:59:00Z");
  const year = new Date("2027-01-01T00:00:00Z");
  assert.equal(titleMutatorId("", nye), "rushers");
  assert.equal(titleMutatorId("", year), "overcharge");
  assert.equal(titleMutatorId("?mutator=glass", nye, { hostname: "preview.example" }), "glass");
  assert.equal(titleMutatorId("?mutator=glass", nye, { hostname: "frag.n6s.ai" }), "rushers");
  const line = { hidden: true, textContent: "" };
  assert.equal(paintOptionalLine(line, mutatorLabel("low-grav")), true);
  assert.equal(line.textContent, "Daily: Low Grav");
  assert.equal(line.hidden, false);
  assert.equal(line.textContent.includes("<"), false);
});

test("each mutator applies its table values", () => {
  try {
    const low = MUTATORS.find((row) => row.id === "low-grav");
    use("low-grav");
    assert.equal(JUMP_SPEED * low.jump, 10.2);
    assert.equal(GRAVITY * low.gravity, 12);
    assert.equal(padLaunchScale(), Math.sqrt(0.6));
    let state = createMoveState({ x: 0, y: 0, z: 0 });
    state = stepMovement(state, { forward: 0, strafe: 0, jump: true, yawDeg: 0 }, SIM_DT, flatHull());
    let peak = state.position.y;
    for (let i = 0; i < 120 * 4 && !(state.grounded && peak > 1); i += 1) {
      state = stepMovement(state, { forward: 0, strafe: 0, jump: false, yawDeg: 0 }, SIM_DT, flatHull());
      if (state.position.y > peak) peak = state.position.y;
    }
    const apex = (10.2 * 10.2) / (2 * 12);
    assert.ok(Math.abs(peak - apex) < 0.08, `low grav apex ${peak} expected ${apex}`);

    const glass = MUTATORS.find((row) => row.id === "glass");
    assert.equal(glass.name, "Glass Cannon");
    assert.equal(glass.playerDamage, 1.5);
    assert.equal(glass.enemyDamage, 2);
    use(null);
    const plain = applyDamage(30, 100, 80);
    use("glass");
    const player = createPlayerState({ hp: 100, armor: 80 });
    damagePlayer(player, 30);
    const taken = applyDamage(30 * glass.playerDamage, 100, 80);
    assert.equal(taken.absorbed, plain.absorbed * glass.playerDamage);
    assert.equal(taken.hpLoss, plain.hpLoss * glass.playerDamage);
    assert.equal(player.get().hp, taken.hp);
    assert.equal(player.get().armor, taken.armor);
    const self = canisterSelfDamage(0);
    const blasted = createPlayerState({ hp: 100, armor: 50 });
    damagePlayer(blasted, self);
    const selfTaken = applyDamage(self * glass.playerDamage, 100, 50);
    assert.equal(blasted.get().hp, selfTaken.hp);
    assert.equal(blasted.get().armor, selfTaken.armor);

    const hull = createAtriumHull();
    const feet = { x: ATRIUM_SPAWN.x, y: ATRIUM_SPAWN.y, z: ATRIUM_SPAWN.z };
    const wisps = createWispSim({ hull, player: createPlayerState({ hp: 500 }), hitboxes: createHitboxWorld(), origin: ATRIUM_SPAWN });
    let stepped = 0;
    while (wisps.aliveCount() < 1 && stepped < 2) {
      wisps.update(SIM_DT, feet);
      stepped += SIM_DT;
    }
    const drone = wisps.drones.find((unit) => unit.alive);
    const before = drone.hp;
    wisps.hurt(drone.index, 10);
    assert.equal(before - drone.hp, 10 * glass.enemyDamage);
    const far = canisterEnemyDamage(4.2);
    assert.ok(far > 0 && far * glass.enemyDamage < drone.hp);
    const mid = drone.hp;
    wisps.hurt(drone.index, far);
    assert.ok(
      Math.abs(mid - drone.hp - far * glass.enemyDamage) < 1e-6,
      `canister chip ${mid - drone.hp} vs ${far * glass.enemyDamage}`,
    );

    const enforcers = createEnforcerSim({
      hull,
      player: createPlayerState({ hp: 500 }),
      hitboxes: createHitboxWorld(),
      grace: 0,
    });
    enforcers.place(0, { x: 0, y: 0, z: -6 });
    const hound = enforcers.units[0];
    assert.equal(hound.hp, ENFORCER_HP);
    assert.equal(hound.armor, ENFORCER_ARMOR);
    const hit = 9;
    const armorBefore = applyDamage(hit, hound.hp, hound.armor);
    enforcers.hurt(0, hit);
    const armorAfter = applyDamage(hit * glass.enemyDamage, ENFORCER_HP, ENFORCER_ARMOR);
    assert.equal(hound.armor, armorAfter.armor);
    assert.equal(ENFORCER_ARMOR - hound.armor, (ENFORCER_ARMOR - armorBefore.armor) * glass.enemyDamage);
    assert.equal(hound.hp, armorAfter.hp);

    use(null);
    assert.equal(waveSpawnCounts(1).rushers, 0);
    assert.equal(yardWavePlan(1).rushers, 0);
    use("rushers");
    assert.equal(waveSpawnCounts(1).rushers, 1);
    assert.equal(yardWavePlan(1).rushers, 1);
    assert.equal(waveSpawnCounts(2).rushers, 1);
    assert.equal(yardWavePlan(3).rushers, 1);
    assert.equal(RUSHER_SPEED * 1.2, 7.68);
    assert.equal(RUSHER_LUNGE_SPEED, 9.2);
    const open = { boxes: [{ min: { x: -40, y: -1, z: -40 }, max: { x: 40, y: 0, z: 40 } }], ramps: [] };
    const travel = (id) => {
      use(id);
      const sim = createRusherSim({
        hull: open,
        player: createPlayerState({ hp: 500 }),
        hitboxes: createHitboxWorld(),
        grace: 0,
      });
      sim.place(0, { x: 0, y: 0, z: -30 });
      const there = { x: 0, y: 0, z: 0 };
      let t = 0;
      while (t < 1.2) {
        sim.update(SIM_DT, there);
        t += SIM_DT;
      }
      const start = sim.units[0].position.z;
      t = 0;
      while (t < 0.4) {
        sim.update(SIM_DT, there);
        t += SIM_DT;
      }
      return Math.abs(sim.units[0].position.z - start) / 0.4;
    };
    const slow = travel(null);
    const fast = travel("rushers");
    assert.ok(Math.abs(slow - RUSHER_SPEED) < 0.35, `cruise ${slow}`);
    assert.ok(Math.abs(fast - RUSHER_SPEED * 1.2) < 0.35, `rush cruise ${fast}`);
    assert.ok(Math.abs(fast / slow - 1.2) < 0.08, `rusher speed ${fast} vs ${slow}`);

    use("overcharge");
    assert.equal(QUILL_CHARGE * 0.5, 0.225);
    assert.equal(QUILL_BURST_DAMAGE, 18);
    assert.equal(QUILL_BURST_COST, 5);
    assert.equal(QUILL_BURST_COOLDOWN, 0.8);
    const charge = (id, seconds) => {
      use(id);
      const quill = createQuill({ hull, player: createPlayerState(), hitboxes: createHitboxWorld() });
      const before = quill.mag;
      quill.update(seconds, {
        fire: false,
        presses: 0,
        reload: false,
        alt: true,
        origin: { x: 0, y: 1, z: 0 },
        direction: { x: 0, y: 0, z: -1 },
      });
      return { fired: quill.shotsFired, spent: before - quill.mag };
    };
    assert.equal(charge("overcharge", 0.2).fired, 0);
    const half = charge("overcharge", 0.225);
    assert.ok(half.fired >= 3, `overcharge fired ${half.fired}`);
    assert.equal(half.spent, QUILL_BURST_COST);
    assert.equal(charge(null, 0.225).fired, 0);
    assert.ok(charge(null, 0.45).fired >= 3);

    use("blackout");
    assert.equal(lightScale(), 0.35);
    assert.equal(0.55 * lightScale(), 0.1925);
    assert.equal(0.85 * lightScale(), 0.2975);
    assert.equal(outlineScale(), 1.5);
    assert.equal(brightenHex(WISP_VISOR_IDLE), 0x50ffff);
    assert.equal(brightenHex(WISP_VISOR_AGGRO), 0xff3f3f);
    assert.equal(brightenHex(0xff4a1a), 0xff6f27);
    const slit = brightenRgb([1, 0.16, 0.55], 1.5);
    assert.equal(slit[0], 1);
    assert.equal(slit[1], 0.24);
    assert.ok(Math.abs(slit[2] - 0.825) < 1e-9);
    use(null);
    assert.equal(brightenHex(WISP_VISOR_IDLE), WISP_VISOR_IDLE);
    assert.equal(lightScale(), 1);
    assert.equal(outlineScale(), 1);
  } finally {
    use(null);
  }
});

test("challenge links carry a mutator, and bad values play with none", () => {
  const day = "2026-12-17";
  const roll = dailyRoll(day);
  const url = challengeUrl(roll.level, roll.seed, 4, 2, day);
  assert.equal(url.includes(`mutator=${roll.mutator}`), true);
  assert.equal(url.includes("daily=2026-12-17"), true);
  const now = new Date("2026-12-17T12:00:00Z");
  const prod = { hostname: "frag.n6s.ai", dev: false };
  const live = silence(() => dailySession(new URL(url).search, now, 9, prod));
  assert.equal(live.mutator, "blackout");
  assert.equal(live.record, true);
  assert.equal(live.persist, true);
  assert.equal(live.run.level, roll.level);
  assert.equal(live.run.seed, roll.seed);

  const later = new Date("2026-12-20T12:00:00Z");
  const storage = memory();
  const book = createDailyBook({ localStorage: storage }, () => later);
  const scores = createScoreBook({ localStorage: storage });
  const past = silence(() => dailySession(`?daily=${day}&level=${roll.level}&seed=${roll.seed}`, later, 9, prod));
  assert.equal(past.record, false);
  assert.equal(past.persist, false);
  assert.equal(past.mutator, dailyRoll(day).mutator);
  assert.equal(past.run.seed, roll.seed);
  const run = { wave: 2, frags: 4, time: 9 };
  assert.equal(recordIfDaily(book, past, run), null);
  if (past.persist) scores.record(run);
  assert.deepEqual(storage.writes, []);
  assert.equal(storage.getItem(DAILY_KEY), null);
  assert.equal(storage.getItem(SCORES_KEY), null);

  const missing = dailySession("?level=yard&seed=8&beat=3&wave=2", now, 1, prod);
  assert.equal(missing.mutator, null);
  assert.equal(missing.persist, true);
  assert.equal(parseChallenge("?mutator=<script>").level, "atrium");

  for (const raw of ["<script>", "", "nope", "<script>alert(1)</script>"]) {
    const search = `?level=atrium&seed=4&mutator=${encodeURIComponent(raw)}`;
    const played = silence(() => dailySession(search, now, 3, prod));
    assert.equal(played.mutator, null, raw);
    assert.equal(played.persist, true, raw);
    assert.equal(played.run.seed, 4, raw);
  }

  const stage = { hostname: "gentle-sand.example", dev: false };
  const dev = { hostname: "frag.n6s.ai", dev: true };
  const overridden = dailySession("?mutator=glass&seed=4", now, 1, stage);
  assert.equal(overridden.mutator, "glass");
  assert.equal(overridden.persist, false);
  assert.equal(overridden.record, false);
  const devOverride = dailySession(`?daily=${day}&mutator=low-grav`, now, 1, dev);
  assert.equal(devOverride.mutator, "low-grav");
  assert.equal(devOverride.persist, false);
  assert.equal(devOverride.record, false);
  const ignored = dailySession("?mutator=glass", now, 1, prod);
  assert.equal(ignored.mutator, "glass");
  assert.equal(ignored.persist, false);
  const replay = dailySession("?level=yard&seed=8&mutator=rushers", now, 1, prod);
  assert.equal(replay.mutator, "rushers");
  assert.equal(replay.persist, false);
  const todayForced = dailySession(
    `?level=${roll.level}&seed=${roll.seed}&daily=${day}&mutator=glass`,
    now,
    1,
    prod,
  );
  assert.equal(todayForced.mutator, roll.mutator);
  assert.equal(todayForced.record, true);
  assert.equal(todayForced.persist, true);

  const card = shareText(roll.level, roll.seed, { wave: 2, frags: 3, time: 8 }, day);
  assert.match(card, new RegExp(`mutator=${roll.mutator}`));
  assert.match(card, /Daily: Blackout/);
  const callouts = createCallouts(mutatorLabel("glass"));
  callouts.startWave(1);
  assert.equal(callouts.sample().banner, "WAVE 1");
  assert.equal(callouts.sample().mutator, "Daily: Glass Cannon");
  const recap = deathRecapText({ wave: 1, wavesCleared: 0, frags: 1, timeAlive: 4 }, "Daily: Glass Cannon");
  assert.equal(recap.startsWith("Daily: Glass Cannon\nReached wave 1\n"), true);
  assert.equal(deathRecapText({ wave: 1, wavesCleared: 0, frags: 1, timeAlive: 4 }).includes("Daily:"), false);
});

test("low grav pads stay inside the arena and the kill plane still respawns", () => {
  try {
    use("low-grav");
    const idle = { forward: 0, strafe: 0, jump: false, yawDeg: 0 };
    const ride = (step, pad, y, yaw, forward, outside) => {
      let state = createMoveState({ x: pad.x, y, z: pad.z });
      state.grounded = true;
      state.timeOnGround = 1;
      const intent = { ...idle, forward, yawDeg: yaw };
      let launched = false;
      let exited = false;
      let grounded = false;
      for (let i = 0; i < 120 * 8; i += 1) {
        const wasGrounded = state.grounded;
        state = step(state, intent, SIM_DT);
        if (wasGrounded && !state.grounded) launched = true;
        if (outside(state.position)) exited = true;
        if (launched && state.grounded) {
          grounded = true;
          break;
        }
      }
      return { launched, exited, grounded, y: state.position.y };
    };
    for (const forward of [0, 1]) {
      for (const pad of ATRIUM_JUMP_PADS) {
        const yaw = pad.dirX > 0 ? -90 : 90;
        const arc = ride(stepAtrium, pad, 0, yaw, forward, needsRespawn);
        assert.equal(arc.launched, true, `${pad.id} forward ${forward} did not launch`);
        assert.equal(arc.exited, false, `${pad.id} forward ${forward} left the atrium`);
        assert.equal(arc.grounded, true, `${pad.id} forward ${forward} did not land`);
      }
      const yard = ride(stepYard, YARD_JUMP_PADS[0], YARD_DECK_Y, 0, forward, yardNeedsRespawn);
      assert.equal(yard.launched, true, `yard forward ${forward} did not launch`);
      assert.equal(yard.exited, false, `yard forward ${forward} left the roof`);
      assert.equal(yard.grounded, true, `yard forward ${forward} did not land`);
    }
    const dropped = stepAtrium(createMoveState({ x: 0, y: -4, z: 0 }), idle, SIM_DT);
    assert.equal(dropped.position.x, ATRIUM_SPAWN.x);
    assert.equal(dropped.position.y, ATRIUM_SPAWN.y);
    assert.equal(dropped.position.z, ATRIUM_SPAWN.z);
    const yardDrop = stepYard(createMoveState({ x: 0, y: -4, z: 0 }), idle, SIM_DT);
    assert.equal(yardDrop.position.x, YARD_SPAWN.x);
    assert.equal(yardDrop.position.y, YARD_SPAWN.y);
    assert.equal(yardDrop.position.z, YARD_SPAWN.z);
  } finally {
    use(null);
  }
});

function idleDeath(yard) {
  const player = createPlayerState();
  const hull = yard ? createYardHull() : createAtriumHull();
  const origin = yard ? YARD_SPAWN : ATRIUM_SPAWN;
  const fight = createFight({
    hull,
    player,
    hitboxes: createHitboxWorld(),
    origin,
    ...(yard
      ? {
          bounds: YARD_BOUNDS,
          spawns: YARD_SPAWNS,
          blocked: () => false,
          forbidCenter: false,
          compose: yardWavePlan,
          canisterPlacements: [],
          parapetY: YARD_PARAPET_TOP,
          openingGrace: YARD_OPENING_GRACE,
          wispSeeds: YARD_WISP_SEEDS,
          wispCovers: YARD_PROPS.map((prop) => ({ x: prop.x, z: prop.z })),
        }
      : {}),
  });
  const feet = { x: origin.x, y: origin.y, z: origin.z };
  let t = 0;
  let hpAt12 = null;
  while (player.get().hp > 0 && t < 40) {
    fight.update(SIM_DT, feet);
    t += SIM_DT;
    if (hpAt12 === null && t >= 12) hpAt12 = player.get().hp;
  }
  return { time: t, rushers: fight.rushers.aliveCount(), hp: player.get().hp, hpAt12: hpAt12 ?? 0 };
}

test("glass cannon and rusher rush idle times on both levels", () => {
  try {
    const glass = MUTATORS.find((row) => row.id === "glass");
    use("glass");
    const glassAtrium = idleDeath(false);
    const glassYard = idleDeath(true);
    use("rushers");
    const rushAtrium = idleDeath(false);
    const rushYard = idleDeath(true);
    console.log(
      `idle glass atrium ${glassAtrium.time.toFixed(6)} s hp@12 ${glassAtrium.hpAt12}; yard ${glassYard.time.toFixed(6)} s hp@12 ${glassYard.hpAt12}; rusher atrium ${rushAtrium.time.toFixed(3)} s yard ${rushYard.time.toFixed(3)} s`,
    );
    assert.equal(rushAtrium.rushers, 1);
    assert.equal(rushYard.rushers, 1);
    assert.equal(glass.playerDamage, 1.5);
    assert.ok(
      glassAtrium.hpAt12 > 0,
      `glass atrium idle hp at 12 s is ${glassAtrium.hpAt12} (died ${glassAtrium.time.toFixed(3)} s)`,
    );
    assert.ok(
      glassYard.hpAt12 > 0,
      `glass yard idle hp at 12 s is ${glassYard.hpAt12} (died ${glassYard.time.toFixed(3)} s)`,
    );
    assert.ok(rushAtrium.time > 0 && rushYard.time > 0);
    if (rushAtrium.time < 10) console.log(`FLAG rusher atrium idle death ${rushAtrium.time.toFixed(3)} s < 10 s`);
    if (rushYard.time < 10) console.log(`FLAG rusher yard idle death ${rushYard.time.toFixed(3)} s < 10 s`);
  } finally {
    use(null);
  }
});

test("analytics call sites and storage keys stay as they were", () => {
  const main = fs.readFileSync(path.join(root, "src/main.ts"), "utf8");
  const analytics = fs.readFileSync(path.join(root, "src/analytics.ts"), "utf8");
  assert.equal([...main.matchAll(/\btrack\(/g)].length, 3);
  assert.match(main, /track\("play_start", \{ level: run\.level, mode \}\)/);
  assert.match(main, /track\("run_end", \{/);
  assert.match(main, /track\("share_copy", \{ level: run\.level, mode \}\)/);
  assert.match(analytics, /export function track\(name: string, params\?: Record<string, unknown>\): void/);
  assert.equal([...main.matchAll(/new HemisphereLight/g)].length, 1);
  assert.equal([...main.matchAll(/new DirectionalLight/g)].length, 1);
  assert.match(main, /new HemisphereLight\(0x8ea4bc, 0x1a120c, 0\.55 \* lightScale\(\)\)/);
  assert.match(main, /new DirectionalLight\(0xd5e4f2, 0\.85 \* lightScale\(\)\)/);
  const hud = fs.readFileSync(path.join(root, "src/hud/hud.ts"), "utf8");
  assert.match(hud, /hooks\?\.daily\?\.persist !== false/);
  const sources = fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((name) => String(name).endsWith(".ts"));
  for (const name of sources) {
    const text = fs.readFileSync(path.join(root, "src", name), "utf8");
    assert.equal(text.includes("frag:mutator"), false, name);
  }
});
