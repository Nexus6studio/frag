// Built-app checks for level medals and the Service Record.
// Serves dist/ or, with --portal, dist-portal/.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { utcDateKey } from "../src/daily.ts";

const portal = process.argv.includes("--portal");
const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_MEDALS_PORT ?? (portal ? 4192 : 4191));
const origin = `http://${host}:${port}`;
const distName = portal ? "dist-portal" : "dist";

const VIEWPORTS = portal
  ? [
      { width: 960, height: 600 },
      { width: 640, height: 360 },
    ]
  : [
      { width: 1280, height: 720 },
      { width: 390, height: 844 },
    ];

const STAMPS = {
  BRONZE: "rgb(245, 166, 35)",
  SILVER: "rgb(183, 189, 201)",
  GOLD: "rgb(240, 195, 106)",
};

const errors = [];
const report = { portal, fit: [], stamps: [], storage: [], draws: null };

function waitForPort(timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ port, host });
      const finish = (ok) => {
        socket.removeAllListeners();
        socket.destroy();
        if (ok) resolve();
        else if (Date.now() - start > timeoutMs) reject(new Error(`preview did not listen on ${origin}`));
        else setTimeout(attempt, 200);
      };
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    };
    attempt();
  });
}

function lin(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb) {
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(rgb ?? "");
  if (!match) return null;
  return 0.2126 * lin(Number(match[1])) + 0.7152 * lin(Number(match[2])) + 0.0722 * lin(Number(match[3]));
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  if (a === null || b === null) return null;
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

function note(page, label) {
  page.on("pageerror", (error) => {
    errors.push(`${label} pageerror: ${error.message}`);
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("GPU stall due to ReadPixels")) return;
    if (msg.type() === "error") errors.push(`${label} console error: ${text}`);
  });
  page.on("request", (request) => {
    try {
      const next = new URL(request.url());
      if (next.protocol === "data:" || next.protocol === "blob:") return;
      if (next.hostname !== host && next.hostname !== "localhost") {
        errors.push(`${label} third-party ${request.url()}`);
      }
    } catch {
      errors.push(`${label} bad request ${request.url()}`);
    }
  });
}

async function boot(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement && canvas.fragStats && canvas.fragStats.calls > 0;
    },
    undefined,
    { timeout: 20_000 },
  );
}

