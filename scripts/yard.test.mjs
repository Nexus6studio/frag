import assert from "node:assert/strict";
import test from "node:test";
import { ATRIUM_SPAWN, capsuleClear, createAtriumHull } from "../src/atrium.ts";
import { createFight } from "../src/fight.ts";
import { createHitboxWorld } from "../src/hitbox.ts";
import { SIM_DT, createMoveState } from "../src/move.ts";
import { createPlayerState } from "../src/player/state.ts";
import { levelId } from "../src/level.ts";
import { createYardNav, nearestYardNode, yardNavReaches } from "../src/yard-nav.ts";
import { patrolYard } from "../src/yard-patrol.ts";
import { buildYardView } from "../src/yard-view.ts";
import { YARD_OPENING_GRACE, yardWavePlan } from "../src/yard-waves.ts";
import { feetInside } from "../src/bounds.ts";
import {
  YARD_AMBER,
  YARD_TEAL,
} from "../src/yard-view.ts";
import {
  YARD_BOOTH_Y,
  YARD_BOUNDS,
  YARD_DECK_Y,
  YARD_JUMP_PADS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_TRENCH_Y,
  YARD_WISP_SEEDS,
  createYardHull,
  createYardMover,
  distanceToYardPath,
  stepYard,
  yardCoverNear,
} from "../src/yard.ts";
import { waveComposition } from "../src/waves.ts";

const STILL = { forward: 0, strafe: 0, jump: false, yawDeg: 0 };

test("the yard is opt-in and the atrium wave table is unchanged", () => {
  assert.equal(levelId(""), "atrium");
  assert.equal(levelId("?level=atrium"), "atrium");
  assert.equal(levelId("?level=yard"), "yard");
  assert.equal(levelId("?level=other"), "atrium");
  assert.deepEqual(waveComposition(1), { drones: 2, enforcers: 0, rushers: 0 });
  assert.deepEqual(waveComposition(2), { drones: 3, enforcers: 1, rushers: 1 });
  assert.deepEqual(yardWavePlan(1), { drones: 2, enforcers: 0, rushers: 0 });
  assert.deepEqual(yardWavePlan(2), { drones: 3, enforcers: 1, rushers: 0 });
  assert.deepEqual(yardWavePlan(3), { drones: 4, enforcers: 1, rushers: 1 });
  assert.deepEqual(yardWavePlan(4), { drones: 4, enforcers: 2, rushers: 1 });
  assert.deepEqual(yardWavePlan(5), { drones: 4, enforcers: 2, rushers: 2 });
  assert.deepEqual(yardWavePlan(9), { drones: 4, enforcers: 2, rushers: 2 });
});

test("the yard is a wide roof with trenches 1.5 m down and a booth", () => {
  assert.equal(YARD_BOUNDS.maxX - YARD_BOUNDS.minX, 40);
  assert.equal(YARD_BOUNDS.maxZ - YARD_BOUNDS.minZ, 30);
  assert.equal(YARD_DECK_Y - YARD_TRENCH_Y, 1.5);
  assert.ok(YARD_BOOTH_Y > YARD_DECK_Y + 2);
  assert.equal(YARD_PROPS.filter((prop) => prop.kind === "tank").length, 4);
  assert.equal(YARD_PROPS.filter((prop) => prop.kind === "container").length, 2);
  const hull = createYardHull();
  assert.equal(capsuleClear(YARD_SPAWN, hull), true);
  for (const spawn of YARD_SPAWNS) {
    assert.equal(capsuleClear(spawn, hull), true, `spawn blocked ${spawn.x} ${spawn.z}`);
    const cover = yardCoverNear(spawn.x, spawn.z, 6);
    assert.ok(cover, `spawn ${spawn.x},${spawn.z} has no cover within 6 m`);
    assert.ok(distanceToYardPath(cover.x, cover.z) <= 6, `${cover.id} is off the player path`);
  }
  for (const seed of YARD_WISP_SEEDS) {
    const cover = yardCoverNear(seed.x, seed.z, 6);
    assert.ok(cover, `drone seed ${seed.x},${seed.z} has no cover within 6 m`);
    assert.ok(distanceToYardPath(cover.x, cover.z) <= 6, `${cover.id} is off the player path`);
  }
});

