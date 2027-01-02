import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera } from "three";
import {
  PAD,
  PAD_DEADZONE,
  firstStandardPad,
  lookCurve,
  menuDirection,
  moveFromStick,
  emptyButtons,
  emptyEdges,
  latchPadEdges,
  padEdges,
  radialDeadzone,
  readPad,
  sampleGamepads,
} from "../src/gamepad.ts";
import { applyMouseLook, createLook } from "../src/look.ts";
import {
  DEFAULT_SETTINGS,
  PAD_SENSITIVITY_DEFAULT,
  loadSettings,
  sanitizeSettings,
} from "../src/settings.ts";

function buttons(down = {}) {
  const list = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  for (const [index, value] of Object.entries(down)) {
    list[Number(index)] = { pressed: value > 0, value };
  }
  return list;
}

function pad(partial = {}) {
  return {
    connected: true,
    mapping: "standard",
    axes: partial.axes ?? [0, 0, 0, 0],
    buttons: partial.buttons ?? buttons(),
    ...partial,
  };
}

test("standard mapping reads sticks and the default layout buttons", () => {
  const sample = readPad(
    pad({
      axes: [0.8, -0.8, 0.6, -0.4],
      buttons: buttons({
        [PAD.a]: 1,
        [PAD.b]: 1,
        [PAD.lb]: 1,
        [PAD.rb]: 1,
        [PAD.lt]: 1,
        [PAD.rt]: 1,
        [PAD.start]: 1,
        [PAD.up]: 1,
        [PAD.down]: 1,
      }),
    }),
  );
  assert.equal(sample.connected, true);
  assert.equal(sample.buttons.a, true);
  assert.equal(sample.buttons.b, true);
  assert.equal(sample.buttons.lb, true);
  assert.equal(sample.buttons.rb, true);
  assert.equal(sample.buttons.lt, true);
  assert.equal(sample.buttons.rt, true);
  assert.equal(sample.buttons.start, true);
  assert.equal(sample.buttons.up, true);
  assert.equal(sample.buttons.down, true);
  const move = moveFromStick(sample.move);
  assert.ok(move.forward > 0, "left stick up moves forward");
  assert.ok(move.strafe > 0, "left stick right strafes right");
  assert.ok(sample.look.x > 0);
  assert.ok(sample.look.y < 0);
});

test("non-standard pads are ignored", () => {
  assert.equal(firstStandardPad([pad({ mapping: "" })]), null);
  assert.equal(readPad(pad({ mapping: "xr-standard" })).connected, false);
  const sample = sampleGamepads(() => [pad({ mapping: "" }), pad({ axes: [1, 0, 0, 0] })]);
  assert.equal(sample.connected, true);
  assert.ok(sample.move.x > 0);
});

test("radial deadzone is 0.15 on both sticks", () => {
  assert.equal(PAD_DEADZONE, 0.15);
  assert.deepEqual(radialDeadzone(0.14, 0), { x: 0, y: 0, mag: 0 });
  assert.deepEqual(radialDeadzone(0, -0.14), { x: 0, y: 0, mag: 0 });
  const edge = radialDeadzone(0.15, 0);
  assert.equal(edge.mag, 0);
  const outside = radialDeadzone(0.16, 0);
  assert.ok(outside.mag > 0);
  assert.ok(outside.x > 0);
  const diag = radialDeadzone(0.12, 0.12);
  assert.ok(Math.hypot(0.12, 0.12) > 0.15);
  assert.ok(diag.mag > 0);
  const look = readPad(pad({ axes: [0, 0, 0.1, 0.1] }));
  assert.equal(look.look.mag, 0);
});

test("look curve squares small deflections so fine aim stays slow", () => {
  const small = lookCurve(radialDeadzone(0.4, 0));
  const full = lookCurve(radialDeadzone(1, 0));
  assert.ok(small.mag < 0.4);
  assert.ok(small.mag < full.mag);
  assert.ok(Math.abs(full.mag - 1) < 1e-9);
  const linear = radialDeadzone(0.4, 0);
  assert.ok(small.mag < linear.mag);
});

test("invert Y and sensitivity change pad look", () => {
  const camera = new PerspectiveCamera();
  const look = createLook(camera);
  look.applyPad(0, -1, 0.1, 180, false);
  const up = look.pitch;
  look.reset();
  look.applyPad(0, -1, 0.1, 180, true);
  const inverted = look.pitch;
  assert.ok(up > 0, `stick up looked ${up}`);
  assert.ok(inverted < 0, `inverted stick up looked ${inverted}`);
  look.reset();
  look.applyPad(1, 0, 0.1, 90, false);
  const slow = look.yaw;
  look.reset();
  look.applyPad(1, 0, 0.1, 180, false);
  const fast = look.yaw;
  assert.ok(Math.abs(fast) > Math.abs(slow));
  const mouse = applyMouseLook(0, 0, 10, 0, 0.12, false);
  assert.ok(mouse.yaw < 0);
});

test("button edges fire once per press", () => {
  const idle = readPad(pad()).buttons;
  const fire = readPad(pad({ buttons: buttons({ [PAD.rt]: 1, [PAD.a]: 1 }) })).buttons;
  const first = padEdges(idle, fire);
  assert.equal(first.rt, true);
  assert.equal(first.a, true);
  const held = padEdges(fire, fire);
  assert.equal(held.rt, false);
  assert.equal(held.a, false);
});

test("a press that ends before the next read still latches once", () => {
  const idle = emptyButtons();
  const down = readPad(pad({ buttons: buttons({ [PAD.a]: 1 }) })).buttons;
  let latched = emptyEdges();
  latched = latchPadEdges(latched, padEdges(idle, down));
  latched = latchPadEdges(latched, padEdges(down, idle));
  assert.equal(latched.a, true);
  const read = latched;
  latched = emptyEdges();
  assert.equal(read.a, true);
  assert.equal(latched.a, false);
  latched = latchPadEdges(latched, padEdges(idle, idle));
  assert.equal(latched.a, false);
});

test("menu direction prefers the D-pad, then the left stick", () => {
  const dpad = readPad(pad({ buttons: buttons({ [PAD.down]: 1 }), axes: [1, 0, 0, 0] }));
  assert.deepEqual(menuDirection(dpad), { x: 0, y: 1 });
  const stick = readPad(pad({ axes: [0, 0.8, 0, 0] }));
  assert.deepEqual(menuDirection(stick), { x: 0, y: 1 });
});

test("old settings data migrates with pad defaults", () => {
  const migrated = sanitizeSettings({ sensitivity: 0.2, fov: 100, muted: false, invertY: true });
  assert.equal(migrated.padSensitivity, PAD_SENSITIVITY_DEFAULT);
  assert.equal(migrated.padInvertY, false);
  assert.equal(DEFAULT_SETTINGS.padSensitivity, 180);
  const store = {
    localStorage: {
      getItem() {
        return JSON.stringify({ fov: 92 });
      },
      setItem() {},
      removeItem() {},
    },
  };
  const loaded = loadSettings(store);
  assert.equal(loaded.fov, 92);
  assert.equal(loaded.padSensitivity, 180);
  assert.equal(loaded.padInvertY, false);
});