async function openRecord(page) {
  const panel = page.locator("#title-bests-panel");
  if ((await panel.getAttribute("hidden")) !== null) {
    await page.locator("#title-bests").click();
  }
  await page.waitForFunction(() => document.querySelector("#title-bests-panel")?.hidden === false);
  await page.evaluate(() => {
    document.querySelector("#service-record")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function readRecord() {
  const card = document.querySelector("#title-card");
  const bg = card instanceof HTMLElement ? getComputedStyle(card).backgroundColor : "";
  const line = (selector) => {
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      px: Number.parseFloat(style.fontSize),
      color: style.color,
      bg,
      hidden: el.closest("[hidden]") !== null || style.display === "none",
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: rect.right,
      height: rect.height,
    };
  };
  return {
    atrium: line("#record-atrium"),
    yard: line("#record-yard"),
    wave: line("#record-wave"),
    streak: line("#record-streak"),
    days: line("#record-days"),
    heading: line("#record-heading"),
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function assertRecord(lines, label) {
  for (const row of [lines?.heading, lines?.atrium, lines?.yard, lines?.wave, lines?.streak, lines?.days]) {
    if (!row) {
      errors.push(`${label}: service record line missing`);
      continue;
    }
    if (row.hidden) errors.push(`${label}: ${row.text} hidden`);
    if (!(row.px >= 14)) errors.push(`${label}: ${row.text} is ${row.px}px`);
    const ratio = contrast(row.color, row.bg);
    if (!(ratio >= 4.5)) errors.push(`${label}: ${row.text} contrast ${ratio} (${row.color} on ${row.bg})`);
    if (!(row.height > 0) || row.top < -1 || row.bottom > lines.height + 1 || row.left < -1 || row.right > lines.width + 1) {
      errors.push(`${label}: ${row.text} clipped`);
    }
  }
}

async function armCopy(page) {
  await page.evaluate(() => {
    window.__fragCopied = "";
    const clip = navigator.clipboard;
    if (clip && typeof clip.writeText === "function") {
      const orig = clip.writeText.bind(clip);
      clip.writeText = async (text) => {
        window.__fragCopied = String(text);
        return orig(text);
      };
    }
  });
}

async function die(page) {
  await page.locator("#title-play").click();
  await page.waitForFunction(
    () => document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
    undefined,
    { timeout: 30_000 },
  );
}

const preview = spawn(
  process.execPath,
  [path.join(root, "node_modules/vite/bin/vite.js"), "preview", "--host", host, "--port", String(port), "--strictPort"],
  {
    cwd: root,
    env: { ...process.env, VITE_FRAG_PORTAL: portal ? "1" : "" },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let previewLog = "";
preview.stdout.on("data", (chunk) => {
  previewLog += chunk;
});
preview.stderr.on("data", (chunk) => {
  previewLog += chunk;
});

try {
  if (!fs.existsSync(path.join(root, distName, "index.html"))) {
    throw new Error(`${distName}/index.html is missing`);
  }
  await waitForPort(20_000);
  const browser = await chromium.launch({ headless: true });
  try {
    const today = utcDateKey(new Date());

    async function fresh(label, { hp, frags, storage, viewport } = {}) {
      const context = await browser.newContext({ viewport: viewport ?? { width: 1280, height: 720 } });
      await context.addInitScript(
        ({ hp: nextHp, frags: nextFrags, storage: nextStorage }) => {
          if (typeof nextHp === "number") window.__fragBenchHp = nextHp;
          if (typeof nextFrags === "number") window.__fragBenchFrags = nextFrags;
          if (nextStorage) {
            for (const [key, value] of Object.entries(nextStorage)) localStorage.setItem(key, value);
          }
        },
        { hp: hp ?? null, frags: frags ?? null, storage: storage ?? null },
      );
      const page = await context.newPage();
      note(page, label);
      return { context, page };
    }

    for (const size of VIEWPORTS) {
      const label = `${portal ? "portal " : ""}${size.width}x${size.height}`;
      const { context, page } = await fresh(label, { viewport: size });
      await boot(page, `${origin}/?nosw=1`);
      await page.waitForFunction(() => {
        const el = document.querySelector("#daily-mutator");
        return el instanceof HTMLElement && el.hidden !== true && (el.textContent ?? "").startsWith("Daily:");
      });
      const closed = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        if (card instanceof HTMLElement) card.scrollTop = 0;
        const box = (selector) => {
          const el = document.querySelector(selector);
          if (!(el instanceof HTMLElement)) return null;
          const rect = el.getBoundingClientRect();
          return {
            text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            height: rect.height,
            width: rect.width,
          };
        };
        const cardBox = box("#title-card");
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          word: box("#title-wordmark"),
          mutator: box("#daily-mutator"),
          play: box("#title-play"),
          card: cardBox,
        };
      });
      const inside = (part, width, height) =>
        !!part &&
        part.height > 0 &&
        part.top >= -1 &&
        part.left >= -1 &&
        part.bottom <= height + 1 &&
        part.right <= width + 1;
      if (closed.word?.text !== "FRAG" || !inside(closed.word, closed.width, closed.height)) {
        errors.push(`${label}: wordmark clipped`);
      }
      if (!closed.mutator?.text.startsWith("Daily:") || !inside(closed.mutator, closed.width, closed.height)) {
        errors.push(`${label}: mutator line clipped ${JSON.stringify(closed.mutator)}`);
      }
      if (!inside(closed.play, closed.width, closed.height)) errors.push(`${label}: play clipped`);
      if (!inside(closed.card, closed.width, closed.height)) errors.push(`${label}: title card clipped`);
      await openRecord(page);
      const lines = await page.evaluate(readRecord);
      assertRecord(lines, label);
      for (const row of [lines.atrium, lines.yard, lines.wave, lines.streak, lines.days]) {
        if (row && !row.text.includes("—")) errors.push(`${label}: empty value is ${row.text}`);
      }
      if (lines.heading?.text !== "Service Record") errors.push(`${label}: heading ${lines.heading?.text}`);
      const wordAtTop = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        if (card instanceof HTMLElement) card.scrollTop = 0;
        const word = document.querySelector("#title-wordmark");
        const rect = word instanceof HTMLElement ? word.getBoundingClientRect() : null;
        return {
          text: word?.textContent ?? "",
          top: rect?.top ?? -1,
          bottom: rect?.bottom ?? -1,
          height: rect?.height ?? 0,
          viewH: window.innerHeight,
          viewW: window.innerWidth,
        };
      });
      if (wordAtTop.text !== "FRAG" || wordAtTop.top < -1 || wordAtTop.bottom > wordAtTop.viewH + 1) {
        errors.push(`${label}: wordmark clipped at scroll 0`);
      }
      report.fit.push({
        label,
        wordTop: Number(closed.word?.top.toFixed(1)),
        wordBottom: Number(closed.word?.bottom.toFixed(1)),
        mutatorTop: Number(closed.mutator?.top.toFixed(1)),
        mutatorBottom: Number(closed.mutator?.bottom.toFixed(1)),
        recordTop: Number(lines.atrium?.top.toFixed(1)),
        recordBottom: Number(lines.days?.bottom.toFixed(1)),
        font: lines.atrium?.px,
        contrast: contrast(lines.atrium?.color, lines.atrium?.bg),
      });
      await context.close();
    }

    const migrationStorage = {
      "frag:scores:v1": JSON.stringify({ wave: 6, frags: 4, time: 12 }),
      "frag:daily:v1": JSON.stringify({
        day: "2026-12-16",
        best: { frags: 2, wave: 1, time: 5 },
        currentStreak: 5,
        longestStreak: 5,
      }),
    };
    {
      const { context, page } = await fresh("migration", { storage: migrationStorage });
      await boot(page, `${origin}/?nosw=1`);
      await openRecord(page);
      const lines = await page.evaluate(readRecord);
      assertRecord(lines, "migration");
      if (lines.atrium?.text !== "Atrium: —") errors.push(`migration atrium ${lines.atrium?.text}`);
      if (lines.yard?.text !== "Coolant Yard: —") errors.push(`migration yard ${lines.yard?.text}`);
      if (lines.wave?.text !== "Best wave: 6") errors.push(`migration wave ${lines.wave?.text}`);
      if (lines.streak?.text !== "Longest streak: 5") errors.push(`migration streak ${lines.streak?.text}`);
      if (lines.days?.text !== "Days played: —") errors.push(`migration days ${lines.days?.text}`);
      const stored = await page.evaluate(() => ({
        record: localStorage.getItem("frag:record:v1"),
        scores: localStorage.getItem("frag:scores:v1"),
        daily: localStorage.getItem("frag:daily:v1"),
      }));
      if (stored.record !== null) errors.push(`migration wrote a record ${stored.record}`);
      if (stored.scores !== migrationStorage["frag:scores:v1"]) errors.push("migration rewrote scores");
      if (stored.daily !== migrationStorage["frag:daily:v1"]) errors.push("migration rewrote daily");
      report.storage.push({ kind: "migration", lines: lines.wave?.text });
      await context.close();
    }

    {
      const { context, page } = await fresh("corrupt", {
        storage: {
          "frag:record:v1": "{not json",
          "frag:scores:v1": JSON.stringify({ wave: 3, frags: 2, time: 8 }),
          "frag:daily:v1": migrationStorage["frag:daily:v1"],
        },
      });
      await boot(page, `${origin}/?nosw=1`);
      await openRecord(page);
      const lines = await page.evaluate(readRecord);
      if (lines.wave?.text !== "Best wave: 3") errors.push(`corrupt wave ${lines.wave?.text}`);
      if (lines.atrium?.text !== "Atrium: —") errors.push(`corrupt atrium ${lines.atrium?.text}`);
      const record = await page.evaluate(() => localStorage.getItem("frag:record:v1"));
      if (record !== null) errors.push(`corrupt record remained ${record}`);
      report.storage.push({ kind: "corrupt", record });
      await context.close();
    }

    async function expectStamp({ label, url, frags, stamp, storage }) {
      const { context, page } = await fresh(label, { hp: 1, frags, storage });
      await boot(page, `${origin}${url}`);
      if (frags > 0) {
        await page.waitForFunction(
          (count) => {
            const canvas = document.querySelector("canvas");
            return canvas instanceof HTMLCanvasElement && canvas.fragDrones?.frags === count;
          },
          frags,
          { timeout: 10_000 },
        );
      }
      await die(page);
      await page.evaluate(() => {
        document.querySelector("#recap-medal")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
      const recap = await page.evaluate(() => {
        const el = document.querySelector("#recap-medal");
        const style = el instanceof HTMLElement ? getComputedStyle(el) : null;
        const rect = el instanceof HTMLElement ? el.getBoundingClientRect() : null;
        return {
          text: (el?.textContent ?? "").trim(),
          hidden: !(el instanceof HTMLElement) || el.hidden === true || style?.display === "none",
          color: style?.color ?? "",
          px: style ? Number.parseFloat(style.fontSize) : 0,
          top: rect?.top ?? 0,
          bottom: rect?.bottom ?? 0,
          height: rect?.height ?? 0,
          viewH: window.innerHeight,
        };
      });
      if (stamp) {
        if (recap.hidden || recap.text !== stamp) errors.push(`${label}: stamp ${JSON.stringify(recap)}`);
        if (recap.color !== STAMPS[stamp]) errors.push(`${label}: color ${recap.color}`);
        if (!(recap.px >= 14)) errors.push(`${label}: stamp is ${recap.px}px`);
        if (!(recap.height > 0) || recap.top < -1 || recap.bottom > recap.viewH + 1) {
          errors.push(`${label}: stamp clipped`);
        }
      } else if (!recap.hidden || recap.text !== "") {
        errors.push(`${label}: unexpected stamp ${JSON.stringify(recap)}`);
      }
      await page.waitForTimeout(1100);
      await armCopy(page);
      await page.locator("#copy-score").click({ force: true });
      await page.waitForTimeout(300);
      const copied = await page.evaluate(
        () => window.__fragCopied || document.querySelector("#copy-score-line")?.value || "",
      );
      if (stamp && !String(copied).includes(stamp)) errors.push(`${label}: copy missing ${stamp}: ${copied}`);
      if (!stamp && /BRONZE|SILVER|GOLD/.test(String(copied))) errors.push(`${label}: copy has a medal ${copied}`);
      const keys = await page.evaluate(() => ({
        record: localStorage.getItem("frag:record:v1"),
        scores: localStorage.getItem("frag:scores:v1"),
        daily: localStorage.getItem("frag:daily:v1"),
        settings: localStorage.getItem("frag:settings:v1"),
        consent: localStorage.getItem("frag:consent:v1"),
      }));
      let reloaded = null;
      if (label === "gold") {
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () => {
            const canvas = document.querySelector("canvas");
            return canvas instanceof HTMLCanvasElement && canvas.fragStats && canvas.fragStats.calls > 0;
          },
          undefined,
          { timeout: 20_000 },
        );
        await openRecord(page);
        reloaded = await page.evaluate(readRecord);
        assertRecord(reloaded, "reload");
        if (reloaded.atrium?.text !== "Atrium: Gold") errors.push(`reload atrium ${reloaded.atrium?.text}`);
        if (reloaded.days?.text !== "Days played: 1") errors.push(`reload days ${reloaded.days?.text}`);
        report.storage.push({ kind: "reload", atrium: reloaded.atrium?.text, days: reloaded.days?.text });
      }
      report.stamps.push({ label, text: recap.text, hidden: recap.hidden, copied: String(copied).split("\n").slice(-2) });
      await context.close();
      return { copied: String(copied), keys, reloaded };
    }

    const gold = await expectStamp({
      label: "gold",
      url: "/?level=atrium&seed=4&nosw=1",
      frags: 60,
      stamp: "GOLD",
    });
    const goldRecord = JSON.parse(gold.keys.record ?? "null");
    if (goldRecord?.medals?.atrium !== "gold") errors.push(`gold record ${gold.keys.record}`);
    if (!goldRecord?.days?.includes(today)) errors.push(`gold days ${gold.keys.record}`);
    if (gold.keys.daily !== null) errors.push(`free play wrote daily ${gold.keys.daily}`);

    await expectStamp({ label: "silver", url: "/?level=atrium&seed=4&nosw=1", frags: 35, stamp: "SILVER" });
    await expectStamp({ label: "bronze", url: "/?level=atrium&seed=4&nosw=1", frags: 15, stamp: "BRONZE" });
    await expectStamp({ label: "yard-bronze", url: "/?level=yard&seed=4&nosw=1", frags: 12, stamp: "BRONZE" });
    const zero = await expectStamp({ label: "zero", url: "/?level=atrium&seed=4&nosw=1", frags: 0, stamp: null });
    if (zero.keys.record !== null) errors.push(`zero-frag wrote a record ${zero.keys.record}`);
    if (zero.keys.scores !== null) errors.push(`zero-frag wrote scores ${zero.keys.scores}`);

    const kept = {
      "frag:record:v1": JSON.stringify({
        medals: { atrium: "gold", yard: null },
        wave: 4,
        days: ["2026-12-01"],
      }),
      "frag:scores:v1": JSON.stringify({ wave: 4, frags: 9, time: 12 }),
      "frag:daily:v1": migrationStorage["frag:daily:v1"],
      "frag:settings:v1": JSON.stringify({ mute: false }),
      "frag:consent:v1": JSON.stringify({ analytics: "denied" }),
    };
    const downgrade = await expectStamp({
      label: "downgrade",
      url: "/?level=atrium&seed=4&nosw=1",
      frags: 15,
      stamp: "BRONZE",
      storage: kept,
    });
    const after = JSON.parse(downgrade.keys.record ?? "null");
    if (after?.medals?.atrium !== "gold") errors.push(`downgraded medal ${downgrade.keys.record}`);
    if (downgrade.keys.daily !== kept["frag:daily:v1"]) errors.push("downgrade rewrote daily");
    if (downgrade.keys.settings !== kept["frag:settings:v1"]) errors.push("downgrade rewrote settings");
    if (downgrade.keys.consent !== kept["frag:consent:v1"]) errors.push("downgrade rewrote consent");

    const past = await expectStamp({
      label: "past-day",
      url: "/?daily=2020-01-02&level=atrium&seed=3&nosw=1",
      frags: 60,
      stamp: "GOLD",
      storage: kept,
    });
    if (past.keys.record !== kept["frag:record:v1"]) errors.push(`past day wrote record ${past.keys.record}`);
    if (past.keys.scores !== kept["frag:scores:v1"]) errors.push("past day wrote scores");
    if (past.keys.daily !== kept["frag:daily:v1"]) errors.push("past day wrote daily");
    if (past.keys.settings !== kept["frag:settings:v1"]) errors.push("past day wrote settings");
    if (past.keys.consent !== kept["frag:consent:v1"]) errors.push("past day wrote consent");

    const override = await expectStamp({
      label: "override",
      url: "/?mutator=glass&seed=4&nosw=1",
      frags: 60,
      stamp: "GOLD",
      storage: kept,
    });
    if (override.keys.record !== kept["frag:record:v1"]) errors.push(`override wrote record ${override.keys.record}`);
    if (override.keys.scores !== kept["frag:scores:v1"]) errors.push("override wrote scores");
    if (override.keys.daily !== kept["frag:daily:v1"]) errors.push("override wrote daily");
    if (override.keys.settings !== kept["frag:settings:v1"]) errors.push("override wrote settings");
    if (override.keys.consent !== kept["frag:consent:v1"]) errors.push("override wrote consent");

    async function drawCalls(url, viewport) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      note(page, `draw ${url}`);
      await boot(page, `${origin}${url}`);
      const title = await page.evaluate(() => document.querySelector("canvas").fragStats.calls);
      await page.locator("#title-play").click();
      await page.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "playing");
      await page.waitForTimeout(400);
      const play = await page.evaluate(() => document.querySelector("canvas").fragStats.calls);
      await context.close();
      return { title, play };
    }
    const atrium = await drawCalls("/?level=atrium&seed=4", { width: 1280, height: 720 });
    const yard = await drawCalls("/?level=yard&seed=4", { width: 960, height: 540 });
    report.draws = { atriumTitle: atrium.title, atriumPlay: atrium.play, yardPlay: yard.play };
    if (atrium.title !== 33 || atrium.play !== 33) {
      errors.push(`atrium draw calls title ${atrium.title} play ${atrium.play}, expected 33`);
    }
    if (yard.play !== 25) errors.push(`yard draw calls ${yard.play}, expected 25`);
  } finally {
    await browser.close();
  }
} catch (error) {
  errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  if (preview.exitCode == null) preview.kill("SIGTERM");
}

console.log(JSON.stringify(report, null, 2));
if (previewLog.trim()) console.log(previewLog.trim());
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(portal ? "portal medals headless passed" : "medals headless passed");
}
