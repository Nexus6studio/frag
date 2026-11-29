import assert from "node:assert/strict";
import test from "node:test";
import {
  ATRIUM_JUMP_PADS,
  ATRIUM_PADS,
  ATRIUM_SPAWN,
  CATWALK_Y,
  GROUND_Y,
  createAtriumHull,
  inJumpSlot,
  stepAtrium,
} from "../src/atrium.ts";
import {
  CANISTER_COUNT,
  CANISTER_HIT_RADIUS,
  CANISTER_HP,
  CANISTER_PLACEMENTS,
  CANISTER_SELF_DAMAGE,
  CANISTER_SHOCK_CAP,
  CANISTER_SPARK_CAP,
  CANISTER_SPLASH_DAMAGE,
  CANISTER_SPLASH_RADIUS,
  canisterEnemyDamage,
  canisterSelfDamage,
  canisterViewStand,
  createCanisterSim,
} from "../src/canister.ts";
import { CANISTER_SHOCK_FADE, mountCanisterView } from "../src/canister-view.ts";
import { SIM_DT, createMoveState } from "../src/move.ts";
import { restartCombat } from "../src/combat.ts";
import { createFight } from "../src/fight.ts";
import { createHitboxWorld } from "../src/hitbox.ts";
import { applyDamage, createPickupSim } from "../src/pickups.ts";
import { createPlayerState } from "../src/player/state.ts";
import { QUILL_BURST_DAMAGE, QUILL_CHARGE, QUILL_DAMAGE, createQuill } from "../src/quill.ts";
import { traceSegment } from "../src/trace.ts";
import { WAVE_GAP_SECONDS } from "../src/waves.ts";

const DT = 1 / 120;

function standStillJumpLandings() {
  const intent = { forward: 0, strafe: 0, jump: false, yawDeg: 0 };
  const lands = [];
  for (const pad of ATRIUM_JUMP_PADS) {
    let state = createMoveState({ x: pad.x, y: 0, z: pad.z });
    let landed = null;
    const limit = Math.round(3.5 / SIM_DT);
    for (let i = 0; i < limit; i += 1) {
      state = stepAtrium(state, intent, SIM_DT);
      if (landed || i <= 5 || !state.grounded || state.position.y < CATWALK_Y - 1e-6) continue;
      landed = { x: state.position.x, y: state.position.y, z: state.position.z };
    }
    assert.ok(landed, `${pad.id} stand-still jump did not land on the catwalk`);
    lands.push(landed);
  }
  return lands;
}

function step(fight, seconds, feet) {
  let t = 0;
  while (t < seconds - 1e-9) {
    fight.update(DT, feet);
    t += DT;
  }
}

