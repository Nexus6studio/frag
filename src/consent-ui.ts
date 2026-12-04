// Title strip and the Settings toggle. The strip is an opt-in prompt. It
// does not block Play, the menus, or the pointer lock. gtag runs only when
// the production tag is installed.

import { publishAnalyticsChoice } from "./analytics.ts";
import {
  analyticsToggleChecked,
  browserTimeZone,
  consentStripVisible,
  readAnalyticsChoice,
  type AnalyticsChoice,
} from "./consent.ts";

export function mountConsent(): void {
  const strip = document.querySelector<HTMLElement>("#consent-strip");
  const allow = document.querySelector<HTMLButtonElement>("#consent-allow");
  const deny = document.querySelector<HTMLButtonElement>("#consent-deny");
  const boxes = [...document.querySelectorAll<HTMLInputElement>("[data-setting='analytics']")];
  if (!strip || !allow || !deny || boxes.length < 2) throw new Error("missing consent controls");
  const bar = strip;

  function paint(): void {
    const choice = readAnalyticsChoice();
    const zone = browserTimeZone();
    const panel = document.querySelector("#title-settings-panel");
    const settingsOpen = panel instanceof HTMLElement && panel.hidden !== true;
    bar.hidden = settingsOpen || !consentStripVisible(choice, zone);
    const on = analyticsToggleChecked(choice, zone);
    for (const box of boxes) box.checked = on;
  }

  function choose(choice: AnalyticsChoice): void {
    publishAnalyticsChoice(choice);
    paint();
  }

  function hold(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
  }

  allow.addEventListener("click", (event) => {
    hold(event);
    choose("granted");
  });
  deny.addEventListener("click", (event) => {
    hold(event);
    choose("denied");
  });
  for (const box of boxes) {
    box.addEventListener("pointerdown", (event) => event.stopPropagation());
    box.addEventListener("mousedown", (event) => event.stopPropagation());
    box.addEventListener("click", (event) => event.stopPropagation());
    box.addEventListener("change", () => choose(box.checked ? "granted" : "denied"));
  }
  // Registered after the title menu, so the panel has already toggled.
  for (const id of ["#title-settings", "#title-bests", "#title-level"]) {
    document.querySelector(id)?.addEventListener("click", paint);
  }
  paint();
}
