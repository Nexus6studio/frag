// Served /changelog/ page and /feed.xml. DOM measurements only: overflow, warning, play links.

import { PROD_ORIGIN } from "../src/challenge.ts";

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const DATES = ["2027-01-01", "2026-12-25", "2026-12-24", "2026-12-21", "2026-12-17", "2026-12-14", "2026-12-07"];

async function assertChangelogPage(browser, origin, errors, viewport) {
  const label = `changelog ${viewport.width}x${viewport.height}`;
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
    const response = await page.goto(`${origin}/changelog/`, { waitUntil: "load", timeout: 15_000 });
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
      const feed = document.querySelector('link[rel="alternate"][type="application/atom+xml"]');
      return {
        overflow: root.scrollWidth > root.clientWidth + 1,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        small,
        parsed,
        title: document.title,
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
        feedHref: feed?.getAttribute("href") ?? "",
        warningCount: document.body.innerText.split(sentence).length - 1,
        warningBeforePlay: warningAt >= 0 && playAt > warningAt,
        dates: [...document.querySelectorAll("article[id]")].map((node) => node.id),
        game: document.querySelector("#title-play") !== null || document.querySelector("#app-shell") !== null,
        ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
      };
    }, CONTENT_WARNING);
    if (layout.game) errors.push(`${label}: served the game`);
    if (layout.ga) errors.push(`${label}: analytics tag`);
    if (layout.overflow) errors.push(`${label}: horizontal overflow ${layout.scrollWidth} > ${layout.clientWidth}`);
    if (layout.small.length > 0) errors.push(`${label}: text under 14px ${layout.small.join(", ")}`);
    if (layout.warningCount !== 1) errors.push(`${label}: content warning count ${layout.warningCount}`);
    if (!layout.warningBeforePlay) errors.push(`${label}: warning is not before the play link`);
    if (layout.title !== "FRAG — changelog") errors.push(`${label}: title ${layout.title}`);
    if (layout.canonical !== `${PROD_ORIGIN}/changelog/`) errors.push(`${label}: canonical ${layout.canonical}`);
    if (layout.feedHref !== `${PROD_ORIGIN}/feed.xml`) errors.push(`${label}: feed ${layout.feedHref}`);
    if (!layout.parsed || typeof layout.parsed !== "object") errors.push(`${label}: JSON-LD ${layout.parsed}`);
    if (layout.dates.join(",") !== DATES.join(",")) errors.push(`${label}: dates ${layout.dates.join(",")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: ${message}`);
  } finally {
    await page.close();
  }
  if (consoleErrors.length > 0) errors.push(`${label}: console ${consoleErrors.join(" | ")}`);
  if (third.length > 0) errors.push(`${label}: third-party ${[...new Set(third)].join(", ")}`);
}

export async function assertChangelog(browser, origin, errors) {
  const feed = await fetch(`${origin}/feed.xml`);
  const body = await feed.text();
  const type = (feed.headers.get("content-type") ?? "").toLowerCase();
  if (feed.status !== 200) errors.push(`feed.xml status ${feed.status}`);
  if (!type.includes("xml")) errors.push(`feed.xml content-type ${type || "missing"}`);
  if (!body.includes('<feed xmlns="http://www.w3.org/2005/Atom">')) errors.push("feed.xml is not Atom 1.0");
  for (const date of DATES) {
    if (!body.includes(`${PROD_ORIGIN}/changelog/#${date}`)) errors.push(`feed.xml missing ${date}`);
  }
  await assertChangelogPage(browser, origin, errors, { width: 1280, height: 720 });
  await assertChangelogPage(browser, origin, errors, { width: 390, height: 844 });
}
