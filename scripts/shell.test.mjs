import assert from "node:assert/strict";
import test from "node:test";
import { recapEnterAction } from "../src/hud/model.ts";
import { createPlayerState } from "../src/player/state.ts";
import { lockRetryVisible } from "../src/portal.ts";
import { isPauseResume, mountShell, unlockShouldPause } from "../src/shell.ts";

test("the click-to-play retry is only the refused portal lock", () => {
  const refused = { portal: true, phase: "playing", locked: false, refused: true, dead: false };
  assert.equal(lockRetryVisible(refused), true);
  assert.equal(lockRetryVisible({ ...refused, portal: false }), false);
  assert.equal(lockRetryVisible({ ...refused, locked: true }), false);
  assert.equal(lockRetryVisible({ ...refused, refused: false }), false);
  assert.equal(lockRetryVisible({ ...refused, dead: true }), false);
  assert.equal(lockRetryVisible({ ...refused, phase: "paused" }), false);
  assert.equal(lockRetryVisible({ ...refused, phase: "title" }), false);
});

test("a pointer-lock release pauses play unless that request is still in flight", () => {
  assert.equal(unlockShouldPause({ phase: "playing", requestOpen: true }), false);
  assert.equal(unlockShouldPause({ phase: "playing", requestOpen: false }), true);
  assert.equal(unlockShouldPause({ phase: "paused", requestOpen: false }), false);
  assert.equal(unlockShouldPause({ phase: "title", requestOpen: false }), false);
  assert.equal(unlockShouldPause({ phase: "warning", requestOpen: false }), false);
  assert.equal(unlockShouldPause({ phase: "ready", requestOpen: false }), false);
  assert.equal(unlockShouldPause({ phase: "playing", requestOpen: false, hold: true }), false);
});

const IDS = [
  "app-shell",
  "title",
  "title-play",
  "pause",
  "pause-resume",
  "pause-settings",
  "build-hash",
  "fps-readout",
];

function clickEvent() {
  return { button: 0, preventDefault() {}, stopPropagation() {} };
}

function createHarness() {
  const keyListeners = [];
  const lockListeners = [];
  const elements = new Map();
  for (const id of IDS) {
    const listeners = new Map();
    elements.set(id, {
      id,
      hidden: false,
      dataset: {},
      textContent: "",
      focus() {},
      contains() {
        return false;
      },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      dispatch(type, event) {
        for (const fn of listeners.get(type) ?? []) fn(event);
      },
    });
  }

  const canvasListeners = new Map();
  let pointerLockElement = null;
  const canvas = {
    addEventListener(type, fn) {
      const list = canvasListeners.get(type) ?? [];
      list.push(fn);
      canvasListeners.set(type, list);
    },
    dispatch(type, event) {
      for (const fn of canvasListeners.get(type) ?? []) fn(event);
    },
    lockRequests: 0,
    requestPointerLock() {
      canvas.lockRequests += 1;
      return Promise.resolve();
    },
  };

  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    build: globalThis.__FRAG_BUILD__,
  };
  const doc = {
    get pointerLockElement() {
      return pointerLockElement;
    },
    set pointerLockElement(value) {
      pointerLockElement = value;
    },
    addEventListener(type, fn) {
      if (type === "pointerlockchange") lockListeners.push(fn);
    },
    exitPointerLock() {
      if (pointerLockElement === null) return;
      pointerLockElement = null;
      for (const fn of [...lockListeners]) fn();
    },
    querySelector(selector) {
      return elements.get(String(selector).slice(1)) ?? null;
    },
  };
  globalThis.__FRAG_BUILD__ = "testbld";
  globalThis.document = doc;
  globalThis.window = {
    addEventListener(type, fn) {
      if (type === "keydown") keyListeners.push(fn);
    },
    setTimeout,
    clearTimeout,
  };

  return {
    canvas,
    elements,
    key(code, target = null) {
      const event = {
        code,
        repeat: false,
        target,
        stopped: false,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {
          this.stopped = true;
        },
      };
      for (const fn of keyListeners) {
        fn(event);
        if (event.stopped) break;
      }
    },
    lockChange() {
      for (const fn of [...lockListeners]) fn();
    },
    restore() {
      globalThis.document = previous.document;
      globalThis.window = previous.window;
      if (previous.build === undefined) delete globalThis.__FRAG_BUILD__;
      else globalThis.__FRAG_BUILD__ = previous.build;
    },
  };
}

