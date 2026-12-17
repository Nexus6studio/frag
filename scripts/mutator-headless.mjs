// Real-build checks for the daily mutator: DOM copy, blackout contrast,
// draw calls, and an override that writes no storage. Serves `dist/`.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { dailyQuery, dailyRoll, utcDateKey } from "../src/daily.ts";
import { mutatorLabel } from "../src/mutator.ts";
import { ATRIUM_PADS, ATRIUM_SPAWN } from "../src/atrium.ts";
import { YARD_PADS, YARD_SPAWN } from "../src/yard.ts";

const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_MUTATOR_PORT ?? 4187);
const origin = `http://${host}:${port}`;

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

function contrast(a, b) {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

function yawToward(from, to) {
  return (Math.atan2(-(to.x - from.x), -(to.z - from.z)) * 180) / Math.PI;
}

const errors = [];

function note(page, label) {
  page.on("pageerror", (error) => {
    errors.push(`${label} pageerror: ${error.message}`);
  });
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("GPU stall due to ReadPixels")) return;
    if (msg.type() === "error" || msg.type() === "warning") {
      errors.push(`${label} console ${msg.type()}: ${text}`);
    }
  });
}

async function boot(page, url) {
  await page.addInitScript(() => {
    window.__fragKeepDrawingBuffer = true;
  });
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

async function play(page) {
  await page.locator("#title-play").click();
  await page.waitForFunction(
    () => document.querySelector("#app-shell")?.getAttribute("data-phase") === "playing",
    undefined,
    { timeout: 10_000 },
  );
}

async function sampleFrame(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const url = canvas.toDataURL("image/png");
    const stats = canvas.fragStats;
    const sim = canvas.fragSim?.sim ?? null;
    return { url, calls: stats?.calls ?? 0, triangles: stats?.triangles ?? 0, sim };
  });
}

