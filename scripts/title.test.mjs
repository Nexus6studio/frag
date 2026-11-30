import assert from "node:assert/strict";
import test from "node:test";
import { ATRIUM_SPAWN, GROUND_Y } from "../src/atrium.ts";
import { applyLevelChoice, levelId, levelUrl } from "../src/level.ts";
import { EYE_HEIGHT } from "../src/move.ts";
import { driftPose } from "../src/title-drift.ts";
import { nextTitleFocus } from "../src/title-menu.ts";
import { YARD_DECK_Y, YARD_SPAWN } from "../src/yard.ts";

test("the atrium stays the default and a url param wins", () => {
  assert.equal(levelId(""), "atrium");
  assert.equal(levelId("?level=atrium"), "atrium");
  assert.equal(levelId("?level=yard"), "yard");
  assert.equal(levelId("?level=YARD"), "atrium");
  assert.equal(levelUrl("", "/", "atrium"), "/");
  assert.equal(levelUrl("", "/", "yard"), "/?level=yard");
  assert.equal(levelUrl("?level=yard", "/", "atrium"), "/");
  assert.equal(levelUrl("?level=yard&debug=1", "/play", "atrium"), "/play?debug=1");
  assert.equal(levelUrl("?debug=1", "/", "yard"), "/?debug=1&level=yard");

  const visits = [];
  const location = {
    search: "?level=yard",
    pathname: "/",
    assign(url) {
      visits.push(url);
    },
  };
  applyLevelChoice("yard", location);
  assert.deepEqual(visits, [], "the loaded url was replaced");
  applyLevelChoice("atrium", location);
  assert.deepEqual(visits, ["/"]);
});

test("the title camera drifts slowly around the loaded spawn", () => {
  const atrium = driftPose("atrium", 0);
  const yard = driftPose("yard", 0);
  assert.equal(atrium.y, GROUND_Y + EYE_HEIGHT);
  assert.equal(yard.y, YARD_DECK_Y + EYE_HEIGHT);
  assert.ok(Math.hypot(atrium.x - ATRIUM_SPAWN.x, atrium.z - ATRIUM_SPAWN.z) < 0.01);
  assert.ok(Math.hypot(yard.x - YARD_SPAWN.x, yard.z - YARD_SPAWN.z) < 0.01);

  const later = driftPose("atrium", 10);
  const moved = Math.hypot(later.x - atrium.x, later.z - atrium.z);
  assert.ok(moved > 0.2 && moved < 3, `drifted ${moved} m in 10 s`);
  assert.ok(Math.abs(later.yaw) <= 8);
  assert.ok(Math.abs(later.pitch) < 10);
  assert.notEqual(later.x, yard.x);
});

test("arrow keys step through the visible title controls", () => {
  const play = {};
  const settings = {};
  const bests = {};
  const items = [play, settings, bests];
  assert.equal(nextTitleFocus(items, play, 1), settings);
  assert.equal(nextTitleFocus(items, play, -1), bests);
  assert.equal(nextTitleFocus(items, null, 1), play);
  assert.equal(nextTitleFocus(items, null, -1), bests);
  assert.equal(nextTitleFocus([], play, 1), null);
});
