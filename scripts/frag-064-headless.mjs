// FRAG-064 polish checks: Daily separator, mutator chips, recap B, Settings
// hint, and one mutator label. Serves dist/ (and dist-portal/ when present).
// Fake pad uses navigator.getGamepads. Does not deploy.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { dailyQuery, utcDateKey } from "../src/daily.ts";
import { ensurePlaying, formatPlayState, readPlayState } from "./ensure-playing.mjs";
import { formatRunCard, renderRunCard } from "../src/run-card.ts";

const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_064_PORT ?? 4178);
const portalPort = Number(process.env.FRAG_064_PORTAL_PORT ?? 4179);
const origin = `http://${host}:${port}`;
const portalOrigin = `http://${host}:${portalPort}`;
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 960, height: 600 },
  { width: 640, height: 360 },
  { width: 390, height: 844 },
];
const CHIP_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
];

const errors = [];

function waitForPort(timeoutMs, listenPort) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ port: listenPort, host });
      const finish = (ok) => {
        socket.removeAllListeners();
        socket.destroy();
        if (ok) resolve();
        else if (Date.now() - start > timeoutMs) reject(new Error(`preview did not listen on ${listenPort}`));
        else setTimeout(attempt, 200);
      };
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    };
    attempt();
  });
}

function startPreview(listenPort, outDir) {
  const args = [
    path.join(root, "node_modules/vite/bin/vite.js"),
    "preview",
    "--host",
    host,
    "--port",
    String(listenPort),
    "--strictPort",
  ];
  if (outDir) args.push("--outDir", outDir);
  const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (chunk) => {
    log += chunk;
  });
  child.stderr.on("data", (chunk) => {
    log += chunk;
  });
  child.log = () => log;
  return child;
}

