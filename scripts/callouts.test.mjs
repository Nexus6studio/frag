import assert from "node:assert/strict";
import test from "node:test";
import {
  BANNER_SECONDS,
  CALLOUT_SECONDS,
  DOUBLE_FRAG_WINDOW,
  TRIPLE_FRAG_WINDOW,
  createCallouts,
  waveBannerText,
} from "../src/hud/callouts.ts";

test("wave banners name the wave and mark reinforcements from wave 3", () => {
  assert.equal(BANNER_SECONDS, 1.5);
  assert.equal(waveBannerText(1), "WAVE 1");
  assert.equal(waveBannerText(2), "WAVE 2");
  assert.equal(waveBannerText(3), "WAVE 3 — REINFORCEMENTS");
  assert.equal(waveBannerText(4), "WAVE 4 — REINFORCEMENTS");
  assert.equal(waveBannerText(2.9), "WAVE 2");
  assert.equal(waveBannerText(Number.NaN), "WAVE 1");
});

test("a wave banner shows for 1.5 s and then dismisses", () => {
  const callouts = createCallouts();
  callouts.startWave(2);
  assert.equal(callouts.sample().banner, "WAVE 2");
  callouts.step(1.499);
  assert.equal(callouts.sample().banner, "WAVE 2");
  callouts.step(0.001);
  assert.equal(callouts.sample().banner, null);

  callouts.startWave(3);
  assert.equal(callouts.sample().banner, "WAVE 3 — REINFORCEMENTS");
  callouts.step(BANNER_SECONDS);
  assert.equal(callouts.sample().banner, null);
});

test("two kills within 3 s are a double frag and a third within 4 s is a triple", () => {
  assert.equal(DOUBLE_FRAG_WINDOW, 3);
  assert.equal(TRIPLE_FRAG_WINDOW, 4);
  assert.equal(CALLOUT_SECONDS, 1.2);

  const spaced = createCallouts();
  spaced.noteFrag();
  assert.deepEqual(spaced.sample().callouts, []);
  spaced.step(3);
  assert.equal(spaced.noteFrag(), "double");
  assert.deepEqual(spaced.sample().callouts, ["DOUBLE FRAG"]);
  spaced.step(1.199);
  assert.deepEqual(spaced.sample().callouts, ["DOUBLE FRAG"]);
  spaced.step(0.001);
  assert.deepEqual(spaced.sample().callouts, []);

  const late = createCallouts();
  late.noteFrag();
  late.step(3.001);
  assert.equal(late.noteFrag(), null);
  assert.deepEqual(late.sample().callouts, []);

  const triple = createCallouts();
  triple.noteFrag();
  triple.step(2);
  triple.noteFrag();
  triple.step(2);
  assert.equal(triple.noteFrag(), "triple");
  assert.deepEqual(triple.sample().callouts, ["TRIPLE FRAG"]);

  const over = createCallouts();
  over.noteFrag();
  over.step(2);
  over.noteFrag();
  over.step(2.001);
  assert.equal(over.noteFrag(), "double");
  assert.deepEqual(over.sample().callouts, ["DOUBLE FRAG"]);

  const cold = createCallouts();
  cold.noteFrag();
  cold.step(3.5);
  cold.noteFrag();
  cold.step(3.5);
  assert.equal(cold.noteFrag(), null);
  assert.deepEqual(cold.sample().callouts, []);
});

test("kills in one instant still use the streak windows", () => {
  const pair = createCallouts();
  pair.noteFrag();
  assert.equal(pair.noteFrag(), "double");

  const burst = createCallouts();
  burst.noteFrag();
  burst.noteFrag();
  assert.equal(burst.noteFrag(), "triple");
  assert.deepEqual(burst.sample().callouts, ["TRIPLE FRAG"]);
});

test("a cleared wave calls out WAVE CLEAR for 1.2 s beside a same-moment streak", () => {
  const callouts = createCallouts();
  callouts.noteFrag();
  callouts.noteFrag();
  callouts.noteWaveClear();
  assert.deepEqual(callouts.sample().callouts, ["DOUBLE FRAG", "WAVE CLEAR"]);
  callouts.step(CALLOUT_SECONDS);
  assert.deepEqual(callouts.sample().callouts, []);

  const calm = createCallouts();
  calm.noteFrag();
  calm.step(3.5);
  calm.noteWaveClear();
  assert.deepEqual(calm.sample().callouts, ["WAVE CLEAR"]);
  calm.step(1.199);
  assert.deepEqual(calm.sample().callouts, ["WAVE CLEAR"]);
  calm.step(0.001);
  assert.deepEqual(calm.sample().callouts, []);
});

test("restart clears the streak window, the banner, and a visible callout", () => {
  const callouts = createCallouts();
  callouts.startWave(4);
  callouts.noteFrag();
  callouts.step(1);
  callouts.noteFrag();
  callouts.noteWaveClear();
  assert.equal(callouts.sample().banner, "WAVE 4 — REINFORCEMENTS");
  assert.deepEqual(callouts.sample().callouts, ["DOUBLE FRAG", "WAVE CLEAR"]);

  callouts.restart();
  assert.equal(callouts.sample().banner, null);
  assert.deepEqual(callouts.sample().callouts, []);

  callouts.step(0.2);
  assert.equal(callouts.noteFrag(), null);
  assert.deepEqual(callouts.sample().callouts, []);
  callouts.step(1);
  assert.equal(callouts.noteFrag(), "double");
  assert.deepEqual(callouts.sample().callouts, ["DOUBLE FRAG"]);
});
