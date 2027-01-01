// Served /arenas/ and /daily/ pages. DOM measurements only: overflow, warning, play links.

import fs from "node:fs";
import path from "node:path";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { dailyRoll, utcDateKey } from "../src/daily.ts";
import { isoWeekId } from "../src/weekly.ts";
import { mutatorName } from "../src/mutator.ts";

const root = path.resolve(import.meta.dirname, "..");
const PAGE_CSP = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8")).globalHeaders[
  "Content-Security-Policy"
];

async function applyPageCsp(page) {
  await page.route("**/*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": PAGE_CSP },
    });
  });
}

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

async function assertStaticPage(browser, origin, errors, viewport, pathname, title, canonical) {
  const label = `${pathname} ${viewport.width}x${viewport.height}`;
  const page = await browser.newPage({ viewport });
  if (pathname === "/daily/") {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
    await applyPageCsp(page);
  }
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
        warningBeforePlay: warningAt >= 0 && playAt > warningAt,
        playHref: play?.getAttribute("href") ?? "",
        game: document.querySelector("#title-play") !== null || document.querySelector("#app-shell") !== null,
        ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
      };
    }, CONTENT_WARNING);
    if (layout.game) errors.push(`${label}: served the game`);
    if (layout.ga) errors.push(`${label}: analytics tag`);
    if (layout.overflow) errors.push(`${label}: horizontal overflow ${layout.scrollWidth} > ${layout.clientWidth}`);
    if (layout.small.length > 0) errors.push(`${label}: text under 14px ${layout.small.join(", ")}`);
    const warnings = pathname === "/daily/" || pathname === "/daily" ? 2 : 1;
    if (layout.warningCount !== warnings) errors.push(`${label}: content warning count ${layout.warningCount}`);
    if (!layout.warningBeforePlay) errors.push(`${label}: warning is not before the play link`);
    if (layout.title !== title) errors.push(`${label}: title ${layout.title}`);
    if (layout.canonical !== canonical) errors.push(`${label}: canonical ${layout.canonical}`);
    if (!layout.parsed || typeof layout.parsed !== "object") errors.push(`${label}: JSON-LD ${layout.parsed}`);
    if (pathname === "/daily/" && !layout.playHref.includes("daily=")) {
      errors.push(`${label}: daily play href ${layout.playHref}`);
    }
    if (pathname === "/daily/") {
      const copy = await page.evaluate(() => {
        const play = document.querySelector("#daily-play");
        const button = document.querySelector("#daily-copy");
        if (!(play instanceof HTMLElement) || !(button instanceof HTMLElement)) {
          return { missing: true };
        }
        const playBox = play.getBoundingClientRect();
        const copyBox = button.getBoundingClientRect();
        const playStyle = getComputedStyle(play);
        const copyStyle = getComputedStyle(button);
        return {
          missing: false,
          sameParent: play.parentElement === button.parentElement,
          beside:
            (copyBox.left >= playBox.right - 1 && Math.abs(copyBox.top - playBox.top) < 12) ||
            (copyBox.top >= playBox.bottom - 1 && copyBox.left <= playBox.left + 4),
          visible: copyBox.width > 0 && copyBox.height > 0,
          label: button.textContent ?? "",
          playFill: playStyle.backgroundColor,
          copyFill: copyStyle.backgroundColor,
          copyBorder: copyStyle.borderTopColor,
          copyColor: copyStyle.color,
          copyBorderWidth: copyStyle.borderTopWidth,
        };
      });
      if (copy.missing) errors.push(`${label}: Copy daily link missing`);
      else {
        if (!copy.sameParent || !copy.beside || !copy.visible) {
          errors.push(`${label}: Copy daily link is not beside Play ${JSON.stringify(copy)}`);
        }
        if (copy.label !== "Copy daily link") errors.push(`${label}: copy label ${copy.label}`);
        if (copy.playFill !== "rgb(245, 166, 35)") errors.push(`${label}: play fill ${copy.playFill}`);
        if (copy.copyFill !== "rgba(0, 0, 0, 0)" && copy.copyFill !== "transparent") {
          errors.push(`${label}: copy fill ${copy.copyFill}`);
        }
        if (copy.copyBorder !== "rgb(0, 229, 255)") errors.push(`${label}: copy border ${copy.copyBorder}`);
        if (copy.copyColor !== "rgb(244, 246, 251)") errors.push(`${label}: copy color ${copy.copyColor}`);
        if (copy.copyBorderWidth !== "1px") errors.push(`${label}: copy border width ${copy.copyBorderWidth}`);
        await page.locator("#daily-copy").click();
        await page.waitForFunction(
          () => document.querySelector("#daily-copy")?.textContent === "Copied",
          undefined,
          { timeout: 3000 },
        );
        const after = await page.evaluate(async () => {
          const button = document.querySelector("#daily-copy");
          let clip = "";
          try {
            clip = await navigator.clipboard.readText();
          } catch (error) {
            clip = error instanceof Error ? error.message : "clipboard";
          }
          return { label: button?.textContent ?? "", clip };
        });
        const day = utcDateKey(new Date());
        const name = mutatorName(dailyRoll(day).mutator);
        const want = `${PROD_ORIGIN}/?daily=${day}\nFRAG — Daily ${day} · ${name}`;
        if (after.label !== "Copied") errors.push(`${label}: copy feedback ${after.label}`);
        if (after.clip !== want) errors.push(`${label}: clipboard ${JSON.stringify(after.clip)} expected ${JSON.stringify(want)}`);
      }
      const weekly = await page.evaluate(() => {
        const play = document.querySelector("#weekly-play");
        const button = document.querySelector("#weekly-copy");
        const rounds = document.querySelector("#weekly-rounds");
        const warning = "Contains blood and gibs on fictional enemies, plus flashing lights.";
        const text = document.body.innerText;
        const warningAt = text.lastIndexOf(warning);
        const playAt = play ? text.indexOf(play.textContent ?? "") : -1;
        return {
          href: play?.getAttribute("href") ?? "",
          label: button?.textContent ?? "",
          rounds: rounds?.textContent ?? "",
          warningBeforePlay: warningAt >= 0 && playAt > warningAt,
        };
      });
      const week = isoWeekId(new Date());
      if (weekly.href !== `${PROD_ORIGIN}/?weekly=${week}`) errors.push(`${label}: weekly play href ${weekly.href}`);
      if (weekly.label !== "Copy weekly link") errors.push(`${label}: weekly copy label ${weekly.label}`);
      if (!weekly.rounds.includes("Round 1") || !weekly.rounds.includes("Round 3")) {
        errors.push(`${label}: weekly rounds ${JSON.stringify(weekly.rounds)}`);
      }
      if (!weekly.warningBeforePlay) errors.push(`${label}: weekly warning is not before the weekly play link`);
      if (weekly.label === "Copy weekly link") {
        await page.locator("#weekly-copy").click();
        await page.waitForFunction(
          () => document.querySelector("#weekly-copy")?.textContent === "Copied",
          undefined,
          { timeout: 3000 },
        ).catch(() => {});
        const weeklyAfter = await page.evaluate(async () => {
          const button = document.querySelector("#weekly-copy");
          let clip = "";
          try {
            clip = await navigator.clipboard.readText();
          } catch (error) {
            clip = error instanceof Error ? error.message : "clipboard";
          }
          return { label: button?.textContent ?? "", clip };
        });
        const weeklyWant = `${PROD_ORIGIN}/?weekly=${week}\nFRAG — Weekly ${week}`;
        if (weeklyAfter.label !== "Copied") errors.push(`${label}: weekly copy feedback ${weeklyAfter.label}`);
        if (weeklyAfter.clip !== weeklyWant) {
          errors.push(`${label}: weekly clipboard ${JSON.stringify(weeklyAfter.clip)} expected ${JSON.stringify(weeklyWant)}`);
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: ${message}`);
  } finally {
    await page.close();
  }
  if (consoleErrors.length > 0) errors.push(`${label}: console ${consoleErrors.join(" | ")}`);
  if (third.length > 0) errors.push(`${label}: third-party ${[...new Set(third)].join(", ")}`);
}

export async function assertArenasDaily(browser, origin, errors) {
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 960, height: 600 },
    { width: 640, height: 360 },
    { width: 390, height: 844 },
  ]) {
    await assertStaticPage(
      browser,
      origin,
      errors,
      viewport,
      "/arenas/",
      "FRAG — arenas and enemies",
      `${PROD_ORIGIN}/arenas/`,
    );
    await assertStaticPage(
      browser,
      origin,
      errors,
      viewport,
      "/daily/",
      "FRAG — daily challenge and mutators",
      `${PROD_ORIGIN}/daily/`,
    );
  }
}
