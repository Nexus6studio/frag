import assert from "node:assert/strict";
import test from "node:test";
import { coarsePointerOnly, mountTouchWarning } from "../src/touch-warning.ts";

function media(flags) {
  return (query) => ({ matches: flags[query] === true });
}

const COARSE_ONLY = {
  "(pointer: coarse)": true,
  "(any-pointer: fine)": false,
  "(any-hover: hover)": false,
};

test("a coarse pointer with no fine pointer and no hover is touch-only", () => {
  assert.equal(coarsePointerOnly(media(COARSE_ONLY)), true);
});

test("a desktop pointer does not warn", () => {
  assert.equal(
    coarsePointerOnly(
      media({
        "(pointer: coarse)": false,
        "(any-pointer: fine)": true,
        "(any-hover: hover)": true,
      }),
    ),
    false,
  );
});

test("a laptop touchscreen with a fine pointer does not warn", () => {
  assert.equal(
    coarsePointerOnly(
      media({
        "(pointer: coarse)": true,
        "(any-pointer: fine)": true,
        "(any-hover: hover)": false,
      }),
    ),
    false,
  );
});

test("a coarse pointer that can hover does not warn", () => {
  assert.equal(
    coarsePointerOnly(
      media({
        "(pointer: coarse)": true,
        "(any-pointer: fine)": false,
        "(any-hover: hover)": true,
      }),
    ),
    false,
  );
});

test("missing matchMedia does not warn", () => {
  assert.equal(coarsePointerOnly(undefined), false);
  assert.equal(coarsePointerOnly(null), false);
});

class FakeElement {
  constructor(id, hidden = false) {
    this.id = id;
    this.hidden = hidden;
    this.isConnected = true;
    this.parent = null;
    this.kids = [];
    this.listeners = [];
  }

  focus() {
    current.active = this;
  }

  closest(selector) {
    let node = this;
    while (node) {
      if (selector === "[hidden]" && node.hidden) return node;
      if (selector === "#title" && node.id === "title") return node;
      node = node.parent;
    }
    return null;
  }

  contains(node) {
    if (node === this) return true;
    return this.kids.some((kid) => kid.contains(node));
  }

  addEventListener(_type, fn) {
    this.listeners.push(fn);
  }

  click() {
    const event = { preventDefault() {}, stopPropagation() {} };
    for (const fn of this.listeners) fn(event);
  }
}

const current = {
  active: null,
  keys: [],
  storageWrites: 0,
};

function installDom() {
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    HTMLElement: globalThis.HTMLElement,
  };
  globalThis.HTMLElement = FakeElement;
  const title = new FakeElement("title");
  const play = new FakeElement("title-play");
  const settings = new FakeElement("title-settings");
  const dialog = new FakeElement("touch-warning", true);
  const button = new FakeElement("touch-warning-dismiss");
  const elements = new Map(
    [title, play, settings, dialog, button].map((element) => [element.id, element]),
  );
  play.parent = title;
  settings.parent = title;
  dialog.parent = title;
  button.parent = dialog;
  title.kids.push(play, settings, dialog);
  dialog.kids.push(button);
  const restoreGlobals = () => {
    globalThis.document = previous.document;
    globalThis.window = previous.window;
    if (previous.HTMLElement === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = previous.HTMLElement;
  };
  current.active = play;
  current.keys = [];
  current.storageWrites = 0;
  const refuse = () => {
    current.storageWrites += 1;
    throw new Error("touch warning wrote storage");
  };
  globalThis.document = {
    get activeElement() {
      return current.active;
    },
    querySelector(selector) {
      return elements.get(String(selector).replace("#", "")) ?? null;
    },
  };
  globalThis.window = {
    addEventListener(type, fn, capture) {
      current.keys.push({ type, fn, capture });
    },
    localStorage: { setItem: refuse, getItem: refuse, removeItem: refuse },
    sessionStorage: { setItem: refuse, getItem: refuse, removeItem: refuse },
  };
  return { play, settings, dialog, button, restoreGlobals };
}

function key(code) {
  const event = {
    code,
    repeat: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
  };
  for (const listener of current.keys) {
    listener.fn(event);
    if (event.stopped) break;
  }
  return event;
}

test("the warning opens on a coarse-only pointer and closes without storing the dismissal", () => {
  const { settings, dialog, button, restoreGlobals } = installDom();
  try {
  current.active = settings;
  const warning = mountTouchWarning(media(COARSE_ONLY));
  warning.present();
  assert.equal(dialog.hidden, false);
  assert.equal(current.active, button);
  assert.equal(current.keys.length, 1);
  assert.equal(current.keys[0].capture, true);

  const escape = key("Escape");
  assert.equal(escape.prevented, true);
  assert.equal(escape.stopped, true);
  assert.equal(dialog.hidden, true);
  assert.equal(current.active, settings, "focus did not return to the title control");
  assert.equal(current.storageWrites, 0);

  warning.present();
  button.click();
  assert.equal(dialog.hidden, true);
  assert.equal(current.active, settings);
  assert.equal(current.storageWrites, 0);

  warning.present();
  const enter = key("Enter");
  assert.equal(enter.stopped, true);
  assert.equal(enter.prevented, true);
  assert.equal(dialog.hidden, true);
  assert.equal(current.active, settings);

  const after = key("Enter");
  assert.equal(after.stopped, false, "a closed warning still ate Enter");
  } finally {
    restoreGlobals();
  }
});

test("desktop, hover, and a missing matchMedia leave the warning closed", () => {
  const installed = [];
  try {
    const desktop = installDom();
    installed.push(desktop);
    mountTouchWarning(
      media({
        "(pointer: coarse)": false,
        "(any-pointer: fine)": true,
        "(any-hover: hover)": true,
      }),
    ).present();
    assert.equal(desktop.dialog.hidden, true);
    assert.equal(current.active, desktop.play);

    const hover = installDom();
    installed.push(hover);
    mountTouchWarning(
      media({
        "(pointer: coarse)": true,
        "(any-pointer: fine)": false,
        "(any-hover: hover)": true,
      }),
    ).present();
    assert.equal(hover.dialog.hidden, true);

    const missing = installDom();
    installed.push(missing);
    mountTouchWarning(undefined).present();
    assert.equal(missing.dialog.hidden, true);
    mountTouchWarning(null).present();
    assert.equal(missing.dialog.hidden, true);
    assert.equal(current.storageWrites, 0);
  } finally {
    for (const dom of installed.reverse()) dom.restoreGlobals();
  }
});
