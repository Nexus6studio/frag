import assert from "node:assert/strict";
import test from "node:test";
import { playerControlLines } from "../src/controls.ts";
import { KEY_ACTIONS, MOUSE_BUTTONS, mouseAction } from "../src/input.ts";
import { MUTE_CODE } from "../src/shell.ts";

const CARD = [
  "WASD move",
  "Mouse look",
  "Space jump",
  "Left mouse fire",
  "Right mouse charged burst",
  "1 / 2 / Q / Scroll swap",
  "R reload",
  "Esc pause",
  "M mute",
];

test("the controls card matches the live bindings", () => {
  assert.deepEqual(playerControlLines(), CARD);
  assert.equal(KEY_ACTIONS.KeyW, "forward");
  assert.equal(KEY_ACTIONS.KeyA, "left");
  assert.equal(KEY_ACTIONS.KeyS, "back");
  assert.equal(KEY_ACTIONS.KeyD, "right");
  assert.equal(KEY_ACTIONS.Space, "jump");
  assert.equal(KEY_ACTIONS.KeyR, "reload");
  assert.equal(KEY_ACTIONS.Escape, "pause");
  assert.equal(mouseAction(MOUSE_BUTTONS.fire), "fire");
  assert.equal(mouseAction(0), "fire");
  assert.equal(mouseAction(MOUSE_BUTTONS.alt), "alt");
  assert.equal(mouseAction(2), "alt");
  assert.equal(mouseAction(1), null);
  assert.equal(MUTE_CODE, "KeyM");
  assert.equal(KEY_ACTIONS[MUTE_CODE], undefined);
  for (const code of ["Backquote", "F1", "BracketLeft", "BracketRight"]) {
    assert.equal(typeof KEY_ACTIONS[code], "string", code);
    assert.equal(
      CARD.some((line) => line.toLowerCase().includes(code.toLowerCase())),
      false,
      code,
    );
  }
  const text = CARD.join("\n");
  assert.equal(text.includes("Invert"), false);
  assert.equal(text.includes("debug"), false);
  assert.equal(text.includes("1 / 2 / Q / Scroll"), true);
});

test("a moved binding no longer matches the card", () => {
  assert.throws(() => playerControlLines({ ...KEY_ACTIONS, KeyW: "back" }));
  assert.throws(() => playerControlLines({ ...KEY_ACTIONS, Space: "forward" }));
  assert.throws(() => playerControlLines({ ...KEY_ACTIONS, KeyR: "jump" }));
  assert.throws(() => playerControlLines({ ...KEY_ACTIONS, Escape: "reload" }));
  assert.throws(() => playerControlLines(KEY_ACTIONS, { fire: 1, alt: 2 }));
  assert.throws(() => playerControlLines(KEY_ACTIONS, { fire: 0, alt: 0 }));
  assert.throws(() => playerControlLines(KEY_ACTIONS, MOUSE_BUTTONS, "KeyQ"));
  assert.throws(() => playerControlLines({ ...KEY_ACTIONS, KeyM: "pause" }, MOUSE_BUTTONS, "KeyM"));
});