test("a ramp reaches the booth and a trench, and the jump pad lands on the booth", () => {
  const climb = { forward: 1, strafe: 0, jump: false, yawDeg: 0 };
  let state = createMoveState({ x: 0, y: YARD_DECK_Y, z: -7.4 });
  for (let i = 0; i < Math.round(2.4 / SIM_DT); i += 1) state = stepYard(state, climb, SIM_DT);
  assert.ok(state.position.y > 4.2, `booth ramp ended at y ${state.position.y}`);
  assert.ok(state.position.z < -11.5, `booth ramp ended at z ${state.position.z}`);

  const up = { forward: 1, strafe: 0, jump: false, yawDeg: 0 };
  state = createMoveState({ x: -8.2, y: 0.15, z: 10.2 });
  let climbed = false;
  for (let i = 0; i < Math.round(3 / SIM_DT); i += 1) {
    state = stepYard(state, up, SIM_DT);
    if (state.position.y > 1.3 && state.position.z > 4) {
      climbed = true;
      break;
    }
  }
  assert.equal(climbed, true, `trench exit ended at y ${state.position.y} z ${state.position.z}`);

  const pad = YARD_JUMP_PADS[0];
  state = createMoveState({ x: pad.x, y: YARD_DECK_Y, z: pad.z });
  let launches = 0;
  let landed = null;
  for (let i = 0; i < Math.round(3 / SIM_DT); i += 1) {
    state = stepYard(state, STILL, SIM_DT, () => {
      launches += 1;
    });
    if (!landed && i > 5 && state.grounded && state.position.y >= YARD_BOOTH_Y - 0.2) {
      landed = { ...state.position };
      break;
    }
  }
  assert.equal(launches, 1, `launches ${launches}`);
  assert.ok(landed, "jump pad did not land on the booth");
  assert.ok(Math.abs(landed.x) < 1.2, `landed x ${landed.x}`);
  assert.ok(landed.z < -12 && landed.z > -14.2, `landed z ${landed.z}`);
});

test("the yard nav connects the deck, the trenches, and the booth ramp", () => {
  const hull = createYardHull();
  const nav = createYardNav(hull);
  const start = nearestYardNode(nav, YARD_SPAWN.x, YARD_SPAWN.z, YARD_SPAWN.y);
  const trench = nearestYardNode(nav, -8, 9.7, YARD_TRENCH_Y);
  const north = nearestYardNode(nav, 8, -7, YARD_TRENCH_Y);
  const ramp = nearestYardNode(nav, 0, -10, 3);
  const booth = nearestYardNode(nav, 0, -13.2, YARD_BOOTH_Y);
  assert.equal(nav.nodes[trench].y < 0.4, true, `trench node y ${nav.nodes[trench].y}`);
  assert.equal(nav.nodes[booth].y > 4, true, `booth node y ${nav.nodes[booth].y}`);
  assert.equal(yardNavReaches(nav, start, trench), true, "spawn cannot reach the south trench");
  assert.equal(yardNavReaches(nav, start, north), true, "spawn cannot reach the north trench");
  assert.equal(yardNavReaches(nav, start, ramp), true, "spawn cannot reach the booth ramp");
  assert.equal(yardNavReaches(nav, start, booth), true, "spawn cannot reach the booth");
  assert.equal(capsuleClear({ x: nav.nodes[ramp].x, y: nav.nodes[ramp].y, z: nav.nodes[ramp].z }, hull), true);
});

test("the yard view stays under the triangle cap and keeps amber off the skyline", () => {
  const view = buildYardView();
  assert.ok(view.triangles > 0 && view.triangles <= 3655, `triangles ${view.triangles}`);
  assert.equal(view.meshes.length <= 8, true, `meshes ${view.meshes.length}`);
  const teal = view.meshes.find((mesh) => mesh.name === "yard-teal");
  const amber = view.meshes.find((mesh) => mesh.name === "yard-amber");
  const horizon = view.meshes.find((mesh) => mesh.name === "yard-horizon");
  assert.equal(teal.material.color.getHex(), YARD_TEAL);
  assert.equal(amber.material.color.getHex(), YARD_AMBER);
  assert.equal(view.meshes.filter((mesh) => mesh.name === "yard-horizon").length, 1);
  assert.equal(horizon.material.fog, false);
  assert.equal(view.meshes.some((mesh) => mesh.name.includes("magenta") || mesh.name.includes("cyan")), false);
  const brightness = averageGreen(teal, (y) => y > YARD_PARAPET_TOP, (y) => y < 0.2);
  assert.ok(brightness.highCount > 0 && brightness.lowCount > 0, "skyline or trench tint missing");
  assert.ok(brightness.high < brightness.low * 0.75, `skyline ${brightness.high} is not dimmer than the trenches ${brightness.low}`);
  const tank = YARD_PROPS.find((prop) => prop.id === "tank-west");
  const shell = view.meshes.find((mesh) => mesh.name === "yard-shell");
  assert.ok(roundedNormalsNear(shell, tank) >= 8, "coolant tank is still a box");
});

