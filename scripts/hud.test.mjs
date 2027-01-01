import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  SHOW_ARMOR,
  acceptRestartClick,
  applyHud,
  bindHud,
  hudMode,
  hudReadout,
  deathRecapText,
  paintRecap,
  recapAcceptsInput,
  recapClickAction,
  recapEnterAction,
  recapTarget,
  recapTargetAt,
} from "../src/hud/model.ts";
import { START_VITALS, createPlayerState, exposePlayerDebug } from "../src/player/state.ts";

function fakeHud() {
  const armorStat = {
    dataset: {},
    style: { visibility: "" },
    attrs: {},
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
  };
  return {
    root: { dataset: {} },
    hp: { textContent: null },
    armor: { textContent: null },
    ammo: { textContent: null },
    armorStat,
    death: {
      hidden: true,
      inert: false,
      style: { display: "", pointerEvents: "" },
      attrs: {},
      setAttribute(name, value) {
        this.attrs[name] = value;
      },
      removeAttribute(name) {
        delete this.attrs[name];
      },
    },
  };
}

test("player state starts at 100 hp, 0 armor, 40+40 ammo", () => {
  const player = createPlayerState();
  assert.deepEqual(player.get(), { hp: 100, armor: 0, mag: 40, reserve: 40 });
  assert.deepEqual(START_VITALS, { hp: 100, armor: 0, mag: 40, reserve: 40 });
});

test("get returns a copy", () => {
  const player = createPlayerState();
  const first = player.get();
  first.hp = 1;
  assert.equal(player.get().hp, 100);
});

test("subscribers see vitals changes and can unsubscribe", () => {
  const player = createPlayerState();
  const seen = [];
  const stop = player.subscribe((state) => {
    seen.push({ ...state });
  });
  player.set({ hp: 80, armor: 25, mag: 12, reserve: 7 });
  stop();
  player.set({ hp: 1 });
  assert.deepEqual(seen, [{ hp: 80, armor: 25, mag: 12, reserve: 7 }]);
  assert.equal(player.get().hp, 1);
});

test("restart restores the start vitals", () => {
  const player = createPlayerState();
  player.set({ hp: 0, armor: 40, mag: 0, reserve: 0 });
  player.restart();
  assert.deepEqual(player.get(), { hp: 100, armor: 0, mag: 40, reserve: 40 });
});

test("hud readout follows player state and shows armor", () => {
  assert.equal(SHOW_ARMOR, true);
  const player = createPlayerState();
  let phase = "playing";
  const els = fakeHud();
  const hud = bindHud(player, els, () => phase);

  assert.equal(els.hp.textContent, "100");
  assert.equal(els.armor.textContent, "0");
  assert.equal(els.ammo.textContent, "40+40");
  assert.equal(els.armorStat.style.visibility, "visible");
  assert.equal(els.armorStat.dataset.visible, "true");
  assert.equal(els.armorStat.attrs["aria-hidden"], undefined);
  assert.equal(els.root.dataset.mode, "play");
  assert.equal(els.death.hidden, true);
  assert.equal(els.death.inert, true);
  assert.equal(els.death.style.display, "none");
  assert.equal(els.death.style.pointerEvents, "none");
  assert.equal(els.death.attrs["aria-hidden"], "true");

  player.set({ hp: 73, armor: 15, mag: 10, reserve: 5 });
  assert.equal(els.hp.textContent, "73");
  assert.equal(els.armor.textContent, "15");
  assert.equal(els.ammo.textContent, "10+5");
  assert.equal(els.armorStat.style.visibility, "visible");
  assert.equal(hudReadout(player.get(), "playing").showArmor, true);

  phase = "paused";
  hud.update();
  assert.equal(els.root.dataset.mode, "dim");

  phase = "warning";
  hud.update();
  assert.equal(els.root.dataset.mode, "hidden");

  phase = "ready";
  hud.update();
  assert.equal(els.root.dataset.mode, "hidden");

  phase = "playing";
  player.set({ hp: 0 });
  assert.equal(els.root.dataset.mode, "dead");
  assert.equal(els.armorStat.style.visibility, "");
  assert.equal(els.death.hidden, false);
  assert.equal(els.death.inert, false);
  assert.equal(els.death.style.display, "");
  assert.equal(els.death.style.pointerEvents, "auto");
  assert.equal(els.death.attrs["aria-hidden"], undefined);
  assert.equal(els.hp.textContent, "0");

  phase = "paused";
  hud.update();
  assert.equal(els.root.dataset.mode, "dim");
  assert.equal(els.death.hidden, true);

  player.restart();
  phase = "playing";
  hud.update();
  assert.equal(els.root.dataset.mode, "play");
  assert.equal(els.hp.textContent, "100");
  assert.equal(els.armor.textContent, "0");
  assert.equal(els.armorStat.style.visibility, "visible");
  assert.equal(els.ammo.textContent, "40+40");

  hud.destroy();
  player.set({ hp: 4 });
  assert.equal(els.hp.textContent, "100");
});