test("splash damage falls off to nothing at 4.5 m and self-damage is a flat 20 inside it", () => {
  assert.equal(CANISTER_SPLASH_RADIUS, 4.5);
  assert.equal(CANISTER_SPLASH_DAMAGE, 55);
  assert.equal(CANISTER_SELF_DAMAGE, 20);
  assert.equal(CANISTER_HP, QUILL_BURST_DAMAGE * 2);
  assert.equal(canisterEnemyDamage(0), 55);
  assert.equal(canisterEnemyDamage(2.25), 27.5);
  assert.ok(canisterEnemyDamage(4.49) > 0 && canisterEnemyDamage(4.49) < canisterEnemyDamage(2.25));
  assert.equal(canisterEnemyDamage(4.5), 0);
  assert.equal(canisterEnemyDamage(6), 0);
  assert.equal(canisterEnemyDamage(-1), 0);
  assert.equal(canisterSelfDamage(0), 20);
  assert.equal(canisterSelfDamage(4.49), 20);
  assert.equal(canisterSelfDamage(4.5), 0);

  const world = createHitboxWorld();
  const heard = [];
  const sim = createCanisterSim({
    hitboxes: world,
    placements: [{ id: "only", x: 0, y: 1, z: 0 }],
    targets: () => [
      { x: 0, y: 1, z: 0, hurt: (amount) => heard.push(["center", amount]) },
      { x: 2.25, y: 1, z: 0, hurt: (amount) => heard.push(["mid", amount]) },
      { x: 4.49, y: 1, z: 0, hurt: (amount) => heard.push(["inside", amount]) },
      { x: 4.5, y: 1, z: 0, hurt: (amount) => heard.push(["edge", amount]) },
      { x: 6, y: 1, z: 0, hurt: (amount) => heard.push(["far", amount]) },
    ],
  });
  const player = createPlayerState();
  const close = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [{ id: "only", x: 0, y: 1, z: 0 }],
    player,
  });
  close.setFocus({ x: 2, y: 1, z: 0 });
  close.strike(0, CANISTER_HP);
  assert.equal(player.get().hp, 100 - CANISTER_SELF_DAMAGE);

  const safe = createPlayerState();
  const far = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [{ id: "only", x: 0, y: 1, z: 0 }],
    player: safe,
  });
  far.setFocus({ x: 0, y: 1, z: 4.5 });
  far.strike(0, CANISTER_HP);
  assert.equal(safe.get().hp, 100);

  const armored = createPlayerState({ armor: 40 });
  const before = armored.get();
  assert.ok(before.armor > 0);
  const vested = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [{ id: "only", x: 0, y: 1, z: 0 }],
    player: armored,
  });
  vested.setFocus({ x: 0, y: 1, z: 1.5 });
  vested.strike(0, CANISTER_HP);
  const expected = applyDamage(CANISTER_SELF_DAMAGE, before.hp, before.armor);
  assert.ok(expected.absorbed > 0, "armor absorbed none of the 20");
  assert.ok(expected.hpLoss < CANISTER_SELF_DAMAGE, "the 20 ignored armor");
  assert.equal(armored.get().hp, expected.hp);
  assert.equal(armored.get().armor, expected.armor);

  sim.strike(0, QUILL_BURST_DAMAGE);
  assert.equal(sim.armed(0), true, "one 18-damage flechette detonated the canister");
  assert.equal(sim.damageTaken(0), QUILL_BURST_DAMAGE);
  sim.strike(0, QUILL_BURST_DAMAGE);
  assert.equal(sim.armed(0), false);
  assert.equal(sim.damageTaken(0), CANISTER_HP);
  assert.deepEqual(
    heard.map((row) => row[0]),
    ["center", "mid", "inside"],
  );
  assert.equal(heard[0][1], 55);
  assert.equal(heard[1][1], 27.5);
  assert.ok(Math.abs(heard[2][1] - canisterEnemyDamage(4.49)) < 1e-9);
});

test("a canister inside the blast chains, and one on the edge does not", () => {
  const events = [];
  const hits = [];
  const sim = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [
      { id: "near", x: 0, y: 1, z: 0 },
      { id: "chain", x: 2, y: 1, z: 0 },
      { id: "far", x: 10, y: 1, z: 0 },
    ],
    onEvent: (event) => events.push(event.type),
    targets: () => [{ x: 1, y: 1, z: 0, hurt: (amount) => hits.push(amount) }],
  });
  const edge = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [
      { id: "near", x: 0, y: 1, z: 0 },
      { id: "rim", x: 4.5, y: 1, z: 0 },
    ],
  });
  const inside = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [
      { id: "near", x: 0, y: 1, z: 0 },
      { id: "rim", x: 0, y: 1, z: 4.49 },
    ],
  });
  const player = createPlayerState();
  const withPlayer = createCanisterSim({
    hitboxes: createHitboxWorld(),
    placements: [
      { id: "near", x: 0, y: 1, z: 0 },
      { id: "chain", x: 2, y: 1, z: 0 },
    ],
    player,
  });
  withPlayer.setFocus({ x: 1, y: 1, z: 0 });
  withPlayer.strike(0, CANISTER_HP);
  assert.equal(withPlayer.armed(0), false);
  assert.equal(withPlayer.armed(1), false);
  assert.equal(player.get().hp, 100 - CANISTER_SELF_DAMAGE * 2);

  sim.strike(0, CANISTER_HP);
  assert.equal(sim.armed(0), false);
  assert.equal(sim.armed(1), false, "the canister at 2 m did not chain");
  assert.equal(sim.armed(2), true, "the canister at 10 m chained");
  assert.equal(sim.damageTaken(1), 0, "a chain counted as a flechette hit");
  edge.strike(0, CANISTER_HP);
  assert.equal(edge.armed(1), true, "a canister at exactly 4.5 m chained");
  inside.strike(0, CANISTER_HP);
  assert.equal(inside.armed(1), false, "a canister at 4.49 m did not chain");
  assert.deepEqual(events, ["canister-boom", "canister-boom"]);
  assert.equal(hits.length, 2, "both blasts should hurt the enemy between the pair");
  assert.ok(hits[0] > 0 && hits[1] > 0);
});

