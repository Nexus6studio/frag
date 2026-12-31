// Served /mutators/ pages. DOM measurements only: overflow, warning, play links.

import { PROD_ORIGIN } from "../src/challenge.ts";
import { MUTATORS } from "../src/mutator.ts";
import {
  MUTATORS_TITLE,
  MUTATORS_URL,
  mutatorPageTitle,
  mutatorPageUrl,
  mutatorPlayUrl,
} from "../src/mutators-page.ts";

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

async function assertMutatorPage(browser, origin, errors, viewport, pathname, title, canonical, playHref) {
  const label = `${pathname} ${viewport.width}x${viewport.height}`;
  const page = await browser.newPage({ viewport });
  const consoleErrors = [];
  const third = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    third.push(url);
  });
  try {
    const response = await page.goto(`${origin}${pathname}`, { waitUntil: "load", timeout: 15_000 });
    if (!response || response.status() !== 200) errors.push(`${label}: status ${response?.status()}`);
    const layout = await page.evaluate((sentence) => {
      const root = document.documentElement;
      const small = [];
      for (const el of document.querySelectorAll("body *")) {
        if (!(el instanceof HTMLElement)) continue;
        if (!el.innerText || !el.innerText.trim()) continue;
        const size = Number.parseFloat(getComputedStyle(el).fontSize);
        if (!(size >= 14)) small.push(`${el.tagName.toLowerCase()} ${size}`);
      }
      const script = document.querySelector('script[type="application/ld+json"]');
      let parsed = null;
      try {
        parsed = JSON.parse(script?.textContent ?? "");
      } catch (error) {
        parsed = error instanceof Error ? error.message : "json";
      }
      const warningAt = document.body.innerText.indexOf(sentence);
      const play = document.querySelector("a.play");
      const playAt = play ? document.body.innerText.indexOf(play.textContent ?? "") : -1;
      return {
        overflow: root.scrollWidth > root.clientWidth + 1,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        small,
        parsed,
        title: document.title,
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
        warningCount: document.body.innerText.split(sentence).length - 1,
        warningBeforePlay: play ? warningAt >= 0 && playAt > warningAt : true,
        playHref: play?.getAttribute("href") ?? "",
        game: document.querySelector("#title-play") !== null || document.querySelector("#app-shell") !== null,
        ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
      };
    }, CONTENT_WARNING);
    if (layout.game) errors.push(`${label}: served the game`);
    if (layout.ga) errors.push(`${label}: analytics tag`);
    if (layout.overflow) errors.push(`${label}: horizontal overflow ${layout.scrollWidth} > ${layout.clientWidth}`);
    if (layout.small.length > 0) errors.push(`${label}: text under 14px ${layout.small.join(", ")}`);
    if (playHref) {
      if (layout.warningCount !== 1) errors.push(`${label}: content warning count ${layout.warningCount}`);
      if (!layout.warningBeforePlay) errors.push(`${label}: warning is not before the play link`);
      if (layout.playHref !== playHref) errors.push(`${label}: play href ${layout.playHref}`);
    }
    if (layout.title !== title) errors.push(`${label}: title ${layout.title}`);
    if (layout.canonical !== canonical) errors.push(`${label}: canonical ${layout.canonical}`);
    if (!layout.parsed || typeof layout.parsed !== "object") errors.push(`${label}: JSON-LD ${layout.parsed}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: ${message}`);
  } finally {
    await page.close();
  }
  if (consoleErrors.length > 0) errors.push(`${label}: console ${consoleErrors.join(" | ")}`);
  if (third.length > 0) errors.push(`${label}: third-party ${[...new Set(third)].join(", ")}`);
}

export async function assertMutators(browser, origin, errors) {
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 390, height: 844 },
  ]) {
    await assertMutatorPage(browser, origin, errors, viewport, "/mutators/", MUTATORS_TITLE, MUTATORS_URL, "");
    for (const row of MUTATORS) {
      await assertMutatorPage(
        browser,
        origin,
        errors,
        viewport,
        `/mutators/${row.id}/`,
        mutatorPageTitle(row.id),
        mutatorPageUrl(row.id),
        mutatorPlayUrl(row.id),
      );
    }
  }
}
