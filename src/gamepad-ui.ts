// Gamepad menus, title hint, and session flags. Keyboard and mouse stay the
// default: this module does nothing visible until a standard pad is used.

import {
  PAD_SAMPLE_MS,
  emptyEdges,
  latchPadEdges,
  menuDirection,
  padActive,
  padEdges,
  sampleGamepads,
  type PadEdges,
  type PadSample,
} from "./gamepad.ts";
import { visibleTitleFocus, nextTitleFocus } from "./title-menu.ts";

export const PAD_HINT = "Controller connected · A to start";
export const MENU_REPEAT_MS = 220;

export interface GamepadUi {
  poll(): { sample: PadSample; edges: PadEdges; used: boolean };
  lastWasPad(): boolean;
  connectedThisSession(): boolean;
  noteMouse(): void;
  notePad(): void;
  syncChrome(): void;
  handleMenus(sample: PadSample, edges: PadEdges, phase: string, dead: boolean): boolean;
}

export function mountGamepadUi(hooks: {
  onPadPause: () => void;
  onPadResume: () => void;
}): GamepadUi {
  let previous = sampleGamepads(browserPads).buttons;
  let latched = emptyEdges();
  let latest = sampleGamepads(browserPads);
  let lastPad = false;
  let seenPad = false;
  let repeatAt = 0;
  let heldX = 0;
  let heldY = 0;

  function sampleOnce(): void {
    const sample = sampleGamepads(browserPads);
    if (sample.connected) seenPad = true;
    latched = latchPadEdges(latched, padEdges(previous, sample.buttons));
    previous = { ...sample.buttons };
    latest = sample;
  }

  // Poll between frames. A press that starts and ends during one slow frame
  // still latches, and the next read consumes that edge once.
  if (typeof window !== "undefined") window.setInterval(sampleOnce, PAD_SAMPLE_MS);

  function poll(): { sample: PadSample; edges: PadEdges; used: boolean } {
    sampleOnce();
    const sample = latest;
    const edges = latched;
    latched = emptyEdges();
    const used =
      padActive(sample) ||
      edges.a ||
      edges.b ||
      edges.lb ||
      edges.rb ||
      edges.lt ||
      edges.rt ||
      edges.start ||
      edges.up ||
      edges.down ||
      edges.left ||
      edges.right;
    if (used) lastPad = true;
    syncChrome();
    return { sample, edges, used };
  }

  function syncChrome(): void {
    const hint = document.querySelector<HTMLElement>("#title-pad-hint");
    if (hint) {
      const show = sampleGamepads(browserPads).connected;
      hint.hidden = !show;
      if (show) hint.textContent = PAD_HINT;
    }
    for (const row of document.querySelectorAll<HTMLElement>("[data-pad-setting]")) {
      row.hidden = !seenPad;
    }
  }

  function handleMenus(sample: PadSample, edges: PadEdges, phase: string, dead: boolean): boolean {
    if (!sample.connected) return false;
    if (phase === "playing" && !dead) {
      if (edges.start) {
        hooks.onPadPause();
        return true;
      }
      return false;
    }
    if (edges.start && phase === "paused") {
      hooks.onPadResume();
      return true;
    }
    const items = menuItems(phase, dead);
    if (items.length === 0) return edges.a || edges.b || edges.start;
    paintFocus(items);
    const dir = menuDirection(sample);
    const now = performance.now();
    const stepped = dir.x !== heldX || dir.y !== heldY || now >= repeatAt;
    if ((dir.x !== 0 || dir.y !== 0) && stepped) {
      heldX = dir.x;
      heldY = dir.y;
      repeatAt = now + MENU_REPEAT_MS;
      moveFocus(items, dir);
    } else if (dir.x === 0 && dir.y === 0) {
      heldX = 0;
      heldY = 0;
    }
    if (edges.a) {
      confirmFocused(items, phase, dead);
      return true;
    }
    if (edges.b) {
      backOut(phase, dead);
      return true;
    }
    return dir.x !== 0 || dir.y !== 0;
  }

  return {
    poll,
    lastWasPad(): boolean {
      return lastPad;
    },
    connectedThisSession(): boolean {
      return seenPad;
    },
    noteMouse(): void {
      lastPad = false;
    },
    notePad(): void {
      lastPad = true;
      seenPad = true;
      syncChrome();
    },
    syncChrome,
    handleMenus,
  };
}

function browserPads(): ArrayLike<Gamepad | null> {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
  return navigator.getGamepads();
}