function note(page, label) {
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${label} console: ${message.text()}`);
  });
}

async function assertNoGa(page, label) {
  const report = await page.evaluate(() => {
    const layer = window.dataLayer || [];
    let events = 0;
    for (const item of layer) if (item && item[0] === "event") events += 1;
    let ga = false;
    for (const script of document.scripts) {
      if (/googletagmanager|google-analytics/i.test(script.src || "")) ga = true;
    }
    return { gtag: typeof window.gtag, events, ga };
  });
  if (report.gtag !== "undefined" || report.events !== 0 || report.ga) {
    errors.push(`${label}: analytics leaked ${JSON.stringify(report)}`);
  }
}

function installPad() {
  window.__fakePad = {
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  };
  navigator.getGamepads = () => [
    {
      id: "FRAG fake standard pad",
      index: 0,
      connected: window.__fakePad.connected,
      mapping: "standard",
      axes: window.__fakePad.axes,
      buttons: window.__fakePad.buttons,
      timestamp: performance.now(),
      hapticActuators: [],
      vibrationActuator: null,
    },
  ];
}

async function setPad(page, next) {
  await page.evaluate((state) => {
    const pad = window.__fakePad;
    if (!pad) return;
    if (state.buttons) {
      for (let i = 0; i < pad.buttons.length; i += 1) {
        const value = state.buttons[i] ?? 0;
        pad.buttons[i] = { pressed: value > 0, touched: value > 0, value };
      }
    }
  }, next);
}

async function pulse(page, index, ms = 80) {
  const buttons = Array(17).fill(0);
  buttons[index] = 1;
  await setPad(page, { buttons });
  await page.waitForTimeout(ms);
  await setPad(page, { buttons: Array(17).fill(0) });
  await page.waitForTimeout(40);
}

function dailyLineOk(text) {
  return /streak \d+ · Daily:/.test(text ?? "");
}

async function readDaily(page) {
  return page.evaluate(() => document.querySelector("#daily-line")?.textContent ?? "");
}

async function assertDailyLine(browser, base, label) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(page, label);
  await page.goto(`${base}/`, { waitUntil: "load", timeout: 20_000 });
  await page.waitForSelector("#daily-line", { timeout: 20_000 });
  const text = await readDaily(page);
  if (!dailyLineOk(text)) errors.push(`${label}: daily line ${JSON.stringify(text)}`);
  await assertNoGa(page, label);
  await page.close();
}

async function chipOverruns(page) {
  return page.evaluate(() => {
    return [...document.querySelectorAll("#title-mutator-choices button")].map((chip) => {
      const box = chip.getBoundingClientRect();
      const label = chip.querySelector(".mutator-chip-label") ?? chip;
      const range = document.createRange();
      range.selectNodeContents(label);
      const rects = [...range.getClientRects(), label.getBoundingClientRect()];
      let overrun = 0;
      for (const rect of rects) {
        overrun = Math.max(overrun, box.left - rect.left, rect.right - box.right, box.top - rect.top, rect.bottom - box.bottom);
      }
      return {
        label: (chip.textContent ?? "").trim(),
        overrun,
        font: Number.parseFloat(getComputedStyle(chip).fontSize),
      };
    });
  });
}

async function assertChips(browser) {
  for (const viewport of CHIP_VIEWPORTS) {
    const label = `chips ${viewport.width}x${viewport.height}`;
    const page = await browser.newPage({ viewport });
    note(page, label);
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.locator("#title-level").click();
    await page.waitForSelector("#title-mutator-glass");
    await page.waitForTimeout(50);
    const chips = await chipOverruns(page);
    if (chips.length !== 6) errors.push(`${label}: chip count ${chips.length}`);
    for (const chip of chips) {
      if (chip.overrun > 0) errors.push(`${label}: ${chip.label} overrun ${chip.overrun.toFixed(2)}px`);
      if (!(chip.font >= 16)) errors.push(`${label}: ${chip.label} font ${chip.font}px`);
    }
    await page.close();
  }
}

async function assertFit(browser) {
  for (const viewport of VIEWPORTS) {
    const label = `${viewport.width}x${viewport.height}`;
    const page = await browser.newPage({ viewport });
    note(page, label);
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 20_000 });
    const fit = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      overflowY: document.documentElement.scrollHeight > window.innerHeight + 1,
    }));
    if (fit.overflowX) errors.push(`${label}: page overflow`);
    await assertNoGa(page, label);
    await page.close();
  }
}

function inCard(rect, card, height) {
  return (
    rect.height > 0 &&
    rect.top >= card.top - 1 &&
    rect.bottom <= card.bottom + 1 &&
    rect.top >= -1 &&
    rect.bottom <= height + 1
  );
}

async function assertSettingsHint(browser) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  note(page, "settings-hint");
  await page.addInitScript(installPad);
  await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(200);
  await page.locator("#title-settings").click();
  await page.waitForSelector("#title-settings-panel:not([hidden])", { state: "visible" });
  await page.locator('#title-settings-form [data-setting="analytics"]').focus();
  const open = await page.evaluate(() => {
    const card = document.querySelector("#title-card");
    const focus = document.activeElement;
    const cardBox = card.getBoundingClientRect();
    const focusBox = focus.getBoundingClientRect();
    return {
      id: focus.getAttribute("data-setting") ?? focus.id,
      card: { top: cardBox.top, bottom: cardBox.bottom },
      focus: { top: focusBox.top, bottom: focusBox.bottom, height: focusBox.height },
      height: window.innerHeight,
    };
  });
  if (open.id !== "analytics") errors.push(`settings focus is ${open.id}`);
  if (!inCard(open.focus, open.card, open.height)) {
    errors.push(`focused settings control out of view ${JSON.stringify(open)}`);
  }
  await page.locator("#title-settings").click();
  await page.waitForFunction(() => document.querySelector("#title-settings-panel")?.hidden === true);
  const closed = await page.evaluate(() => {
    const card = document.querySelector("#title-card");
    const hint = document.querySelector("#title-pad-hint");
    const cardBox = card.getBoundingClientRect();
    const hintBox = hint.getBoundingClientRect();
    return {
      hidden: hint.hidden,
      card: { top: cardBox.top, bottom: cardBox.bottom },
      hint: { top: hintBox.top, bottom: hintBox.bottom, height: hintBox.height },
      height: window.innerHeight,
      scrollTop: card.scrollTop,
    };
  });
  if (closed.hidden) errors.push("controller hint hidden after Settings closed");
  if (!inCard(closed.hint, closed.card, closed.height)) {
    errors.push(`controller hint out of view after Settings closed ${JSON.stringify(closed)}`);
  }
  await assertNoGa(page, "settings-hint");
  await page.close();
}

async function waitTitleReady(page) {
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForFunction(
    () => document.querySelector("#app-shell")?.getAttribute("data-phase") === "title",
    null,
    { timeout: 20_000 },
  );
}

async function killForRecap(page) {
  await page.evaluate(() => {
    window.__fragBenchKill = true;
  });
}

async function waitDead(page, label) {
  const dead = () =>
    page.evaluate(() => {
      const hud = document.querySelector("#hud");
      const death = document.querySelector("#death-recap");
      return hud?.getAttribute("data-mode") === "dead" && death instanceof HTMLElement && death.hidden === false;
    });
  try {
    if (!(await dead())) await ensurePlaying(page);
    const start = Date.now();
    while (Date.now() - start < 25_000) {
      if (await dead()) return;
      const phase = await page.evaluate(() => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "");
      if (phase === "paused") await ensurePlaying(page);
      await page.waitForTimeout(100);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`${label}: waitDead error ${message}`);
  }
  const playState = await readPlayState(page).catch(() => null);
  console.log(`${label}: waitDead timeout ${formatPlayState(playState)}`);
  errors.push(`${label}: recap did not appear`);
}

async function mutatorLabels(page) {
  return page.evaluate(() => {
    const visible = (el) => {
      if (!(el instanceof HTMLElement) || el.hidden) return false;
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden";
    };
    const nodes = [...document.querySelectorAll("#death-recap *")].filter((el) => {
      if (!visible(el)) return false;
      return [...el.childNodes].some(
        (node) => node.nodeType === 3 && /Glass Cannon|Low Grav|Daily:|Overcharge|Blackout|Rusher Rush/.test(node.textContent ?? ""),
      );
    });
    const boxes = nodes.map((el) => {
      const rect = el.getBoundingClientRect();
      return {
        id: el.id,
        text: (el.textContent ?? "").trim(),
        lines: el.getClientRects().length,
        box: { l: rect.left, r: rect.right, t: rect.top, b: rect.bottom },
      };
    });
    let overlap = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i].box;
        const b = boxes[j].box;
        const x = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));
        const y = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
        overlap = Math.max(overlap, x * y);
      }
    }
    return { count: boxes.length, overlap, boxes };
  });
}

async function assertRecapMutators(browser) {
  const today = utcDateKey(new Date());
  const cases = [
    { url: "/?mutator=glass", name: "free-play" },
    { url: `/?${dailyQuery(today)}`, name: "daily" },
  ];
  for (const viewport of [
    { width: 640, height: 360 },
    { width: 390, height: 844 },
  ]) {
    for (const run of cases) {
      const label = `recap ${run.name} ${viewport.width}x${viewport.height}`;
      const page = await browser.newPage({ viewport });
      note(page, label);
      await page.addInitScript(() => {
        window.__fragBenchHp = 1;
        window.__fragBenchFrags = 1;
      });
      await page.goto(`${origin}${run.url}`, { waitUntil: "load", timeout: 20_000 });
      await waitTitleReady(page);
      await page.locator("#title-play").click();
      await killForRecap(page);
      await waitDead(page, label);
      const report = await mutatorLabels(page);
      if (report.count !== 1) errors.push(`${label}: mutator labels ${JSON.stringify(report.boxes)}`);
      if (report.overlap > 0) errors.push(`${label}: mutator overlap ${report.overlap}`);
      if (report.boxes.some((row) => row.lines !== 1)) {
        errors.push(`${label}: mutator label stacked ${JSON.stringify(report.boxes)}`);
      }
      await page.close();
    }
  }
}

function assertSaveCardLabels() {
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return ctx;
    },
  };
  const texts = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "start",
    textBaseline: "alphabetic",
    fillRect() {},
    strokeRect() {},
    fillText(text) {
      texts.push(String(text));
    },
    measureText(text) {
      return { width: String(text).length * 12 };
    },
  };
  const daily = formatRunCard({
    level: "atrium",
    wave: 2,
    frags: 4,
    time: 40,
    daily: "2027-01-01",
    mutatorName: "Glass Cannon",
    streak: 1,
  });
  texts.length = 0;
  renderRunCard(canvas, daily);
  const dailyHits = texts.filter((text) => text.includes("Glass Cannon"));
  if (dailyHits.length !== 1) errors.push(`save card daily mutator labels ${JSON.stringify(dailyHits)}`);

  const free = formatRunCard({
    level: "atrium",
    wave: 2,
    frags: 4,
    time: 40,
    mutatorName: "Glass Cannon",
  });
  texts.length = 0;
  renderRunCard(canvas, free);
  const freeHits = texts.filter((text) => text.includes("Glass Cannon"));
  if (freeHits.length !== 1) errors.push(`save card free-play mutator labels ${JSON.stringify(freeHits)}`);
}

async function assertPadRecapTitle(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(page, "pad-recap-b");
  await page.addInitScript(installPad);
  await page.addInitScript(() => {
    window.__fragBenchHp = 1;
  });
  await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await waitTitleReady(page);
  await pulse(page, 0);
  await killForRecap(page);
  await waitDead(page, "pad-recap-b");
  await page.waitForTimeout(1100);
  await page.evaluate(() => {
    const pad = window.__fakePad;
    if (!pad) return;
    pad.buttons[1] = { pressed: true, touched: true, value: 1 };
  });
  try {
    await page.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "title", null, {
      timeout: 8_000,
    });
  } catch {
    errors.push("B on the death recap did not return to the title");
  }
  const land = await page.evaluate(() => ({
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase"),
    focus: document.activeElement?.id ?? "",
    titleHidden: document.querySelector("#title")?.hidden ?? true,
  }));
  if (land.phase !== "title" || land.titleHidden) errors.push(`B recap land ${JSON.stringify(land)}`);
  try {
    await page.waitForFunction(() => document.activeElement?.id === "title-play", null, { timeout: 8_000 });
  } catch {
    errors.push(`B recap focus ${JSON.stringify(await page.evaluate(() => document.activeElement?.id ?? ""))}`);
  }
  await assertNoGa(page, "pad-recap-b");
  await page.close();
}

async function assertKeyboardRecap(browser) {
  const restart = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(restart, "keyboard-recap");
  await restart.addInitScript(() => {
    window.__fragBenchHp = 1;
  });
  await restart.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await waitTitleReady(restart);
  await restart.locator("#title-play").click();
  await killForRecap(restart);
  await waitDead(restart, "keyboard-recap");
  await restart.waitForTimeout(1100);
  await restart.locator("#death-recap .recap-hint").click({ force: true });
  try {
    await restart.waitForFunction(() => document.querySelector("#hud-hp")?.textContent === "100", null, { timeout: 5_000 });
  } catch {
    errors.push("keyboard recap click did not restart");
  }
  await restart.close();

  const title = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(title, "mouse-title");
  await title.addInitScript(() => {
    window.__fragBenchHp = 1;
  });
  await title.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await waitTitleReady(title);
  await title.locator("#title-play").click();
  await killForRecap(title);
  await waitDead(title, "mouse-title");
  await title.waitForTimeout(1100);
  await title.locator("#recap-title").click();
  try {
    await title.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "title", null, {
      timeout: 8_000,
    });
  } catch {
    errors.push("Title button did not return to the title");
  }
  try {
    await title.waitForFunction(() => document.activeElement?.id === "title-play", null, { timeout: 8_000 });
  } catch {
    const focus = await title.evaluate(() => document.activeElement?.id ?? "");
    errors.push(`Title button focus ${JSON.stringify(focus)}`);
  }
  await title.close();
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  console.error("dist/index.html is missing; run npm run build first");
  process.exit(1);
}

assertSaveCardLabels();

const preview = startPreview(port);
let portalPreview = null;
const browser = await chromium.launch({ headless: true });
try {
  await waitForPort(20_000, port);
  await assertDailyLine(browser, origin, "desktop-daily");
  if (fs.existsSync(path.join(root, "dist-portal", "index.html"))) {
    portalPreview = startPreview(portalPort, "dist-portal");
    await waitForPort(20_000, portalPort);
    await assertDailyLine(browser, portalOrigin, "portal-daily");
  } else {
    errors.push("dist-portal/index.html is missing; run npm run build:portal");
  }
  await assertChips(browser);
  await assertFit(browser);
  await assertSettingsHint(browser);
  await assertRecapMutators(browser);
  await assertPadRecapTitle(browser);
  await assertKeyboardRecap(browser);
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("frag-064 headless passed");
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  if (preview.log().trim()) console.error(preview.log());
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  preview.kill("SIGTERM");
  portalPreview?.kill("SIGTERM");
}