test("an idle wave 1 in the yard lands within 2 s of the atrium", () => {
  const atrium = idleDeath(false);
  const yard = idleDeath(true);
  const gap = Math.abs(yard - atrium);
  console.log(`idle wave 1 atrium ${atrium.toFixed(2)} s, yard ${yard.toFixed(2)} s, gap ${gap.toFixed(2)} s`);
  assert.ok(gap <= 2, `idle gap ${gap.toFixed(2)} s (atrium ${atrium.toFixed(2)}, yard ${yard.toFixed(2)})`);
});

test("a short yard patrol crosses the deck, trenches, and booth without a stuck chaser", () => {
  const result = patrolYard(140);
  assert.equal(result.stuck, null, result.stuck ?? "");
  assert.ok(result.loops >= 1, `route did not finish in 140 s (${result.loops} loops)`);
});

test("a yard wave-4 draw sample can field both rushers and still spill gore", () => {
  const player = createPlayerState({ hp: 50000 });
  const fight = createFight({
    hull: createYardHull(),
    player,
    hitboxes: createHitboxWorld(),
    origin: YARD_SPAWN,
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
  });
  const feet = { x: YARD_SPAWN.x, y: YARD_SPAWN.y, z: YARD_SPAWN.z };
  let guard = 0;
  while (fight.wisps.wave < 4 && guard < 8) {
    fight.killAll();
    let stepped = 0;
    while (fight.wisps.phase !== "fighting" && stepped < 4) {
      fight.update(SIM_DT, feet);
      stepped += SIM_DT;
    }
    guard += 1;
  }
  const before = fight.snapshot();
  assert.equal(before.wave, 4);
  assert.equal(before.count, 4);
  assert.equal(before.enforcerAlive, 2);
  assert.equal(before.rusherAlive, 1, "the yard table still fields one rusher on wave 4");
  const first = fight.rushers.units.find((unit) => unit.alive);
  assert.ok(first);
  const held = { x: first.position.x, y: first.position.y, z: first.position.z };
  assert.equal(fight.fillCap(feet), 2);
  const after = fight.snapshot();
  assert.equal(after.count, 4);
  assert.equal(after.enforcerAlive, 2);
  assert.equal(after.rusherAlive, 2);
  assert.equal(after.wave, 4);
  assert.equal(first.alive, true);
  assert.equal(first.position.x, held.x);
  assert.equal(first.position.y, held.y);
  assert.equal(first.position.z, held.z);
  const living = fight.rushers.units.filter((unit) => unit.alive);
  assert.equal(living.length, 2);
  const apart = Math.hypot(living[0].position.x - living[1].position.x, living[0].position.z - living[1].position.z);
  assert.ok(apart >= 3, `rushers overlapped (${apart.toFixed(2)} m)`);
  for (const unit of living) {
    assert.equal(feetInside(unit.position, YARD_BOUNDS), true);
  }
  assert.equal(fight.fillCap(feet), 2);
  assert.equal(fight.rushers.aliveCount(), 2);
  assert.equal(fight.spillGore(), true);
  const spilled = fight.snapshot();
  assert.ok(spilled.goreSpray > 0, `spray ${spilled.goreSpray}`);
  assert.ok(spilled.goreGibs > 0, `gibs ${spilled.goreGibs}`);
  assert.ok(spilled.goreDecals > 0, `decals ${spilled.goreDecals}`);
  assert.equal(spilled.rusherAlive, 2);
  assert.equal(spilled.count, 4);
  assert.equal(spilled.enforcerAlive, 2);
  assert.equal(yardWavePlan(4).rushers, 1);
});

function averageGreen(mesh, high, low) {
  const position = mesh.geometry.getAttribute("position");
  const color = mesh.geometry.getAttribute("color");
  assert.ok(color, "teal mesh has no vertex color");
  let highSum = 0;
  let highCount = 0;
  let lowSum = 0;
  let lowCount = 0;
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i);
    const green = color.getY(i);
    if (high(y)) {
      highSum += green;
      highCount += 1;
    } else if (low(y)) {
      lowSum += green;
      lowCount += 1;
    }
  }
  return {
    high: highCount > 0 ? highSum / highCount : 0,
    low: lowCount > 0 ? lowSum / lowCount : 0,
    highCount,
    lowCount,
  };
}

function roundedNormalsNear(mesh, prop) {
  const position = mesh.geometry.getAttribute("position");
  const normal = mesh.geometry.getAttribute("normal");
  let rounded = 0;
  for (let i = 0; i < position.count; i += 1) {
    const dx = position.getX(i) - prop.x;
    const dz = position.getZ(i) - prop.z;
    if (dx * dx + dz * dz > prop.hx * prop.hx + 0.05) continue;
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const nz = Math.abs(normal.getZ(i));
    if (nx > 0.2 && nz > 0.2 && ny < 0.35) rounded += 1;
  }
  return rounded;
}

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
  while (player.get().hp > 0 && t < 40) {
    fight.update(SIM_DT, feet);
    t += SIM_DT;
  }
  return t;
}