async function settle() {
  // The lock request resolves in a microtask, then clears its token on a timer.
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function play(h, hooks) {
  const shell = mountShell(h.canvas, hooks);
  assert.equal(shell.phase, "title");
  h.elements.get("title-play").dispatch("click", clickEvent());
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("title").hidden, true);
  assert.equal(h.elements.get("pause").hidden, true);
  return shell;
}

test("enter plays from the title and a canvas click does not lock", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const shell = mountShell(h.canvas);
  assert.equal(shell.phase, "title");
  h.canvas.dispatch("mousedown", clickEvent());
  h.key("Space");
  h.key("ArrowDown");
  assert.equal(shell.phase, "title");
  assert.equal(h.canvas.lockRequests, 0, "the title asked for the pointer");
  h.key("Enter");
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("title").hidden, true);
  assert.equal(h.canvas.lockRequests, 1);
});

test("enter on Daily does not start the ordinary run", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const shell = mountShell(h.canvas);
  h.key("Enter", { id: "title-daily", tagName: "BUTTON" });
  assert.equal(shell.phase, "title");
  assert.equal(h.canvas.lockRequests, 0);
});

test("enter on the consent buttons does not start play", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const shell = mountShell(h.canvas);
  h.key("Enter", { id: "consent-allow", tagName: "BUTTON" });
  h.key("Enter", { id: "consent-deny", tagName: "BUTTON" });
  assert.equal(shell.phase, "title");
  assert.equal(h.canvas.lockRequests, 0);
});

test("escape pauses with and without the pointer lock", async (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const shell = play(h);
  await settle();

  h.key("Escape");
  assert.equal(shell.phase, "paused");
  assert.equal(h.elements.get("pause").hidden, false);

  h.key("Enter");
  await settle();
  globalThis.document.pointerLockElement = h.canvas;
  h.lockChange();
  assert.equal(shell.phase, "playing");
  assert.equal(globalThis.document.pointerLockElement, h.canvas);

  h.key("Escape");
  assert.equal(shell.phase, "paused");
  assert.equal(h.elements.get("pause").hidden, false);
  assert.equal(globalThis.document.pointerLockElement, null);

  h.key("Enter");
  await settle();
  globalThis.document.pointerLockElement = h.canvas;
  h.lockChange();
  globalThis.document.pointerLockElement = null;
  h.lockChange();
  assert.equal(shell.phase, "paused", "browser-consumed escape did not pause");
  assert.equal(h.elements.get("pause").hidden, false);
});

test("enter and the resume button leave pause, settings clicks do not", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const shell = play(h);
  h.key("Escape");
  assert.equal(shell.phase, "paused");

  h.key("Enter");
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("pause").hidden, true);

  h.key("Escape");
  const locks = h.canvas.lockRequests;
  h.elements.get("pause-settings").dispatch("click", clickEvent());
  h.elements.get("pause").dispatch("click", clickEvent());
  h.canvas.dispatch("mousedown", clickEvent());
  assert.equal(shell.phase, "paused", "a settings click resumed");
  assert.equal(h.elements.get("pause").hidden, false);
  assert.equal(h.canvas.lockRequests, locks, "a settings click asked for the pointer");

  h.elements.get("pause-resume").dispatch("click", clickEvent());
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("pause").hidden, true);
});

