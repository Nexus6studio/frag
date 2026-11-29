import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  BANNER_SECONDS,
  CALLOUT_SECONDS,
  DOUBLE_FRAG_WINDOW,
  TRIPLE_FRAG_WINDOW,
  announcementView,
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

test("the wave counter hides for the banner and returns when the banner dismisses", () => {
  const callouts = createCallouts();
  assert.equal(announcementView(callouts.sample()).showWaveCounter, true);
  assert.equal(announcementView(callouts.sample()).banner, null);

  callouts.startWave(1);
  const up = announcementView(callouts.sample());
  assert.equal(up.banner, "WAVE 1");
  assert.equal(up.showWaveCounter, false);

  callouts.step(BANNER_SECONDS - 0.001);
  assert.equal(announcementView(callouts.sample()).showWaveCounter, false);
  callouts.step(0.001);
  const down = announcementView(callouts.sample());
  assert.equal(down.banner, null);
  assert.equal(down.showWaveCounter, true);

  callouts.startWave(4);
  assert.equal(announcementView(callouts.sample()).banner, "WAVE 4 — REINFORCEMENTS");
  assert.equal(announcementView(callouts.sample()).showWaveCounter, false);
  callouts.restart();
  assert.equal(announcementView(callouts.sample()).showWaveCounter, true);
  assert.equal(announcementView(callouts.sample()).banner, null);
});

test("a stacked clear is its own heavier line after the streak, not the same weight", () => {
  const callouts = createCallouts();
  callouts.noteFrag();
  callouts.noteFrag();
  callouts.noteWaveClear();
  const sample = callouts.sample();
  assert.deepEqual(sample.callouts, ["DOUBLE FRAG", "WAVE CLEAR"]);
  const stacked = announcementView(sample);
  assert.equal(stacked.streak, "DOUBLE FRAG");
  assert.equal(stacked.clear, "WAVE CLEAR");
  assert.notEqual(stacked.streak, stacked.clear);
  assert.equal(stacked.showWaveCounter, true);

  const triple = createCallouts();
  triple.noteFrag();
  triple.noteFrag();
  triple.noteFrag();
  triple.noteWaveClear();
  const heavier = announcementView(triple.sample());
  assert.equal(heavier.streak, "TRIPLE FRAG");
  assert.equal(heavier.clear, "WAVE CLEAR");

  const onlyClear = createCallouts();
  onlyClear.noteWaveClear();
  assert.deepEqual(announcementView(onlyClear.sample()), {
    banner: null,
    showWaveCounter: true,
    streak: null,
    clear: "WAVE CLEAR",
  });

  const onlyStreak = createCallouts();
  onlyStreak.noteFrag();
  onlyStreak.noteFrag();
  assert.deepEqual(announcementView(onlyStreak.sample()), {
    banner: null,
    showWaveCounter: true,
    streak: "DOUBLE FRAG",
    clear: null,
  });

  const css = fs.readFileSync(new URL("../src/hud/hud.css", import.meta.url), "utf8");
  const streakRule = ruleWith(css, "#streak-callout", "font-size");
  const clearRule = ruleWith(css, ".callout-clear", "font-size");
  const streakPx = pxOf(streakRule, "font-size");
  const clearPx = pxOf(clearRule, "font-size");
  assert.ok(clearPx > streakPx, `WAVE CLEAR ${clearPx}px is not heavier than the streak ${streakPx}px`);
  assert.ok(streakPx >= 12, `streak line is ${streakPx}px`);
  assert.ok(clearPx >= 12, `WAVE CLEAR is ${clearPx}px`);
  assert.match(css, /#streak-callout[\s\S]*pointer-events:\s*none/);
  assert.match(css, /\.callout-clear[\s\S]*pointer-events:\s*none/);

  const hud = fs.readFileSync(new URL("../src/hud/hud.ts", import.meta.url), "utf8");
  assert.match(hud, /announcementView/);
  assert.match(hud, /callout-streak/);
  assert.match(hud, /callout-clear/);
  assert.match(hud, /waveEl\.hidden = !view\.showWaveCounter/);
  assert.doesNotMatch(hud, /callouts\.join/);
});

test("the banner is about twice the old 22px plate and sits near 22% of the screen", () => {
  const css = fs.readFileSync(new URL("../src/hud/hud.css", import.meta.url), "utf8");
  const banner = ruleWith(css, "#wave-banner", "font-size");
  const streak = ruleWith(css, "#streak-callout", "font-size");
  const bannerPx = pxOf(banner, "font-size");
  const streakPx = pxOf(streak, "font-size");
  assert.equal(streakPx, 22);
  assert.equal(bannerPx, streakPx * 2);
  assert.match(banner, /top:\s*22%/);
  assert.match(banner, /padding:\s*12px\s+24px/);
  assert.match(banner, /translate\(-50%,\s*-50%\)/);
  assert.match(css, /#wave-banner[\s\S]*pointer-events:\s*none/);
  assert.match(css, /#wave-banner[\s\S]*background:\s*#14151c/);
  assert.match(css, /#wave-banner[\s\S]*color:\s*#f7f8ff/);
});

test("the callout plate stays at least 80px above the crosshair at 1280x720", () => {
  const css = fs.readFileSync(new URL("../src/hud/hud.css", import.meta.url), "utf8");
  const callout = ruleWith(css, "#streak-callout", "top");
  const offset = callout.match(/top:\s*calc\(50%\s*-\s*(\d+(?:\.\d+)?)px\)/);
  assert.ok(offset, "callout anchor missing");
  const cross = ruleWith(css, "#crosshair", "height");
  const crossPx = pxOf(cross, "height");
  const view = { width: 1280, height: 720 };
  const mid = view.height / 2;
  const crossTop = mid - crossPx / 2;
  const calloutBottom = mid - Number(offset[1]);
  const clearance = crossTop - calloutBottom;
  assert.equal(view.width, 1280);
  assert.equal(view.height, 720);
  assert.ok(clearance >= 80, `stylesheet clearance ${clearance}px at 1280x720`);
});

function ruleWith(css, selector, prop) {
  const source = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\n)${source}\\s*\\{([^}]+)\\}`, "g");
  let match = re.exec(css);
  while (match) {
    if (match[1].includes(prop)) return match[1];
    match = re.exec(css);
  }
  assert.fail(`${selector} rule with ${prop} missing`);
}

function pxOf(block, prop) {
  const match = block.match(new RegExp(`${prop}:\\s*(\\d+(?:\\.\\d+)?)px`));
  assert.ok(match, `${prop} missing`);
  return Number(match[1]);
}