test("turning showArmor on reveals the same slot", () => {
  const els = fakeHud();
  applyHud(els, { hp: "100", armor: "0", ammo: "40+40", showArmor: false, mode: "play" });
  assert.equal(els.armorStat.style.visibility, "hidden");
  applyHud(els, { hp: "100", armor: "0", ammo: "40+40", showArmor: true, mode: "play" });
  assert.equal(els.armor.textContent, "0");
  assert.equal(els.armorStat.style.visibility, "visible");
  assert.equal(els.armorStat.dataset.visible, "true");
  assert.equal(els.armorStat.attrs["aria-hidden"], undefined);
  assert.equal(els.hp.textContent, "100");
  assert.equal(els.ammo.textContent, "40+40");
});

test("a death in wave 1 names the wave reached", () => {
  assert.equal(
    deathRecapText({ wave: 1, wavesCleared: 0, frags: 0, timeAlive: 0 }),
    "Reached wave 1\n0 frags\n00:00\nclick to restart",
  );
  assert.doesNotMatch(deathRecapText({ wave: 1, wavesCleared: 0, frags: 4, timeAlive: 38 }), /waves 0/);
});

test("a badge is painted only on the stats that were beaten", () => {
  const fields = {
    wave: { textContent: "" },
    frags: { textContent: "" },
    time: { textContent: "" },
    waveBadge: { hidden: true },
    fragsBadge: { hidden: true },
    timeBadge: { hidden: true },
  };
  const recap = { wave: 4, wavesCleared: 3, frags: 19, timeAlive: 158 };
  paintRecap(fields, recap, { wave: false, frags: true, time: false });
  assert.equal(fields.wave.textContent, "Reached wave 4");
  assert.equal(fields.frags.textContent, "19 frags");
  assert.equal(fields.time.textContent, "02:38");
  assert.equal(fields.waveBadge.hidden, true);
  assert.equal(fields.fragsBadge.hidden, false);
  assert.equal(fields.timeBadge.hidden, true);
  paintRecap(fields, recap, { wave: false, frags: false, time: false });
  assert.equal(fields.fragsBadge.hidden, true, "a tie painted a badge");
});

test("copy score and its line never restart, and the rest of the card does", () => {
  assert.equal(recapClickAction({ armed: false, target: "copy", restartable: true }), "swallow");
  assert.equal(recapClickAction({ armed: false, target: "line", restartable: true }), "swallow");
  assert.equal(recapClickAction({ armed: false, target: "card", restartable: true }), "swallow");
  assert.equal(recapClickAction({ armed: true, target: "copy", restartable: true }), "keep");
  assert.equal(recapClickAction({ armed: true, target: "line", restartable: true }), "keep");
  assert.equal(recapClickAction({ armed: true, target: "card", restartable: true }), "restart");
  assert.equal(recapClickAction({ armed: true, target: "card", restartable: false }), "swallow");
  assert.equal(recapClickAction({ armed: true, target: "copy", restartable: false }), "swallow");
  assert.equal(recapClickAction({ armed: true, target: "daily", restartable: true }), "keep");
  assert.equal(recapClickAction({ armed: false, target: "daily", restartable: true }), "swallow");
  assert.equal(recapClickAction({ armed: true, target: "title", restartable: true }), "keep");
  assert.equal(recapClickAction({ armed: false, target: "title", restartable: true }), "swallow");

  const dead = { code: "Enter", repeat: false, pauseResume: false, hp: 0, phase: "playing", armed: true };
  assert.equal(recapEnterAction({ ...dead, target: "copy" }), "keep");
  assert.equal(recapEnterAction({ ...dead, target: "line" }), "keep");
  assert.equal(recapEnterAction({ ...dead, target: "card" }), "restart");
  assert.equal(recapEnterAction({ ...dead, target: "daily" }), "keep");
  assert.equal(recapEnterAction({ ...dead, target: "title" }), "keep");
  assert.equal(recapEnterAction({ ...dead, armed: false, target: "copy" }), "swallow");

  const child = {};
  const copy = { contains: (node) => node === child };
  const line = { contains: () => false };
  assert.equal(recapTarget(child, copy, line), "copy");
  assert.equal(recapTarget(line, copy, line), "line");
  assert.equal(recapTarget({}, copy, line), "card");
  const daily = { contains: (node) => node === child };
  assert.equal(recapTarget(child, { contains: () => false }, line, null, daily), "daily");
  const title = { contains: (node) => node === child };
  assert.equal(recapTarget(child, { contains: () => false }, line, null, null, title), "title");

  const canvas = {};
  assert.equal(
    recapTargetAt(canvas, 12, 12, () => child, copy, line),
    "copy",
    "a locked click on the canvas still copies when the cursor is on the button",
  );
  assert.equal(recapTargetAt(canvas, 12, 12, () => ({}), copy, line), "card");
  assert.equal(recapTargetAt(child, 0, 0, () => ({}), copy, line), "copy");
});

