import assert from "node:assert/strict";
import test from "node:test";
import { GROUND_Y, createAtriumHull } from "../src/atrium.ts";
import { createHitboxWorld } from "../src/hitbox.ts";
import { createLoadout } from "../src/loadout.ts";
import { createPlayerState } from "../src/player/state.ts";
import { QUILL_CHARGE, QUILL_MAG, createQuill } from "../src/quill.ts";
import { RUSHER_RANGE, createRusherSim } from "../src/rusher.ts";
import {
  ARC4,
  arc4KnockbackMeters,
  arc4PelletDamage,
  arc4PelletDirections,
} from "../src/scattergun.ts";
import { setActiveMutator } from "../src/mutator.ts";

const origin = { x: 0, y: GROUND_Y + 0.9, z: 0 };
const forward = { x: 0, y: 0, z: -1 };

function command(extra = {}) {
  return {
    fire: false,
    presses: 0,
    reload: false,
    alt: false,
    altEdge: false,
    origin,
    direction: forward,
    ...extra,
  };
}

function armed(hitboxes = createHitboxWorld()) {
  const quill = createQuill({ hitboxes, player: createPlayerState() });
  const loadout = createLoadout({ quill, hitboxes });
  return { quill, loadout };
}

function waitSwap(loadout) {
  loadout.update(ARC4.swap, command());
}

test("ARC-4 tuning lives in one table", () => {
  assert.equal(ARC4.cooldown, 0.7);
  assert.equal(ARC4.cost, 3);
  assert.equal(ARC4.pellets, 6);
  assert.equal(ARC4.coneDeg, 6);
  assert.equal(ARC4.damage, 6);
  assert.equal(ARC4.damageMin, 2);
  assert.equal(ARC4.falloffStart, 8);
  assert.equal(ARC4.falloffEnd, 18);
  assert.equal(ARC4.swap, 0.18);
  assert.equal(ARC4.damage * ARC4.pellets, 36);
});

test("1, 2, Q, and the wheel swap weapons and a swap cancels carbine charge", () => {
  const { quill, loadout } = armed();
  assert.equal(loadout.weapon, "carbine");
  loadout.update(0.016, command({ weapon2: true }));
  assert.equal(loadout.weapon, "scatter");
  waitSwap(loadout);
  loadout.update(0.016, command({ weapon1: true }));
  assert.equal(loadout.weapon, "carbine");
  waitSwap(loadout);
  loadout.update(0.016, command({ weaponToggle: true }));
  assert.equal(loadout.weapon, "scatter");
  waitSwap(loadout);
  loadout.update(0.016, command({ wheel: 1 }));
  assert.equal(loadout.weapon, "carbine");
  waitSwap(loadout);

  quill.update(0.1, command({ alt: true, altEdge: true }));
  assert.equal(quill.charging, true);
  loadout.update(0.016, command({ weapon2: true, alt: true }));
  assert.equal(quill.charging, false);
  assert.equal(loadout.weapon, "scatter");
  assert.ok(QUILL_CHARGE > ARC4.swap);
});

test("ARC-4 spends 3 ammo and waits 0.70 s", () => {
  const { loadout } = armed();
  loadout.update(0.016, command({ weapon2: true }));
  waitSwap(loadout);
  const before = loadout.mag;
  loadout.update(0.016, command({ fire: true, presses: 1 }));
  assert.equal(before - loadout.mag, ARC4.cost);
  const spent = loadout.mag;
  loadout.update(0.69, command({ fire: true, presses: 1 }));
  assert.equal(loadout.mag, spent);
  loadout.update(0.02, command({ fire: true, presses: 1 }));
  assert.equal(spent - loadout.mag, ARC4.cost);
  assert.equal(loadout.mag, QUILL_MAG - ARC4.cost * 2);
});

test("six pellets stay inside a 6 degree cone and fall off from 8 m to 18 m", () => {
  const dirs = [];
  arc4PelletDirections(forward, dirs);
  assert.equal(dirs.length, 6);
  const limit = Math.cos((ARC4.coneDeg * Math.PI) / 180);
  let spread = 0;
  for (const dir of dirs) {
    const dot = dir.x * forward.x + dir.y * forward.y + dir.z * forward.z;
    assert.ok(dot + 1e-9 >= limit, `pellet left the cone (${dot})`);
    if (dot < 0.999999) spread += 1;
  }
  assert.ok(spread >= 5, "pellets did not spread");
  assert.equal(arc4PelletDamage(0), 6);
  assert.equal(arc4PelletDamage(8), 6);
  assert.equal(arc4PelletDamage(18), 2);
  assert.equal(arc4PelletDamage(24), 2);
  const mid = arc4PelletDamage(13);
  assert.ok(Math.abs(mid - 4) < 1e-9, `mid falloff ${mid}`);
});

test("a close ARC-4 hit knocks a rusher out of melee range", () => {
  const hull = createAtriumHull();
  const player = createPlayerState();
  const hitboxes = createHitboxWorld();
  const rushers = createRusherSim({ hull, player, hitboxes, grace: 0 });
  const start = { x: 0, y: GROUND_Y, z: -1.6 };
  rushers.place(0, start);
  const quill = createQuill({ hull, hitboxes, player });
  const loadout = createLoadout({
    quill,
    hull,
    hitboxes,
    onScatterHit(hit) {
      const meters = arc4KnockbackMeters(hit.distance);
      if (!(meters > 0)) return;
      const unit = rushers.units[0];
      const gap = Math.hypot(unit.position.x - hit.point.x, unit.position.z - hit.point.z);
      if (gap < 1.4) rushers.shove(0, hit.direction.x * meters, hit.direction.z * meters);
    },
  });
  loadout.update(0.016, command({ weapon2: true }));
  waitSwap(loadout);
  const before = Math.hypot(rushers.units[0].position.x, rushers.units[0].position.z);
  assert.ok(before <= RUSHER_RANGE, `rusher started at ${before}`);
  loadout.update(0.016, command({ fire: true, presses: 1 }));
  const after = Math.hypot(rushers.units[0].position.x, rushers.units[0].position.z);
  assert.ok(after > RUSHER_RANGE, `rusher still in melee at ${after}`);
  assert.ok(rushers.units[0].position.z < start.z, "knockback did not push the rusher away");
});

test("Overcharge halves carbine charge and leaves the ARC-4 cooldown at 0.70 s", () => {
  setActiveMutator("overcharge");
  try {
    const { quill, loadout } = armed();
    quill.update(0.225, command({ alt: true, altEdge: true }));
    assert.ok(quill.shotsFired >= 3, `overcharge fired ${quill.shotsFired}`);

    loadout.update(0.016, command({ weapon2: true }));
    waitSwap(loadout);
    loadout.update(0.016, command({ fire: true, presses: 1 }));
    const spent = loadout.mag;
    loadout.update(0.69, command({ fire: true, presses: 1 }));
    assert.equal(loadout.mag, spent);
    loadout.update(0.02, command({ fire: true, presses: 1 }));
    assert.equal(spent - loadout.mag, ARC4.cost);
  } finally {
    setActiveMutator(null);
  }
});

test("ARC-4 ignores right-click charge", () => {
  const { quill, loadout } = armed();
  loadout.update(0.016, command({ weapon2: true }));
  waitSwap(loadout);
  loadout.update(0.2, command({ alt: true, altEdge: true }));
  assert.equal(quill.charging, false);
  assert.equal(loadout.charging, false);
  assert.equal(loadout.mag, QUILL_MAG);
});