test("two charged flechettes detonate a canister and the third flies on", () => {
  const world = createHitboxWorld();
  const sim = createCanisterSim({
    hitboxes: world,
    placements: [{ id: "bore", x: 0, y: 0, z: -3 }],
  });
  const quill = createQuill({ hitboxes: world });
  const origin = { x: 0, y: 0, z: 0 };
  const direction = { x: 0, y: 0, z: -1 };
  const hold = { fire: false, presses: 0, reload: false, alt: true, altEdge: true, origin, direction };
  quill.update(QUILL_CHARGE, hold);
  assert.equal(sim.armed(0), true, "the burst detonated before the flechettes moved");
  quill.update(0.2, { ...hold, alt: false, altEdge: false });
  assert.equal(sim.armed(0), false);
  assert.equal(sim.damageTaken(0), CANISTER_HP, `canister took ${sim.damageTaken(0)}`);

  const primary = createHitboxWorld();
  const four = createCanisterSim({
    hitboxes: primary,
    placements: [{ id: "bore", x: 0, y: 0, z: -3 }],
  });
  const carbine = createQuill({ hitboxes: primary });
  for (let i = 0; i < 3; i += 1) {
    carbine.update(0, { fire: true, reload: false, origin, direction });
    carbine.update(0.2, { fire: false, reload: false, origin, direction });
    assert.equal(four.armed(0), true, `primary shot ${i + 1} detonated the canister`);
  }
  carbine.update(0, { fire: true, reload: false, origin, direction });
  carbine.update(0.2, { fire: false, reload: false, origin, direction });
  assert.equal(four.armed(0), false);
  assert.equal(four.damageTaken(0), QUILL_DAMAGE * 4);
});

test("ramp canisters chain in pairs, stay clear of spawn and the jump landings, and rearm", () => {
  assert.equal(CANISTER_PLACEMENTS.length, CANISTER_COUNT);
  const pair = (a, b) =>
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  assert.ok(pair(CANISTER_PLACEMENTS[0], CANISTER_PLACEMENTS[1]) < CANISTER_SPLASH_RADIUS);
  assert.ok(pair(CANISTER_PLACEMENTS[2], CANISTER_PLACEMENTS[3]) < CANISTER_SPLASH_RADIUS);
  assert.ok(pair(CANISTER_PLACEMENTS[0], CANISTER_PLACEMENTS[2]) > CANISTER_SPLASH_RADIUS);
  const stand = canisterViewStand();
  const body = { x: stand.x, y: stand.y + 0.8, z: stand.z };
  for (const place of CANISTER_PLACEMENTS) {
    assert.ok(place.y < CATWALK_Y - 1, `${place.id} is up on the catwalk`);
    assert.ok(Math.abs(place.y - (GROUND_Y + 0.46)) < 1e-9, place.id);
    const fromSpawn = Math.hypot(place.x - ATRIUM_SPAWN.x, place.y - ATRIUM_SPAWN.y, place.z - ATRIUM_SPAWN.z);
    assert.ok(fromSpawn > 8, `${place.id} is ${fromSpawn.toFixed(2)} m from spawn`);
    assert.equal(inJumpSlot(place.x, place.z), false, `${place.id} sits in a jump lane`);
    assert.ok(Math.hypot(place.x - body.x, place.y - body.y, place.z - body.z) > CANISTER_SPLASH_RADIUS);
    for (const pad of ATRIUM_PADS) {
      const gap = Math.hypot(place.x - pad.position.x, place.z - pad.position.z);
      assert.ok(gap > CANISTER_HIT_RADIUS + 0.45, `${place.id} overlaps the ${pad.kind} pad (${gap.toFixed(2)} m)`);
    }
  }

  const landings = standStillJumpLandings();
  assert.equal(landings.length, ATRIUM_JUMP_PADS.length);
  for (const land of landings) {
    assert.ok(Math.abs(Math.abs(land.x) - 12.9458) < 1e-3, `stand-still landing x ${land.x}`);
    assert.equal(land.y, CATWALK_Y);
    assert.ok(Math.abs(land.z) < 1e-6, `stand-still landing z ${land.z}`);
  }
  for (const place of CANISTER_PLACEMENTS) {
    for (const land of landings) {
      const gap = Math.hypot(place.x - land.x, place.y - land.y, place.z - land.z);
      assert.ok(
        gap > CANISTER_SPLASH_RADIUS,
        `${place.id} is ${gap.toFixed(2)} m from a stand-still jump landing`,
      );
    }
  }

  const hull = createAtriumHull();
  for (const place of CANISTER_PLACEMENTS) {
    const from = { x: place.x, y: place.y, z: place.z + 2 };
    const hit = traceSegment(from, place, hull);
    if (!hit) continue;
    assert.ok(
      hit.distance > 2 - CANISTER_HIT_RADIUS,
      `${place.id} is behind hull at ${hit.distance.toFixed(2)} m`,
    );
  }

  const player = createPlayerState({ hp: 500 });
  const fight = createFight({
    hull,
    player,
    hitboxes: createHitboxWorld(),
    origin: ATRIUM_SPAWN,
  });
  assert.equal(fight.canisters.armedCount(), CANISTER_COUNT);
  const feet = { x: ATRIUM_SPAWN.x, y: ATRIUM_SPAWN.y, z: ATRIUM_SPAWN.z };
  fight.canisters.setFocus(feet);
  fight.canisters.strike(0, CANISTER_HP);
  assert.equal(fight.canisters.armed(0), false);
  assert.equal(fight.canisters.armed(1), false);
  assert.equal(fight.canisters.armed(2), true);
  assert.equal(fight.canisters.armed(3), true);
  assert.equal(player.get().hp, 500, "a blast at the north ramp hurt the south spawn");
  assert.equal(fight.canisters.shockwaves.length, CANISTER_SHOCK_CAP);
  assert.equal(fight.canisters.sparks.length, CANISTER_SPARK_CAP);
  assert.ok(fight.canisters.shockwaves.filter((slot) => slot.alive).length === 2);
  fight.canisters.update(1);
  assert.ok(fight.canisters.shockwaves.every((slot) => slot.alive === false));
  assert.ok(fight.canisters.sparks.every((slot) => slot.alive === false));

  fight.killAll();
  step(fight, WAVE_GAP_SECONDS + 0.05, feet);
  assert.equal(fight.wisps.wave, 2);
  assert.equal(fight.canisters.armedCount(), CANISTER_COUNT, "the next wave left a canister spent");

  fight.canisters.strike(2, CANISTER_HP);
  assert.equal(fight.canisters.armedCount(), 2);
  const quill = createQuill({ hitboxes: createHitboxWorld() });
  restartCombat({
    player,
    quill,
    pickups: createPickupSim(quill),
    wisps: fight.wisps,
    origin: ATRIUM_SPAWN,
  });
  assert.equal(fight.canisters.armedCount(), CANISTER_COUNT, "restart left a canister spent");
  assert.ok(fight.canisters.shockwaves.every((slot) => slot.alive === false));
});