function menuItems(phase: string, dead: boolean): HTMLElement[] {
  if (dead) return visibleRecapFocus();
  if (phase === "paused") return visiblePauseFocus();
  if (phase === "title") return visibleTitlePadFocus();
  return [];
}

/** Title buttons plus visible settings inputs, so a pad can reach Controller look. */
function visibleTitlePadFocus(): HTMLElement[] {
  const items = visibleTitleFocus();
  const panel = document.querySelector<HTMLElement>("#title-settings-panel");
  if (!panel || panel.hidden) return items;
  for (const node of panel.querySelectorAll<HTMLElement>("input")) {
    if (node.closest("[hidden]")) continue;
    items.push(node);
  }
  return items;
}

function visiblePauseFocus(): HTMLElement[] {
  const nodes = document.querySelectorAll<HTMLElement>(
    "#pause button, #pause input, #pause-resume",
  );
  const visible: HTMLElement[] = [];
  for (const node of nodes) {
    if (node.closest("[hidden]")) continue;
    if (node instanceof HTMLInputElement && node.type === "hidden") continue;
    visible.push(node);
  }
  return visible;
}

function visibleRecapFocus(): HTMLElement[] {
  const nodes = document.querySelectorAll<HTMLElement>("#death-recap button, #death-recap input");
  const visible: HTMLElement[] = [];
  for (const node of nodes) {
    if (node.closest("[hidden]")) continue;
    visible.push(node);
  }
  return visible;
}

function paintFocus(items: readonly HTMLElement[]): void {
  const active = document.activeElement;
  for (const item of items) item.classList.toggle("pad-focus", item === active);
}

function moveFocus(items: readonly HTMLElement[], dir: { x: number; y: number }): void {
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (current instanceof HTMLInputElement && current.type === "range" && dir.x !== 0 && dir.y === 0) {
    nudgeRange(current, dir.x);
    current.classList.add("pad-focus");
    return;
  }
  const direction: 1 | -1 = dir.y > 0 || dir.x > 0 ? 1 : -1;
  const next = nextTitleFocus(items, current, direction);
  if (!next) return;
  next.focus();
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
  paintFocus(items);
}

function nudgeRange(input: HTMLInputElement, direction: number): void {
  const step = Number(input.step) || 1;
  const min = input.min === "" ? Number.NEGATIVE_INFINITY : Number(input.min);
  const max = input.max === "" ? Number.POSITIVE_INFINITY : Number(input.max);
  const next = Math.min(max, Math.max(min, Number(input.value) + direction * step));
  input.value = String(next);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function confirmFocused(items: readonly HTMLElement[], phase: string, dead: boolean): void {
  const current = document.activeElement instanceof HTMLElement ? document.activeElement : items[0] ?? null;
  // A finished recap often leaves focus on BODY. The first A has to restart,
  // not click the page and do nothing.
  if (dead && (!current || !items.includes(current))) {
    document.querySelector<HTMLButtonElement>("#play-again")?.click();
    return;
  }
  if (!current || current.id === "pause") {
    if (phase === "paused") document.querySelector<HTMLButtonElement>("#pause-resume")?.click();
    else if (phase === "title" && !dead) document.querySelector<HTMLButtonElement>("#title-play")?.click();
    return;
  }
  if (current instanceof HTMLInputElement && current.type === "checkbox") {
    current.checked = !current.checked;
    current.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  if (current instanceof HTMLInputElement && current.type === "range") return;
  current.click();
}

function backOut(phase: string, dead: boolean): void {
  if (dead) {
    document.querySelector<HTMLButtonElement>("#recap-title")?.click();
    return;
  }
  if (phase === "paused") {
    document.querySelector<HTMLButtonElement>("#pause-resume")?.click();
    return;
  }
  if (phase !== "title") return;
  const contracts = document.querySelector<HTMLElement>("#title-contracts-panel");
  if (contracts && !contracts.hidden) {
    document.querySelector<HTMLButtonElement>("#title-contracts")?.click();
    document.querySelector<HTMLButtonElement>("#title-contracts")?.focus();
    return;
  }
  const open = document.querySelector<HTMLElement>("#title-settings-panel:not([hidden]), #title-bests-panel:not([hidden]), #title-level-panel:not([hidden])");
  if (!open) return;
  const id = open.id.replace("-panel", "");
  const button = document.querySelector<HTMLButtonElement>(`#${id}`);
  button?.click();
  // Esc closes Bests and returns focus to the Bests button. Pad B uses that path.
  if (id === "title-bests") button?.focus();
}
