// Title panels: Settings, Bests, and Level. Play and the pointer lock stay
// in the shell. Arrow keys move focus among the visible title controls.
// Enter is the shell's Play key, except on a credits link.

import { paintChallenge } from "./challenge.ts";
import { createDailyBook, dailyChrome, dailyNavigation, paintOptionalLine, titleMutatorId } from "./daily.ts";
import { mutatorLabel } from "./mutator.ts";
import { applyLevelChoice, levelId, type LevelId, type LevelLocation } from "./level.ts";
import { serviceLines } from "./record.ts";
import { formatBestReadout, loadBests } from "./scores.ts";

const PANEL_NAMES = ["settings", "bests", "level"] as const;
type PanelName = (typeof PANEL_NAMES)[number];

export function nextTitleFocus(
  items: readonly HTMLElement[],
  current: Element | null,
  direction: 1 | -1,
): HTMLElement | null {
  if (items.length === 0) return null;
  const index = items.indexOf(current as HTMLElement);
  const start = index === -1 ? (direction > 0 ? -1 : 0) : index;
  return items[(start + direction + items.length) % items.length] ?? null;
}

export function visibleTitleFocus(): HTMLElement[] {
  const nodes = document.querySelectorAll<HTMLElement>("#title [data-title-focus]");
  const visible: HTMLElement[] = [];
  for (const node of nodes) {
    if (node.closest("[hidden]")) continue;
    visible.push(node);
  }
  return visible;
}

export function mountTitleMenu(location: LevelLocation = window.location): { refreshDaily(at?: Date): void } {
  const panels = {
    settings: required<HTMLElement>("#title-settings-panel"),
    bests: required<HTMLElement>("#title-bests-panel"),
    level: required<HTMLElement>("#title-level-panel"),
  };
  const buttons = {
    settings: required<HTMLButtonElement>("#title-settings"),
    bests: required<HTMLButtonElement>("#title-bests"),
    level: required<HTMLButtonElement>("#title-level"),
  };
  const bestWave = required<HTMLElement>("#best-wave");
  const bestFrags = required<HTMLElement>("#best-frags");
  const bestTime = required<HTMLElement>("#best-time");
  const recordAtrium = required<HTMLElement>("#record-atrium");
  const recordYard = required<HTMLElement>("#record-yard");
  const recordWave = required<HTMLElement>("#record-wave");
  const recordStreak = required<HTMLElement>("#record-streak");
  const recordDays = required<HTMLElement>("#record-days");
  const atrium = required<HTMLButtonElement>("#title-level-atrium");
  const yard = required<HTMLButtonElement>("#title-level-yard");
  const dailyButton = required<HTMLButtonElement>("#title-daily");
  const dailyLine = required<HTMLElement>("#daily-line");
  const dailyTitleText = required<HTMLElement>("#daily-title");
  const dailyCountdown = required<HTMLElement>("#daily-countdown");
  const dailyKeep = required<HTMLElement>("#daily-keep");
  const dailyMutator = required<HTMLElement>("#daily-mutator");
  const credits = required<HTMLElement>(".title-credits");
  const dailyBook = createDailyBook();
  let dailyTucked = false;

  function paintBests(): void {
    const readout = formatBestReadout(loadBests());
    bestWave.textContent = readout.wave;
    bestFrags.textContent = readout.frags;
    bestTime.textContent = readout.time;
    const lines = serviceLines();
    recordAtrium.textContent = lines.atrium;
    recordYard.textContent = lines.yard;
    recordWave.textContent = lines.wave;
    recordStreak.textContent = lines.streak;
    recordDays.textContent = lines.days;
  }

  function refreshDaily(at?: Date): void {
    const chrome = dailyChrome(dailyBook.view(at), location.search);
    paintOptionalLine(dailyTitleText, chrome.title);
    paintOptionalLine(dailyCountdown, chrome.countdown);
    paintOptionalLine(dailyKeep, chrome.keep);
    const when = at ?? new Date();
    paintOptionalLine(
      dailyMutator,
      mutatorLabel(
        titleMutatorId(location.search, when, {
          dev: import.meta.env.DEV,
          hostname: globalThis.location?.hostname ?? "",
        }),
      ),
    );
    if (dailyTucked) dailyLine.hidden = true;
    else if (dailyLine.hidden) dailyLine.hidden = false;
  }

  function paintLevel(): void {
    const current = levelId(location.search);
    atrium.setAttribute("aria-pressed", current === "atrium" ? "true" : "false");
    yard.setAttribute("aria-pressed", current === "yard" ? "true" : "false");
  }

  function toggle(name: PanelName): void {
    const opening = panels[name].hidden;
    for (const key of PANEL_NAMES) {
      const show = opening && key === name;
      panels[key].hidden = !show;
      buttons[key].setAttribute("aria-expanded", show ? "true" : "false");
    }
    // Settings is the tallest panel. The daily line and the credits come back
    // when it closes, which keeps the card inside 1280x720.
    const tuck = opening && name === "settings";
    dailyTucked = tuck;
    credits.hidden = tuck;
    if (tuck) dailyLine.hidden = true;
    else refreshDaily();
    if (name === "bests" && opening) paintBests();
  }

  function choose(next: LevelId): void {
    applyLevelChoice(next, location);
    paintLevel();
  }

  function onArrow(event: KeyboardEvent): void {
    if (document.querySelector("#app-shell")?.getAttribute("data-phase") !== "title") return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target instanceof HTMLInputElement && target.type === "range") return;
    const direction = arrowDirection(event.code);
    if (direction === 0) return;
    const items = visibleTitleFocus();
    const next = nextTitleFocus(items, target instanceof Element ? target : null, direction);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  for (const name of PANEL_NAMES) {
    buttons[name].addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggle(name);
    });
  }
  atrium.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    choose("atrium");
  });
  yard.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    choose("yard");
  });
  dailyButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const next = dailyNavigation(location.search, location.pathname, new Date());
    if (next.play) {
      document.querySelector<HTMLButtonElement>("#title-play")?.click();
      return;
    }
    location.assign(next.href);
  });
  window.addEventListener("keydown", onArrow);
  paintBests();
  paintLevel();
  paintChallenge(location.search);
  return { refreshDaily };
}

function arrowDirection(code: string): 1 | -1 | 0 {
  if (code === "ArrowDown" || code === "ArrowRight") return 1;
  if (code === "ArrowUp" || code === "ArrowLeft") return -1;
  return 0;
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`missing ${selector}`);
  return element;
}
