// Title panels: Settings, Bests, Level, and Free Play mutator. Play and the
// pointer lock stay in the shell. Arrow keys move focus among the visible
// title controls. Enter is the shell's Play key, except on a credits link.

import { paintChallenge } from "./challenge.ts";
import {
  createDailyBook,
  dailyChrome,
  dailyNavigation,
  paintOptionalLine,
  parseDailyDay,
  titleMutatorId,
} from "./daily.ts";
import { createWeeklyBook, isoWeekId, weeklyChallengeLine, weeklySession, weeklyTitleLine } from "./weekly.ts";
import { MUTATORS, mutatorLabel, parseMutatorId, type MutatorId } from "./mutator.ts";
import { applyLevelChoice, levelId, type LevelId, type LevelLocation } from "./level.ts";
import { contractPanelGroups, contractsSummary, contractsUiEnabled, loadContracts } from "./contracts.ts";
import { serviceLines } from "./record.ts";
import { formatBestReadout, loadBests } from "./scores.ts";

const PANEL_NAMES = ["settings", "bests", "level"] as const;
type PanelName = (typeof PANEL_NAMES)[number];

export const FREE_PLAY_STANDARD = "standard";

export interface FreePlayMutatorChoice {
  id: typeof FREE_PLAY_STANDARD | MutatorId;
  name: string;
}

export function freePlayMutatorChoices(): FreePlayMutatorChoice[] {
  return [{ id: FREE_PLAY_STANDARD, name: "Standard" }, ...MUTATORS.map((row) => ({ id: row.id, name: row.name }))];
}

function searchParams(search: string): URLSearchParams {
  try {
    return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  } catch {
    return new URLSearchParams();
  }
}

/** Standard when the param is missing, unknown, or malformed. */
export function mutatorChoice(search: string): typeof FREE_PLAY_STANDARD | MutatorId {
  return parseMutatorId(searchParams(search).get("mutator")) ?? FREE_PLAY_STANDARD;
}

/**
 * Standard removes `mutator`. Any table id sets it. Other params stay.
 * Nothing is stored: the URL is the whole Free Play choice.
 */