async function classifyView(page) {
  return page.evaluate(() => {
    const channel = (c) => {
      const s = c / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const luma = (r, g, b) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return null;
    const url = canvas.toDataURL("image/png");
    const img = new Image();
    return new Promise((resolve) => {
      img.onload = () => {
        const copy = document.createElement("canvas");
        copy.width = img.width;
        copy.height = img.height;
        const ctx = copy.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        const frame = ctx.getImageData(0, 0, img.width, img.height).data;
        const buckets = { outline: [], background: [], health: [], armor: [] };
        const x0 = Math.floor(img.width * 0.18);
        const x1 = Math.floor(img.width * 0.82);
        const y0 = Math.floor(img.height * 0.18);
        const y1 = Math.floor(img.height * 0.7);
        for (let y = y0; y < y1; y += 2) {
          for (let x = x0; x < x1; x += 2) {
            const i = (y * img.width + x) * 4;
            const r = frame[i];
            const g = frame[i + 1];
            const b = frame[i + 2];
            const L = luma(r, g, b);
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            if (g > 160 && g > r + 20 && g > b + 30) buckets.health.push(L);
            else if (b > 170 && g > 120 && r < 140 && b + g > r * 2) buckets.armor.push(L);
            else if (sat > 0.35 && L > 0.2 && (b > 150 || (r > 170 && b > 80 && g < 140))) buckets.outline.push(L);
            else if (sat < 0.28 && L < 0.22) buckets.background.push(L);
          }
        }
        const median = (list) => {
          if (list.length === 0) return null;
          const copy = list.slice().sort((a, b) => a - b);
          return copy[Math.floor(copy.length / 2)];
        };
        resolve({
          outline: median(buckets.outline),
          background: median(buckets.background),
          health: median(buckets.health),
          armor: median(buckets.armor),
          counts: {
            outline: buckets.outline.length,
            background: buckets.background.length,
            health: buckets.health.length,
            armor: buckets.armor.length,
          },
        });
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  });
}

async function aim(page, from, to) {
  const yaw = yawToward(from, to);
  await page.evaluate(
    ({ x, y, z, yaw: face }) => {
      window.__fragViewProbe = { x, y, z, yaw: face };
    },
    { x: from.x, y: from.y, z: from.z, yaw },
  );
  await page.waitForTimeout(150);
}

const report = {
  dom: null,
  contrast: [],
  draws: null,
  storage: null,
};

const preview = spawn(
  process.execPath,
  [path.join(root, "node_modules/vite/bin/vite.js"), "preview", "--host", host, "--port", String(port), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);
let previewLog = "";
preview.stdout.on("data", (chunk) => {
  previewLog += chunk;
});
preview.stderr.on("data", (chunk) => {
  previewLog += chunk;
});

try {
  if (!fs.existsSync(path.join(root, "dist/index.html"))) {
    throw new Error("dist/index.html is missing. Run npm run build.");
  }
  await waitForPort(20_000);
  const browser = await chromium.launch({ headless: true });
  try {
    const today = utcDateKey(new Date());
    const roll = dailyRoll(today);
    const label = mutatorLabel(roll.mutator);
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    note(page, "daily");
    await boot(page, `${origin}/?${dailyQuery(today)}`);
    const title = await page.locator("#daily-mutator").innerText();
    if (title.trim() !== label) errors.push(`title mutator is ${JSON.stringify(title)} expected ${label}`);
    await page.evaluate(() => {
      window.__fragSeen = { mutator: "", wave: "" };
      const watch = () => {
        const mut = document.querySelector("#mutator-banner");
        const wave = document.querySelector("#wave-banner");
        if (mut instanceof HTMLElement && mut.hidden !== true && mut.textContent) window.__fragSeen.mutator = mut.textContent;
        if (wave instanceof HTMLElement && wave.hidden !== true && wave.textContent) window.__fragSeen.wave = wave.textContent;
      };
      new MutationObserver(watch).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      watch();
    });
    await play(page);
    await page.waitForFunction(
      (text) => window.__fragSeen?.mutator === text && window.__fragSeen?.wave === "WAVE 1",
      label,
      { timeout: 8_000 },
    );
    const seen = await page.evaluate(() => window.__fragSeen);
    if (seen.mutator !== label) errors.push(`banner is ${JSON.stringify(seen.mutator)}`);
    if (seen.wave !== "WAVE 1") errors.push(`wave banner is ${JSON.stringify(seen.wave)}`);
    await page.waitForFunction(
      () => document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
      undefined,
      { timeout: 40_000 },
    );
    const recap = await page.locator("#recap-mutator").innerText();
    if (recap.trim() !== label) errors.push(`recap is ${JSON.stringify(recap)}`);
    await page.waitForTimeout(1200);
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
    await page.locator("#copy-score").click({ force: true });
    await page.waitForTimeout(300);
    const copied = await page.evaluate(() => window.__fragCopied || document.querySelector("#copy-score-line")?.value || "");
    if (!String(copied).includes(label)) errors.push(`copy text missing ${label}: ${copied}`);
    if (String(copied).includes("beat=") && !String(copied).includes(`mutator=${roll.mutator}`)) {
      errors.push(`scored copy missing mutator: ${copied}`);
    }
    report.dom = { title, banner: seen.mutator, wave: seen.wave, recap, copied: String(copied).split("\n")[0] };

    const quietCalls = async (url) => {
      const view = await browser.newPage({ viewport: { width: 960, height: 540 } });
      note(view, url);
      await boot(view, url);
      await play(view);
      const shot = await view.waitForFunction(
        () => {
          const canvas = document.querySelector("canvas");
          const snap = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
          if (!(canvas instanceof HTMLCanvasElement) || !snap || snap.bolts !== 0) return false;
          if (!(canvas.fragStats?.calls > 0)) return false;
          return { calls: canvas.fragStats.calls, triangles: canvas.fragStats.triangles };
        },
        undefined,
        { timeout: 8_000 },
      );
      const value = await shot.jsonValue();
      await view.close();
      return value;
    };
    const plain = await quietCalls(`${origin}/?level=atrium&seed=4`);
    const black = await quietCalls(`${origin}/?level=atrium&seed=4&mutator=blackout`);
    report.draws = { plain: plain?.calls ?? 0, blackout: black?.calls ?? 0, plainTris: plain?.triangles ?? 0, blackTris: black?.triangles ?? 0 };
    if (!(plain?.calls > 0) || plain.calls !== black?.calls) {
      errors.push(`draw calls plain ${plain?.calls} blackout ${black?.calls}`);
    }

    for (const level of ["atrium", "yard"]) {
      const view = await browser.newPage({ viewport: { width: 960, height: 540 } });
      note(view, `contrast-${level}`);
      await boot(view, `${origin}/?level=${level}&seed=4&mutator=blackout`);
      await play(view);
      await view.waitForTimeout(500);
      const spawn = level === "yard" ? YARD_SPAWN : ATRIUM_SPAWN;
      const pads = level === "yard" ? YARD_PADS : ATRIUM_PADS;
      const drones = await view.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const list = canvas instanceof HTMLCanvasElement ? canvas.fragDrones?.drones ?? [] : [];
        return list.filter((drone) => drone.alive).map((drone) => ({ x: drone.x, y: drone.y, z: drone.z }));
      });
      const enemy = drones[0] ?? { x: spawn.x, y: spawn.y + 1.5, z: spawn.z - 8 };
      await aim(view, spawn, { x: enemy.x, y: enemy.y, z: enemy.z });
      const enemyClass = await classifyView(view);
      const health = pads.find((pad) => pad.kind === "health");
      const armor = pads.find((pad) => pad.kind === "armor");
      await aim(view, spawn, health.position);
      const healthClass = await classifyView(view);
      await aim(view, { x: armor.position.x, y: armor.position.y, z: armor.position.z + 3.2 }, armor.position);
      const armorClass = await classifyView(view);
      const background = enemyClass?.background ?? healthClass?.background ?? armorClass?.background;
      const outline = enemyClass?.outline ?? enemyClass?.armor;
      const healthL = healthClass?.health;
      const armorL = armorClass?.armor;
      const row = {
        level,
        outline,
        background,
        health: healthL,
        armor: armorL,
        outlineContrast: outline != null && background != null ? contrast(outline, background) : null,
        healthContrast: healthL != null && background != null ? contrast(healthL, background) : null,
        armorContrast: armorL != null && background != null ? contrast(armorL, background) : null,
        counts: {
          enemy: enemyClass?.counts,
          health: healthClass?.counts,
          armor: armorClass?.counts,
        },
      };
      report.contrast.push(row);
      if (!(row.outlineContrast >= 3)) errors.push(`${level} outline contrast ${row.outlineContrast}`);
      if (!(row.healthContrast >= 3)) errors.push(`${level} health contrast ${row.healthContrast}`);
      if (!(row.armorContrast >= 3)) errors.push(`${level} armor contrast ${row.armorContrast}`);
      await view.close();
    }

    const override = await browser.newPage({ viewport: { width: 800, height: 600 } });
    note(override, "override");
    await override.addInitScript(() => {
      const counts = {};
      const storage = localStorage;
      const set = storage.setItem.bind(storage);
      storage.setItem = (key, value) => {
        counts[key] = (counts[key] ?? 0) + 1;
        return set(key, value);
      };
      window.__fragStorageWrites = counts;
    });
    await boot(override, `${origin}/?mutator=glass&seed=4`);
    await play(override);
    await override.waitForFunction(
      () => document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
      undefined,
      { timeout: 40_000 },
    );
    await override.waitForTimeout(200);
    const writes = await override.evaluate(() => ({
      counts: window.__fragStorageWrites ?? {},
      daily: localStorage.getItem("frag:daily:v1"),
      scores: localStorage.getItem("frag:scores:v1"),
      banner: document.querySelector("#recap-mutator")?.textContent ?? "",
    }));
    report.storage = writes;
    if (writes.daily != null) errors.push(`override wrote daily ${writes.daily}`);
    if (writes.scores != null) errors.push(`override wrote scores ${writes.scores}`);
    if ((writes.counts["frag:daily:v1"] ?? 0) !== 0) errors.push(`override daily writes ${writes.counts["frag:daily:v1"]}`);
    if ((writes.counts["frag:scores:v1"] ?? 0) !== 0) errors.push(`override score writes ${writes.counts["frag:scores:v1"]}`);
    if (writes.banner !== "Daily: Glass Cannon") errors.push(`override recap ${writes.banner}`);
    await override.close();
    await page.close();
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
  console.log("mutator headless passed");
}
