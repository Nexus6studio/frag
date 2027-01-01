// Headless Gauntlet bot. No WebGL. Aims at the nearest living enemy and holds
// fire for each 90 s round. Usage: node --experimental-strip-types scripts/weekly-bot.mjs

import { ATRIUM_SPAWN, createAtriumHull, createAtriumMover, needsRespawn } from "../src/atrium.ts";
import { createFight } from "../src/fight.ts";
import { playerHitboxes } from "../src/hitbox.ts";
import { SIM_DT, createMoveState } from "../src/move.ts";
import { setActiveMutator } from "../src/mutator.ts";
import { createPickupSim } from "../src/pickups.ts";
import { createPlayerState } from "../src/player/state.ts";
import { aimDirection, createQuill, muzzleOrigin } from "../src/quill.ts";
import { EYE_HEIGHT } from "../src/move.ts";
import { rollWavePlan } from "../src/seed.ts";
import { ROUND_SECONDS, weeklyPlan } from "../src/weekly.ts";
import { waveSpawnCounts } from "../src/waves.ts";
import { createYardNav } from "../src/yard-nav.ts";
import {
  YARD_BOUNDS,
  YARD_PADS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_WISP_SEEDS,
  createYardHull,
  createYardMover,
  yardNeedsRespawn,
} from "../src/yard.ts";
import { YARD_OPENING_GRACE, yardWavePlan } from "../src/yard-waves.ts";
import { ATRIUM_PADS } from "../src/atrium.ts";

const WEEKS = [
  "2026-W50",
  "2026-W51",
  "2026-W52",
  "2026-W53",
  "2027-W01",
  "2027-W02",
  "2027-W03",
  "2027-W04",
  "2027-W05",
  "2027-W06",
  "2027-W10",
  "2027-W20",
];

function nearest(feet, fight) {
  let best = null;
  let bestD = Infinity;
  const consider = (alive, x, y, z) => {
    if (!alive) return;
    const d = (x - feet.x) ** 2 + (y - feet.y) ** 2 + (z - feet.z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = { x, y, z };
    }
  };
  for (const drone of fight.wisps.drones) consider(drone.alive, drone.position.x, drone.position.y, drone.position.z);
  for (const unit of fight.enforcers.units) consider(unit.alive, unit.position.x, unit.position.y + 0.9, unit.position.z);
  for (const unit of fight.rushers.units) consider(unit.alive, unit.position.x, unit.position.y + 0.8, unit.position.z);
  return best;
}

function playRound(round) {
  setActiveMutator(round.mutator);
  const yard = round.level === "yard";
  const spawn = yard ? YARD_SPAWN : ATRIUM_SPAWN;
  const hull = yard ? createYardHull() : createAtriumHull();
  const player = createPlayerState();
  const quill = createQuill({ hull, player, hitboxes: playerHitboxes, bounds: yard ? YARD_BOUNDS : undefined });
  const pickups = createPickupSim(quill, yard ? YARD_PADS : ATRIUM_PADS);
  const fight = createFight({
    hull,
    player,
    hitboxes: playerHitboxes,
    origin: spawn,
    seed: round.seed,
    compose: (wave) => rollWavePlan(yard ? yardWavePlan(wave) : waveSpawnCounts(wave), round.seed, wave),
    ...(yard
      ? {
          bounds: YARD_BOUNDS,
          nav: createYardNav(hull),
          spawns: YARD_SPAWNS,
          blocked: () => false,
          forbidCenter: false,
          canisterPlacements: [],
          parapetY: YARD_PARAPET_TOP,
          openingGrace: YARD_OPENING_GRACE,
          wispSeeds: YARD_WISP_SEEDS,
          wispCovers: YARD_PROPS.map((prop) => ({ x: prop.x, z: prop.z })),
        }
      : {}),
  });
  let mover = yard ? createYardMover(createMoveState(spawn)) : createAtriumMover(createMoveState(spawn));
  const eye = { x: 0, y: 0, z: 0 };
  const aim = { x: 0, y: 0, z: -1 };
  const muzzle = { x: 0, y: 0, z: 0 };
  const steps = Math.round(ROUND_SECONDS / SIM_DT);
  for (let step = 0; step < steps; step += 1) {
    if (player.get().hp <= 0) break;
    const target = nearest(mover.state.position, fight);
    let yaw = 0;
    if (target) {
      yaw = (Math.atan2(-(target.x - mover.state.position.x), -(target.z - mover.state.position.z)) * 180) / Math.PI;
    }
    mover.advance(SIM_DT, { forward: target ? 1 : 0, strafe: 0, jump: false, yawDeg: yaw });
    if (yard ? yardNeedsRespawn(mover.state.position) : needsRespawn(mover.state.position)) {
      mover = yard ? createYardMover(createMoveState(spawn)) : createAtriumMover(createMoveState(spawn));
    }
    pickups.step(SIM_DT, mover.state.position, player);
    eye.x = mover.state.position.x;
    eye.y = mover.state.position.y + EYE_HEIGHT;
    eye.z = mover.state.position.z;
    if (target) {
      const dx = target.x - eye.x;
      const dy = target.y - eye.y;
      const dz = target.z - eye.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      aim.x = dx / len;
      aim.y = dy / len;
      aim.z = dz / len;
    } else {
      aimDirection(yaw, 0, aim);
    }
    muzzleOrigin(eye, aim, muzzle);
    quill.update(SIM_DT, { fire: true, presses: step === 0 ? 1 : 0, reload: false, origin: muzzle, direction: aim });
    try {
      fight.update(SIM_DT, mover.state.position);
    } catch {
      mover.advance(SIM_DT, { forward: 1, strafe: 1, jump: false, yawDeg: yaw + 90 });
    }
  }
  const frags = fight.wisps.frags;
  setActiveMutator(null);
  return frags;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

const rows = [];
for (const week of WEEKS) {
  const plan = weeklyPlan(week);
  const rounds = plan.rounds.map((round) => playRound(round));
  const total = rounds[0] + rounds[1] + rounds[2];
  rows.push({ week, rounds, total, mutator: plan.rounds[2].mutator, level: plan.rounds[2].level });
  console.log(`${week}  r1 ${rounds[0]}  r2 ${rounds[1]}  r3 ${rounds[2]}  total ${total}  ${plan.rounds[2].level} ${plan.rounds[2].mutator}`);
}

const totals = rows.map((row) => row.total);
const r1 = rows.map((row) => row.rounds[0]);
const r2 = rows.map((row) => row.rounds[1]);
const r3 = rows.map((row) => row.rounds[2]);
console.log(
  JSON.stringify(
    {
      runs: rows.length,
      total: { min: Math.min(...totals), median: median(totals), max: Math.max(...totals) },
      round1: { min: Math.min(...r1), median: median(r1), max: Math.max(...r1) },
      round2: { min: Math.min(...r2), median: median(r2), max: Math.max(...r2) },
      round3: { min: Math.min(...r3), median: median(r3), max: Math.max(...r3) },
      rows,
    },
    null,
    2,
  ),
);