export function mutatorUrl(search: string, pathname: string, next: string): string {
  const params = searchParams(search);
  const id = next === FREE_PLAY_STANDARD ? null : parseMutatorId(next);
  if (id) params.set("mutator", id);
  else params.delete("mutator");
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}`;
}

export function applyMutatorChoice(next: string, location: LevelLocation): void {
  if (mutatorChoice(location.search) === (parseMutatorId(next) ?? FREE_PLAY_STANDARD)) return;
  location.assign(mutatorUrl(location.search, location.pathname, next));
}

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
  const recordContracts = required<HTMLElement>("#record-contracts");
  const bestsBack = required<HTMLButtonElement>("#title-bests-back");
  const contractsButton = required<HTMLButtonElement>("#title-contracts");
  const contractsPanel = required<HTMLElement>("#title-contracts-panel");
  const atrium = required<HTMLButtonElement>("#title-level-atrium");
  const yard = required<HTMLButtonElement>("#title-level-yard");
  const mutatorChoices = required<HTMLElement>("#title-mutator-choices");
  const dailyButton = required<HTMLButtonElement>("#title-daily");
  const weeklyButton = required<HTMLButtonElement>("#title-weekly");
  const weeklyLine = required<HTMLElement>("#weekly-line");
  const weeklyBook = createWeeklyBook();
  const dailyLine = required<HTMLElement>("#daily-line");
  const dailyTitleText = required<HTMLElement>("#daily-title");
  const dailyCountdown = required<HTMLElement>("#daily-countdown");
  const dailyKeep = required<HTMLElement>("#daily-keep");
  const dailySep = required<HTMLElement>("#daily-sep");
  const dailyMutator = required<HTMLElement>("#daily-mutator");
  const credits = required<HTMLElement>(".title-credits");
  const dailyBook = createDailyBook();
  let dailyTucked = false;
  const dailyLocked = parseDailyDay(searchParams(location.search).get("daily")) !== null;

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
    if (!contractsUiEnabled()) {
      recordContracts.hidden = true;
      contractsButton.hidden = true;
      contractsPanel.hidden = true;
      return;
    }
    recordContracts.hidden = false;
    contractsButton.hidden = false;
    const contracts = loadContracts();
    recordContracts.textContent = contractsSummary(contracts).line;
    paintContracts(contracts);
  }

  function paintContracts(state = loadContracts()): void {
    contractsPanel.replaceChildren();
    for (const group of contractPanelGroups(state)) {
      const heading = document.createElement("p");
      heading.className = "contracts-group";
      heading.textContent = group.name;
      contractsPanel.append(heading);
      for (const row of group.rows) {
        const line = document.createElement("p");
        line.className = "contracts-row";
        line.dataset.contract = row.id;
        line.tabIndex = -1;
        line.setAttribute("data-title-focus", "");
        line.textContent = row.text;
        contractsPanel.append(line);
      }
    }
  }

  function setContractsOpen(open: boolean): void {
    if (!contractsUiEnabled()) {
      contractsPanel.hidden = true;
      return;
    }
    contractsPanel.hidden = !open;
    contractsButton.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      paintBests();
      contractsButton.focus();
    }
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
    dailySep.hidden = dailyMutator.hidden;
    if (dailyTucked) dailyLine.hidden = true;
    else if (dailyLine.hidden) dailyLine.hidden = false;
    refreshWeekly(when);
  }

  function refreshWeekly(at?: Date): void {
    const when = at ?? new Date();
    weeklyLine.textContent = weeklyTitleLine(weeklyBook.view(when));
    if (dailyTucked) weeklyLine.hidden = true;
    else weeklyLine.hidden = false;
    const session = weeklySession(location.search, when);
    const challenge = document.querySelector("#challenge-line");
    if (challenge instanceof HTMLElement && session.active && session.beat && session.week) {
      challenge.hidden = false;
      challenge.textContent = weeklyChallengeLine(session.beat, session.week);
    }
  }

  function paintLevel(): void {
    const current = levelId(location.search);
    atrium.setAttribute("aria-pressed", current === "atrium" ? "true" : "false");
    yard.setAttribute("aria-pressed", current === "yard" ? "true" : "false");
  }

  function paintMutator(): void {
    const current = mutatorChoice(location.search);
    for (const chip of mutatorChoices.querySelectorAll("button")) {
      chip.setAttribute("aria-pressed", chip.dataset.mutator === current ? "true" : "false");
    }
  }

  function fillMutatorChoices(): void {
    mutatorChoices.replaceChildren();
    for (const choice of freePlayMutatorChoices()) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.id = `title-mutator-${choice.id}`;
      chip.dataset.titleFocus = "";
      chip.dataset.mutator = choice.id;
      const label = document.createElement("span");
      label.className = "mutator-chip-label";
      label.textContent = choice.name;
      chip.append(label);
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        applyMutatorChoice(choice.id, location);
      });
      mutatorChoices.append(chip);
    }
    paintMutator();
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
    if (tuck) {
      dailyLine.hidden = true;
      weeklyLine.hidden = true;
    } else refreshDaily();
    if (name === "bests" && opening) paintBests();
    if (!opening || name !== "bests") setContractsOpen(false);
    const card = document.querySelector<HTMLElement>("#title-card");
    if (card) {
      if (!opening) card.scrollTop = 0;
      const focus = document.activeElement;
      if (focus instanceof HTMLElement) focus.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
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
  contractsButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setContractsOpen(contractsPanel.hidden === true);
  });
  bestsBack.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!panels.bests.hidden) toggle("bests");
    buttons.bests.focus();
  });
  window.addEventListener("keydown", (event) => {
    if (event.code !== "Escape") return;
    if (document.querySelector("#app-shell")?.getAttribute("data-phase") !== "title") return;
    if (!contractsPanel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      setContractsOpen(false);
      contractsButton.focus();
      return;
    }
    if (panels.bests.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    toggle("bests");
    buttons.bests.focus();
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
  weeklyButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const week = isoWeekId(new Date());
    const session = weeklySession(location.search, new Date());
    if (session.active && session.week === week) {
      document.querySelector<HTMLButtonElement>("#title-play")?.click();
      return;
    }
    const path = location.pathname && location.pathname.startsWith("/") ? location.pathname : "/";
    location.assign(`${path}?weekly=${week}`);
  });
  window.addEventListener("keydown", onArrow);
  if (dailyLocked) mutatorChoices.hidden = true;
  else fillMutatorChoices();
  paintBests();
  paintLevel();
  paintChallenge(location.search);
  refreshWeekly();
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