test("canisters are one instanced mesh and the blast effects stay pooled", async () => {
  const { AdditiveBlending, Scene } = await import("three");
  const scene = new Scene();
  const sim = createCanisterSim({ hitboxes: createHitboxWorld() });
  const view = mountCanisterView(scene, sim);
  view.sync();
  const named = (name) => scene.getObjectByName(name);
  const body = named("plasma-canisters");
  const waves = named("plasma-shockwaves");
  const sparks = named("plasma-sparks");
  assert.ok(body && waves && sparks);
  assert.equal(body.isInstancedMesh, true);
  assert.equal(scene.children.filter((child) => child.name === "plasma-canisters").length, 1);
  assert.equal(body.count, CANISTER_COUNT);
  assert.equal(body.visible, true);
  assert.equal(body.frustumCulled, false);
  assert.equal(body.material.vertexColors, true);
  assert.equal(waves.visible, false);
  assert.equal(sparks.visible, false);
  assert.equal(waves.material.blending, AdditiveBlending);
  assert.equal(waves.material.transparent, true);
  assert.equal(waves.material.depthWrite, false);
  assert.equal(waves.material.name, "plasma-shockwave");
  assert.equal(CANISTER_SHOCK_FADE, 0.35);
  assert.notEqual(waves.material, sparks.material);
  assert.notEqual(waves.material.customProgramCacheKey(), sparks.material.customProgramCacheKey());
  const before = scene.children.length;
  sim.strike(0, CANISTER_HP);
  view.sync();
  assert.equal(scene.children.length, before, "the blast allocated a mesh");
  assert.equal(body.count, 2);
  assert.equal(waves.visible, true);
  assert.equal(waves.count, 2);
  assert.equal(sparks.visible, true);
  assert.ok(sparks.count > 0 && sparks.count <= CANISTER_SPARK_CAP);
  sim.update(CANISTER_SHOCK_FADE);
  view.sync();
  assert.equal(waves.visible, false, "the shockwave is still drawn at 0.35 s");
  assert.equal(sparks.visible, true, "the sparks faded out with the ring");
  sim.update(1);
  view.sync();
  assert.equal(waves.visible, false);
  assert.equal(sparks.visible, false);
  sim.reset();
  view.sync();
  assert.equal(body.count, CANISTER_COUNT);
  assert.equal(body.visible, true);
  assert.equal(waves.visible, false);
});