test("the recap ignores input for one second", () => {
  assert.equal(recapAcceptsInput(0), false);
  assert.equal(recapAcceptsInput(0.99), false);
  assert.equal(recapAcceptsInput(1), true);
  assert.equal(recapAcceptsInput(1.2), true);
});

test("enter on pause does not bypass the recap when hp is 0", () => {
  const dead = { code: "Enter", repeat: false, pauseResume: false, hp: 0, armed: false };
  assert.equal(recapEnterAction({ ...dead, phase: "paused" }), "ignore");
  assert.equal(recapEnterAction({ ...dead, phase: "playing" }), "swallow");
  assert.equal(recapEnterAction({ ...dead, phase: "playing", armed: true, pauseResume: true }), "ignore");
  assert.equal(recapEnterAction({ ...dead, phase: "paused", armed: true }), "ignore");
  assert.equal(recapEnterAction({ ...dead, phase: "playing", armed: true }), "restart");
  assert.equal(recapEnterAction({ ...dead, phase: "playing", hp: 40, armed: true }), "ignore");
  assert.equal(recapEnterAction({ ...dead, code: "KeyE", phase: "playing", armed: true }), "ignore");

  const source = fs.readFileSync(new URL("../src/hud/hud.ts", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(source, /recapEnterAction\(\{[^}]*hp: player\.get\(\)\.hp/);
  assert.match(source, /pauseResume: isPauseResume\(event\)/);
});

test("zero ammo shows an empty cue and a dry magazine shows reload", () => {
  const els = fakeHud();
  els.cue = { hidden: true, textContent: "" };
  applyHud(els, { hp: "0", armor: "0", ammo: "0+12", showArmor: false, mode: "play" });
  assert.equal(els.cue.hidden, false);
  assert.equal(els.cue.textContent, "RELOAD");
  applyHud(els, { hp: "0", armor: "0", ammo: "0+0", showArmor: false, mode: "play" });
  assert.equal(els.cue.hidden, false);
  assert.equal(els.cue.textContent, "EMPTY");
  applyHud(els, { hp: "100", armor: "0", ammo: "40+40", showArmor: false, mode: "play" });
  assert.equal(els.cue.hidden, true);
});

test("a death click does not restart from pause or a blur", () => {
  assert.equal(acceptRestartClick({ mode: "dead", phase: "playing", hidden: false }), true);
  assert.equal(acceptRestartClick({ mode: "dead", phase: "paused", hidden: false }), false);
  assert.equal(acceptRestartClick({ mode: "dead", phase: "playing", hidden: true }), false);
  assert.equal(acceptRestartClick({ mode: "dim", phase: "paused", hidden: false }), false);
  assert.equal(acceptRestartClick({ mode: "play", phase: "playing", hidden: false }), false);
  assert.equal(acceptRestartClick({ mode: "dead", phase: null, hidden: false }), false);
});

test("hud mode hides non-play phases and dims pause", () => {
  assert.equal(hudMode("title", 100), "hidden");
  assert.equal(hudMode("warning", 100), "hidden");
  assert.equal(hudMode("ready", 100), "hidden");
  assert.equal(hudMode(null, 100), "hidden");
  assert.equal(hudMode("playing", 100), "play");
  assert.equal(hudMode("playing", 0), "dead");
  assert.equal(hudMode("playing", -1), "dead");
  assert.equal(hudMode("paused", 100), "dim");
  assert.equal(hudMode("paused", 0), "dim");
});

test("debug hook attaches only when called", () => {
  const host = {};
  assert.equal("__fragPlayer" in host, false);
  const player = createPlayerState();
  exposePlayerDebug(host, player);
  assert.equal(host.__fragPlayer, player);
  host.__fragPlayer.set({ mag: 8, reserve: 9 });
  assert.equal(player.get().mag, 8);
  assert.equal(player.get().reserve, 9);
});

test("debug hook in main is gated on import.meta.env.DEV", () => {
  const source = fs.readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  const gated = source.replace(/\s+/g, " ");
  assert.match(gated, /if \(import\.meta\.env\.DEV\) \{[^}]*exposePlayerDebug\(window, player\);/);
});
