import assert from "node:assert/strict";
import test from "node:test";
import { HIGH_SPEED_MPS, horizontalSpeed, speedReadout } from "../src/hud/speed.ts";

test("horizontal speed ignores the vertical component", () => {
  assert.equal(HIGH_SPEED_MPS, 8.2);
  assert.equal(horizontalSpeed({ x: 3, y: 100, z: 4 }), 5);
  assert.equal(horizontalSpeed({ x: 0, y: 15.6, z: 0 }), 0);
  assert.equal(horizontalSpeed({ x: -6, y: -40, z: 8 }), 10);
  assert.equal(horizontalSpeed({ x: 8.5, y: 15.6, z: 0 }), 8.5);
});

test("a non-finite axis does not invent speed", () => {
  assert.equal(horizontalSpeed({ x: Number.NaN, y: 12, z: 0 }), 0);
  assert.equal(horizontalSpeed({ x: 0, y: Number.POSITIVE_INFINITY, z: 5 }), 5);
});

test("the readout is one decimal and highlights only above 8.2 m/s", () => {
  const cruise = speedReadout({ x: 8, y: 6.8, z: 0 });
  assert.equal(cruise.speed, 8);
  assert.equal(cruise.text, "8.0");
  assert.equal(cruise.high, false);

  const edge = speedReadout({ x: 8.2, y: 15.6, z: 0 });
  assert.equal(edge.speed, 8.2);
  assert.equal(edge.text, "8.2");
  assert.equal(edge.high, false);

  const boost = speedReadout({ x: 0, y: 15.6, z: 8.5 });
  assert.equal(boost.speed, 8.5);
  assert.equal(boost.text, "8.5");
  assert.equal(boost.high, true);

  const justOver = speedReadout({ x: HIGH_SPEED_MPS + 1e-6, y: 0, z: 0 });
  assert.equal(justOver.high, true);
});