test("a rejected pointer lock does not soft-lock resume", async (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  h.canvas.requestPointerLock = () => Promise.reject(new Error("SecurityError"));
  const shell = play(h);
  await settle();
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("pause").hidden, true);
  assert.equal(globalThis.document.pointerLockElement, null);

  h.key("Escape");
  assert.equal(shell.phase, "paused");
  assert.equal(h.elements.get("pause").hidden, false);

  h.key("Enter");
  await settle();
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("pause").hidden, true);
  assert.equal(globalThis.document.pointerLockElement, null);

  h.key("Escape");
  h.elements.get("pause-resume").dispatch("click", clickEvent());
  await settle();
  assert.equal(shell.phase, "playing");
  assert.equal(h.elements.get("pause").hidden, true);
  assert.equal(globalThis.document.pointerLockElement, null);
});

test("the fps readout stays hidden until Backquote or F1 during play", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  h.elements.get("fps-readout").hidden = true;
  const shell = play(h);
  assert.equal(shell.debug, false);
  assert.equal(h.elements.get("fps-readout").hidden, true);

  h.key("Backquote");
  assert.equal(shell.debug, true);
  assert.equal(h.elements.get("fps-readout").hidden, false);

  h.key("F1");
  assert.equal(shell.debug, false);
  assert.equal(h.elements.get("fps-readout").hidden, true);
});

test("enter on pause does not confirm death when hp is already 0", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  const player = createPlayerState();
  const shell = play(h, { dead: () => player.get().hp <= 0 });
  let armed = false;
  let restarts = 0;
  // Registered after the shell, same order as the recap listener in main.
  globalThis.window.addEventListener("keydown", (event) => {
    if (
      recapEnterAction({
        code: event.code,
        repeat: event.repeat,
        pauseResume: isPauseResume(event),
        hp: player.get().hp,
        phase: shell.phase,
        armed,
      }) === "restart"
    ) {
      restarts += 1;
    }
  });

  // Esc lands while the player is alive. A killing blow in that same turn
  // must not turn the following Enter into a recap confirm.
  h.key("Escape");
  assert.equal(shell.phase, "paused");
  player.set({ hp: 0 });
  h.key("Enter");
  assert.equal(shell.phase, "playing");
  assert.equal(player.get().hp, 0);
  assert.equal(restarts, 0, "enter during the recap lockout restarted");

  player.set({ hp: 100 });
  h.key("Escape");
  assert.equal(shell.phase, "paused");
  player.set({ hp: 0 });
  armed = true;
  h.key("Enter");
  assert.equal(shell.phase, "playing");
  assert.equal(player.get().hp, 0);
  assert.equal(restarts, 0, "enter on pause skipped the recap after the cooldown");

  h.key("Enter");
  assert.equal(restarts, 1, "an armed enter on the recap itself did not restart");
});

test("a run starts from the title and a resume does not start another", (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  let starts = 0;
  const shell = mountShell(h.canvas, {
    onStart() {
      starts += 1;
    },
  });
  h.elements.get("title-play").dispatch("click", clickEvent());
  assert.equal(shell.phase, "playing");
  assert.equal(starts, 1);
  h.key("Escape");
  assert.equal(shell.phase, "paused");
  h.elements.get("pause-resume").dispatch("click", clickEvent());
  assert.equal(shell.phase, "playing");
  assert.equal(starts, 1);
  shell.holdLock();
  assert.equal(starts, 1);
});

test("losing the pointer pauses even inside the first second, but not mid-request", async (t) => {
  const h = createHarness();
  t.after(() => h.restore());
  let release = () => {};
  h.canvas.requestPointerLock = () =>
    new Promise((resolve) => {
      release = () => {
        globalThis.document.pointerLockElement = h.canvas;
        h.lockChange();
        resolve();
      };
    });
  const shell = play(h);
  globalThis.document.pointerLockElement = h.canvas;
  h.lockChange();
  globalThis.document.pointerLockElement = null;
  h.lockChange();
  assert.equal(shell.phase, "playing", "an in-flight drop paused");
  assert.equal(h.elements.get("pause").hidden, true);

  release();
  await settle();
  assert.equal(shell.phase, "playing");
  globalThis.document.pointerLockElement = null;
  h.lockChange();
  assert.equal(shell.phase, "paused", "a settled unlock did not pause");
  assert.equal(h.elements.get("pause").hidden, false);
});
