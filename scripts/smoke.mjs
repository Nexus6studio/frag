import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { formatClock } from "../src/waves.ts";
import {
  WISP_BOLT_DAMAGE,
  WISP_BOLT_GAP,
  WISP_WAVE1_BURST_GAP,
  WISP_WAVE1_SPAWN_GRACE,
} from "../src/wisp.ts";
import {
  FORWARD_MOVE_METERS,
  LOOK_PITCH_AWAY,
  LOOK_YAW_AWAY,
  judgeForwardMove,
  judgeHeldFire,
  bannerWatchBudgetSeconds,
  judgeLookLeftSpawn,
  judgeReload,
  judgeWave3Bolts,
  lookAttemptExpired,
  deathScoreSettled,
  quieterDraw,
  retryChallengeNavigation,
  settleSimVerdict,
  steadyDrawWindowSeconds,
} from "./smoke-fire.ts";
import { YARD_VIEWS } from "../src/yard.ts";
import { yardWavePlan } from "../src/yard-waves.ts";
import { GROUND_Y } from "../src/atrium.ts";
import { challengeLine } from "../src/challenge.ts";
import { assertArenasDaily } from "./smoke-arenas-daily.mjs";
import { assertContractsUi } from "./smoke-contracts.mjs";
import { assertMutators } from "./smoke-mutators.mjs";
import { assertChangelog } from "./smoke-changelog.mjs";
import { assertGuide } from "./smoke-guide.mjs";
import { assertPress } from "./smoke-press.mjs";
import { dailyQuery, dailyRoll, dailyTitle, nextDailyLine, previousUtcDay, utcDateKey } from "../src/daily.ts";
import { medalGapLine } from "../src/medals.ts";
import { mutatorLabel } from "../src/mutator.ts";
import { YARD_DECK_Y } from "../src/yard.ts";
import { assertPortalFrame } from "./smoke-portal.mjs";
import { assertWeekly } from "./smoke-weekly.mjs";
import { ensurePlaying, formatPlayState, readPlayState } from "./ensure-playing.mjs";

const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_PREVIEW_PORT ?? 4173);
const origin = `http://${host}:${port}`;

function waitForPort(timeoutMs, listenPort = port, label = origin) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ port: listenPort, host });
      const finish = (ok) => {
        socket.removeAllListeners();
        socket.destroy();
        if (ok) {
          resolve();
          return;
        }
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`server did not listen on ${label}`));
          return;
        }
        setTimeout(attempt, 200);
      };
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    };
    attempt();
  });
}

const preview = spawn(
  process.execPath,
  [
    path.join(root, "node_modules/vite/bin/vite.js"),
    "preview",
    "--host",
    host,
    "--port",
    String(port),
    "--strictPort",
  ],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);

let previewLog = "";
preview.stdout.on("data", (chunk) => {
  previewLog += chunk;
});
preview.stderr.on("data", (chunk) => {
  previewLog += chunk;
});

function stopPreview() {
  if (preview.exitCode == null && !preview.killed) preview.kill("SIGTERM");
}

async function previewExited() {
  if (preview.exitCode != null || preview.signalCode != null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      preview.kill("SIGKILL");
      resolve();
    }, 3000);
    preview.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const errors = [];
const caseTimings = [];
const stepTimings = [];
const retriedSteps = [];
const SMOKE_POOL = 2;
const DEATH_CEILING_MS = 90_000;
const STEP_CEILING_MS = 60_000;

async function assertNoGa(page, errors, label) {
  let report;
  try {
    report = await page.evaluate(() => {
      const layer = window.dataLayer || [];
      let events = 0;
      for (const item of layer) {
        if (item && item[0] === "event") events += 1;
      }
      let ga = false;
      for (const script of document.scripts) {
        if (/googletagmanager|google-analytics/i.test(script.src || "")) ga = true;
      }
      return { gtag: typeof window.gtag, events, ga };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: analytics probe failed: ${message}`);
    return;
  }
  if (report.gtag !== "undefined" || report.events !== 0 || report.ga) {
    errors.push(`${label}: analytics leaked ${JSON.stringify(report)}`);
  }
}

function noteConsole(page, errors, label, ignore) {
  const prefix = label ? `${label} ` : "";
  page.on("console", (message) => {
    const text = message.text();
    if (typeof ignore === "function" && ignore(message.type(), text)) return;
    if (message.type() === "error") errors.push(`${prefix}console: ${text}`);
    if (message.type() === "warning") errors.push(`${prefix}console warning: ${text}`);
  });
  page.on("pageerror", (error) => {
    errors.push(`${prefix}pageerror: ${error.message}`);
  });
}

function phaseOf(page) {
  return page.locator("#app-shell").getAttribute("data-phase");
}

async function expectPhase(page, errors, expected, label) {
  const actual = await phaseOf(page);
  if (actual !== expected) {
    errors.push(`${label}: expected phase ${expected}, got ${actual ?? "missing"}`);
  }
}

async function visibleText(page, selector) {
  return page.locator(selector).innerText();
}

const TITLE_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

function expectedBuildId() {
  const env = process.env.GITHUB_SHA?.trim() ?? "";
  if (/^[0-9a-f]{7,40}$/i.test(env)) return env.toLowerCase().slice(0, 7);
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .toLowerCase()
      .slice(0, 7);
  } catch {
    return "dev";
  }
}

function horizontalFov(verticalDeg, aspect) {
  const vertical = (verticalDeg * Math.PI) / 180;
  return (2 * Math.atan(Math.tan(vertical / 2) * aspect) * 180) / Math.PI;
}

async function readDrones(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragDrones == null) {
      return { error: "fragDrones missing" };
    }
    return canvas.fragDrones;
  });
}

async function assertDrones(page, errors, label) {
  const drones = await readDrones(page);
  if (drones.error) {
    errors.push(`${label}: ${drones.error}`);
    return;
  }
  const alive = (drones.drones ?? []).filter((drone) => drone.alive);
  if (drones.count !== 2 || alive.length !== 2) {
    errors.push(`${label}: expected 2 WISP-4 drones, saw ${drones.count}`);
    return;
  }
  if (drones.enforcerAlive !== 0) {
    errors.push(`${label}: expected no wave 1 enforcer, saw ${drones.enforcerAlive}`);
  }
  if (drones.rusherAlive !== 0) {
    errors.push(`${label}: expected no wave 1 rusher, saw ${drones.rusherAlive}`);
  }
  for (const drone of alive) {
    if (!drone.alive) errors.push(`${label}: a WISP-4 is already dead`);
    if (!drone.aggro) errors.push(`${label}: a WISP-4 is not aggro`);
    if (![drone.x, drone.y, drone.z].every((value) => Number.isFinite(value))) {
      errors.push(`${label}: a WISP-4 has a non-finite position`);
    }
  }
}

async function readView(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragView == null) {
      return { error: "fragView missing" };
    }
    const { verticalFov, aspect } = canvas.fragView;
    return {
      verticalFov,
      aspect,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
}

function assertHorizontalFov(view, errors, label) {
  if (!view || view.error) {
    errors.push(`${label}: ${view?.error ?? "missing view"}`);
    return;
  }
  if (!Number.isFinite(view.verticalFov) || !Number.isFinite(view.aspect)) {
    errors.push(`${label}: non-finite fov ${view.verticalFov} aspect ${view.aspect}`);
    return;
  }
  const expectedAspect = view.innerWidth / Math.max(view.innerHeight, 1);
  if (Math.abs(view.aspect - expectedAspect) > 1e-4) {
    errors.push(`${label}: aspect ${view.aspect} != viewport ${expectedAspect}`);
  }
  const horizontal = horizontalFov(view.verticalFov, view.aspect);
  if (Math.abs(horizontal - 105) > 0.02) {
    errors.push(`${label}: horizontal fov ${horizontal.toFixed(4)}°, expected 105°`);
  }
}

function contrastRatio(foreground, background) {
  const channel = (hex) => {
    const value = hex / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const parse = (color) => {
    const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const fg = parse(foreground);
  const bg = parse(background);
  if (!fg || !bg) return null;
  const lighter = Math.max(luminance(fg), luminance(bg));
  const darker = Math.min(luminance(fg), luminance(bg));
  return (lighter + 0.05) / (darker + 0.05);
}

async function playFromTitle(page) {
  await page.locator("#title-play").click();
}

// From navigation start until #title is displayed and a WebGL frame has drawn.
// domInteractive is earlier than that paint, so it is not this number. The loop
// advances on milestones (title, canvas, first draw). The ceiling only stops a hang.
function armTitleVisibleClock(page) {
  return page.addInitScript(() => {
    const stallMs = 15_000;
    const ceilingMs = 30_000;
    let lastMark = "";
    let lastAdvance = performance.now();
    const sample = () => {
      const title = document.querySelector("#title");
      const play = document.querySelector("#title-play");
      const shown =
        title instanceof HTMLElement &&
        title.hidden !== true &&
        play instanceof HTMLElement &&
        play.getClientRects().length > 0;
      const canvas = document.querySelector("canvas");
      const stats = canvas instanceof HTMLCanvasElement ? canvas.fragStats : null;
      const drawn = !!stats && stats.calls > 0;
      let mark = "waiting";
      if (title) mark = "title";
      if (shown) mark = "title-shown";
      if (canvas) mark = shown ? "canvas" : "canvas-only";
      if (stats) mark = "stats";
      if (drawn && !shown) mark = "frame";
      if (drawn && shown) mark = "visible";
      return { shown, drawn, mark };
    };
    const step = () => {
      const now = performance.now();
      const state = sample();
      if (state.mark !== lastMark) {
        lastMark = state.mark;
        lastAdvance = now;
      }
      window.__fragTitleMark = state.mark;
      if (state.shown && state.drawn) {
        window.__fragTitleVisible = { shown: true, drawn: true, ms: now };
        return;
      }
      if (now - lastAdvance >= stallMs) {
        window.__fragTitleVisible = {
          shown: state.shown,
          drawn: state.drawn,
          ms: now,
          error: `stalled at ${state.mark}`,
        };
        return;
      }
      if (now >= ceilingMs) {
        window.__fragTitleVisible = {
          shown: state.shown,
          drawn: state.drawn,
          ms: now,
          error: `ceiling ${ceilingMs}ms`,
        };
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

async function readTitleTiming(page) {
  return page.evaluate(() => {
    const stallMs = 15_000;
    const ceilingMs = 30_000;
    return new Promise((resolve) => {
      let lastMark = "";
      let lastAdvance = performance.now();
      const step = () => {
        const now = performance.now();
        const ready = window.__fragTitleVisible;
        if (ready && typeof ready.ms === "number") {
          resolve(ready);
          return;
        }
        const mark = typeof window.__fragTitleMark === "string" ? window.__fragTitleMark : "unarmed";
        if (mark !== lastMark) {
          lastMark = mark;
          lastAdvance = now;
        }
        if (now - lastAdvance >= stallMs) {
          resolve({ shown: false, drawn: false, ms: now, error: `stalled at ${mark}` });
          return;
        }
        if (now >= ceilingMs) {
          resolve({ shown: false, drawn: false, ms: now, error: `ceiling ${ceilingMs}ms` });
          return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  });
}

async function readTitleDraw(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const canvas = document.querySelector("canvas");
        if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null) {
          resolve({ error: "fragStats missing" });
          return;
        }
        let frames = 0;
        let maxCalls = 0;
        let last = null;
        const step = () => {
          const stats = canvas.fragStats;
          if (stats && stats.calls > maxCalls) maxCalls = stats.calls;
          last = stats ? { calls: stats.calls, triangles: stats.triangles } : null;
          frames += 1;
          if (frames < 8) requestAnimationFrame(step);
          else {
            resolve({
              maxCalls,
              last,
              frames,
              phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
            });
          }
        };
        requestAnimationFrame(step);
      }),
  );
}

function assertTitleDraw(report, errors, label) {
  if (!report || report.error || !report.last) {
    errors.push(`${label}: ${report?.error ?? "no title frame"}`);
    return;
  }
  console.log(
    `title draw calls ${report.maxCalls} (${label}), triangles ${report.last.triangles}, phase ${report.phase}`,
  );
  if (report.phase !== "title") errors.push(`${label}: title draw sampled during ${report.phase}`);
  if (!(report.maxCalls > 0 && report.maxCalls <= 33)) {
    errors.push(`${label}: title draw calls ${report.maxCalls} outside 1..33`);
  }
}

function isTimeoutFailure(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /wall ceiling|boot ceiling|step timeout|Timeout \d+ms exceeded|timeout \d+ms/i.test(message);
}

let smokeBrowser = null;
const pageSim = new WeakMap();

function openSmokePages() {
  if (!smokeBrowser) return [];
  return smokeBrowser.contexts().flatMap((context) => context.pages());
}

async function logCaseLoad(name) {
  const pages = openSmokePages();
  const now = Date.now();
  const ratios = [];
  const urls = [];
  for (const page of pages) {
    urls.push(page.url());
    const sim = await page
      .evaluate(() => {
        const canvas = document.querySelector("canvas");
        return canvas instanceof HTMLCanvasElement && canvas.fragSim ? canvas.fragSim.sim : null;
      })
      .catch(() => null);
    const prev = pageSim.get(page);
    pageSim.set(page, { sim, at: now });
    if (typeof sim === "number" && prev && typeof prev.sim === "number" && now > prev.at) {
      ratios.push(((sim - prev.sim) / ((now - prev.at) / 1000)).toFixed(3));
    }
  }
  console.log(
    `case load ${name} pages ${pages.length} contexts ${smokeBrowser ? smokeBrowser.contexts().length : 0} sim/wall ${ratios.join(",") || "n/a"} urls ${urls.join(" ") || "none"}`,
  );
}

const CASE_CEILING_MS = 360_000;

async function withCaseCeiling(name, fn) {
  let timer = 0;
  const work = Promise.resolve().then(fn);
  work.catch(() => {});
  try {
    return await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const pages = openSmokePages();
          const urls = pages.map((page) => page.url()).join(" ") || "none";
          console.log(
            `case ${name} ceiling pages ${pages.length} contexts ${smokeBrowser ? smokeBrowser.contexts().length : 0} urls ${urls}`,
          );
          // Closing every page opened after this case started also closes the
          // other pool case. The ceiling fails this case and leaves those pages.
          reject(new Error(`${name}: case ceiling ${CASE_CEILING_MS}ms`));
        }, CASE_CEILING_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function timeCase(name, fn) {
  const started = Date.now();
  console.log(`case start ${name}`);
  let failure = null;
  let retried = false;
  let firstMs = 0;
  try {
    return await withCaseCeiling(name, fn);
  } catch (error) {
    failure = error;
    firstMs = Date.now() - started;
    if (isTimeoutFailure(error)) {
      retried = true;
      retriedSteps.push(name);
      console.log(
        `case ${name} timeout attempt 1 ${(firstMs / 1000).toFixed(1)}s: ${
          error instanceof Error ? error.message.split("\n")[0] : String(error)
        }`,
      );
      try {
        const value = await withCaseCeiling(name, fn);
        failure = null;
        const retryMs = Date.now() - started - firstMs;
        console.log(
          `case ${name} retry timings attempt1 ${firstMs}ms attempt2 ${retryMs}ms`,
        );
        return value;
      } catch (retryError) {
        failure = retryError;
        const retryMs = Date.now() - started - firstMs;
        console.log(
          `case ${name} retry timings attempt1 ${firstMs}ms attempt2 ${retryMs}ms`,
        );
      }
    }
  } finally {
    const ms = Date.now() - started;
    caseTimings.push({ name, ms, retried });
    console.log(`case ${name} ${(ms / 1000).toFixed(1)}s${retried ? " retried" : ""}`);
    await logCaseLoad(name);
  }
  if (!failure) return undefined;
  const message = failure instanceof Error ? failure.message.split("\n")[0] : String(failure);
  if (name === "yard-fight") {
    errors.push(`yard fight peak failed: ${message}`);
    return undefined;
  }
  if (
    name === "beat-zero-dev" ||
    name === "daily" ||
    name === "challenge-beaten" ||
    name === "zero-frag" ||
    name === "challenge-missed"
  ) {
    errors.push(`challenge recap failed: ${message}`);
    return undefined;
  }
  throw failure;
}

function logCaseTimings(wallMs) {
  const lines = [...caseTimings].sort((a, b) => b.ms - a.ms);
  console.log("smoke case timings (overlaps share the wall clock):");
  for (const row of lines) {
    console.log(`  ${row.name} ${(row.ms / 1000).toFixed(1)}s${row.retried ? " retried" : ""}`);
  }
  if (stepTimings.length > 0) {
    console.log("smoke step timings:");
    for (const row of stepTimings) {
      console.log(
        `  ${row.name} ${(row.ms / 1000).toFixed(1)}s attempt ${row.attempt}${row.ok ? "" : " failed"}`,
      );
    }
  }
  if (retriedSteps.length > 0) console.log(`smoke retried steps: ${retriedSteps.join(", ")}`);
  else console.log("smoke retried steps: none");
  const sum = lines.reduce((total, row) => total + row.ms, 0);
  console.log(
    `smoke wall ${(wallMs / 1000).toFixed(1)}s, case sum ${(sum / 1000).toFixed(1)}s, pool ${SMOKE_POOL}`,
  );
}

async function runSmokeStep(label, timeoutMs, fn, retryFn) {
  const attempts = [];
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const started = Date.now();
    console.log(`step start ${label} attempt ${attempt} timeout ${timeoutMs}ms`);
    try {
      const value = await fn();
      const ms = Date.now() - started;
      attempts.push({ attempt, ms, ok: true });
      stepTimings.push({ name: label, ms, attempt, ok: true });
      console.log(`step ${label} ${(ms / 1000).toFixed(1)}s`);
      if (attempt === 2) {
        retriedSteps.push(label);
        console.log(
          `step ${label} retry timings attempt1 ${attempts[0].ms}ms attempt2 ${ms}ms`,
        );
      }
      return value;
    } catch (error) {
      const ms = Date.now() - started;
      attempts.push({ attempt, ms, ok: false });
      stepTimings.push({ name: label, ms, attempt, ok: false });
      lastError = error;
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      console.log(`step ${label} attempt ${attempt} ${(ms / 1000).toFixed(1)}s failed: ${message}`);
      if (attempt === 1 && isTimeoutFailure(error)) {
        console.log(`step ${label} timeout; retrying once`);
        if (typeof retryFn === "function") await retryFn();
        continue;
      }
      if (attempt === 2) {
        retriedSteps.push(label);
        console.log(
          `step ${label} retry timings attempt1 ${attempts[0].ms}ms attempt2 ${ms}ms`,
        );
      }
      throw error;
    }
  }
  throw lastError ?? new Error(`${label}: step timeout ${timeoutMs}ms`);
}

async function runPool(queue) {
  let running = 0;
  await Promise.all(
    Array.from({ length: SMOKE_POOL }, async () => {
      for (;;) {
        const task = queue.shift();
        if (task) {
          running += 1;
          try {
            await timeCase(task.name, task.run);
          } finally {
            running -= 1;
          }
          continue;
        }
        if (running === 0 && queue.length === 0) return;
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
    }),
  );
}

async function settleFrames(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
      }),
  );
}

async function withViewport(page, size, fn) {
  const previous = page.viewportSize();
  await page.setViewportSize(size);
  await settleFrames(page);
  try {
    return await fn();
  } finally {
    if (previous) await page.setViewportSize(previous).catch(() => {});
  }
}

// SwiftShader never presents a quiet frame while the canvas keeps animating, so
// Page.captureScreenshot waits out its deadline. Parking the loop lets the
// compositor snapshot the last frame, then the loop starts again.
async function holdAnimationFrames(page) {
  await page.evaluate(() => {
    if (window.__fragFrameHold) return;
    const native = window.requestAnimationFrame.bind(window);
    const queued = [];
    window.requestAnimationFrame = (callback) => {
      queued.push(callback);
      return queued.length;
    };
    window.__fragFrameHold = { native, queued };
  });
  await Promise.race([
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const hold = window.__fragFrameHold;
          if (!hold) {
            resolve(undefined);
            return;
          }
          hold.native(() => resolve(undefined));
        }),
    ),
    new Promise((resolve) => setTimeout(resolve, 5_000)),
  ]);
}

async function releaseAnimationFrames(page) {
  await page.evaluate(() => {
    const hold = window.__fragFrameHold;
    if (!hold) return;
    delete window.__fragFrameHold;
    window.requestAnimationFrame = hold.native;
    const queued = hold.queued.splice(0);
    for (const callback of queued) hold.native(callback);
  }).catch(() => {});
}

async function captureStill(page) {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  await holdAnimationFrames(page);
  try {
    return await page.screenshot({
      animations: "disabled",
      caret: "hide",
      clip: { x: 0, y: 0, width: viewport.width, height: viewport.height },
      timeout: 8_000,
      type: "png",
    });
  } finally {
    await releaseAnimationFrames(page);
  }
}

async function capturePage(page, filename) {
  const targets = [
    path.join("/opt/cursor/artifacts", filename),
    path.join(root, "smoke-artifacts", filename),
  ];
  try {
    const bytes = await captureStill(page);
    for (const target of targets) {
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
        console.log(`title capture ${target}`);
      } catch (error) {
        const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
        console.log(`title capture ${filename} skipped at ${target}: ${message}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`title capture ${filename} skipped: ${message}`);
  }
}

function outsideViewport(box, width, height) {
  if (!box || !(box.width > 0) || !(box.height > 0)) return true;
  return box.left < -1 || box.top < -1 || box.right > width + 1 || box.bottom > height + 1;
}

async function assertTitleMenu(page, errors, label, panels) {
  const measured = await page.evaluate(() => {
    const card = document.querySelector("#title-card");
    const word = document.querySelector("#title-wordmark");
    const warning = document.querySelector("#title-warning");
    const play = document.querySelector("#title-play");
    const hash = document.querySelector("#build-hash");
    const guide = document.querySelector("#title-guide");
    const credits = document.querySelector(".title-credits");
    const px = (el) => (el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : null);
    const style = (el) => (el instanceof HTMLElement ? getComputedStyle(el) : null);
    const box = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const rect = el.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const rows = [];
    const root = document.querySelector("#title");
    if (root) {
      for (const node of root.querySelectorAll("h1, p, button, a, span")) {
        if (!(node instanceof HTMLElement) || node.closest("[hidden]")) continue;
        const text = (node.innerText ?? "").trim();
        if (!text || node.children.length > 0) continue;
        rows.push({ text: text.slice(0, 80), px: px(node), color: style(node)?.color ?? "", bg: style(node)?.backgroundColor ?? "" });
      }
    }
    return {
      word: (word?.textContent ?? "").trim(),
      warning: (warning?.textContent ?? "").trim(),
      play: (play?.textContent ?? "").trim(),
      hash: hash?.textContent ?? "",
      guide:
        guide instanceof HTMLAnchorElement
          ? {
              text: (guide.textContent ?? "").trim(),
              href: guide.getAttribute("href"),
              hidden: guide.closest("[hidden]") !== null,
            }
          : null,
      press: (() => {
        const link = document.querySelector('#title-footer a[href="/press/"]');
        return link instanceof HTMLAnchorElement
          ? {
              text: (link.textContent ?? "").trim(),
              href: link.getAttribute("href"),
              hidden: link.closest("[hidden]") !== null,
            }
          : null;
      })(),
      hashPx: px(hash),
      hashColor: style(hash)?.color ?? "",
      hashBg: style(hash)?.backgroundColor ?? "",
      card: style(card)?.backgroundColor ?? "",
      credits: (credits?.textContent ?? "").replace(/\s+/g, " ").trim(),
      cardBox: box(card),
      hashBox: box(hash),
      width: window.innerWidth,
      height: window.innerHeight,
      rows,
      oldDialog:
        document.querySelector("#content-warning-continue") !== null ||
        document.querySelector("#click-to-play") !== null,
    };
  });
  if (measured.word !== "FRAG") errors.push(`${label}: wordmark is ${JSON.stringify(measured.word)}`);
  if (measured.warning !== TITLE_WARNING) errors.push(`${label}: warning line is ${JSON.stringify(measured.warning)}`);
  if (measured.play !== "Play") errors.push(`${label}: play button is ${JSON.stringify(measured.play)}`);
  const buildId = expectedBuildId();
  if (measured.hash !== `build ${buildId}`) {
    errors.push(`${label}: build id is ${JSON.stringify(measured.hash)}, expected build ${buildId}`);
  }
  if (!measured.guide || measured.guide.hidden || measured.guide.text !== "Guide" || measured.guide.href !== "/guide/") {
    errors.push(`${label}: guide link ${JSON.stringify(measured.guide)}`);
  }
  if (!measured.press || measured.press.hidden || measured.press.text !== "Press" || measured.press.href !== "/press/") {
    errors.push(`${label}: press link ${JSON.stringify(measured.press)}`);
  }
  if (!(measured.hashPx >= 14)) errors.push(`${label}: build id is ${measured.hashPx}px`);
  if (measured.warning.includes(buildId)) errors.push(`${label}: build id was written into the warning`);
  if (measured.oldDialog) errors.push(`${label}: the continue dialog is still in the page`);
  if (!measured.credits.includes("Assets") || !measured.credits.toLowerCase().includes("mit")) {
    errors.push(`${label}: credits are ${JSON.stringify(measured.credits)}`);
  }
  const hashContrast = contrastRatio(measured.hashColor, measured.hashBg);
  if (!(hashContrast >= 4.5)) {
    errors.push(`${label}: build id contrast ${hashContrast} (${measured.hashColor} on ${measured.hashBg})`);
  }
  if (!Array.isArray(measured.rows) || measured.rows.length < 4) {
    errors.push(`${label}: title text missing`);
  } else {
    for (const row of measured.rows) {
      if (!(row.px >= 14)) errors.push(`${label}: ${JSON.stringify(row.text)} is ${row.px}px`);
      const bg = opaqueColor(row.bg) ? row.bg : measured.card;
      const ratio = contrastRatio(row.color, bg);
      if (!(ratio >= 4.5)) {
        errors.push(`${label}: ${JSON.stringify(row.text)} contrast ${ratio} (${row.color} on ${bg})`);
      }
    }
  }
  const wide = measured.width >= 1280 && measured.height >= 720;
  if (wide && (outsideViewport(measured.cardBox, measured.width, measured.height) || outsideViewport(measured.hashBox, measured.width, measured.height))) {
    errors.push(`${label}: title overflows at ${measured.width}x${measured.height}`);
  }
  console.log(
    `title ${label}: ${measured.rows?.length ?? 0} text rows, build ${measured.hashPx}px contrast ${hashContrast?.toFixed(2) ?? "?"} at ${measured.width}x${measured.height}`,
  );
  if (!panels) return;
  for (const name of ["settings", "bests", "level"]) {
    await page.locator(`#title-${name}`).click();
    const open = await page.evaluate((panel) => {
      const card = document.querySelector("#title-card");
      const node = document.querySelector(panel);
      const rect = card instanceof HTMLElement ? card.getBoundingClientRect() : null;
      const shown = node instanceof HTMLElement && node.hidden !== true;
      const cardBg = card instanceof HTMLElement ? getComputedStyle(card).backgroundColor : "";
      const rows = [];
      if (node instanceof HTMLElement) {
        for (const child of node.querySelectorAll("span, button, label")) {
          if (!(child instanceof HTMLElement) || child.closest("[hidden]") !== node && child.closest("[hidden]")) continue;
          const text = (child.innerText ?? "").trim();
          if (!text || child.children.length > 0) continue;
          const style = getComputedStyle(child);
          rows.push({
            text: text.slice(0, 40),
            px: Number.parseFloat(style.fontSize),
            color: style.color,
            bg: style.backgroundColor,
          });
        }
      }
      return {
        shown,
        left: rect?.left ?? -1,
        top: rect?.top ?? -1,
        right: rect?.right ?? 9999,
        bottom: rect?.bottom ?? 9999,
        width: window.innerWidth,
        height: window.innerHeight,
        cardBg,
        rows,
      };
    }, `#title-${name}-panel`);
    if (!open.shown) errors.push(`${label}: ${name} panel stayed closed`);
    for (const row of open.rows ?? []) {
      if (!(row.px >= 14)) errors.push(`${label}: ${name} ${JSON.stringify(row.text)} is ${row.px}px`);
      const bg = opaqueColor(row.bg) ? row.bg : open.cardBg;
      const ratio = contrastRatio(row.color, bg);
      if (!(ratio >= 4.5)) {
        errors.push(`${label}: ${name} ${JSON.stringify(row.text)} contrast ${ratio} (${row.color} on ${bg})`);
      }
    }
    if (wide && outsideViewport(open, open.width, open.height)) {
      errors.push(`${label}: ${name} panel overflows at ${open.width}x${open.height}`);
    }
    if (name === "bests") {
      const bests = await page.evaluate(() => ({
        wave: document.querySelector("#best-wave")?.textContent ?? "",
        frags: document.querySelector("#best-frags")?.textContent ?? "",
        time: document.querySelector("#best-time")?.textContent ?? "",
      }));
      if (bests.wave !== "—" || bests.frags !== "—" || bests.time !== "—") {
        errors.push(`${label}: empty bests are ${JSON.stringify(bests)}`);
      }
    }
    if (name === "level") {
      const pressed = await page.locator("#title-level-atrium").getAttribute("aria-pressed");
      if (pressed !== "true") errors.push(`${label}: atrium was not selected (${pressed})`);
    }
    await page.locator(`#title-${name}`).click();
  }
}

function opaqueColor(color) {
  const match = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*([0-9.]+)\s*)?\)/.exec(color ?? "");
  if (!match) return false;
  return match[1] === undefined || Number(match[1]) >= 0.9;
}

async function assertCanvasAspect(page, errors, label) {
  const view = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
    return {
      cssW: canvas.clientWidth,
      cssH: canvas.clientHeight,
      bufW: canvas.width,
      bufH: canvas.height,
      innerW: window.innerWidth,
      innerH: window.innerHeight,
    };
  });
  if (view.error) {
    errors.push(`${label}: ${view.error}`);
    return;
  }
  const cssAspect = view.cssW / Math.max(view.cssH, 1);
  const bufAspect = view.bufW / Math.max(view.bufH, 1);
  const viewAspect = view.innerW / Math.max(view.innerH, 1);
  if (Math.abs(cssAspect - viewAspect) > 0.02) {
    errors.push(`${label}: canvas css aspect ${cssAspect.toFixed(4)} stretched vs viewport ${viewAspect.toFixed(4)}`);
  }
  if (Math.abs(bufAspect - cssAspect) > 0.02) {
    errors.push(`${label}: canvas buffer aspect ${bufAspect.toFixed(4)} stretched vs css ${cssAspect.toFixed(4)}`);
  }
}

async function assertHiddenTabDoesNotSpike(page, errors) {
  const dropped = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const canvas = document.querySelector("canvas");
        const before = canvas instanceof HTMLCanvasElement ? canvas.fragPose : null;
        document.dispatchEvent(new Event("visibilitychange"));
        const start = performance.now();
        while (performance.now() - start < 1500) {
          // Block the frame so the next animation callback sees a multi-second gap.
        }
        requestAnimationFrame(() => {
          const live = document.querySelector("canvas");
          resolve({
            simDt: live instanceof HTMLCanvasElement ? live.fragPose?.simDt ?? null : null,
            before,
            after: live instanceof HTMLCanvasElement ? live.fragPose : null,
          });
        });
      }),
  );
  if (dropped.simDt !== 0) errors.push(`hidden tab resume simulated ${dropped.simDt}s`);
  if (!dropped.after || !Number.isFinite(dropped.after.x) || !Number.isFinite(dropped.after.vx)) {
    errors.push(`pose after hide is ${JSON.stringify(dropped.after)}`);
  } else if (dropped.before) {
    const jump = Math.hypot(dropped.after.x - dropped.before.x, dropped.after.z - dropped.before.z);
    if (jump > 0.35) errors.push(`hidden tab moved the player ${jump.toFixed(2)} m`);
  }

  // lastSimDt is one slot. The callback after this wait often runs on the
  // following 16.7 ms frame, so read the clamp the sim keeps until cleared.
  const clamped = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const canvas = document.querySelector("canvas");
        if (canvas instanceof HTMLCanvasElement) canvas.fragStall = 0;
        const start = performance.now();
        while (performance.now() - start < 800) {
          // A stall that is not a tab hide still has to clamp, not drop.
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const live = document.querySelector("canvas");
            resolve(live instanceof HTMLCanvasElement ? live.fragStall ?? null : null);
          }),
        );
      }),
  );
  if (!(clamped === 0.25)) errors.push(`non-hidden stall simulated ${clamped}s, expected 0.25`);
}

async function assertContextLoss(page, errors) {
  // A software-GL frame can occupy the thread for longer than the loss event
  // needs. Stop scheduling another one, then wait out any frame already running.
  const lost = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const canvas = document.querySelector("canvas");
        if (!(canvas instanceof HTMLCanvasElement)) {
          resolve({ error: "canvas missing" });
          return;
        }
        const gl = canvas.getContext("webgl2");
        if (!gl) {
          resolve({ error: "webgl2 missing" });
          return;
        }
        const ext = gl.getExtension("WEBGL_lose_context");
        if (!ext) {
          resolve({ error: "WEBGL_lose_context missing" });
          return;
        }
        let saw = false;
        canvas.addEventListener(
          "webglcontextlost",
          () => {
            saw = true;
          },
          { once: true },
        );
        window.requestAnimationFrame = () => 0;
        ext.loseContext();
        const start = performance.now();
        const check = () => {
          const panel = document.querySelector("#context-lost");
          if (panel instanceof HTMLElement && !panel.hidden) {
            resolve({ ok: true, saw, waited: performance.now() - start });
            return;
          }
          if (performance.now() - start > 15_000) {
            resolve({ error: `overlay stayed hidden (event ${saw ? "fired" : "did not fire"})` });
            return;
          }
          setTimeout(check, 50);
        };
        setTimeout(check, 0);
      }),
  );
  if (lost.error) {
    errors.push(`context loss did not show a message: ${lost.error}`);
    return;
  }
  console.log(`context loss overlay in ${Math.round(lost.waited)} ms`);
  const text = (await page.locator("#context-lost").innerText()).replace(/\s+/g, " ").trim();
  if (!/graphics|display/i.test(text) || !/reload/i.test(text)) {
    errors.push(`context loss message is not recoverable: ${text}`);
  }
  const reloadVisible = await page.locator("#context-lost-reload").isVisible();
  if (!reloadVisible) errors.push("context loss overlay has no reload button");
  await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return;
    canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.restoreContext();
  });
  try {
    // The loss check replaced requestAnimationFrame, so this cannot be an rAF
    // poll. Sim may be frozen; the stall budget still waits the restore out.
    await waitForSimState(page, (live) => live.contextLostHidden === true, "context restore");
  } catch {
    const reloadVisible = await page.locator("#context-lost-reload").isVisible();
    if (!reloadVisible) errors.push("context restore did not recover or offer a reload");
  }
}

async function readRendererMemory(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null) return { error: "fragStats missing" };
    const memory = performance.memory;
    return {
      geometries: canvas.fragStats.geometries,
      textures: canvas.fragStats.textures,
      calls: canvas.fragStats.calls,
      triangles: canvas.fragStats.triangles,
      heap: memory && Number.isFinite(memory.usedJSHeapSize) ? memory.usedJSHeapSize : null,
    };
  });
}

async function assertLongRun(page, errors) {
  const samples = [];
  // The old soak slept 30s of wall time six times. On software GL a frame is
  // clamped to 250ms of sim, so those sleeps watched a few seconds of sim
  // while the canvas kept rasterizing. The same seven samples now wait until
  // sim itself advances, on a small view so the GPU can step.
  await withViewport(page, { width: 480, height: 270 }, async () => {
    const first = await readRendererMemory(page);
    if (first.error) {
      errors.push(first.error);
      return;
    }
    samples.push(first);
    for (let i = 0; i < 6; i += 1) {
      await waitSimAdvance(page, 2, "long-run");
      samples.push(await readRendererMemory(page));
    }
  });
  if (samples.length === 0) return;
  console.log(`long-run renderer.info and heap: ${JSON.stringify(samples)}`);
  const warm = samples[1];
  const end = samples[samples.length - 1];
  if (warm.error || end.error) {
    errors.push(warm.error || end.error);
    return;
  }
  if (!(warm.geometries > 0) || !(warm.textures > 0)) {
    errors.push(`renderer memory did not allocate (geometries ${warm.geometries}, textures ${warm.textures})`);
  }
  // The first sample is before every pooled mesh has been drawn once.
  // WebGLRenderer counts a geometry when it is uploaded, so the warm sample
  // is the one that must stay flat.
  for (const sample of samples.slice(1)) {
    if (sample.geometries !== warm.geometries || sample.textures !== warm.textures) {
      errors.push(
        `renderer memory grew after warm-up geometries ${warm.geometries}->${sample.geometries} textures ${warm.textures}->${sample.textures}`,
      );
      break;
    }
  }
}

async function assertReadableType(page, errors, label) {
  const fonts = await page.evaluate(() => {
    const px = (el) => (el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : null);
    const ink = (el, style) => {
      const probe = document.createElement("canvas").getContext("2d");
      if (!probe) return null;
      probe.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return probe.measureText(el.textContent ?? "").actualBoundingBoxAscent;
    };
    const labels = [
      ...document.querySelectorAll(
        "#hud-hp-stat .hud-label, #hud-armor-stat .hud-label, #hud-ammo-stat .hud-label, #hud-wave",
      ),
    ].map((el) => {
      const style = getComputedStyle(el);
      const stat = el.parentElement instanceof HTMLElement ? getComputedStyle(el.parentElement) : null;
      const backing = el.id === "hud-wave" ? style.backgroundColor : (stat?.backgroundColor ?? "");
      return {
        text: el.textContent,
        stat: el.id !== "hud-wave",
        size: px(el),
        rendered: ink(el, style),
        box: el.getBoundingClientRect().height,
        color: style.color,
        backing,
      };
    });
    return {
      copy: px(document.querySelector(".copy")),
      labels,
      height: window.innerHeight,
      width: window.innerWidth,
    };
  });
  if (!(fonts.copy >= 16)) errors.push(`${label}: body text is ${fonts.copy}px at ${fonts.height}px tall`);
  if (fonts.labels.length < 4) {
    errors.push(`${label}: expected HP, ARMOR, AMMO, and WAVE, found ${fonts.labels.length}`);
  }
  for (const hudLabel of fonts.labels) {
    if (!(hudLabel.size >= 12)) {
      errors.push(`${label}: ${hudLabel.text} computed ${hudLabel.size}px at ${fonts.height}px tall`);
    }
    if (hudLabel.stat && !(hudLabel.size >= 24)) {
      errors.push(`${label}: ${hudLabel.text} computed ${hudLabel.size}px, expected a 24px label`);
    }
    if (!(hudLabel.rendered >= 12)) {
      errors.push(`${label}: ${hudLabel.text} rendered ink ${hudLabel.rendered}px (computed ${hudLabel.size}px)`);
    }
    if (hudLabel.box > 0 && !(hudLabel.box >= 12)) {
      errors.push(`${label}: ${hudLabel.text} box ${hudLabel.box}px`);
    }
    console.log(
      `hud ${label} ${hudLabel.text}: computed ${hudLabel.size}px, rendered ${Number(hudLabel.rendered).toFixed(2)}px, box ${hudLabel.box.toFixed(2)}px, contrast pending at ${fonts.width}x${fonts.height}`,
    );
    const ratio = contrastRatio(hudLabel.color, hudLabel.backing);
    if (!(ratio >= 4.5)) {
      errors.push(
        `${label}: ${hudLabel.text} contrast ${ratio ?? "unreadable"} (${hudLabel.color} on ${hudLabel.backing})`,
      );
    } else {
      console.log(`hud ${label} ${hudLabel.text} contrast ${ratio.toFixed(2)}`);
    }
  }
}

async function assertLabelGlyphs(page, errors) {
  const measured = await page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement) || el.firstChild === null) return null;
      const range = document.createRange();
      range.selectNodeContents(el);
      const rect = range.getBoundingClientRect();
      return {
        text: el.textContent ?? "",
        height: rect.height,
        css: Number.parseFloat(getComputedStyle(el).fontSize),
      };
    };
    return {
      hp: box("#hud-hp-stat .hud-label"),
      armor: box("#hud-armor-stat .hud-label"),
      ammo: box("#hud-ammo-stat .hud-label"),
      hpValue: box("#hud-hp"),
      armorValue: box("#hud-armor"),
      ammoValue: box("#hud-ammo"),
      width: window.innerWidth,
      height: window.innerHeight,
    };
  });
  console.log(
    `label glyphs at ${measured.width}x${measured.height}: HP ${measured.hp?.height ?? "missing"}px (css ${measured.hp?.css ?? "?"}px) vs number ${measured.hpValue?.height ?? "?"}px, ARMOR ${measured.armor?.height ?? "missing"}px (css ${measured.armor?.css ?? "?"}px) vs number ${measured.armorValue?.height ?? "?"}px, AMMO ${measured.ammo?.height ?? "missing"}px (css ${measured.ammo?.css ?? "?"}px) vs number ${measured.ammoValue?.height ?? "?"}px`,
  );
  if (measured.width !== 1280 || measured.height !== 800) {
    errors.push(`label glyphs measured at ${measured.width}x${measured.height}, expected 1280x800`);
  }
  for (const label of [measured.hp, measured.armor, measured.ammo]) {
    if (!label || !(label.height >= 12)) {
      errors.push(`label ${label?.text ?? "missing"} text box is ${label?.height ?? "missing"}px`);
    }
    if (!label || !(label.css >= 24)) {
      errors.push(`label ${label?.text ?? "missing"} css size is ${label?.css ?? "missing"}px`);
    }
  }
  if (!measured.hp || !measured.hpValue || !(measured.hp.height >= measured.hpValue.height * 0.5)) {
    errors.push(
      `HP label ${measured.hp?.height ?? "?"}px is under half of the number ${measured.hpValue?.height ?? "?"}px`,
    );
  }
  if (!measured.armor || !measured.armorValue || !(measured.armor.height >= measured.armorValue.height * 0.5)) {
    errors.push(
      `ARMOR label ${measured.armor?.height ?? "?"}px is under half of the number ${measured.armorValue?.height ?? "?"}px`,
    );
  }
  if (!measured.ammo || !measured.ammoValue || !(measured.ammo.height >= measured.ammoValue.height * 0.5)) {
    errors.push(
      `AMMO label ${measured.ammo?.height ?? "?"}px is under half of the number ${measured.ammoValue?.height ?? "?"}px`,
    );
  }
}

// The banner is up for BANNER_SECONDS of sim time from the first playing
// frame, then the counter comes back. Arm this before Play. The
// HUD wait after that click can burn the whole life on a software-GL frame,
// and a 2s wall poll then either starts too late or gives up while sim has
// not reached the banner yet.
async function armWaveBannerWatch(page) {
  const simLimit = bannerWatchBudgetSeconds();
  await page.evaluate((limit) => {
    window.__fragBannerWatch = new Promise((resolve) => {
      let lastSim = Number.NaN;
      let lastMove = performance.now();
      const tick = () => {
        const el = document.querySelector("#wave-banner");
        const canvas = document.querySelector("canvas");
        const crosshair = document.querySelector("#crosshair");
        if (
          !(el instanceof HTMLElement) ||
          !(canvas instanceof HTMLCanvasElement) ||
          !(crosshair instanceof HTMLElement)
        ) {
          resolve({ error: "wave banner markup missing" });
          return;
        }
        const text = (el.textContent ?? "").trim();
        const sim = canvas.fragSim?.sim;
        if (!el.hidden && text.startsWith("WAVE ")) {
          const style = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          const cross = crosshair.getBoundingClientRect();
          const probe = document.createElement("canvas").getContext("2d");
          const rendered = probe
            ? (probe.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
              probe.measureText(text).actualBoundingBoxAscent)
            : 0;
          const cx = window.innerWidth / 2;
          const cy = window.innerHeight / 2;
          const aim = document.elementFromPoint(cx, cy);
          const onBanner = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          const wave = document.querySelector("#hud-wave");
          const shown = (node) => {
            if (!(node instanceof HTMLElement)) return false;
            const nodeStyle = getComputedStyle(node);
            return nodeStyle.display !== "none" && nodeStyle.visibility !== "hidden" && node.getClientRects().length > 0;
          };
          const centerY = box.top + box.height / 2;
          resolve({
            text,
            hidden: el.hidden,
            display: style.display,
            visibility: style.visibility,
            pointerEvents: style.pointerEvents,
            size: Number.parseFloat(style.fontSize),
            rendered,
            color: style.color,
            backing: style.backgroundColor,
            aimTag: aim?.tagName ?? "",
            aimId: aim?.id ?? "",
            aimIsCanvas: aim === canvas,
            bannerHit: onBanner === el || (onBanner instanceof Node && el.contains(onBanner)),
            overlaps:
              box.left < cross.right - 0.5 &&
              cross.left < box.right - 0.5 &&
              box.top < cross.bottom - 0.5 &&
              cross.top < box.bottom - 0.5,
            centerDx: Math.abs(box.left + box.width / 2 - cx),
            aboveCenter: box.bottom < cy,
            centerRatio: window.innerHeight > 0 ? centerY / window.innerHeight : 0,
            width: window.innerWidth,
            height: window.innerHeight,
            waveShown: shown(wave),
            waveText: wave instanceof HTMLElement ? (wave.textContent ?? "").trim() : "",
            sim: typeof sim === "number" ? sim : null,
          });
          return;
        }
        if (typeof sim === "number" && sim !== lastSim) {
          lastSim = sim;
          lastMove = performance.now();
        }
        // One clamped frame can be the step that both ends the banner and
        // moves sim. Past that, a banner that never appeared is not late.
        if (typeof sim === "number" && sim > limit) {
          resolve({ error: "wave banner did not show on wave start", sim });
          return;
        }
        if (performance.now() - lastMove > 15_000) {
          resolve({
            error: "wave banner did not show on wave start",
            sim: typeof sim === "number" ? sim : null,
          });
          return;
        }
        setTimeout(tick, 20);
      };
      tick();
    });
  }, simLimit);
}

async function assertWaveBanner(page, errors) {
  let banner = null;
  try {
    // The sample was taken on the frame the banner was up. Reading it later
    // is fine: the life is only 1.5s of sim, and this round trip can land
    // after the plate has already been cleared.
    banner = await page.evaluate(() => window.__fragBannerWatch ?? { error: "wave banner watch was not armed" });
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`wave banner did not show on wave start: ${message}`);
    return;
  }
  if (!banner || banner.error) {
    errors.push(`wave banner did not show on wave start: ${banner?.error ?? "missing"}`);
    return;
  }
  console.log(
    `wave banner ${JSON.stringify(banner.text)} at sim ${banner.sim} size ${banner.size}px rendered ${Number(banner.rendered).toFixed(2)}px center ${(banner.centerRatio * 100).toFixed(1)}% of ${banner.width}x${banner.height} aim ${banner.aimTag}#${banner.aimId} counter ${banner.waveShown ? "visible" : "hidden"}`,
  );
  if (banner.text !== "WAVE 1") errors.push(`wave banner text is ${JSON.stringify(banner.text)}`);
  if (banner.hidden || banner.display === "none" || banner.visibility === "hidden") {
    errors.push(`wave banner is not visible (${banner.display}, ${banner.visibility})`);
  }
  if (banner.pointerEvents !== "none") errors.push(`wave banner pointer-events is ${banner.pointerEvents}`);
  if (!(banner.size >= 12)) errors.push(`wave banner computed ${banner.size}px`);
  if (!(banner.rendered >= 12)) errors.push(`wave banner rendered ink ${banner.rendered}px`);
  const ratio = contrastRatio(banner.color, banner.backing);
  if (!(ratio >= 4.5)) {
    errors.push(`wave banner contrast ${ratio ?? "unreadable"} (${banner.color} on ${banner.backing})`);
  }
  if (!banner.aimIsCanvas) {
    errors.push(`crosshair hit while the banner is up is ${banner.aimTag}#${banner.aimId}`);
  }
  if (banner.bannerHit) errors.push("wave banner is the hit target");
  if (banner.overlaps) errors.push("wave banner covers the crosshair");
  if (!(banner.centerDx < 2) || !banner.aboveCenter) {
    errors.push(`wave banner is not top-center (dx ${banner.centerDx}, above ${banner.aboveCenter})`);
  }
  if (banner.width !== 1280 || banner.height !== 720) {
    errors.push(`wave banner measured at ${banner.width}x${banner.height}, expected 1280x720`);
  }
  if (!(banner.size >= 40)) {
    errors.push(`wave banner is ${banner.size}px, expected about 2x the 22px line`);
  }
  if (!(Math.abs(banner.centerRatio - 0.22) <= 0.03)) {
    errors.push(
      `wave banner center is ${(banner.centerRatio * 100).toFixed(1)}% of screen height, expected about 22%`,
    );
  }
  if (banner.waveShown) errors.push(`wave counter stayed visible during the banner (${banner.waveText})`);
  if (!String(banner.waveText).startsWith("WAVE")) {
    errors.push(`wave counter text during the banner is ${JSON.stringify(banner.waveText)}`);
  }

  const restored = await page.evaluate(
    (limit) =>
      new Promise((resolve) => {
        let lastSim = Number.NaN;
        let lastMove = performance.now();
        const shown = (node) => {
          if (!(node instanceof HTMLElement)) return false;
          const nodeStyle = getComputedStyle(node);
          return nodeStyle.display !== "none" && nodeStyle.visibility !== "hidden" && node.getClientRects().length > 0;
        };
        const tick = () => {
          const bannerEl = document.querySelector("#wave-banner");
          const wave = document.querySelector("#hud-wave");
          const bannerUp = shown(bannerEl);
          const waveUp = shown(wave);
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : null;
          if (!bannerUp && waveUp) {
            resolve({
              waveText: wave instanceof HTMLElement ? (wave.textContent ?? "").trim() : "",
              sim: typeof sim === "number" ? sim : null,
            });
            return;
          }
          if (typeof sim === "number" && sim !== lastSim) {
            lastSim = sim;
            lastMove = performance.now();
          }
          if (typeof sim === "number" && sim > limit) {
            resolve({
              error: "wave counter did not return after the banner",
              bannerUp,
              waveUp,
              waveText: wave instanceof HTMLElement ? (wave.textContent ?? "").trim() : "",
              sim,
            });
            return;
          }
          if (performance.now() - lastMove > 15_000) {
            resolve({
              error: "wave counter did not return after the banner",
              bannerUp,
              waveUp,
              waveText: wave instanceof HTMLElement ? (wave.textContent ?? "").trim() : "",
              sim: typeof sim === "number" ? sim : null,
            });
            return;
          }
          setTimeout(tick, 20);
        };
        tick();
      }),
    bannerWatchBudgetSeconds(),
  );
  if (!restored || restored.error) {
    errors.push(`wave counter restore failed: ${JSON.stringify(restored)}`);
    return;
  }
  console.log(`wave counter restored ${JSON.stringify(restored.waveText)} at sim ${restored.sim}`);
  if (!String(restored.waveText).startsWith("WAVE")) {
    errors.push(`wave counter text after the banner is ${JSON.stringify(restored.waveText)}`);
  }
}

async function assertCalloutClearance(page, errors) {
  const measured = await page.evaluate(() => {
    const callout = document.querySelector("#streak-callout");
    const streak = callout instanceof HTMLElement ? callout.querySelector(".callout-streak") : null;
    const clear = callout instanceof HTMLElement ? callout.querySelector(".callout-clear") : null;
    const crosshair = document.querySelector("#crosshair");
    if (
      !(callout instanceof HTMLElement) ||
      !(streak instanceof HTMLElement) ||
      !(clear instanceof HTMLElement) ||
      !(crosshair instanceof HTMLElement)
    ) {
      return { error: "callout markup missing" };
    }
    const previous = {
      calloutHidden: callout.hidden,
      streakHidden: streak.hidden,
      clearHidden: clear.hidden,
      streakText: streak.textContent,
      clearText: clear.textContent,
    };
    callout.hidden = false;
    streak.hidden = false;
    clear.hidden = false;
    streak.textContent = "DOUBLE FRAG";
    clear.textContent = "WAVE CLEAR";
    const box = callout.getBoundingClientRect();
    const streakBox = streak.getBoundingClientRect();
    const clearBox = clear.getBoundingClientRect();
    const cross = crosshair.getBoundingClientRect();
    const streakStyle = getComputedStyle(streak);
    const clearStyle = getComputedStyle(clear);
    const calloutStyle = getComputedStyle(callout);
    const aim = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const result = {
      width: window.innerWidth,
      height: window.innerHeight,
      clearance: cross.top - box.bottom,
      crossTop: cross.top,
      calloutBottom: box.bottom,
      streakSize: Number.parseFloat(streakStyle.fontSize),
      clearSize: Number.parseFloat(clearStyle.fontSize),
      streakTop: streakBox.top,
      clearTop: clearBox.top,
      pointerEvents: calloutStyle.pointerEvents,
      streakPointer: streakStyle.pointerEvents,
      clearPointer: clearStyle.pointerEvents,
      color: calloutStyle.color,
      backing: calloutStyle.backgroundColor,
      aimTag: aim?.tagName ?? "",
      aimId: aim?.id ?? "",
      aimIsCallout: aim === callout || (aim instanceof Node && callout.contains(aim)),
    };
    callout.hidden = previous.calloutHidden;
    streak.hidden = previous.streakHidden;
    clear.hidden = previous.clearHidden;
    streak.textContent = previous.streakText;
    clear.textContent = previous.clearText;
    return result;
  });
  if (!measured || measured.error) {
    errors.push(`callout clearance missing: ${measured?.error ?? "no measurement"}`);
    return;
  }
  console.log(
    `callout clearance ${measured.clearance.toFixed(2)}px at ${measured.width}x${measured.height} (callout bottom ${measured.calloutBottom.toFixed(2)}, crosshair top ${measured.crossTop.toFixed(2)}), streak ${measured.streakSize}px, WAVE CLEAR ${measured.clearSize}px`,
  );
  if (measured.width !== 1280 || measured.height !== 720) {
    errors.push(`callout clearance measured at ${measured.width}x${measured.height}, expected 1280x720`);
  }
  if (!(measured.clearance >= 80)) {
    errors.push(`callout clearance ${measured.clearance.toFixed(2)}px is under 80px at 1280x720`);
  }
  if (!(measured.clearSize > measured.streakSize)) {
    errors.push(`WAVE CLEAR ${measured.clearSize}px is not heavier than the streak ${measured.streakSize}px`);
  }
  if (!(measured.clearTop >= measured.streakTop)) {
    errors.push(`WAVE CLEAR at ${measured.clearTop}px is above the streak at ${measured.streakTop}px`);
  }
  if (!(measured.streakSize >= 12) || !(measured.clearSize >= 12)) {
    errors.push(`callout type is streak ${measured.streakSize}px, WAVE CLEAR ${measured.clearSize}px`);
  }
  if (measured.pointerEvents !== "none" || measured.streakPointer !== "none" || measured.clearPointer !== "none") {
    errors.push(
      `callout pointer-events ${measured.pointerEvents} / ${measured.streakPointer} / ${measured.clearPointer}`,
    );
  }
  if (measured.aimIsCallout) {
    errors.push(`callout is the hit target (${measured.aimTag}#${measured.aimId})`);
  }
  const calloutRatio = contrastRatio(measured.color, measured.backing);
  if (!(calloutRatio >= 4.5)) {
    errors.push(
      `callout contrast ${calloutRatio ?? "unreadable"} (${measured.color} on ${measured.backing})`,
    );
  }
}

async function assertHudLayout(page, errors, label) {
  const layout = await page.evaluate(() => {
    const stat = (id) => {
      const el = document.querySelector(id);
      if (!(el instanceof HTMLElement)) return null;
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const labelEl = el.querySelector(".hud-label");
      const labelStyle = labelEl instanceof HTMLElement ? getComputedStyle(labelEl) : null;
      return {
        text: el.querySelector(".hud-value")?.textContent ?? "",
        visibility: style.visibility,
        display: style.display,
        labelSize: labelStyle ? Number.parseFloat(labelStyle.fontSize) : 0,
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const overlaps = (a, b) =>
      a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const hp = stat("#hud-hp-stat");
    const armor = stat("#hud-armor-stat");
    const ammo = stat("#hud-ammo-stat");
    return {
      mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
      hp,
      armor,
      ammo,
      overlap: hp && armor && ammo ? overlaps(hp, armor) || overlaps(armor, ammo) || overlaps(hp, ammo) : true,
      between: hp && armor && ammo ? armor.left >= hp.right - 1 && armor.right <= ammo.left + 1 : false,
    };
  });
  if (!layout.armor || !layout.hp || !layout.ammo) {
    errors.push(`${label}: hud stats missing`);
    return;
  }
  if (!(layout.armor.width > 0) || !(layout.armor.height > 0) || layout.overlap || !layout.between) {
    errors.push(`${label}: armor readout overlaps HP or AMMO`);
  }
  if (layout.mode !== "play") return;
  if (layout.armor.visibility !== "visible" || layout.armor.display === "none") {
    errors.push(`${label}: armor readout is hidden (${layout.armor.visibility})`);
  }
  if (!(layout.armor.labelSize >= 24)) {
    errors.push(`${label}: ARMOR label is ${layout.armor.labelSize}px`);
  }
}

async function hudMode(page) {
  return page.locator("#hud").evaluate((el) => el.getAttribute("data-mode"));
}

// Title, then Play. Pointer lock may be denied
// headless, so this asserts overlay phases rather than document.pointerLockElement.
async function dispatchMouse(page, type) {
  await page.evaluate((eventType) => {
    window.dispatchEvent(
      new MouseEvent(eventType, { button: 0, buttons: eventType === "mousedown" ? 1 : 0, bubbles: true }),
    );
  }, type);
}

// Read after the input so the sample and the event share one turn. Playwright's
// keyboard.press under pointer lock blocked for the whole reload on a quiet
// machine (12 s, and the player took damage). An in-page key is sampled on the
// next sim frame, same as the hold's mousedown.
function readQuillAction(kind) {
  if (kind === "down" || kind === "up") {
    window.dispatchEvent(
      new MouseEvent(kind === "down" ? "mousedown" : "mouseup", {
        button: 0,
        buttons: kind === "down" ? 1 : 0,
        bubbles: true,
      }),
    );
  } else if (kind === "reload") {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR", key: "r", bubbles: true, cancelable: true }));
    window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyR", key: "r", bubbles: true, cancelable: true }));
  }
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  const hud = (document.querySelector("#hud-ammo")?.textContent ?? "").trim();
  const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "NaN");
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    shots: typeof sim?.shots === "number" ? sim.shots : Number.NaN,
    mag: typeof sim?.mag === "number" ? sim.mag : Number.NaN,
    reserve: typeof sim?.reserve === "number" ? sim.reserve : Number.NaN,
    reloading: sim?.reloading === true,
    hud,
    hp,
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
  };
}

function readSpeedSample(command) {
  const key = (code, down) => {
    window.dispatchEvent(
      new KeyboardEvent(down ? "keydown" : "keyup", {
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  const text = document.querySelector("#fps-readout")?.textContent ?? "";
  const pos = /pos (-?\d+\.\d+) (-?\d+\.\d+) (-?\d+\.\d+)/.exec(text);
  const speedMatch = /(-?\d+\.\d+) m\/s/.exec(text);
  const hud = document.querySelector("#hud-speed");
  const lines = document.querySelector("#speed-lines");
  const cross = document.querySelector("#crosshair");
  const shownText = (hud?.textContent ?? "").trim();
  const shownMatch = /^(\d+\.\d) m\/s$/.exec(shownText);
  const shown = shownMatch ? Number(shownMatch[1]) : Number.NaN;
  const planar = speedMatch ? Number(speedMatch[1]) : Number.NaN;
  const stance = text.includes(" air") ? "air" : text.includes("ground") ? "ground" : "";
  const x = pos ? Number(pos[1]) : Number.NaN;
  const y = pos ? Number(pos[2]) : Number.NaN;
  const z = pos ? Number(pos[3]) : Number.NaN;
  const pace = hud?.getAttribute("data-pace") ?? "";
  const style = hud instanceof HTMLElement ? getComputedStyle(hud) : null;
  const lineStyle = lines instanceof HTMLElement ? getComputedStyle(lines) : null;
  const rect = (el) => {
    if (!(el instanceof HTMLElement)) return null;
    const box = el.getBoundingClientRect();
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
  };
  const hit = (a, b) => {
    if (!a || !b || !(a.width > 0) || !(b.width > 0) || !(a.height > 0) || !(b.height > 0)) return false;
    return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  };
  const crossBox = rect(cross);
  let coversCrosshair = hit(rect(hud), crossBox);
  let lineHeight = 0;
  for (const line of document.querySelectorAll("#speed-lines .speed-line")) {
    const box = rect(line);
    if (box && box.height > lineHeight) lineHeight = box.height;
    if (hit(box, crossBox)) coversCrosshair = true;
  }
  const speedBox = rect(hud);
  const low = !!speedBox && speedBox.bottom > window.innerHeight * 0.6;
  const centered = !!speedBox && Math.abs((speedBox.left + speedBox.right) / 2 - window.innerWidth / 2) < 48;
  if (command?.mode === "cruise") {
    key("KeyA", false);
    key("KeyD", false);
    key("KeyW", true);
    if (
      shown >= 7.9 &&
      shown <= 8.1 &&
      planar >= 7.85 &&
      planar <= 8.15 &&
      pace !== "high"
    ) {
      window.__fragFreeze = true;
    }
  } else if (command?.mode === "watch") {
    key("KeyW", false);
    key("KeyA", false);
    key("KeyD", false);
    if (pace === "high" && shown > 8.2 && stance === "air") window.__fragFreeze = true;
  } else if (command?.mode === "boost") {
    const tinted = pace === "high" && shown > 8.2 && stance === "air";
    key("KeyA", false);
    key("KeyD", false);
    key("KeyW", !tinted);
  }
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    x,
    y,
    z,
    shown,
    planar,
    stance,
    pace,
    hidden: hud instanceof HTMLElement ? hud.hidden : true,
    linesHidden: lines instanceof HTMLElement ? lines.hidden : true,
    px: style ? Number.parseFloat(style.fontSize) : 0,
    pointer: style?.pointerEvents ?? "",
    linesPointer: lineStyle?.pointerEvents ?? "",
    color: style?.color ?? "",
    backing: style?.backgroundColor ?? "",
    coversCrosshair,
    lineHeight,
    low,
    centered,
    hp: Number(document.querySelector("#hud-hp")?.textContent ?? "NaN"),
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
  };
}

function judgeCruiseSpeed(startSim, sample) {
  if (!Number.isFinite(sample.sim)) return { state: "fail", code: "missing", reason: "speed sample missing" };
  const about =
    sample.shown >= 7.9 &&
    sample.shown <= 8.1 &&
    sample.planar >= 7.85 &&
    sample.planar <= 8.15 &&
    Math.abs(sample.shown - sample.planar) <= 0.06 &&
    sample.pace === "cruise" &&
    sample.hidden === false &&
    sample.linesHidden === true &&
    sample.px >= 12 &&
    sample.pointer === "none" &&
    sample.color === "rgb(213, 216, 226)" &&
    sample.low === true &&
    sample.centered === true &&
    sample.coversCrosshair === false;
  if (about) return { state: "pass" };
  if (sample.phase !== "playing") return { state: "fail", code: "phase", reason: `phase ${sample.phase}` };
  if (!(sample.hp > 0)) return { state: "fail", code: "dead", reason: `player died (hp ${sample.hp})` };
  if (sample.sim - startSim > 4) {
    return {
      state: "fail",
      code: "not-cruising",
      reason: `hud ${sample.shown} planar ${sample.planar} pace ${sample.pace} at ${sample.x?.toFixed?.(2) ?? sample.x},${sample.z?.toFixed?.(2) ?? sample.z} after ${(sample.sim - startSim).toFixed(2)}s`,
    };
  }
  return { state: "pending" };
}

function judgePadBoost(startSim, sample) {
  if (!Number.isFinite(sample.sim)) return { state: "fail", code: "missing", reason: "boost sample missing" };
  const tinted =
    sample.pace === "high" &&
    sample.shown >= 8.3 &&
    sample.shown <= 8.7 &&
    sample.planar > 8.2 &&
    sample.planar <= 9.2 &&
    Math.abs(sample.shown - sample.planar) <= 0.06 &&
    sample.stance === "air" &&
    sample.hidden === false &&
    sample.linesHidden === false &&
    sample.px >= 12 &&
    sample.pointer === "none" &&
    sample.linesPointer === "none" &&
    sample.color === "rgb(154, 247, 255)" &&
    sample.coversCrosshair === false &&
    sample.low === true &&
    sample.centered === true &&
    sample.lineHeight > 0 &&
    sample.lineHeight < 80;
  if (tinted) return { state: "pass" };
  if (sample.phase !== "playing") return { state: "fail", code: "phase", reason: `phase ${sample.phase}` };
  if (!(sample.hp > 0)) return { state: "fail", code: "dead", reason: `player died (hp ${sample.hp})` };
  if (sample.sim - startSim > 8) {
    return {
      state: "fail",
      code: "not-boosted",
      reason: `hud ${sample.shown} planar ${sample.planar} ${sample.stance} pace ${sample.pace} at ${Number(sample.x).toFixed(2)},${Number(sample.y).toFixed(2)},${Number(sample.z).toFixed(2)}`,
    };
  }
  return { state: "pending" };
}

// Release in this turn. The well ammo pad is a few meters north, and a 200 ms
// frame would otherwise keep W down until the runner notices and walk the body
// onto that pad before the fire check.
function readForwardMove({ startZ, meters }) {
  const text = document.querySelector("#fps-readout")?.textContent ?? "";
  const match = /pos (-?\d+\.\d+) (-?\d+\.\d+) (-?\d+\.\d+)/.exec(text);
  const z = match ? Number(match[3]) : Number.NaN;
  if (Number.isFinite(startZ) && Number.isFinite(z) && startZ - z > meters) {
    window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW", bubbles: true }));
  }
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    z,
    hp: Number(document.querySelector("#hud-hp")?.textContent ?? "NaN"),
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
  };
}

function readLook() {
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  const view = canvas instanceof HTMLCanvasElement ? canvas.fragView : null;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    yaw: typeof view?.yaw === "number" ? view.yaw : Number.NaN,
    pitch: typeof view?.pitch === "number" ? view.pitch : Number.NaN,
  };
}

function lookLeftSpawn(sample) {
  return Math.abs(sample?.yaw) > LOOK_YAW_AWAY || Math.abs(sample?.pitch) > LOOK_PITCH_AWAY;
}

function readLookGate() {
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  const view = canvas instanceof HTMLCanvasElement ? canvas.fragView : null;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    yaw: typeof view?.yaw === "number" ? view.yaw : Number.NaN,
    pitch: typeof view?.pitch === "number" ? view.pitch : Number.NaN,
    locked: document.pointerLockElement === canvas,
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
  };
}

// Headless Chromium answers one CDP mouseMoved, while the pointer is locked,
// with two events: the position delta, then a warp back by the opposite
// delta. The movementX field on that command is not what the page sees. A
// software-GL frame is long enough that both land in one sample, they
// cancel, and yaw stays 0 while sim still advances. The first move after a
// fresh lock can also be a zero baseline, and a lock that drops before the
// next sample clears the delta. One in-page movement is a single delta.
// Send it again until the view leaves spawn facing or the sim clock runs
// out. A broken look still fails the spawn-facing judge.
async function nudgeLookOffSpawn(page) {
  const started = await page.evaluate(readLookGate);
  // The sample budget starts when a move is actually dispatched. Time spent
  // acquiring the lock used to consume the two-frame judge, so yaw stayed 0
  // after 0.517s of sim. A lock that never arrives still ends on its own
  // sim budget, or when sim stops advancing.
  let dispatchedSim = null;
  let lastSim = started.sim;
  let lastAdvanceAt = Date.now();
  while (true) {
    const live = await page.evaluate(readLookGate);
    if (lookLeftSpawn(live)) return;
    if (Number.isFinite(live.sim) && live.sim > lastSim) {
      lastSim = live.sim;
      lastAdvanceAt = Date.now();
    } else if (Date.now() - lastAdvanceAt > 15_000) return;

    if (live.phase === "paused") {
      await page.locator("#pause-resume").click();
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    if (!live.locked) {
      if (lookAttemptExpired({ sim: live.sim, startSim: started.sim, dispatchedSim: null })) return;
      await page.locator("canvas").click({ force: true });
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    if (
      dispatchedSim != null &&
      lookAttemptExpired({ sim: live.sim, startSim: started.sim, dispatchedSim })
    ) {
      return;
    }

    const stamped = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (document.pointerLockElement !== canvas) return null;
      window.dispatchEvent(
        new MouseEvent("mousemove", {
          bubbles: true,
          cancelable: true,
          movementX: 120,
          movementY: -400,
        }),
      );
      const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : null;
      return typeof sim === "number" ? sim : null;
    });
    if (stamped == null) continue;
    if (dispatchedSim == null) dispatchedSim = stamped;
    try {
      // The delta is sampled on a later frame. A drop before that frame
      // clears it, so the wait also ends when the lock goes, and the next
      // pass sends the move again. A long frame must not expire this wait.
      await waitForSimGoal(
        page,
        () =>
          page.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const yaw = canvas instanceof HTMLCanvasElement ? (canvas.fragView?.yaw ?? 0) : 0;
            const pitch = canvas instanceof HTMLCanvasElement ? (canvas.fragView?.pitch ?? 0) : 0;
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            return {
              sim,
              yaw,
              pitch,
              locked: document.pointerLockElement === canvas,
            };
          }),
        (live) =>
          !live.locked ||
          Math.abs(live.yaw) > LOOK_YAW_AWAY ||
          Math.abs(live.pitch) > LOOK_PITCH_AWAY ||
          (typeof live.sim === "number" && live.sim > stamped),
        "look nudge",
      );
    } catch {
      // This sample did not land. The next pass sends the move again.
    }
  }
}

function readWave3() {
  const run = window.__fragRun;
  const player = window.__fragPlayer;
  const canvas = document.querySelector("canvas");
  if (!run || !player || !(canvas instanceof HTMLCanvasElement) || run.snapshot == null) {
    return {
      sim: Number.NaN,
      wave: Number.NaN,
      count: Number.NaN,
      enforcerAlive: Number.NaN,
      bolts: Number.NaN,
      calls: 0,
      triangles: 0,
      lines: 0,
      points: 0,
      geometries: 0,
      textures: 0,
      ready: false,
    };
  }
  player.set({ hp: 100, armor: 0 });
  let snap = run.snapshot;
  if (snap.wave < 3 && snap.phase === "fighting" && snap.count > 0) {
    run.killAlive();
    snap = run.snapshot;
  }
  const stats = canvas.fragStats;
  const sim = canvas.fragSim;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    wave: snap.wave,
    count: snap.count,
    enforcerAlive: snap.enforcerAlive,
    bolts: snap.bolts,
    calls: stats?.calls ?? 0,
    triangles: stats?.triangles ?? 0,
    lines: stats?.lines ?? 0,
    points: stats?.points ?? 0,
    geometries: stats?.geometries ?? 0,
    textures: stats?.textures ?? 0,
    ready: true,
  };
}

async function assertQuillFire(page, errors) {
  const ammoText = () => page.locator("#hud-ammo").innerText();
  const before = (await ammoText()).trim();
  if (before !== "40+40") errors.push(`ammo before fire is ${before}`);
  const sample = () => page.evaluate(readQuillAction, "read");
  let stats = null;
  let held = null;
  let fireStartSim = Number.NaN;
  const fireWall = Date.now();
  try {
    const start = await page.evaluate(readQuillAction, "down");
    fireStartSim = start.sim;
    held = await settleSimVerdict({
      read: sample,
      judge: (live) => judgeHeldFire({ sim: start.sim, shots: start.shots }, live),
    });
    if (held.verdict.state !== "pass") {
      errors.push(`holding fire did not drop ammo from 40 (${held.verdict.reason})`);
    } else {
      stats = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null) return { error: "fragStats missing" };
        return canvas.fragStats;
      });
    }
  } finally {
    await dispatchMouse(page, "mouseup");
  }
  const mid = (await ammoText()).trim();
  const mag = Number(mid.split("+")[0]);
  if (!(mag < 40)) errors.push(`ammo digits did not drop from 40 (now ${mid})`);
  const reloadOnce = async () => {
    const start = await page.evaluate(readQuillAction, "reload");
    const settled = await settleSimVerdict({
      read: sample,
      judge: (live) => judgeReload({ sim: start.sim, mag: start.mag, reserve: start.reserve }, live),
    });
    return { ...settled, startSim: start.sim };
  };
  const reloadWall = Date.now();
  let reloaded = await reloadOnce();
  // A pointer-lock change clears a reload edge that has not been sampled yet.
  // Send R again only when the sim shows that the first key never started a reload.
  if (reloaded.verdict.state === "fail" && reloaded.verdict.code === "not-sampled") {
    reloaded = await reloadOnce();
  }
  if (reloaded.verdict.state !== "pass") {
    const snap = reloaded.sample;
    errors.push(
      `reload did not refill the magazine (${reloaded.verdict.reason}, hud ${snap?.hud ?? mid}, hp ${snap?.hp ?? "?"}, phase ${snap?.phase ?? "?"})`,
    );
  } else if (held?.verdict.state === "pass" && held.sample && reloaded.sample) {
    console.log(
      `quill hold: ${before} -> ${held.sample.hud} in ${Date.now() - fireWall}ms wall (${(held.sample.sim - fireStartSim).toFixed(3)}s sim), reload ${mid} -> ${reloaded.sample.hud} in ${Date.now() - reloadWall}ms wall (${(reloaded.sample.sim - reloaded.startSim).toFixed(3)}s sim)`,
    );
  }
  const drones = await readDrones(page);
  if (drones.error) errors.push(drones.error);
  if (stats && !stats.error) {
    if (!(stats.calls > 0 && stats.calls <= 80)) {
      errors.push(`renderer draw calls during fire ${stats.calls} outside 1..80`);
    }
    if (!(stats.triangles > 0 && stats.triangles <= 50_000)) {
      errors.push(`renderer triangles during fire ${stats.triangles} outside 1..50000`);
    }
    console.log(
      `renderer.info during fire: calls ${stats.calls}, triangles ${stats.triangles}, lines ${stats.lines}, points ${stats.points}, drones ${drones.count ?? "?"}, live bolts ${drones.bolts ?? "?"}`,
    );
  } else if (stats?.error) {
    errors.push(stats.error);
  }
}

// The opening fight keeps simulating through the fire check and the FPS wait.
// On a fast stretch that outlasts wave 1, the player is already dead when the
// walk samples W. Death has released the pointer, and a restart click does not
// ask for it again. Restart, then take a fresh lock, and only then judge the walk.
async function resumeLivingLock(page, errors) {
  try {
    const state = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
      return {
        hp: Number(document.querySelector("#hud-hp")?.textContent ?? "NaN"),
        mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
        phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
        locked: document.pointerLockElement != null,
        sim: typeof sim?.sim === "number" ? sim.sim : null,
      };
    });
    let restarted = false;
    if (state.mode === "dead" || !(state.hp > 0)) {
      console.log(
        `walk setup: player already dead (hp ${state.hp}, lock ${state.locked}, phase ${state.phase}, sim ${state.sim}); restarting`,
      );
      await page.waitForFunction(
        () => {
          const death = document.querySelector("#death-recap");
          return death instanceof HTMLElement && death.hidden === false;
        },
        undefined,
        { timeout: 3_000, polling: 50 },
      );
      // The recap ignores the click that killed you for one second.
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await page.locator("#death-recap .recap-hint").click({ force: true });
      await page.waitForFunction(
        () =>
          document.querySelector("#hud-hp")?.textContent === "100" &&
          document.querySelector("#hud")?.getAttribute("data-mode") === "play",
        undefined,
        { timeout: 5_000, polling: 50 },
      );
      restarted = true;
    } else if (state.phase === "paused") {
      console.log(`walk setup: paused before the walk (lock ${state.locked}, sim ${state.sim}); resuming`);
      await page.locator("#pause-resume").click();
    } else if (!state.locked) {
      console.log(`walk setup: pointer lock missing at hp ${state.hp} sim ${state.sim}; asking again`);
    }

    if (restarted || state.phase === "paused" || !state.locked) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (await page.evaluate(() => document.pointerLockElement != null)) break;
        await page.locator("canvas").click({ force: true });
        try {
          await page.waitForFunction(() => document.pointerLockElement != null, undefined, {
            timeout: 1_000,
            polling: 50,
          });
          break;
        } catch {
          // Headless Chromium sometimes grants the lock and drops it immediately.
        }
      }
    }
    return restarted;
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`walk setup failed: ${message}`);
    return false;
  }
}

async function assertShellFlow(page, errors) {
  const lockHeld = () => page.evaluate(() => document.pointerLockElement != null);

  await expectPhase(page, errors, "title", "fresh load");
  await assertTitleMenu(page, errors, "shell", false);
  if (await page.locator("#fps-readout").evaluate((el) => !el.hidden)) {
    errors.push("fps readout is visible by default");
  }
  if (await lockHeld()) errors.push("pointer locked on fresh load");
  if ((await hudMode(page)) !== "hidden") errors.push("hud visible during the title");

  await page.locator("#title-card").click({ position: { x: 12, y: 12 } });
  await page.locator("canvas").click({ force: true });
  await page.keyboard.press("KeyF");
  await expectPhase(page, errors, "title", "after canvas click and card click");
  if (await lockHeld()) errors.push("pointer locked without Play");

  await page.locator("#title-play").focus();
  await page.keyboard.press("ArrowDown");
  const focused = await page.evaluate(() => document.activeElement?.id ?? "");
  if (focused !== "title-daily") errors.push(`arrow down focused ${focused}`);
  await page.keyboard.press("ArrowDown");
  const weeklyFocus = await page.evaluate(() => document.activeElement?.id ?? "");
  if (weeklyFocus !== "title-weekly") errors.push(`arrow down focused ${weeklyFocus}`);
  await page.keyboard.press("ArrowDown");
  const settingsFocus = await page.evaluate(() => document.activeElement?.id ?? "");
  if (settingsFocus !== "title-settings") errors.push(`arrow down focused ${settingsFocus}`);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.locator("#title-settings").click();
  await expectPhase(page, errors, "title", "after opening settings");
  if (await lockHeld()) errors.push("settings asked for the pointer");
  await page.locator("#title-settings").click();

  await armWaveBannerWatch(page);
  await playFromTitle(page);
  await expectPhase(page, errors, "playing", "after play");
  if (await page.locator("#title").evaluate((el) => !el.hidden)) {
    errors.push("title still visible after play");
  }
  try {
    await page.waitForFunction(() => document.pointerLockElement != null, undefined, { timeout: 2_000, polling: 50 });
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`play did not lock the pointer in one click: ${message}`);
  }

  try {
    // Poll from the test runner. The default rAF poll stalls behind a software-GL
    // frame, so a HUD that is already in play mode can miss a 2s rAF budget.
    await page.waitForFunction(
      () => document.querySelector("#hud")?.getAttribute("data-mode") === "play",
      undefined,
      { timeout: 2_000, polling: 50 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    const snap = await page.evaluate(() => ({
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase"),
      mode: document.querySelector("#hud")?.getAttribute("data-mode"),
      locked: document.pointerLockElement != null,
    }));
    errors.push(`hud did not show during play (${JSON.stringify(snap)}): ${message}`);
  }
  await assertWaveBanner(page, errors);
  await assertCalloutClearance(page, errors);
  const readout = await page.evaluate(() => {
    const hp = document.querySelector("#hud-hp");
    const ammo = document.querySelector("#hud-ammo");
    const armor = document.querySelector("#hud-armor");
    const armorStat = document.querySelector("#hud-armor-stat");
    const hpStat = document.querySelector("#hud-hp-stat");
    const ammoStat = document.querySelector("#hud-ammo-stat");
    const crosshair = document.querySelector("#crosshair");
    const tick = document.querySelector("#crosshair span");
    const marker = document.querySelector("#hitmarker");
    const arcNodes = document.querySelectorAll("#damage-arcs .damage-arc");
    const death = document.querySelector("#death-recap");
    const bar = document.querySelector("#hud-bar");
    const canvas = document.querySelector("canvas");
    if (
      !(hp instanceof HTMLElement) ||
      !(ammo instanceof HTMLElement) ||
      !(armor instanceof HTMLElement) ||
      !(armorStat instanceof HTMLElement) ||
      !(hpStat instanceof HTMLElement) ||
      !(ammoStat instanceof HTMLElement) ||
      !(crosshair instanceof HTMLElement) ||
      !(tick instanceof HTMLElement) ||
      !(marker instanceof HTMLElement) ||
      arcNodes.length !== 3 ||
      !(death instanceof HTMLElement) ||
      !(bar instanceof HTMLElement)
    ) {
      return { error: "hud markup missing" };
    }
    const box = crosshair.getBoundingClientRect();
    const armorBox = armorStat.getBoundingClientRect();
    const hpBox = hpStat.getBoundingClientRect();
    const ammoBox = ammoStat.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const tickStyle = getComputedStyle(tick);
    const shown = (el) => {
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
    };
    return {
      hp: hp.textContent,
      ammo: ammo.textContent,
      armorText: armor.textContent,
      armorVisibility: getComputedStyle(armorStat).visibility,
      armorShown: shown(armorStat) && shown(armor),
      armorLabelSize: Number.parseFloat(getComputedStyle(armorStat.querySelector(".hud-label")).fontSize),
      armorWidth: armorBox.width,
      armorHeight: armorBox.height,
      armorBetween: armorBox.left >= hpBox.right - 1 && armorBox.right <= ammoBox.left + 1,
      hpShown: shown(hp),
      ammoShown: shown(ammo),
      crossDx: Math.abs(box.left + box.width / 2 - window.innerWidth / 2),
      crossDy: Math.abs(box.top + box.height / 2 - window.innerHeight / 2),
      crossShown: shown(crosshair),
      markerKind: marker.getAttribute("data-kind"),
      markerHidden: marker.hidden,
      arcCount: arcNodes.length,
      tickBackground: tickStyle.backgroundColor,
      tickShadow: tickStyle.boxShadow,
      deathHidden: death.hidden,
      deathText: death.textContent,
      cursor: canvas instanceof HTMLElement ? getComputedStyle(canvas).cursor : "missing",
      debug:
        Object.prototype.hasOwnProperty.call(window, "__fragPlayer") ||
        Object.prototype.hasOwnProperty.call(window, "__fragMove") ||
        Object.prototype.hasOwnProperty.call(window, "__fragDamage") ||
        Object.prototype.hasOwnProperty.call(window, "__fragRun"),
      barFromBottom: window.innerHeight - barBox.bottom,
      hpOnLeft: hpBox.left < window.innerWidth / 2,
      ammoOnRight: ammoBox.right > window.innerWidth / 2,
    };
  });
  if (readout.error) errors.push(readout.error);
  else {
    if (readout.hp !== "100" || !readout.hpShown) errors.push(`hp readout is ${readout.hp}`);
    await assertDrones(page, errors, "at play start");
    if (readout.ammo !== "40+40" || !readout.ammoShown) errors.push(`ammo readout is ${readout.ammo}`);
    if (readout.armorText !== "0" || !readout.armorShown || readout.armorVisibility !== "visible") {
      errors.push(`armor readout is ${readout.armorText} (${readout.armorVisibility})`);
    }
    if (!(readout.armorLabelSize >= 24)) errors.push(`armor label is ${readout.armorLabelSize}px`);
    if (readout.armorWidth <= 0 || readout.armorHeight <= 0 || !readout.armorBetween) {
      errors.push("armor slot is missing from the hud layout");
    }
    if (!readout.crossShown) errors.push("crosshair hidden during play");
    if (readout.markerKind !== "none" || readout.markerHidden !== true || readout.arcCount !== 3) {
      errors.push(
        `hit feedback markup marker ${readout.markerKind} hidden ${readout.markerHidden} arcs ${readout.arcCount}`,
      );
    }
    if (readout.crossDx > 2 || readout.crossDy > 2) {
      errors.push(`crosshair off center by ${readout.crossDx}px, ${readout.crossDy}px`);
    }
    if (readout.tickBackground !== "rgb(247, 248, 255)" || !readout.tickShadow.includes("7, 8, 13")) {
      errors.push(`crosshair contrast is ${readout.tickBackground} / ${readout.tickShadow}`);
    }
    const deathCopy = (readout.deathText ?? "").replace(/\s+/g, " ").trim().toLowerCase();
    if (!readout.deathHidden || !deathCopy.includes("click to restart") || !deathCopy.includes("reached wave")) {
      errors.push(`death recap is ${readout.deathHidden ? "hidden" : "shown"}: ${readout.deathText}`);
    }
    if (readout.cursor !== "none") errors.push(`play cursor is ${readout.cursor}`);
    if (readout.debug) errors.push("player debug hook is active in the production build");
    if (readout.barFromBottom < 0 || readout.barFromBottom > 48 || !readout.hpOnLeft || !readout.ammoOnRight) {
      errors.push("hud is not along the bottom corners");
    }
  }

  // Fire and reload while spawn grace still holds. The weapon sim stops at
  // 0 HP, and the shell stays in "playing", so a later R cannot refill a
  // magazine the fight has already frozen.
  await assertQuillFire(page, errors);

  const recapHit = await page.evaluate(() => {
    const death = document.querySelector("#death-recap");
    const style = death instanceof HTMLElement ? getComputedStyle(death) : null;
    const points = [
      [window.innerWidth / 2, window.innerHeight / 2],
      [1, 1],
      [window.innerWidth - 2, 2],
      [2, window.innerHeight - 2],
      [window.innerWidth - 2, window.innerHeight - 2],
    ];
    return {
      display: style?.display ?? "",
      pointerEvents: style?.pointerEvents ?? "",
      hidden: death instanceof HTMLElement ? death.hidden : null,
      aria: death?.getAttribute("aria-hidden") ?? "",
      inert: death instanceof HTMLElement ? death.inert : null,
      hits: points.map(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return {
          id: el?.id ?? "",
          tag: el?.tagName ?? "",
          recap: el === death || (death instanceof HTMLElement && death.contains(el)),
        };
      }),
    };
  });
  if (recapHit.display !== "none" || recapHit.hidden !== true || recapHit.inert !== true) {
    errors.push(`recap stays in play (${JSON.stringify(recapHit)})`);
  }
  if (recapHit.pointerEvents !== "none" || recapHit.aria !== "true") {
    errors.push(`recap can take play input (${recapHit.pointerEvents}, aria ${recapHit.aria})`);
  }
  for (const hit of recapHit.hits) {
    if (hit.recap || hit.id === "death-recap") {
      errors.push(`recap is the hit target at play (${hit.tag}#${hit.id})`);
    }
  }

  await page.keyboard.press("Backquote");
  if (await page.locator("#fps-readout").evaluate((el) => el.hidden)) {
    errors.push("backquote did not show the fps readout");
  }
  try {
    // Poll on a timer, not requestAnimationFrame. Bloom on software GL can
    // occupy the frame callback for longer than a display tick, and an rAF
    // poll never runs until that callback returns.
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const readout = document.querySelector("#fps-readout");
          const text = readout?.textContent ?? "";
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const ready =
            readout?.hidden === false &&
            text.includes("fps") &&
            text.includes("pos") &&
            text.includes("sens") &&
            text.includes("m/s") &&
            text.includes("ground");
          return { sim, ready };
        }),
      (live) => live.ready,
      "fps readout",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`fps readout did not show position, speed, and ground: ${message}`);
  }

  const poseOf = (text) => {
    const match = /pos (-?\d+\.\d+) (-?\d+\.\d+) (-?\d+\.\d+)/.exec(text ?? "");
    if (!match) return null;
    return { x: Number(match[1]), y: Number(match[2]), z: Number(match[3]) };
  };
  const yawOf = (text) => {
    const match = /yaw (-?\d+\.\d+)/.exec(text ?? "");
    return match ? Number(match[1]) : Number.NaN;
  };
  // The fight keeps running. A death before the meter is not a stuck W: restart
  // and sample a living body. A walk that never covers the meter still fails.
  let diedBeforeWalk = false;
  let walked = null;
  let walkError = "move sample missing";
  for (let attempt = 0; attempt < 3 && !walked; attempt += 1) {
    if (attempt > 0) console.log(`walk interrupted (${walkError}); restarting`);
    diedBeforeWalk = (await resumeLivingLock(page, errors)) || diedBeforeWalk;
    await ensurePlaying(page);
    const beforeText = await page.locator("#fps-readout").innerText();
    const beforeMove = poseOf(beforeText);
    const beforeYaw = yawOf(beforeText);
    if (!beforeMove) {
      walkError = "debug readout has no position before moving";
      break;
    }
    const locked = await page.evaluate(() => document.pointerLockElement != null);
    if (!locked) {
      walkError = "pointer did not lock; movement keys are not sampled";
      break;
    }
    await page.keyboard.down("KeyW");
    const moveWall = Date.now();
    let moveStartSim = Number.NaN;
    try {
      const moved = await settleSimVerdict({
        read: () => page.evaluate(readForwardMove, { startZ: beforeMove.z, meters: FORWARD_MOVE_METERS }),
        judge: (live) => {
          if (!Number.isFinite(moveStartSim)) moveStartSim = live.sim;
          return judgeForwardMove({ sim: moveStartSim, z: beforeMove.z, yaw: beforeYaw }, live);
        },
      });
      if (moved.verdict.state === "pass" && moved.sample) {
        walked = { before: beforeMove, sample: moved.sample, yaw: beforeYaw, wall: Date.now() - moveWall, sim: moved.sample.sim - moveStartSim };
        break;
      }
      walkError = moved.verdict.state === "fail" ? moved.verdict.reason : "move sample missing";
      const died = moved.verdict.state === "fail" && moved.verdict.code === "dead";
      if (!died) break;
    } catch (error) {
      walkError = error instanceof Error ? error.message.split("\n")[0] : String(error);
      break;
    } finally {
      await page.keyboard.up("KeyW");
    }
  }
  if (!walked) {
    const playState = await readPlayState(page).catch(() => null);
    console.log(`holding W timeout ${formatPlayState(playState)}`);
    errors.push(`holding W did not move forward (${walkError})`);
  } else {
    console.log(
      `holding W: z ${walked.before.z.toFixed(2)} -> ${walked.sample.z.toFixed(2)} yaw ${walked.yaw.toFixed(1)} in ${walked.wall}ms wall (${walked.sim.toFixed(3)}s sim)`,
    );
    const afterMove = poseOf(await page.locator("#fps-readout").innerText());
    if (!afterMove) errors.push("debug readout has no position after moving");
    else if (!(walked.before.z - afterMove.z > 1)) {
      errors.push(
        `holding W did not move forward (z ${walked.before.z.toFixed(2)} -> ${afterMove.z.toFixed(2)})`,
      );
    }
  }

  await page.keyboard.press("KeyM");
  const muted = await page.locator("#hud-mute").evaluate((el) => ({
    hidden: el.hidden,
    text: (el.textContent ?? "").trim(),
  }));
  if (muted.hidden || muted.text !== "MUTE") {
    errors.push(`M did not show the mute indicator (${JSON.stringify(muted)})`);
  }
  await page.keyboard.press("KeyM");
  if (!(await page.locator("#hud-mute").evaluate((el) => el.hidden))) {
    errors.push("M did not clear the mute indicator");
  }
  try {
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "");
          const dead = document.querySelector("#hud")?.getAttribute("data-mode") === "dead";
          return { sim, hp, hit: dead || (Number.isFinite(hp) && hp < 100) };
        }),
      (live) => live.hit,
      "play damage",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    const hp = await page.locator("#hud-hp").innerText();
    errors.push(`play did not take damage (hp ${hp.trim()}): ${message}`);
  }

  await page.keyboard.press("F1");
  if (await page.locator("#fps-readout").evaluate((el) => !el.hidden)) {
    errors.push("f1 did not hide the fps readout");
  }

  const hpBeforePause = Number((await page.locator("#hud-hp").innerText()).trim());
  // Slow frames let the drones finish the player before Escape. Death is the
  // recap, and the dedicated pause page still checks pause. A living player
  // still has to pause and resume here.
  if (!(hpBeforePause > 0)) {
    console.log("player died before pause; death recap stands in for this pause check");
  } else {
    await page.keyboard.press("Escape");
    try {
      await page.waitForFunction(
        () => {
          const shell = document.querySelector("#app-shell");
          return shell?.getAttribute("data-phase") === "paused" && document.pointerLockElement == null;
        },
        undefined,
        { timeout: 2_000 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`escape did not pause and release the pointer: ${message}`);
    }
    await expectPhase(page, errors, "paused", "after escape");
    if (await page.locator("#title").evaluate((el) => !el.hidden)) {
      errors.push("title returned when pausing");
    }
    if (await lockHeld()) errors.push("pointer still locked while paused");
    const pausedHud = await page.locator("#hud").evaluate((el) => ({
      mode: el.getAttribute("data-mode"),
      opacity: Number(getComputedStyle(el).opacity),
    }));
    if (pausedHud.mode !== "dim") errors.push(`hud not dimmed on pause (${pausedHud.mode ?? "missing"})`);
    else if (!(pausedHud.opacity < 1)) errors.push(`pause hud opacity is ${pausedHud.opacity}`);

    await page.locator("#pause-resume").click();
    await expectPhase(page, errors, "playing", "after resume");
    if (await page.locator("#title").evaluate((el) => !el.hidden)) {
      errors.push("title returned when resuming");
    }
    if (await page.locator("#pause").evaluate((el) => !el.hidden)) {
      errors.push("pause overlay still visible after resume");
    }
    const resumedHud = await hudMode(page);
    // A WISP-4 bolt can drop the player during the readout. Death is the
    // click-to-restart recap; pause still returns to that or to play.
    if (resumedHud !== "play" && resumedHud !== "dead") {
      errors.push(`hud did not return after resume (${resumedHud ?? "missing"})`);
    }
  }

  // The book writes frag:scores:v1 in the same turn hp hits 0, and only when
  // that run has a frag. A zero-frag recap is the refusal. Wait while sim
  // time moves so a counted death is not judged before the key lands.
  let stored = null;
  try {
    stored = await waitForSimGoal(
      page,
      () => page.evaluate(readDeathScore),
      (live) =>
        deathScoreSettled({
          dead: live.dead === true,
          diedBeforeWalk,
          stored: live.stored != null,
          unrecorded: live.unrecorded === true,
        }),
      "death scores",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`death scores wait ended: ${message}`);
    stored = await page.evaluate(readDeathScore).catch(() => null);
  }
  const keys = stored?.keys ?? [];
  const deadNow = stored?.dead === true;
  const unrecorded = stored?.unrecorded === true;
  // A walk that had to restart already died once. A counted death's key stays
  // after the respawn. A zero-frag death never writes. Any other key is still
  // a write the shell must not make.
  const deathRecorded = deadNow || diedBeforeWalk;
  const unexpected = keys.filter((key) => {
    if (!deathRecorded) return true;
    if (key === "frag:scores:v1") return false;
    if (key === "frag:record:v1" && !unrecorded) return false;
    if (key === "frag:contracts:v1" && !unrecorded) return false;
    return true;
  });
  if (unexpected.length > 0) errors.push(`localStorage was written: ${unexpected.join(", ")}`);
  if (deathRecorded && !unrecorded && !keys.includes("frag:scores:v1")) {
    errors.push("death did not store local scores");
  }
  if (deathRecorded && !unrecorded && !keys.includes("frag:record:v1")) {
    errors.push("death did not store the service record");
  }
  if (deathRecorded && !unrecorded && !keys.includes("frag:contracts:v1")) {
    errors.push("death did not store contracts");
  }

  await page.reload({ waitUntil: "load", timeout: 15_000 });
  await page.waitForSelector("canvas", { timeout: 5_000 });
  await expectPhase(page, errors, "title", "after reload");
  if (await page.locator("#title").evaluate((el) => el.hidden)) {
    errors.push("title hidden after reload");
  }
  if (await lockHeld()) errors.push("pointer locked on the reloaded title");

  await page.keyboard.press("Enter");
  await expectPhase(page, errors, "playing", "after enter on the title");
  try {
    await page.waitForFunction(() => document.pointerLockElement != null, undefined, { timeout: 2_000, polling: 50 });
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`enter did not lock the pointer from the title: ${message}`);
  }
}

async function measureWave4(page, errors) {
  try {
    await page.evaluate(() => window.__fragRun.killAlive());
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const snap = window.__fragRun?.snapshot;
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const fielded =
            !!snap && snap.wave >= 4 && snap.count === 4 && snap.enforcerAlive === 2 && snap.rusherAlive === 2;
          return { sim, fielded };
        }),
      (live) => live.fielded,
      "wave 4",
    );
    const report = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const snap = window.__fragRun.snapshot;
      const stats = canvas instanceof HTMLCanvasElement ? canvas.fragStats : null;
      return {
        wave: snap.wave,
        count: snap.count,
        enforcerAlive: snap.enforcerAlive,
        rusherAlive: snap.rusherAlive,
        calls: stats?.calls ?? 0,
        triangles: stats?.triangles ?? 0,
        lines: stats?.lines ?? 0,
        points: stats?.points ?? 0,
      };
    });
    console.log(
      `wave 4 scene draw calls ${report.calls}, triangles ${report.triangles}, lines ${report.lines}, points ${report.points}, drones ${report.count}, enforcers ${report.enforcerAlive}, rushers ${report.rusherAlive}`,
    );
    if (!(report.calls > 0 && report.calls <= 80)) {
      errors.push(`wave 4 draw calls ${report.calls} outside 1..80`);
    }
    if (!(report.triangles > 0 && report.triangles <= 50_000)) {
      errors.push(`wave 4 triangles ${report.triangles} outside 1..50000`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    const snap = await page.evaluate(() => window.__fragRun?.snapshot ?? null);
    errors.push(`wave 4 scene was not fielded (${JSON.stringify(snap)}): ${message}`);
  }
}

// A sim goal keeps waiting while the clock moves. It fails when sim stops for
// this long, or when the wall ceiling is hit. Neither replaces the assertion.
const SIM_STALL_MS = 15_000;
const SIM_CEILING_MS = 180_000;

function simOf(sample) {
  if (typeof sample === "number" && Number.isFinite(sample)) return sample;
  if (sample && typeof sample.sim === "number" && Number.isFinite(sample.sim)) return sample.sim;
  if (sample && typeof sample.time === "number" && Number.isFinite(sample.time)) return sample.time;
  return null;
}

async function waitForSimGoal(page, read, done, label, ceilingMs = SIM_CEILING_MS) {
  const started = Date.now();
  let lastSim = Number.NEGATIVE_INFINITY;
  let lastAdvance = started;
  let sample = null;
  for (;;) {
    sample = await read();
    if (done(sample)) return sample;
    const sim = simOf(sample);
    const now = Date.now();
    if (sim != null && sim > lastSim) {
      lastSim = sim;
      lastAdvance = now;
    } else if (now - lastAdvance >= SIM_STALL_MS) {
      throw new Error(`${label}: sim stalled at ${Number.isFinite(lastSim) ? lastSim : "missing"}`);
    }
    if (now - started >= ceilingMs) {
      const hp = sample && typeof sample === "object" && "hp" in sample ? ` hp ${sample.hp}` : "";
      throw new Error(
        `${label}: wall ceiling ${ceilingMs}ms at sim ${Number.isFinite(lastSim) ? lastSim : "missing"}${hp}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function waitUntilDead(page, label, ceilingMs = DEATH_CEILING_MS) {
  const start = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
    return {
      sim: typeof sim === "number" ? sim : Number.NaN,
      hp: document.querySelector("#hud-hp")?.textContent ?? "",
      dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
    };
  });
  console.log(`${label} wait idle hp ${start.hp} sim ${start.sim}`);
  if (start.dead) return start;
  return waitForSimGoal(
    page,
    () =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
        return {
          sim,
          hp: document.querySelector("#hud-hp")?.textContent ?? "",
          dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
        };
      }),
    (live) => live.dead,
    label,
    ceilingMs,
  );
}

async function waitForRecapArmed(page, label) {
  const started = Date.now();
  await page.waitForFunction(
    () => {
      const death = document.querySelector("#death-recap");
      return death instanceof HTMLElement && death.hidden === false;
    },
    undefined,
    { timeout: 10_000, polling: 50 },
  );
  const shown = Date.now();
  for (;;) {
    const ready = await page.evaluate(() => {
      const death = document.querySelector("#death-recap");
      const playAgain = document.querySelector("#play-again");
      return (
        death instanceof HTMLElement &&
        death.hidden === false &&
        playAgain instanceof HTMLElement &&
        playAgain.hidden !== true
      );
    });
    if (ready && Date.now() - shown >= 1000) return;
    if (Date.now() - started >= 10_000) {
      throw new Error(`${label}: step timeout 10000ms waiting for recap arm`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function readDeathScore() {
  const canvas = document.querySelector("canvas");
  const raw = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
  const note = document.querySelector("#recap-unrecorded");
  const dead = document.querySelector("#hud")?.getAttribute("data-mode") === "dead";
  const unrecorded =
    dead === true &&
    note instanceof HTMLElement &&
    note.hidden !== true &&
    (note.textContent ?? "").includes("No frags");
  return {
    sim: typeof raw === "number" ? raw : Number.NaN,
    keys: Object.keys(localStorage),
    dead: dead === true,
    unrecorded,
    stored: localStorage.getItem("frag:scores:v1"),
  };
}

function readSimState() {
  const canvas = document.querySelector("canvas");
  const raw = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
  const pause = document.querySelector("#pause");
  const death = document.querySelector("#death-recap");
  const lost = document.querySelector("#context-lost");
  const drones = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
  return {
    sim: typeof raw === "number" ? raw : Number.NaN,
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    pauseHidden: pause instanceof HTMLElement ? pause.hidden : null,
    locked: document.pointerLockElement != null,
    hud: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
    hp: document.querySelector("#hud-hp")?.textContent ?? "",
    deathHidden: death instanceof HTMLElement ? death.hidden : true,
    contextLostHidden: lost instanceof HTMLElement ? lost.hidden : true,
    dronesTime: typeof drones?.time === "number" ? drones.time : Number.NaN,
  };
}

// Phase, HUD, and boot checks keep the sim stall budget. A 3s wall clock
// expires while a software-GL frame is still the current task.
async function waitForSimState(page, done, label) {
  return waitForSimGoal(page, () => page.evaluate(readSimState), done, label);
}

async function waitSimAdvance(page, seconds, label) {
  const start = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return canvas instanceof HTMLCanvasElement && canvas.fragSim ? canvas.fragSim.sim : Number.NaN;
  });
  await waitForSimGoal(
    page,
    () =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const sim = canvas instanceof HTMLCanvasElement && canvas.fragSim ? canvas.fragSim.sim : Number.NaN;
        return { sim: typeof sim === "number" ? sim : Number.NaN };
      }),
    (live) => Number.isFinite(start) && live.sim - start >= seconds,
    label,
  );
}

function readSimClock() {
  const canvas = document.querySelector("canvas");
  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
  return {
    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
    frames: typeof sim?.frames === "number" ? sim.frames : 0,
  };
}

/** Wait until the live sim has drawn more frames. A stall is a hang guard, not a navigation deadline. */
async function waitRenderedFrames(page, count) {
  const start = await page.evaluate(readSimClock);
  return settleSimVerdict({
    hangMs: 45_000,
    read: () => page.evaluate(readSimClock),
    judge: (live) => {
      if (!Number.isFinite(live.sim) || !Number.isFinite(start.sim)) {
        return { state: "pending" };
      }
      if (live.frames >= start.frames + count) return { state: "pass" };
      if (live.sim - start.sim > 2) {
        return {
          state: "fail",
          code: "not-drawn",
          reason: `sim +${(live.sim - start.sim).toFixed(3)}s but only ${live.frames - start.frames} new frames`,
        };
      }
      return { state: "pending" };
    },
  });
}

async function captureRusherPose(page, errors, spec) {
  const label = spec.label;
  try {
    if ((await page.evaluate(() => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "")) === "paused") {
      await page.locator("#pause-resume").click();
    }
    const sample = () =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
        const probe = document.createElement("canvas");
        probe.width = canvas.width;
        probe.height = canvas.height;
        const context = probe.getContext("2d", { willReadFrequently: true });
        if (!context) return { error: "2d context missing" };
        context.drawImage(canvas, 0, 0);
        const x0 = Math.floor(canvas.width * 0.32);
        const x1 = Math.floor(canvas.width * 0.68);
        const y0 = Math.floor(canvas.height * 0.4);
        const y1 = Math.floor(canvas.height * 0.92);
        const image = context.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        const data = image.data;
        let hot = 0;
        for (let i = 0; i < data.length; i += 4) {
          const red = data[i] ?? 0;
          const green = data[i + 1] ?? 0;
          const blue = data[i + 2] ?? 0;
          if (red > 170 && blue > 120 && red > green + 12) hot += 1;
        }
        const sim = canvas.fragSim;
        return {
          hot,
          png: probe.toDataURL("image/png"),
          sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
          frames: typeof sim?.frames === "number" ? sim.frames : 0,
        };
      });
    const faced = await page.evaluate((spec) => {
      const run = window.__fragRun;
      if (!run || typeof run.faceSpawn !== "function" || typeof run[spec.pose] !== "function") {
        return { error: "rusher capture hooks missing" };
      }
      run.faceSpawn();
      if (typeof run.clearShowcase === "function") run.clearShowcase();
      if (spec.pose === "poseWindup" && typeof run.parkWindup === "function") run.parkWindup(spec.ahead);
      return { ok: true };
    }, { pose: spec.pose, ahead: spec.ahead ?? 1.45 });
    if (faced.error) {
      errors.push(faced.error);
      return;
    }
    const facedFrame = await waitRenderedFrames(page, 1);
    if (facedFrame.verdict.state !== "pass") {
      const reason = facedFrame.verdict.state === "fail" ? facedFrame.verdict.reason : "frame sample missing";
      errors.push(`${label} capture did not draw the spawn view (${reason})`);
      return;
    }
    const before = await sample();
    if (before.error) {
      errors.push(`${label} capture before pose: ${before.error}`);
      return;
    }
    const posed = await page.evaluate((spec) => {
      const run = window.__fragRun;
      if (!run || typeof run[spec.pose] !== "function") return { error: "rusher capture hooks missing" };
      if (spec.pose === "poseWindup") run.poseWindup(spec.ahead);
      else run[spec.pose]();
      return { ok: true };
    }, { pose: spec.pose, ahead: spec.ahead ?? 1.45 });
    if (posed.error) {
      errors.push(posed.error);
      return;
    }
    const posedFrame = await waitRenderedFrames(page, 1);
    if (posedFrame.verdict.state !== "pass") {
      const reason = posedFrame.verdict.state === "fail" ? posedFrame.verdict.reason : "frame sample missing";
      errors.push(`${label} capture did not draw the pose (${reason})`);
      return;
    }
    const after = await sample();
    if (after.error) {
      errors.push(`${label} capture after pose: ${after.error}`);
      return;
    }
    const captures = [];
    const tmp = `/tmp/${spec.file}`;
    if (writePng(after.png, tmp)) captures.push(tmp);
    const artifacts = "/opt/cursor/artifacts";
    if (fs.existsSync(artifacts)) {
      const saved = path.join(artifacts, spec.file);
      if (writePng(after.png, saved)) captures.push(saved);
    }
    console.log(
      `${label} capture hot ${before.hot}->${after.hot} at sim ${before.sim.toFixed(3)}->${after.sim.toFixed(3)} frames ${before.frames}->${after.frames}, files ${captures.join(", ") || "unsaved"}`,
    );
    if (!(after.hot > before.hot + 8)) {
      errors.push(`${label} was not visible (hot ${before.hot}->${after.hot})`);
    }
    if (captures.length === 0) errors.push(`${label} capture was not written`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label} capture failed: ${message}`);
  }
}

async function captureRusherLunge(page, errors) {
  await captureRusherPose(page, errors, {
    pose: "poseLunge",
    file: "rusher-lunge.png",
    label: "rusher lunge",
  });
}

async function captureRusherWindup(page, errors) {
  await captureRusherPose(page, errors, {
    pose: "poseWindup",
    ahead: 1.45,
    file: "rusher-windup-close.png",
    label: "rusher windup close",
  });
  await captureRusherPose(page, errors, {
    pose: "poseWindup",
    ahead: 7,
    file: "rusher-windup-mid.png",
    label: "rusher windup mid",
  });
}

function skipCanisterCapture(reason) {
  console.log(`canister blast capture skipped: ${reason}`);
}

async function captureCanisterBlast(page, errors) {
  try {
    // A prior screenshot parks requestAnimationFrame. While it is parked the
    // sim clock cannot move, and a background page's frame loop can stay parked.
    await releaseAnimationFrames(page);
    await page.bringToFront();
    if ((await page.evaluate(() => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "")) === "paused") {
      await page.locator("#pause-resume").click();
    }
    const posed = await page.evaluate(() => {
      const run = window.__fragRun;
      if (!run || typeof run.poseCanister !== "function" || typeof run.blastCanister !== "function") {
        return { error: "canister capture hooks missing" };
      }
      run.poseCanister();
      const units = run.snapshot?.enforcerUnits ?? [];
      const foe = units.find((unit) => unit.alive);
      return foe ? { ok: true, foe } : { error: "canister capture placed no enemy" };
    });
    if (posed.error) {
      errors.push(posed.error);
      return;
    }
    const faced = await waitRenderedFrames(page, 1);
    if (faced.verdict.state !== "pass") {
      const reason = faced.verdict.state === "fail" ? faced.verdict.reason : "frame sample missing";
      skipCanisterCapture(`did not draw the stand (${reason})`);
      return;
    }
    const blasted = await page.evaluate(() => {
      const run = window.__fragRun;
      if (!run || typeof run.blastCanister !== "function") return { error: "canister capture hooks missing" };
      run.blastCanister();
      return { ok: true };
    });
    if (blasted.error) {
      skipCanisterCapture(blasted.error);
      return;
    }
    // Shock age is sim time. The hang guard only trips when that clock stops,
    // so a dead frame loop cannot sit inside requestAnimationFrame forever.
    const blastStart = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
      return typeof sim === "number" ? sim : Number.NaN;
    });
    const mid = await settleSimVerdict({
      read: () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const age = window.__fragRun?.shockAge?.() ?? -1;
          return { sim: typeof sim === "number" ? sim : Number.NaN, age };
        }),
      judge: (live) => {
        if (live.age >= 0.08 && live.age < 0.35) return { state: "pass" };
        if (live.age >= 0.35) return { state: "fail", code: "missed", reason: `shock age ${live.age}` };
        // Age stays below the window when the blast never starts. Sim keeps
        // moving, so the stall guard never trips and the wait would run until
        // the case ceiling.
        if (Number.isFinite(blastStart) && Number.isFinite(live.sim) && live.sim - blastStart > 1 && live.age < 0.08) {
          return { state: "fail", code: "missed", reason: `shock age ${live.age} after sim +${(live.sim - blastStart).toFixed(3)}s` };
        }
        return { state: "pending" };
      },
    });
    if (mid.verdict.state !== "pass") {
      const reason = mid.verdict.state === "fail" ? mid.verdict.reason : "frame sample missing";
      skipCanisterCapture(reason);
      return;
    }
    const shot = await page.evaluate(() => {
      const run = window.__fragRun;
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
      const probe = document.createElement("canvas");
      probe.width = canvas.width;
      probe.height = canvas.height;
      const context = probe.getContext("2d", { willReadFrequently: true });
      if (!context) return { error: "2d context missing" };
      context.drawImage(canvas, 0, 0);
      const units = run?.snapshot?.enforcerUnits ?? [];
      const foe = units.find((unit) => unit.alive) ?? null;
      const age = run?.shockAge?.() ?? -1;
      return { age, foe, png: probe.toDataURL("image/png") };
    });
    if (!shot || shot.error) {
      skipCanisterCapture(`${shot?.error ?? "missing frame"} age ${shot?.age ?? "none"}`);
      return;
    }
    if (!shot.foe) errors.push("canister blast capture lost the enemy before mid blast");
    const captures = [];
    const tmp = "/tmp/canister-blast-ring.png";
    if (shot.png && writePng(shot.png, tmp)) captures.push(tmp);
    const artifacts = "/opt/cursor/artifacts";
    if (shot.png && fs.existsSync(artifacts)) {
      const saved = path.join(artifacts, "canister-blast-ring.png");
      if (writePng(shot.png, saved)) captures.push(saved);
    }
    console.log(
      `canister blast capture age ${Number(shot.age).toFixed(3)} foe ${JSON.stringify(shot.foe)} files ${captures.join(", ") || "unsaved"}`,
    );
    if (captures.length === 0) skipCanisterCapture("file was not written");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    skipCanisterCapture(message);
  }
}

const devPort = Number(process.env.FRAG_DEV_PORT ?? 5174);
const devOrigin = `http://${host}:${devPort}`;
let devLog = "";
let devServer = null;

function startDevServer() {
  devLog = "";
  devServer = spawn(
    process.execPath,
    [
      path.join(root, "node_modules/vite/bin/vite.js"),
      "--host",
      host,
      "--port",
      String(devPort),
      "--strictPort",
    ],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  devServer.stdout.on("data", (chunk) => {
    devLog += chunk;
  });
  devServer.stderr.on("data", (chunk) => {
    devLog += chunk;
  });
}

function stopDevServer() {
  if (devServer && devServer.exitCode == null && !devServer.killed) devServer.kill("SIGTERM");
}

async function devServerExited() {
  if (!devServer || devServer.exitCode != null || devServer.signalCode != null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      devServer.kill("SIGKILL");
      resolve();
    }, 3000);
    devServer.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function runDevSmoke(browser, errors) {
  // 960x540 keeps the 16:9 camera. Pose captures compare a before/after delta.
  const context = await browser.newContext({
    viewport: { width: 960, height: 540 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  if (process.env.FRAG_SLOW_FRAMES === "1") await installSlowFrames(page);
  // The lunge capture reads this same page. The flag has to be set before the
  // context exists. The production checkpoint page does not set it.
  await page.addInitScript(() => {
    window.__fragKeepDrawingBuffer = true;
  });
  try {
    noteConsole(page, errors, "dev");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${devOrigin}/`) || url === devOrigin || url.startsWith("data:")) return;
      errors.push(`dev unexpected network request: ${url}`);
    });
    await waitForPort(20_000, devPort, devOrigin);
    await page.goto(`${devOrigin}/`, { waitUntil: "load", timeout: 30_000 });
    try {
      // The first dev request compiles three.js. A cold runner needs longer than the static preview.
      await page.waitForSelector("canvas", { timeout: 45_000 });
    } catch (error) {
      const snap = await page
        .evaluate(() => ({
          ready: document.readyState,
          text: (document.body?.innerText ?? "").slice(0, 300),
        }))
        .catch(() => ({ ready: "unavailable", text: "" }));
      errors.push(`dev canvas missing (${JSON.stringify(snap)})`);
      throw error;
    }
    const storedOnLoad = await page.evaluate(() => Object.keys(localStorage));
    if (storedOnLoad.length > 0) {
      errors.push(`dev localStorage was not empty on load: ${storedOnLoad.join(", ")}`);
    }
    const hook = await page.evaluate(() => typeof window.__fragDamage === "function" && !!window.__fragRun);
    if (!hook) errors.push("dev damage hook is missing");

    await playFromTitle(page);
    try {
      await waitForSimState(page, (live) => live.hud === "play", "dev hud");
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`dev hud did not enter play: ${message}`);
      return;
    }

    const raced = await page.evaluate(() => {
      const beforeStore = Object.keys(localStorage);
      window.__fragDamage(500);
      const death = document.querySelector("#death-recap");
      const before = death?.textContent ?? "";
      const shown = death instanceof HTMLElement && death.hidden === false;
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true, cancelable: true }));
      document.exitPointerLock();
      document.dispatchEvent(new Event("pointerlockchange"));
      window.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      const pause = document.querySelector("#pause");
      return {
        shown,
        hp: document.querySelector("#hud-hp")?.textContent ?? "",
        phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
        text: document.querySelector("#death-recap")?.textContent ?? "",
        before,
        count: document.querySelectorAll("#death-recap").length,
        warningHidden: document.querySelector("#title")?.hidden ?? false,
        pauseHidden: pause instanceof HTMLElement ? pause.hidden : null,
        deathHidden: death instanceof HTMLElement ? death.hidden : null,
        beforeStore,
        stored: Object.keys(localStorage),
        note: document.querySelector("#recap-unrecorded")?.textContent ?? "",
        noteHidden: document.querySelector("#recap-unrecorded") instanceof HTMLElement
          ? document.querySelector("#recap-unrecorded").hidden
          : true,
        badges: [...document.querySelectorAll("#death-recap .recap-badge")].map((badge) =>
          badge instanceof HTMLElement ? badge.hidden : true,
        ),
        copy: (document.querySelector("#copy-score")?.textContent ?? "").trim(),
        saveHidden: document.querySelector("#save-card") instanceof HTMLElement
          ? document.querySelector("#save-card").hidden
          : null,
      };
    });
    if (raced.beforeStore.length > 0) {
      errors.push(`localStorage written before the first death: ${raced.beforeStore.join(", ")}`);
    }
    if (raced.stored.length !== 0) {
      errors.push(`0-frag death stored scores: ${raced.stored.join(", ")}`);
    }
    if (raced.noteHidden || raced.note !== "No frags — no best recorded") {
      errors.push(`0-frag recap note is ${JSON.stringify({ note: raced.note, hidden: raced.noteHidden })}`);
    }
    if (raced.badges.length !== 3 || raced.badges.some((hidden) => hidden !== true)) {
      errors.push(`0-frag death showed NEW BEST ${JSON.stringify(raced.badges)}`);
    }
    if (raced.copy !== "Copy link") errors.push(`0-frag copy button is ${JSON.stringify(raced.copy)}`);
    if (raced.saveHidden !== true) errors.push(`0-frag Save card hidden ${JSON.stringify(raced.saveHidden)}`);
    if (!raced.shown) errors.push("death recap was hidden before the lock loss");
    if (raced.hp !== "0") errors.push(`death lock loss restarted (hp ${raced.hp})`);
    if (raced.phase !== "playing" || raced.pauseHidden !== true) {
      errors.push(`death lock loss opened pause (${raced.phase}, pause hidden ${raced.pauseHidden})`);
    }
    if (raced.deathHidden !== false) errors.push("death recap hidden after the lock loss");
    if (raced.count !== 1) errors.push(`death recap elements ${raced.count}`);
    if (raced.text !== raced.before) errors.push("death lock loss rewrote the recap");
    if (!raced.warningHidden) errors.push("warning returned on the death recap");
    if (raced.phase === "paused") await page.locator("#pause-resume").click();
    const resumedDead = await page.evaluate(() => {
      const death = document.querySelector("#death-recap");
      return {
        hp: document.querySelector("#hud-hp")?.textContent ?? "",
        mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
        hidden: death instanceof HTMLElement ? death.hidden : true,
        count: document.querySelectorAll("#death-recap").length,
        warningHidden: document.querySelector("#title")?.hidden ?? false,
      };
    });
    if (resumedDead.hp !== "0" || resumedDead.mode !== "dead" || resumedDead.hidden || resumedDead.count !== 1) {
      errors.push(`resume after a paused death did not keep one recap (${JSON.stringify(resumedDead)})`);
    }
    if (!resumedDead.warningHidden) errors.push("warning returned when resuming a paused death");
    await new Promise((resolve) => setTimeout(resolve, 1100));
    // Snapshot on the recap's own click, after restart resets look and before
    // the browser can deliver the pointer-lock warp. A later read is already
    // the warp (yaw 76.8, pitch 43.2) and no longer proves the reset.
    await page.evaluate(() => {
      // Restart listens on window during capture and then stops the event, so
      // a listener on the recap never runs. A later capture listener on the
      // same window still runs, after look.reset and before the lock warp.
      window.addEventListener(
        "click",
        () => {
          const canvas = document.querySelector("canvas");
          const view = canvas instanceof HTMLCanvasElement ? canvas.fragView : null;
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
          window.__fragSpawnPose = {
            sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
            yaw: typeof view?.yaw === "number" ? view.yaw : Number.NaN,
            pitch: typeof view?.pitch === "number" ? view.pitch : Number.NaN,
          };
        },
        { capture: true, once: true },
      );
    });
    await page.locator("#death-recap").click({ force: true });
    const afterRace = await page.evaluate(() => ({
      hp: document.querySelector("#hud-hp")?.textContent ?? "",
      armor: document.querySelector("#hud-armor")?.textContent ?? "",
      warningHidden: document.querySelector("#title")?.hidden ?? false,
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    }));
    if (afterRace.hp !== "100") errors.push(`restart after a paused death hp is ${afterRace.hp}`);
    if (afterRace.armor !== "0") errors.push(`restart after a paused death armor is ${afterRace.armor}`);
    if (!afterRace.warningHidden || afterRace.phase === "title") {
      errors.push(`warning returned after restart from a paused death (${afterRace.phase})`);
    }
    if (afterRace.phase === "paused") await page.locator("#pause-resume").click();
    try {
      await page.waitForFunction(() => document.pointerLockElement != null, undefined, {
        timeout: 4_000,
        polling: 50,
      });
    } catch {
      await page.locator("canvas").click({ force: true });
    }

    const pitched = await page.evaluate(() => window.__fragSpawnPose ?? null);
    if (
      !pitched ||
      !(Math.abs(pitched.yaw) < 1) ||
      !(Math.abs(pitched.pitch) < 1)
    ) {
      errors.push(`restart spawn facing is yaw ${pitched?.yaw} pitch ${pitched?.pitch}`);
    }
    await nudgeLookOffSpawn(page);
    // The look is sampled on a later sim frame. A software-GL frame can block
    // for longer than 3 s of wall time, so the old deadline expired while the
    // move was still queued.
    let lookStartSim = Number.NaN;
    const turned = await settleSimVerdict({
      read: () => page.evaluate(readLook),
      judge: (live) => {
        if (!Number.isFinite(lookStartSim)) lookStartSim = live.sim;
        return judgeLookLeftSpawn({ sim: lookStartSim }, live);
      },
    });
    const looked = turned.sample;
    console.log(`restart facing before death: spawn ${JSON.stringify(pitched)} looked ${JSON.stringify(looked)}`);
    if (turned.verdict.state !== "pass") {
      const reason = turned.verdict.state === "fail" ? turned.verdict.reason : "look sample missing";
      errors.push(`mouse did not leave spawn facing before restart (${reason})`);
    }

    const granted = await page.evaluate(() => {
      const player = window.__fragPlayer;
      if (!player || typeof player.set !== "function") return { error: "player debug missing" };
      player.set({ armor: 25 });
      const stat = document.querySelector("#hud-armor-stat");
      const value = document.querySelector("#hud-armor");
      const style = stat instanceof HTMLElement ? getComputedStyle(stat) : null;
      return {
        text: value?.textContent ?? "",
        visibility: style?.visibility ?? "",
      };
    });
    if (granted.error) errors.push(granted.error);
    else if (granted.text !== "25" || granted.visibility !== "visible") {
      errors.push(`dev armor grant readout is ${granted.text} (${granted.visibility})`);
    }

    const grantedFrag = await page.evaluate(() => {
      const run = window.__fragRun;
      if (!run || typeof run.grantFrags !== "function") return 0;
      return run.grantFrags(1);
    });
    if (grantedFrag !== 1) errors.push(`dev frag grant returned ${grantedFrag}`);
    await page.evaluate(() => window.__fragDamage(500));
    try {
      await waitForSimGoal(
        page,
        () =>
          page.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            return { sim, dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead" };
          }),
        (live) => live.dead,
        "dev fatal damage",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`dev fatal damage did not show the recap: ${message}`);
      return;
    }
    const recap = await page.evaluate(() => {
      const death = document.querySelector("#death-recap");
      const bar = document.querySelector("#hud-bar");
      const warning = document.querySelector("#title");
      const text = (death?.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      return {
        hidden: death instanceof HTMLElement ? death.hidden : true,
        text,
        bar: bar instanceof HTMLElement ? getComputedStyle(bar).visibility : "missing",
        warningHidden: warning instanceof HTMLElement ? warning.hidden : false,
        phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      };
    });
    if (recap.hidden) errors.push("dev death recap stayed hidden");
    if (!/reached wave\s+[1-9]\d*/.test(recap.text)) errors.push(`dev recap missing reached wave: ${recap.text}`);
    if (/waves\s+0\b/.test(recap.text)) errors.push(`dev recap still says waves 0: ${recap.text}`);
    if (!/\d+\s+frag/.test(recap.text)) errors.push(`dev recap missing frags: ${recap.text}`);
    if (!/\d{2}:\d{2}/.test(recap.text)) errors.push(`dev recap missing time: ${recap.text}`);
    if (!recap.text.includes("click to restart")) errors.push(`dev recap missing restart hint: ${recap.text}`);
    if (recap.bar !== "hidden") errors.push(`dev combat hud stayed visible (${recap.bar})`);
    if (!recap.warningHidden || recap.phase === "title") {
      errors.push(`dev warning returned on death (${recap.phase})`);
    }
    const recorded = await page.evaluate(() => {
      const badges = [...document.querySelectorAll("#death-recap .recap-badge")];
      return {
        shown: badges
          .filter((badge) => badge instanceof HTMLElement && badge.hidden === false)
          .map((badge) => badge.textContent),
        stored: localStorage.getItem("frag:scores:v1"),
        copy: (document.querySelector("#copy-score")?.textContent ?? "").trim(),
        save: (document.querySelector("#save-card")?.textContent ?? "").trim(),
        saveHidden: document.querySelector("#save-card") instanceof HTMLElement
          ? document.querySelector("#save-card").hidden
          : true,
        frags: window.__fragRun?.snapshot?.frags ?? null,
        noteHidden: document.querySelector("#recap-unrecorded") instanceof HTMLElement
          ? document.querySelector("#recap-unrecorded").hidden
          : false,
      };
    });
    if (recorded.frags !== 1) errors.push(`1-frag death counted ${recorded.frags}`);
    if (recorded.shown.length !== 3 || recorded.shown.some((text) => text !== "NEW BEST")) {
      errors.push(`1-frag death badges ${JSON.stringify(recorded.shown)}`);
    }
    if (recorded.noteHidden !== true) errors.push("1-frag death showed the zero-frag note");
    if (!recorded.stored) errors.push("1-frag death did not store scores");
    else {
      const saved = JSON.parse(recorded.stored);
      if (saved.frags !== 1) errors.push(`1-frag best stored ${recorded.stored}`);
    }
    if (recorded.copy !== "Copy score") errors.push(`1-frag copy button is ${JSON.stringify(recorded.copy)}`);
    if (recorded.saveHidden !== false || recorded.save !== "Save card") {
      errors.push(`1-frag Save card is ${JSON.stringify({ hidden: recorded.saveHidden, label: recorded.save })}`);
    }

    const held = await page.evaluate(() => {
      window.__fragPlayer.set({ armor: 40 });
      return document.querySelector("#hud-armor")?.textContent ?? "";
    });
    if (held !== "40") errors.push(`dev armor readout did not track a grant (${held})`);

    await page.keyboard.press("Enter");
    const earlyRestart = await page.evaluate(() => document.querySelector("#hud-hp")?.textContent ?? "");
    if (earlyRestart !== "0") errors.push(`enter during the recap lockout restarted (hp ${earlyRestart})`);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await armCopyCapture(page);
    await page.locator("#copy-score").click({ force: true });
    try {
      await page.waitForFunction(
        () => {
          const label = (document.querySelector("#copy-score")?.textContent ?? "").trim().toLowerCase();
          const line = document.querySelector("#copy-score-line");
          const shown =
            line instanceof HTMLInputElement &&
            line.hidden === false &&
            (line.value.startsWith("FRAG") || line.value.startsWith("https://frag.n6s.ai/"));
          return label === "copied" || shown;
        },
        undefined,
        { timeout: 2_000, polling: 50 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`copy score did not settle: ${message}`);
    }
    const copied = await page.evaluate(async () => {
      const line = document.querySelector("#copy-score-line");
      const field = line instanceof HTMLInputElement && line.hidden === false ? line.value : "";
      const captured = typeof window.__fragCopied === "string" ? window.__fragCopied : "";
      let text = captured || field;
      if (!text && navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        try {
          text = await navigator.clipboard.readText();
        } catch {
          text = "";
        }
      }
      return {
        hp: document.querySelector("#hud-hp")?.textContent ?? "",
        label: (document.querySelector("#copy-score")?.textContent ?? "").trim(),
        lineHidden: line instanceof HTMLElement ? line.hidden : true,
        lineValue: line instanceof HTMLInputElement ? line.value : "",
        text,
      };
    });
    if (copied.hp !== "0") errors.push(`copy score restarted (hp ${copied.hp})`);
    const confirmed =
      copied.label.toLowerCase() === "copied" ||
      (!copied.lineHidden &&
        (copied.lineValue.startsWith("FRAG") || copied.lineValue.startsWith("https://frag.n6s.ai/")));
    if (!confirmed) errors.push(`copy score did not confirm (${JSON.stringify(copied)})`);
    try {
      const downloadWait = page.waitForEvent("download", { timeout: 15_000 });
      const clickWait = page.locator("#save-card").click({ force: true });
      downloadWait.catch(() => {});
      clickWait.catch(() => {});
      const [download] = await Promise.all([downloadWait, clickWait]);
      const name = download.suggestedFilename();
      if (!/^frag-run-.+\.png$/.test(name) || name !== "frag-run-atrium-w1-1f.png") {
        errors.push(`Save card filename is ${JSON.stringify(name)}`);
      }
      const file = await download.path();
      const bytes = file ? fs.readFileSync(file) : Buffer.alloc(0);
      const png = bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      if (!png) errors.push(`Save card download is not a PNG (${bytes.length} bytes)`);
      else {
        const width = bytes.readUInt32BE(16);
        const height = bytes.readUInt32BE(20);
        if (width !== 1200 || height !== 630) errors.push(`Save card PNG is ${width}x${height}`);
      }
      try {
        await page.waitForFunction(
          () => (document.querySelector("#save-card")?.textContent ?? "").trim() === "Saved",
          undefined,
          { timeout: 10_000, polling: 50 },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
        const savedLabel = await page.evaluate(() => (document.querySelector("#save-card")?.textContent ?? "").trim());
        errors.push(`Save card label is ${JSON.stringify(savedLabel)}: ${message}`);
      }
      const stillDead = await page.evaluate(() => document.querySelector("#hud-hp")?.textContent ?? "");
      if (stillDead !== "0") errors.push(`Save card restarted (hp ${stillDead})`);
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`Save card did not download: ${message}`);
    }
    await page.setViewportSize({ width: 960, height: 600 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "recap 960x600");
    await page.setViewportSize({ width: 640, height: 360 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "recap 640x360");
    await page.setViewportSize({ width: 960, height: 540 });
    await settleFrames(page);
    const challengeUrl = "https://frag.n6s.ai/?level=atrium&seed=0&beat=1&wave=1";
    const [copiedUrl, copiedLine] = copied.text.split("\n");
    if (copiedUrl !== challengeUrl || !/^FRAG — Wave 1 \| 1 frag \| \d{2}:\d{2}$/.test(copiedLine ?? "")) {
      errors.push(`1-frag copy is ${JSON.stringify(copied.text)}`);
    }
    await assertNoGa(page, errors, "dev run copy");
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    await page.keyboard.press("Enter");
    const restarted = await page.evaluate(() => {
      const warning = document.querySelector("#title");
      const canvas = document.querySelector("canvas");
      const run = window.__fragRun?.snapshot;
      return {
        hp: document.querySelector("#hud-hp")?.textContent ?? "",
        ammo: document.querySelector("#hud-ammo")?.textContent ?? "",
        armor: document.querySelector("#hud-armor")?.textContent ?? "",
        warningHidden: warning instanceof HTMLElement ? warning.hidden : false,
        phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
        wave: run?.wave,
        count: run?.count,
        enforcerAlive: run?.enforcerAlive,
        frags: run?.frags,
        wavesCleared: run?.wavesCleared,
        phaseRun: run?.phase,
        stored: Object.keys(localStorage),
        yaw: canvas instanceof HTMLCanvasElement ? canvas.fragView?.yaw : null,
        pitch: canvas instanceof HTMLCanvasElement ? canvas.fragView?.pitch : null,
        vx: canvas instanceof HTMLCanvasElement ? canvas.fragPose?.vx : null,
        vz: canvas instanceof HTMLCanvasElement ? canvas.fragPose?.vz : null,
      };
    });
    if (restarted.hp !== "100") errors.push(`dev restart hp is ${restarted.hp}`);
    if (restarted.ammo !== "40+40") errors.push(`dev restart ammo is ${restarted.ammo}`);
    if (restarted.armor !== "0") errors.push(`dev restart armor is ${restarted.armor}`);
    if (!restarted.warningHidden || restarted.phase === "title") {
      errors.push(`dev warning returned on restart (${restarted.phase})`);
    }
    if (
      restarted.wave !== 1 ||
      restarted.count !== 2 ||
      restarted.enforcerAlive !== 0 ||
      restarted.phaseRun !== "fighting"
    ) {
      errors.push(
        `dev restart wave is ${restarted.wave} count ${restarted.count} enforcers ${restarted.enforcerAlive} phase ${restarted.phaseRun}`,
      );
    }
    if (restarted.frags !== 0 || restarted.wavesCleared !== 0) {
      errors.push(`dev restart counters frags ${restarted.frags} waves ${restarted.wavesCleared}`);
    }
    const storedKeys = restarted.stored.slice().sort();
    if (storedKeys.join(",") !== "frag:contracts:v1,frag:record:v1,frag:scores:v1") {
      errors.push(`dev local scores missing: ${restarted.stored.join(", ")}`);
    }
    if (!(Math.abs(restarted.yaw ?? 99) < 1) || !(Math.abs(restarted.pitch ?? 99) < 1)) {
      errors.push(`restart kept the old facing yaw ${restarted.yaw} pitch ${restarted.pitch}`);
    }
    if (restarted.vx !== 0 || restarted.vz !== 0) {
      errors.push(`restart kept velocity ${restarted.vx}, ${restarted.vz}`);
    }

    if (restarted.phase === "paused") await page.locator("#pause-resume").click();
    try {
      await page.waitForFunction(() => document.pointerLockElement != null, undefined, {
        timeout: 4_000,
        polling: 50,
      });
    } catch {
      await page.locator("canvas").click({ force: true });
    }

    let report = null;
    const waveWall = Date.now();
    let waveStartSim = Number.NaN;
    try {
      const fielded = await settleSimVerdict({
        read: () => page.evaluate(readWave3),
        judge: (live) => {
          if (!Number.isFinite(waveStartSim)) waveStartSim = live.sim;
          return judgeWave3Bolts({ sim: waveStartSim }, live);
        },
      });
      if (fielded.verdict.state !== "pass" || !fielded.sample) {
        const snap = await page.evaluate(() => window.__fragRun?.snapshot ?? null);
        const reason = fielded.verdict.state === "fail" ? fielded.verdict.reason : "wave sample missing";
        errors.push(`dev wave 3 did not field 4 drones and 2 enforcers (${JSON.stringify(snap)}): ${reason}`);
      } else {
        report = fielded.sample;
        console.log(
          `wave 3 bolts in ${Date.now() - waveWall}ms wall (${(report.sim - waveStartSim).toFixed(3)}s sim)`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      const snap = await page.evaluate(() => window.__fragRun?.snapshot ?? null);
      errors.push(`dev wave 3 did not field 4 drones and 2 enforcers (${JSON.stringify(snap)}): ${message}`);
    }
    if (report) {
      console.log(
        `renderer.info at wave ${report.wave} with ${report.count} drones and ${report.enforcerAlive} enforcers firing: calls ${report.calls}, triangles ${report.triangles}, lines ${report.lines}, points ${report.points}, geometries ${report.geometries}, textures ${report.textures}, live bolts ${report.bolts}`,
      );
      if (!(report.calls > 0 && report.calls <= 80)) {
        errors.push(`wave 3 draw calls ${report.calls} outside 1..80`);
      }
      if (!(report.triangles > 0 && report.triangles <= 50_000)) {
        errors.push(`wave 3 triangles ${report.triangles} outside 1..50000`);
      }
      if (report.enforcerAlive !== 2 || report.count !== 4) {
        errors.push(`wave 3 roster drones ${report.count} enforcers ${report.enforcerAlive}`);
      }
      await measureWave4(page, errors);
    }
    await captureRusherLunge(page, errors);
    await captureRusherWindup(page, errors);
    await captureCanisterBlast(page, errors);
    await assertBestsOnReload(page, errors);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`dev smoke failed: ${message}`);
    if (devLog.trim()) errors.push(devLog.trim().slice(-500));
  } finally {
    await releaseAnimationFrames(page).catch(() => {});
    await context.close().catch(() => {});
  }
}

function installFireProbe(page) {
  return page.addInitScript(() => {
    const names = [];
    const details = [];
    const orig = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (type === "mousedown" || type === "mouseup") {
        const id = this === window ? "window" : this === document ? "document" : this.id || this.tagName || "node";
        const role = typeof listener.fragRole === "string" ? listener.fragRole : "";
        const label = role || listener.name || "anon";
        const src = typeof listener === "function" ? Function.prototype.toString.call(listener).replace(/\s+/g, " ").slice(0, 160) : "";
        names.push(`${id}:${type}:${label}`);
        details.push({ id, type, label, role, src });
      }
      return orig.call(this, type, listener, options);
    };
    window.__fireListenerNames = names;
    window.__fireListenerDetails = details;
    // Every waiting callback runs when the 200 ms gate opens. Letting only the
    // first one through starves the page's other animation-frame waits.
    const native = window.requestAnimationFrame.bind(window);
    let last = 0;
    let scheduled = false;
    const queue = [];
    function pump(time) {
      scheduled = false;
      if (last !== 0 && time - last < 200) {
        scheduled = true;
        native(pump);
        return;
      }
      // Same rule as releaseHeldFire. Checked before this frame's callbacks so
      // the trigger is up before the sim can spend the refilled magazine.
      if (window.__fragReleaseFullMag) {
        const canvas = document.querySelector("canvas");
        const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
        if (sim && sim.shots >= 40 && (sim.reloading === true || sim.mag === 0 || sim.mag === 40)) {
          window.__fragReleaseFullMag = false;
          window.__fragReleasedHold = true;
          window.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0, bubbles: true }));
        }
      }
      last = time;
      const batch = queue.splice(0, queue.length);
      for (let i = 0; i < batch.length; i += 1) batch[i](time);
    }
    window.requestAnimationFrame = (callback) => {
      queue.push(callback);
      if (!scheduled) {
        scheduled = true;
        native(pump);
      }
      return 0;
    };
  });
}

async function readFire(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
    const names = window.__fireListenerNames ?? [];
    return {
      ammo: document.querySelector("#hud-ammo")?.textContent ?? "",
      sim: sim?.sim ?? null,
      shots: sim?.shots ?? null,
      firstShot: sim?.firstShot ?? null,
      lastShot: sim?.lastShot ?? null,
      frames: sim?.frames ?? null,
      wall: performance.now(),
      mouseDown: names.filter((name) => name.startsWith("window:mousedown:")).length,
      mouseDownNames: names.filter((name) => name.startsWith("window:mousedown:")),
      mouseDownDetails: (window.__fireListenerDetails ?? []).filter((row) => row.id === "window" && row.type === "mousedown"),
    };
  });
}

function installSlowFrames(page) {
  return page.addInitScript(() => {
    const native = window.requestAnimationFrame.bind(window);
    let last = 0;
    let scheduled = false;
    const queue = [];
    function pump(time) {
      scheduled = false;
      if (last !== 0 && time - last < 200) {
        scheduled = true;
        native(pump);
        return;
      }
      last = time;
      const batch = queue.splice(0, queue.length);
      for (let i = 0; i < batch.length; i += 1) batch[i](time);
    }
    window.requestAnimationFrame = (callback) => {
      queue.push(callback);
      if (!scheduled) {
        scheduled = true;
        native(pump);
      }
      return 0;
    };
  });
}

async function readFight(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const drones = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
    return {
      hp: document.querySelector("#hud-hp")?.textContent ?? "",
      time: drones?.time ?? null,
      fired: drones?.fired ?? null,
      hits: drones?.hits ?? null,
      damageEvents: drones?.damageEvents ?? null,
      firstBolt: drones?.firstBolt ?? null,
      live: drones?.bolts ?? null,
      enforcerShots: drones?.enforcerShots ?? null,
      enforcerHits: drones?.enforcerHits ?? null,
      enforcerFirstShot: drones?.enforcerFirstShot ?? null,
      enforcerUnits: drones?.enforcerUnits ?? null,
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    };
  });
}

async function readPauseProbe(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const drones = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
    const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
    const pause = document.querySelector("#pause");
    const title = document.querySelector("#pause-title");
    const copy = document.querySelector("#pause .copy");
    const panel = document.querySelector("#pause .panel");
    const px = (el) => (el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : null);
    const style = (el) => (el instanceof HTMLElement ? getComputedStyle(el) : null);
    const labels = [...document.querySelectorAll("#pause-settings .setting-label, #pause-settings .setting-value")].map(
      (el) => {
        const computed = getComputedStyle(el);
        return {
          text: (el.textContent ?? "").trim(),
          px: Number.parseFloat(computed.fontSize),
          color: computed.color,
        };
      },
    );
    return {
      hp: document.querySelector("#hud-hp")?.textContent ?? "",
      time: drones?.time ?? null,
      sim: sim?.sim ?? null,
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      hidden: pause instanceof HTMLElement ? pause.hidden : null,
      display: pause instanceof HTMLElement ? getComputedStyle(pause).display : "",
      text: pause instanceof HTMLElement ? (pause.textContent ?? "") : "",
      titlePx: px(title),
      copyPx: px(copy),
      titleColor: style(title)?.color ?? "",
      copyColor: style(copy)?.color ?? "",
      panel: style(panel)?.backgroundColor ?? "",
      labels,
      locked: document.pointerLockElement != null,
    };
  });
}

function assertPauseReadable(probe, errors, label) {
  if (probe.hidden !== false || probe.display === "none") {
    errors.push(`${label}: pause overlay is hidden (${probe.hidden}, ${probe.display})`);
  }
  const text = probe.text.replace(/\s+/g, " ");
  if (!text.includes("Paused") || !text.includes("Press Enter or Resume")) {
    errors.push(`${label}: pause copy is ${JSON.stringify(probe.text)}`);
  }
  if (!Array.isArray(probe.labels) || probe.labels.length < 6) {
    errors.push(`${label}: pause settings labels missing`);
  } else {
    for (const row of probe.labels) {
      if (!(row.px >= 12)) errors.push(`${label}: ${row.text} is ${row.px}px`);
      const ratio = contrastRatio(row.color, probe.panel);
      if (!(ratio >= 4.5)) {
        errors.push(`${label}: ${row.text} contrast ${ratio} (${row.color} on ${probe.panel})`);
      }
    }
  }
  if (!(probe.titlePx >= 16)) errors.push(`${label}: pause title is ${probe.titlePx}px`);
  if (!(probe.copyPx >= 16)) errors.push(`${label}: pause body is ${probe.copyPx}px`);
  const titleContrast = contrastRatio(probe.titleColor, probe.panel);
  const copyContrast = contrastRatio(probe.copyColor, probe.panel);
  if (!(titleContrast >= 4.5)) {
    errors.push(`${label}: pause title contrast ${titleContrast} (${probe.titleColor} on ${probe.panel})`);
  }
  if (!(copyContrast >= 4.5)) {
    errors.push(`${label}: pause body contrast ${copyContrast} (${probe.copyColor} on ${probe.panel})`);
  }
}

async function assertSimHeld(page, errors, label) {
  const before = await readPauseProbe(page);
  await new Promise((resolve) => setTimeout(resolve, 600));
  const after = await readPauseProbe(page);
  if (before.time == null || after.time == null || before.sim == null || after.sim == null) {
    errors.push(`${label}: sim probe missing (${JSON.stringify(before)})`);
    return before;
  }
  if (after.time !== before.time || after.sim !== before.sim || after.hp !== before.hp) {
    errors.push(
      `${label}: sim advanced while paused (hp ${before.hp}->${after.hp}, drones ${before.time}->${after.time}, sim ${before.sim}->${after.sim})`,
    );
  }
  return after;
}

async function assertSimAdvances(page, errors, label) {
  const before = await readPauseProbe(page);
  try {
    await waitForSimState(
      page,
      (live) => live.dronesTime > before.time && live.sim > before.sim,
      label,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    const after = await readPauseProbe(page);
    errors.push(`${label}: sim did not advance (${JSON.stringify(before)} -> ${JSON.stringify(after)}): ${message}`);
  }
}

async function captureSpeedHud(page, filename) {
  const target = path.join("/opt/cursor/artifacts", filename);
  fs.mkdirSync("/opt/cursor/artifacts", { recursive: true });
  try {
    fs.writeFileSync(target, await captureStill(page));
    console.log(`speed capture ${target}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`speed capture ${filename} skipped: ${message}`);
  }
}

async function releaseMoveKeys(page) {
  await page.evaluate(() => {
    for (const code of ["KeyW", "KeyA", "KeyD"]) {
      window.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true, cancelable: true }));
    }
  });
}

async function assertJumpPadSpeed(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "jump pad speed");
  try {
    await page.addInitScript(() => {
      window.__fragBenchHp = 500;
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 30_000 });
    await playFromTitle(page);
    await page.waitForFunction(
      () =>
        document.querySelector("#hud")?.getAttribute("data-mode") === "play" && document.pointerLockElement != null,
      undefined,
      { timeout: 8_000, polling: 50 },
    );
    await page.keyboard.press("Backquote");
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const text = document.querySelector("#fps-readout")?.textContent ?? "";
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          return { sim, ready: text.includes("pos") && text.includes("m/s") };
        }),
      (live) => live.ready,
      "speed readout",
    );
    let cruiseStart = Number.NaN;
    const cruised = await settleSimVerdict({
      read: () => page.evaluate(readSpeedSample, { mode: "cruise" }),
      judge: (live) => {
        if (!Number.isFinite(cruiseStart)) cruiseStart = live.sim;
        return judgeCruiseSpeed(cruiseStart, live);
      },
    });
    if (cruised.verdict.state !== "pass") {
      const reason = cruised.verdict.state === "fail" ? cruised.verdict.reason : "speed sample missing";
      errors.push(`holding W did not show about 8.0 m/s (${reason})`);
      return;
    }
    if (cruised.sample) {
      const ratio = contrastRatio(cruised.sample.color, cruised.sample.backing);
      console.log(
        `holding W speed: hud ${cruised.sample.shown.toFixed(1)} planar ${cruised.sample.planar.toFixed(2)} ${cruised.sample.stance} contrast ${ratio?.toFixed(2) ?? "n/a"}`,
      );
      if (!(ratio >= 4.5)) {
        errors.push(`cruise speed contrast ${ratio} (${cruised.sample.color} on ${cruised.sample.backing})`);
      }
      await captureSpeedHud(page, "speedometer-cruise.png");
    }
    await releaseMoveKeys(page);
    await page.evaluate(() => {
      window.__fragFreeze = false;
      window.__fragPadProbe = true;
    });
    let boostStart = Number.NaN;
    const boosted = await settleSimVerdict({
      read: () => page.evaluate(readSpeedSample, { mode: "watch" }),
      judge: (live) => {
        if (!Number.isFinite(boostStart)) boostStart = live.sim;
        return judgePadBoost(boostStart, live);
      },
    });
    if (boosted.verdict.state !== "pass") {
      const reason = boosted.verdict.state === "fail" ? boosted.verdict.reason : "boost sample missing";
      errors.push(`jump pad did not tint above 8.2 m/s (${reason})`);
    } else if (boosted.sample) {
      const ratio = contrastRatio(boosted.sample.color, boosted.sample.backing);
      console.log(
        `jump pad speed: hud ${boosted.sample.shown.toFixed(1)} planar ${boosted.sample.planar.toFixed(2)} ${boosted.sample.stance} contrast ${ratio?.toFixed(2) ?? "n/a"}`,
      );
      if (!(ratio >= 4.5)) {
        errors.push(`high speed contrast ${ratio} (${boosted.sample.color} on ${boosted.sample.backing})`);
      }
      await captureSpeedHud(page, "speedometer-boost.png");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`jump pad speed failed: ${message}`);
  } finally {
    await releaseMoveKeys(page).catch(() => {});
    await page.close();
  }
}

async function assertPauseResume(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "pause resume");
  try {
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await waitForBootedCanvas(page, "pause resume boot");
    await playFromTitle(page);
    await waitForSimState(page, (live) => live.phase === "playing", "pause resume play");

    await page.keyboard.press("Escape");
    await waitForSimState(
      page,
      (live) => live.pauseHidden === false && live.phase === "paused",
      "pause resume escape",
    );
    assertPauseReadable(await readPauseProbe(page), errors, "escape");
    await assertSimHeld(page, errors, "escape");

    const speedDefault = await page.evaluate(() => {
      const box = document.querySelector("#setting-speedometer");
      const readout = document.querySelector("#hud-speed");
      return {
        checked: box instanceof HTMLInputElement ? box.checked : null,
        hidden: readout instanceof HTMLElement ? readout.hidden : null,
        px: readout instanceof HTMLElement ? Number.parseFloat(getComputedStyle(readout).fontSize) : 0,
        pointer: readout instanceof HTMLElement ? getComputedStyle(readout).pointerEvents : "",
      };
    });
    if (speedDefault.checked !== true || speedDefault.hidden !== false || !(speedDefault.px >= 12) || speedDefault.pointer !== "none") {
      errors.push(`speedometer default is ${JSON.stringify(speedDefault)}`);
    }
    await page.locator("#setting-speedometer").click();
    const speedOff = await page.evaluate(() => {
      const raw = localStorage.getItem("frag:settings:v1");
      let speedometer = null;
      try {
        speedometer = raw ? JSON.parse(raw).speedometer : "missing";
      } catch {
        speedometer = "bad";
      }
      const readout = document.querySelector("#hud-speed");
      const lines = document.querySelector("#speed-lines");
      return {
        speedometer,
        hidden: readout instanceof HTMLElement ? readout.hidden : null,
        linesHidden: lines instanceof HTMLElement ? lines.hidden : null,
        phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
        pauseHidden: document.querySelector("#pause") instanceof HTMLElement ? document.querySelector("#pause").hidden : null,
      };
    });
    if (
      speedOff.speedometer !== false ||
      speedOff.hidden !== true ||
      speedOff.linesHidden !== true ||
      speedOff.phase !== "paused" ||
      speedOff.pauseHidden !== false
    ) {
      errors.push(`speedometer did not turn off (${JSON.stringify(speedOff)})`);
    }
    await page.locator("#setting-speedometer").click();
    const speedStored = await page.evaluate(() => localStorage.getItem("frag:settings:v1"));
    if (speedStored !== null) errors.push(`speedometer default left storage ${speedStored}`);

    const slider = await page.locator("#setting-sensitivity").boundingBox();
    if (!slider) errors.push("sensitivity slider has no box");
    else {
      await page.mouse.move(slider.x + 6, slider.y + slider.height / 2);
      await page.mouse.down();
      await page.mouse.move(slider.x + slider.width - 6, slider.y + slider.height / 2, { steps: 5 });
      await page.mouse.up();
    }
    await page.locator("#setting-invert-y").click();
    const afterControls = await page.evaluate(() => ({
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      hidden: document.querySelector("#pause") instanceof HTMLElement ? document.querySelector("#pause").hidden : null,
      locked: document.pointerLockElement != null,
    }));
    if (afterControls.phase !== "paused" || afterControls.hidden !== false || afterControls.locked) {
      errors.push(`settings controls left pause (${JSON.stringify(afterControls)})`);
    }

    await page.locator("#pause-resume").click();
    await waitForSimState(
      page,
      (live) => live.pauseHidden === true && live.phase === "playing",
      "pause resume click",
    );
    await assertSimAdvances(page, errors, "click resume");

    await page.keyboard.press("Escape");
    await waitForSimState(page, (live) => live.pauseHidden === false, "pause resume escape again");
    assertPauseReadable(await readPauseProbe(page), errors, "escape before enter");
    await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return;
      canvas.requestPointerLock = () => Promise.reject(new DOMException("cooldown", "SecurityError"));
    });
    await page.keyboard.press("Enter");
    await waitForSimState(
      page,
      (live) => live.pauseHidden === true && live.phase === "playing" && live.locked === false,
      "pause resume enter",
    );
    const resumed = await readPauseProbe(page);
    if (resumed.locked) errors.push("enter resume took the pointer during the cooldown");
    if (resumed.hidden !== true) errors.push("pause overlay still visible after enter");
    await assertSimAdvances(page, errors, "enter resume without pointer lock");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`pause resume failed: ${message}`);
  } finally {
    await page.evaluate(() => localStorage.removeItem("frag:settings:v1")).catch(() => {});
    await page.close();
  }
}

async function assertStationaryDamage(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  noteConsole(page, errors, "damage probe");
  try {
    await page.addInitScript(() => {
      window.__fragBenchHp = 500;
    });
    await installSlowFrames(page);
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 10_000 });
    await playFromTitle(page);
    await page.waitForFunction(
      () =>
        document.querySelector("#hud")?.getAttribute("data-mode") === "play" && document.pointerLockElement != null,
      undefined,
      { timeout: 8_000, polling: 50 },
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => document.querySelector("#app-shell")?.getAttribute("data-phase") === "paused",
      undefined,
      { timeout: 3_000 },
    );
    const frozen = await readFight(page);
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const held = await readFight(page);
    console.log(`paused drones: ${JSON.stringify(frozen)} -> ${JSON.stringify(held)}`);
    const heldUnits = JSON.stringify(held.enforcerUnits);
    const frozenUnits = JSON.stringify(frozen.enforcerUnits);
    if (
      held.time !== frozen.time ||
      held.fired !== frozen.fired ||
      held.hits !== frozen.hits ||
      held.enforcerShots !== frozen.enforcerShots ||
      heldUnits !== frozenUnits
    ) {
      errors.push(`enemies kept simulating while paused (${JSON.stringify(frozen)} -> ${JSON.stringify(held)})`);
    }
    await page.locator("#pause-resume").click();
    await page.waitForFunction(
      () =>
        document.querySelector("#hud")?.getAttribute("data-mode") === "play" && document.pointerLockElement != null,
      undefined,
      { timeout: 8_000, polling: 50 },
    );
    await page.evaluate(() => {
      window.__graceOk = true;
    });
    const stationaryUntil = WISP_WAVE1_SPAWN_GRACE + 4 * WISP_WAVE1_BURST_GAP;
    try {
      await waitForSimGoal(
        page,
        () =>
          page.evaluate((grace) => {
            const canvas = document.querySelector("canvas");
            const drones = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            const time = typeof drones?.time === "number" ? drones.time : Number.NaN;
            if (drones && time < grace && (drones.fired !== 0 || drones.enforcerShots !== 0)) window.__graceOk = false;
            return { sim: Number.isFinite(time) ? time : sim, time, ready: !!drones };
          }, WISP_WAVE1_SPAWN_GRACE),
        (live) => live.ready && live.time >= stationaryUntil,
        "stationary fight",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      const snap = await readFight(page);
      errors.push(`stationary fight did not reach ${stationaryUntil.toFixed(1)} s sim (${JSON.stringify(snap)}): ${message}`);
      return;
    }
    const report = await readFight(page);
    const graceOk = await page.evaluate(() => window.__graceOk !== false);
    const loss = Number(frozen.hp) - Number(report.hp);
    const cadence = (2 * 2 * WISP_BOLT_DAMAGE) / (WISP_BOLT_GAP + WISP_WAVE1_BURST_GAP);
    const enforcerHits = Number(report.enforcerHits ?? 0);
    console.log(
      `stationary 200 ms frames: hp ${frozen.hp} -> ${report.hp} (${loss} HP), fired ${report.fired}, hits ${report.hits}, damage events ${report.damageEvents}, first bolt ${report.firstBolt}, enforcer shots ${report.enforcerShots}, enforcer hits ${enforcerHits}, first enforcer ${report.enforcerFirstShot}, sim ${report.time}, live bolts ${report.live}, cadence max ${cadence.toFixed(2)} HP/s`,
    );
    if (!graceOk || !(report.firstBolt >= WISP_WAVE1_SPAWN_GRACE)) {
      errors.push(`a drone fired during spawn grace (first ${report.firstBolt}, graceOk ${graceOk})`);
    }
    if (report.enforcerShots !== 0 || report.enforcerFirstShot != null || enforcerHits !== 0) {
      errors.push(
        `wave 1 enforcer fired (shots ${report.enforcerShots}, hits ${enforcerHits}, first ${report.enforcerFirstShot})`,
      );
    }
    if (report.hits !== report.damageEvents) {
      errors.push(`bolts that hit ${report.hits}, damage events ${report.damageEvents}`);
    }
    if (loss !== report.hits * 8) {
      errors.push(`HP loss ${loss} did not match ${report.hits} drone bolts (hp ${report.hp})`);
    }
    const ceiling = cadence * Math.max(Number(report.time) || 0, 0);
    if (!(loss <= ceiling + 1e-6)) {
      errors.push(`HP loss ${loss} exceeded the cadence maximum ${ceiling.toFixed(2)}`);
    }
    const feedback = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement ? canvas.fragFeedback : null;
    });
    if (!feedback) {
      errors.push("fragFeedback missing");
    } else {
      console.log(
        `damage arcs noted ${feedback.damageNoted}, last bearing ${feedback.lastBearing}, hits ${feedback.hitsNoted}`,
      );
      // A bolt that stops on top of the eye has no horizontal bearing, so the
      // arc count can be lower than the hit count. One finite arc is enough
      // to prove the indicator still tracks incoming damage.
      if (report.hits > 0 && !(feedback.damageNoted >= 1)) {
        errors.push(`directional damage noted ${feedback.damageNoted}, bolt hits ${report.hits}`);
      }
      if (
        feedback.damageNoted > 0 &&
        (typeof feedback.lastBearing !== "number" || !Number.isFinite(feedback.lastBearing))
      ) {
        errors.push(`last damage bearing was ${feedback.lastBearing}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`stationary damage probe failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function assertThrottledFire(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "fire probe");
  try {
    await page.addInitScript(() => {
      window.__fragBenchHp = 500;
    });
    await installFireProbe(page);
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 10_000 });
    await playFromTitle(page);
    await page.waitForFunction(
      () => document.querySelector("#hud")?.getAttribute("data-mode") === "play" && document.pointerLockElement != null,
      undefined,
      { timeout: 8_000, polling: 50 },
    );
    const before = await readFire(page);
    await page.mouse.move(640, 400);
    await page.evaluate(() => {
      window.__fragReleasedHold = false;
      window.__fragReleaseFullMag = true;
    });
    await page.mouse.down();
    await new Promise((resolve) => setTimeout(resolve, 6000));
    await page.mouse.up();
    await page.evaluate(() => {
      window.__fragReleaseFullMag = false;
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    const after = await readFire(page);
    const wall = (after.wall - before.wall) / 1000;
    const sim = after.sim - before.sim;
    const shots = after.shots - before.shots;
    const ratio = wall > 0 ? sim / wall : 0;
    const start = before.shots > 0 ? before.lastShot : after.firstShot;
    const intervals = before.shots > 0 ? shots : Math.max(0, shots - 1);
    const span = after.lastShot - start;
    const rate = intervals > 0 && Number.isFinite(span) && span > 0 ? intervals / span : null;
    const released = await page.evaluate(() => window.__fragReleasedHold === true);
    console.log(
      `throttled hold: wall ${wall.toFixed(3)}s sim ${sim.toFixed(3)}s ratio ${ratio.toFixed(3)} (below 1 is the 250 ms stall clamp) shots ${shots} ${rate == null ? "rate n/a" : `${rate.toFixed(3)} shots/sim s`} ammo ${before.ammo} -> ${after.ammo} frames ${after.frames - before.frames}${released ? " released before the second magazine" : ""}`,
    );
    if (ratio > 1.35) errors.push(`sim time ran ${ratio.toFixed(2)}× wall time during a 5 fps hold`);
    if (shots > 56) errors.push(`5 fps hold fired ${shots} shots in ${wall.toFixed(2)}s wall (ammo ${after.ammo})`);
    if (rate != null && Math.abs(rate - 8) > 0.05) {
      errors.push(`shots per sim second ${rate.toFixed(3)}, expected about 8`);
    }
    if (after.ammo === "0+0") errors.push("5 fps hold emptied 40+40 inside 6 s");
    await page.bringToFront();
    const fireHandlers = after.mouseDownNames.filter((name) => name.endsWith(":fire"));
    for (const row of after.mouseDownDetails) {
      const kind = row.role === "fire" ? "game fire handler" : "test runner, not a game handler";
      console.log(`throttled listener ${row.label} (${kind}): ${row.src}`);
    }
    if (fireHandlers.length !== 1) {
      errors.push(`game fire mousedown handlers ${fireHandlers.length}: ${after.mouseDownNames.join(", ")}`);
    }
    for (const row of after.mouseDownDetails) {
      if (row.role === "fire") continue;
      if (!row.src.includes("_hitTargetInterceptor")) {
        errors.push(`window mousedown is not the tagged fire handler or the test runner: ${row.label} ${row.src}`);
      }
    }

    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => document.querySelector("#app-shell")?.getAttribute("data-phase") === "paused",
      undefined,
      { timeout: 3_000 },
    );
    await page.locator("#pause-resume").click();
    await page.waitForFunction(() => document.pointerLockElement != null, undefined, {
      timeout: 4_000,
      polling: 50,
    });
    const relocked = await readFire(page);
    if (relocked.mouseDown !== after.mouseDown) {
      errors.push(`fire listeners grew after pointer re-lock (${after.mouseDown} -> ${relocked.mouseDown})`);
    }
    // The hold stops at whatever the slow sim reached (CI left 4+40), or when
    // a faster sim refills the magazine it just emptied. The burst has to
    // start from a full magazine, or the later clicks land in the reload and
    // the latch correctly throws them away.
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
          return {
            sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
            idle: !!sim && sim.reloading === false,
          };
        }),
      (live) => live.idle,
      "burst reload idle",
    );
    let armed = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
      return { mag: sim?.mag ?? null, reserve: sim?.reserve ?? null };
    });
    if (armed.mag !== 40) {
      if (!(armed.reserve > 0)) {
        errors.push(`cannot refill ${armed.mag}+${armed.reserve} before the burst`);
      } else {
        await page.bringToFront();
        await page.keyboard.press("KeyR");
        await waitForSimGoal(
          page,
          () =>
            page.evaluate(() => {
              const canvas = document.querySelector("canvas");
              const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
              return {
                sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
                full: !!sim && sim.reloading === false && sim.mag === 40,
              };
            }),
          (live) => live.full,
          "burst refill",
        );
      }
    }
    const burstBefore = await readFire(page);
    const ready = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
      return { mag: sim?.mag ?? null, reserve: sim?.reserve ?? null, reloading: sim?.reloading ?? null };
    });
    if (ready.mag !== 40 || ready.reloading) {
      errors.push(`burst mag is ${ready.mag}+${ready.reserve} (reloading ${ready.reloading}), expected 40`);
    }
    // One click per Quill interval (125 ms of sim). A short frame samples the
    // press and drops it, and a window event does not count while the lock is
    // down. Dispatch on the canvas, wait until that shot is in the sim or the
    // interval has passed, and send a dropped press once more. The eight shots
    // still have to land, each a full interval apart.
    const clicks = 8;
    if (ready.mag === 40 && !ready.reloading) {
      for (let i = 0; i < clicks; i += 1) {
        let landed = false;
        for (let send = 0; send < 2 && !landed; send += 1) {
          const mark = await page.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const target = canvas instanceof HTMLCanvasElement ? canvas : window;
            target.dispatchEvent(new MouseEvent("mousedown", { button: 0, buttons: 1, bubbles: true }));
            target.dispatchEvent(new MouseEvent("mouseup", { button: 0, buttons: 0, bubbles: true }));
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
            return {
              sim: typeof sim?.sim === "number" ? sim.sim : -1,
              shots: typeof sim?.shots === "number" ? sim.shots : -1,
            };
          });
          let seen = null;
          try {
            seen = await waitForSimGoal(
              page,
              () =>
                page.evaluate(() => {
                  const canvas = document.querySelector("canvas");
                  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
                  return {
                    sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN,
                    shots: typeof sim?.shots === "number" ? sim.shots : -1,
                  };
                }),
              (live) => live.shots > mark.shots || (Number.isFinite(live.sim) && live.sim > mark.sim + 0.125 + 0.25),
              "burst click",
            );
          } catch {
            // The sim did not sample this press. The count below fails the burst.
          }
          landed = !!seen && seen.shots > mark.shots;
          if (!landed) continue;
          try {
            await waitForSimGoal(
              page,
              () =>
                page.evaluate(() => {
                  const canvas = document.querySelector("canvas");
                  const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
                  return { sim: typeof sim?.sim === "number" ? sim.sim : Number.NaN };
                }),
              (live) => Number.isFinite(live.sim) && live.sim >= mark.sim + 0.125,
              "burst gap",
            );
          } catch {
            // A stalled clock cannot separate the next click. The count fails closed.
          }
        }
      }
      const burstAfter = await readFire(page);
      const burstShots = burstAfter.shots - burstBefore.shots;
      console.log(
        `throttled bursts: ${burstShots} shots from ${clicks} clicks spaced >=125 ms apart, ammo ${burstBefore.ammo} -> ${burstAfter.ammo}`,
      );
      if (burstShots !== clicks) {
        errors.push(`${clicks} clicks spaced >=125 ms apart fired ${burstShots} shots`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`throttled fire probe failed: ${message}`);
  } finally {
    await page.close();
  }
}

function writePng(dataUrl, filePath) {
  const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl ?? "");
  if (!match) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from(match[1], "base64"));
  return true;
}

async function assertChargeGlow(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "charge");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`charge glow unexpected network request: ${url}`);
  });
  try {
    await page.addInitScript(() => {
      window.__fragKeepDrawingBuffer = true;
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 45_000 });
    // The play page is still drawing bloom on software GL, so this second
    // context can take longer than a quiet load to append the canvas.
    await page.waitForSelector("canvas", { timeout: 60_000 });
    const suppressed = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
      canvas.dispatchEvent(event);
      return event.defaultPrevented;
    });
    if (!suppressed) errors.push("canvas context menu was not suppressed");

    // A background tab drops the sim clock, so the charge never advances.
    await page.bringToFront();
    await playFromTitle(page);
    await waitForSimState(page, (live) => live.phase === "playing", "charge play");
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );

    const sampleGlow = () =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
        const probe = document.createElement("canvas");
        probe.width = canvas.width;
        probe.height = canvas.height;
        const context = probe.getContext("2d", { willReadFrequently: true });
        if (!context) return { error: "2d context missing" };
        context.drawImage(canvas, 0, 0);
        const x0 = Math.floor(canvas.width * 0.42);
        const x1 = Math.floor(canvas.width * 0.78);
        const y0 = Math.floor(canvas.height * 0.42);
        const y1 = Math.floor(canvas.height * 0.86);
        const image = context.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
        const data = image.data;
        let hot = 0;
        let cyan = 0;
        let sum = 0;
        const pixels = data.length / 4;
        for (let i = 0; i < data.length; i += 4) {
          const red = data[i] ?? 0;
          const green = data[i + 1] ?? 0;
          const blue = data[i + 2] ?? 0;
          const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
          sum += luma;
          if (luma > 170) hot += 1;
          if (green > 140 && blue > 160 && blue > red + 15) cyan += 1;
        }
        const sim = canvas.fragSim;
        return {
          hot,
          cyan,
          mean: sum / pixels,
          width: canvas.width,
          height: canvas.height,
          charge: sim?.charge ?? null,
          charging: sim?.charging ?? null,
          png: probe.toDataURL("image/png"),
        };
      });

    const idle = await sampleGlow();
    if (idle.error) {
      errors.push(`charge glow idle sample: ${idle.error}`);
      return;
    }

    // Watch from a frame callback. Two sim steps can finish the 0.45 s hold
    // without yielding to a Playwright poll, so the poll never sees the glow.
    const charged = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const deadline = performance.now() + 8000;
          window.dispatchEvent(
            new MouseEvent("mousedown", { button: 2, buttons: 2, bubbles: true, cancelable: true }),
          );
          const step = () => {
            const canvas = document.querySelector("canvas");
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
            const ready = !!sim && sim.charging === true && sim.charge >= 0.12 && sim.charge < 0.95;
            if (!ready) {
              if (performance.now() > deadline) resolve(null);
              else requestAnimationFrame(step);
              return;
            }
            const probe = document.createElement("canvas");
            const width = Math.max(1, Math.floor(canvas.width / 2));
            const height = Math.max(1, Math.floor(canvas.height / 2));
            probe.width = width;
            probe.height = height;
            const context = probe.getContext("2d", { willReadFrequently: true });
            if (!context) {
              resolve({ error: "2d context missing" });
              return;
            }
            context.drawImage(canvas, 0, 0, width, height);
            const x0 = Math.floor(width * 0.42);
            const x1 = Math.floor(width * 0.78);
            const y0 = Math.floor(height * 0.42);
            const y1 = Math.floor(height * 0.86);
            const image = context.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
            const data = image.data;
            let hot = 0;
            let cyan = 0;
            let sum = 0;
            const pixels = data.length / 4;
            for (let i = 0; i < data.length; i += 4) {
              const red = data[i] ?? 0;
              const green = data[i + 1] ?? 0;
              const blue = data[i + 2] ?? 0;
              const luma = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
              sum += luma;
              if (luma > 170) hot += 1;
              if (green > 140 && blue > 160 && blue > red + 15) cyan += 1;
            }
            resolve({
              hot,
              cyan,
              mean: sum / pixels,
              width,
              height,
              charge: sim.charge,
              charging: sim.charging,
              png: probe.toDataURL("image/png"),
            });
          };
          requestAnimationFrame(step);
        }),
    );
    if (!charged || charged.error) {
      const stuck = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
        return {
          phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
          hidden: document.hidden,
          visibility: document.visibilityState,
          hp: document.querySelector("#hud-hp")?.textContent ?? "",
          sim: sim?.sim ?? null,
          charge: sim?.charge ?? null,
          charging: sim?.charging ?? null,
          mag: sim?.mag ?? null,
        };
      }).catch(() => null);
      errors.push(`charge glow did not reach a visible mid-charge ${JSON.stringify(stuck)}`);
      errors.push(`charge glow sample: ${charged?.error ?? "missing mid-charge frame"}`);
      return;
    }
    const captures = [];
    const tmp = "/tmp/quill-charge-glow.png";
    if (writePng(charged.png, tmp)) captures.push(tmp);
    const artifacts = "/opt/cursor/artifacts";
    if (fs.existsSync(artifacts)) {
      const saved = path.join(artifacts, "quill-charge-glow.png");
      if (writePng(charged.png, saved)) captures.push(saved);
    }
    const brighter = charged.cyan > idle.cyan + 20 || charged.hot > idle.hot + 20 || charged.mean > idle.mean + 4;
    console.log(
      `charge glow mid ${charged.charge} charging ${charged.charging}: cyan ${idle.cyan}->${charged.cyan}, hot ${idle.hot}->${charged.hot}, mean ${idle.mean.toFixed(2)}->${charged.mean.toFixed(2)}, capture ${captures.join(", ") || "unsaved"}`,
    );
    if (!brighter) {
      errors.push(
        `charge glow not visible (cyan ${idle.cyan}->${charged.cyan}, hot ${idle.hot}->${charged.hot}, mean ${idle.mean.toFixed(2)}->${charged.mean.toFixed(2)})`,
      );
    }
    if (captures.length === 0) errors.push("charge glow capture was not written");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`charge glow probe failed: ${message}`);
  } finally {
    await page.evaluate(() => {
      window.dispatchEvent(new MouseEvent("mouseup", { button: 2, buttons: 0, bubbles: true, cancelable: true }));
    }).catch(() => {});
    await page.close();
  }
}

async function sampleOptInFrame(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "pixels");
  try {
    // The play pages leave the drawing buffer unpreserved. This load is the
    // harness asking for the copy, so one drawImage can see the frame.
    await page.addInitScript(() => {
      window.__fragKeepDrawingBuffer = true;
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 15_000 });
    await page.waitForSelector("canvas", { timeout: 5_000 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    return await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
      const probe = document.createElement("canvas");
      probe.width = canvas.width;
      probe.height = canvas.height;
      const context = probe.getContext("2d", { willReadFrequently: true });
      if (!context) return { error: "2d context missing" };
      context.drawImage(canvas, 0, 0);
      const pixels = context.getImageData(0, 0, probe.width, probe.height).data;
      let colored = 0;
      for (let index = 0; index < pixels.length; index += 32) {
        const red = pixels[index] ?? 0;
        const green = pixels[index + 1] ?? 0;
        const blue = pixels[index + 2] ?? 0;
        const alpha = pixels[index + 3] ?? 0;
        if (alpha < 250) continue;
        if (Math.abs(red - 0x11) + Math.abs(green - 0x11) + Math.abs(blue - 0x18) > 48) {
          colored += 1;
        }
      }
      return { width: canvas.width, height: canvas.height, colored };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return { error: `pixel sample failed: ${message}` };
  } finally {
    await page.close();
  }
}

// The draw budget is the wave-1 atrium with nothing in flight. Death freezes
// the sim on the bolt that was in the air, and a living frame can catch that
// same bolt for a fraction of a second. Restart a corpse, then keep the quietest
// living frame in one gun cycle.
async function reviveForDrawCheckpoint(page, errors) {
  try {
    const dead = await page.evaluate(() => {
      const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "NaN");
      const mode = document.querySelector("#hud")?.getAttribute("data-mode") ?? "";
      return mode === "dead" || !(hp > 0);
    });
    if (!dead) return false;
    console.log("draw checkpoint: player is dead, so the frozen frame is not the steady scene; restarting");
    await waitForSimState(page, (live) => live.deathHidden === false, "draw checkpoint recap");
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await page.locator("#death-recap .recap-hint").click({ force: true });
    await waitForSimState(
      page,
      (live) => live.hp === "100" && live.hud === "play",
      "draw checkpoint restart",
    );
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`draw checkpoint restart failed: ${message}`);
    return false;
  }
}

async function readYardDraw(page) {
  const frames = await page.evaluate((limit) => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null || canvas.fragSim == null) {
      return Promise.resolve({ error: "fragStats missing" });
    }
    return new Promise((resolve) => {
      const startSim = canvas.fragSim.sim;
      const startWall = performance.now();
      let lastSim = startSim;
      let lastMove = startWall;
      const samples = [];
      const step = () => {
        const stats = canvas.fragStats;
        const drones = canvas.fragDrones;
        const sim = canvas.fragSim?.sim;
        const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "NaN");
        samples.push({
          calls: stats?.calls ?? 0,
          triangles: stats?.triangles ?? 0,
          lines: stats?.lines ?? 0,
          points: stats?.points ?? 0,
          bolts: typeof drones?.bolts === "number" ? drones.bolts : -1,
          hp,
          sim,
        });
        const elapsed = typeof sim === "number" ? sim - startSim : 0;
        if (typeof sim === "number" && sim > lastSim) {
          lastSim = sim;
          lastMove = performance.now();
        }
        const stalled = performance.now() - lastMove > 15_000;
        const ceiling = performance.now() - startWall > 180_000;
        if (hp > 0 && elapsed < limit && !stalled && !ceiling) requestAnimationFrame(step);
        else resolve(samples);
      };
      requestAnimationFrame(step);
    });
  }, steadyDrawWindowSeconds());
  if (frames?.error) return frames;
  if (!Array.isArray(frames) || frames.length === 0) return { error: "yard draw checkpoint took no frames" };
  let quiet = null;
  let peakCalls = 0;
  let peakTriangles = 0;
  for (const frame of frames) {
    quiet = quieterDraw(quiet, frame);
    if (frame.hp > 0) {
      if (frame.calls > peakCalls) peakCalls = frame.calls;
      if (frame.triangles > peakTriangles) peakTriangles = frame.triangles;
    }
  }
  if (!quiet) {
    const last = frames[frames.length - 1];
    return {
      error: `no steady yard wave-1 frame (last calls ${last.calls}, triangles ${last.triangles}, bolts ${last.bolts}, hp ${last.hp})`,
    };
  }
  return { quiet, peakCalls, peakTriangles };
}

async function grabYard(page, pose) {
  await page.evaluate((next) => {
    window.__fragFreeze = true;
    window.__fragViewProbe = next;
  }, pose);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
      }),
  );
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) return { error: "canvas missing" };
    const probe = document.createElement("canvas");
    probe.width = canvas.width;
    probe.height = canvas.height;
    const context = probe.getContext("2d", { willReadFrequently: true });
    if (!context) return { error: "2d context missing" };
    context.drawImage(canvas, 0, 0);
    return { png: probe.toDataURL("image/png") };
  });
}

const YARD_FIGHT_CALLS = 37;
const YARD_FIGHT_TRIANGLES = 3655;

function yardRoster(wave) {
  const plan = yardWavePlan(wave);
  // Wave 4 already fields 4 drones and 2 enforcers. The table holds the second
  // rusher until wave 5, and the draw sample wakes that empty slot.
  const rushers = wave >= 4 ? 2 : plan.rushers;
  return { wave, drones: plan.drones, enforcers: plan.enforcers, rushers };
}

async function fieldYardWave(page, roster) {
  await page.evaluate(() => window.__fragPlayer.set({ hp: 50000 }));
  return waitForSimGoal(
    page,
    () =>
      page.evaluate((wanted) => {
        const canvas = document.querySelector("canvas");
        let snap = window.__fragRun?.snapshot;
        const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
        window.__fragPlayer?.set({ hp: 50000 });
        if (
          snap &&
          snap.phase === "fighting" &&
          snap.wave === wanted.wave &&
          snap.count === wanted.drones &&
          snap.enforcerAlive === wanted.enforcers &&
          snap.rusherAlive < wanted.rushers
        ) {
          window.__fragRun.fillCap();
          snap = window.__fragRun.snapshot;
        }
        const fielded =
          !!snap &&
          snap.phase === "fighting" &&
          snap.wave === wanted.wave &&
          snap.count === wanted.drones &&
          snap.enforcerAlive === wanted.enforcers &&
          snap.rusherAlive === wanted.rushers;
        if (snap && snap.phase === "fighting" && snap.wave < wanted.wave) window.__fragRun.killAlive();
        return {
          sim,
          fielded,
          wave: snap?.wave,
          count: snap?.count,
          enforcerAlive: snap?.enforcerAlive,
          rusherAlive: snap?.rusherAlive,
          phase: snap?.phase,
        };
      }, roster),
    (live) => live.fielded,
    `yard wave ${roster.wave}`,
  );
}

async function sampleYardFight(page, roster) {
  return page.evaluate((wanted) => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null || canvas.fragSim == null) {
      return Promise.resolve({ error: "fragStats missing" });
    }
    if (typeof window.__fragRun?.spillGore !== "function" || typeof window.__fragRun?.fillCap !== "function") {
      return Promise.resolve({ error: "yard fight hooks missing" });
    }
    return new Promise((resolve) => {
      const startSim = canvas.fragSim.sim;
      const startWall = performance.now();
      let lastSim = startSim;
      let lastMove = startWall;
      let spilled = false;
      let spillSim = startSim;
      let sawRoster = false;
      let sawBolts = false;
      let sawGore = false;
      let sawParts = false;
      let best = null;
      let combined = null;
      const finish = (error) => resolve({ error, sawRoster, sawBolts, sawGore, sawParts, best, combined });
      const step = () => {
        const stats = canvas.fragStats;
        const sim = canvas.fragSim?.sim;
        const snap = window.__fragRun.snapshot;
        const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "NaN");
        if (!(hp > 0)) {
          finish("player died during the yard fight");
          return;
        }
        if (!snap || typeof sim !== "number" || !stats) {
          finish("yard fight snapshot missing");
          return;
        }
        const rosterUp =
          snap.wave === wanted.wave &&
          snap.count === wanted.drones &&
          snap.enforcerAlive === wanted.enforcers &&
          snap.rusherAlive === wanted.rushers;
        if (rosterUp) sawRoster = true;
        if (snap.bolts > 0) sawBolts = true;
        if (snap.gore > 0) sawGore = true;
        if (rosterUp && snap.goreSpray > 0 && snap.goreGibs > 0 && snap.goreDecals > 0) sawParts = true;
        if (rosterUp && (snap.bolts > 0 || snap.gore > 0)) {
          const sample = {
            calls: stats.calls,
            triangles: stats.triangles,
            lines: stats.lines,
            points: stats.points,
            bolts: snap.bolts,
            gore: snap.gore,
            goreSpray: snap.goreSpray,
            goreGibs: snap.goreGibs,
            goreDecals: snap.goreDecals,
            count: snap.count,
            enforcerAlive: snap.enforcerAlive,
            rusherAlive: snap.rusherAlive,
            wave: snap.wave,
            canisters: snap.canisters,
            sim,
          };
          if (
            !best ||
            sample.calls > best.calls ||
            (sample.calls === best.calls && sample.triangles > best.triangles)
          ) {
            best = sample;
          }
          if (snap.bolts > 0 && snap.gore > 0) {
            if (
              !combined ||
              sample.calls > combined.calls ||
              (sample.calls === combined.calls && sample.triangles > combined.triangles)
            ) {
              combined = sample;
            }
          }
        }
        if (rosterUp && snap.bolts > 0 && !spilled) {
          spilled = window.__fragRun.spillGore() === true;
          spillSim = sim;
        }
        if (
          !rosterUp &&
          snap.phase === "fighting" &&
          snap.wave === wanted.wave &&
          snap.count === wanted.drones &&
          snap.enforcerAlive === wanted.enforcers &&
          snap.rusherAlive < wanted.rushers
        ) {
          window.__fragRun.fillCap();
        }
        if (sim > lastSim) {
          lastSim = sim;
          lastMove = performance.now();
        }
        const elapsed = sim - startSim;
        const sinceSpill = sim - spillSim;
        const stalled = performance.now() - lastMove > 15_000;
        const ceiling = performance.now() - startWall > 90_000;
        const held = spilled && sawGore && sawBolts && sinceSpill >= 0.8;
        if (!held && elapsed < 12 && !stalled && !ceiling) {
          requestAnimationFrame(step);
          return;
        }
        if (!sawRoster) finish(`wave ${wanted.wave} roster left before the sample`);
        else if (!sawBolts) finish(`wave ${wanted.wave} bolts never flew`);
        else if (!spilled || !sawGore) finish(`wave ${wanted.wave} gore never drew`);
        else if (!best || !combined) finish(`wave ${wanted.wave} never had bolts and gore together`);
        else if (wanted.rushers >= 2 && !sawParts) finish(`wave ${wanted.wave} gore missed spray, gibs, or decals`);
        else finish(null);
      };
      requestAnimationFrame(step);
    });
  }, roster);
}

async function measureYardFight(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "yard-fight");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${devOrigin}/`) || url === devOrigin || url.startsWith("data:")) return;
    errors.push(`yard-fight unexpected network request: ${url}`);
  });
  await page.addInitScript(() => {
    window.__fragBenchHp = 50000;
  });
  try {
    // The dev server compiles the yard modules on this first request. A cold
    // runner can spend longer than the atrium page, which already warmed three.js.
    await page.goto(`${devOrigin}/?level=yard`, { waitUntil: "load", timeout: 90_000 });
    await page.waitForSelector("canvas", { timeout: 60_000 });
    const hook = await page.evaluate(
      () =>
        typeof window.__fragRun?.spillGore === "function" &&
        typeof window.__fragRun?.fillCap === "function" &&
        typeof window.__fragRun?.killAlive === "function",
    );
    if (!hook) {
      errors.push("yard fight debug hook is missing");
      return;
    }
    await playFromTitle(page);
    await waitForSimState(page, (live) => live.phase === "playing", "yard fight play");
    let peak = null;
    for (const wave of [3, 4]) {
      const roster = yardRoster(wave);
      await fieldYardWave(page, roster);
      const sample = await sampleYardFight(page, roster);
      if (sample.error || !sample.best || !sample.combined) {
        errors.push(`yard wave ${wave} fight was not fielded (${sample.error ?? "no peak"})`);
        return;
      }
      const best = sample.best.calls > sample.combined.calls ||
        (sample.best.calls === sample.combined.calls && sample.best.triangles >= sample.combined.triangles)
        ? sample.best
        : sample.combined;
      console.log(
        `yard wave ${wave} fight max calls ${best.calls}, triangles ${best.triangles}, drones ${best.count}, enforcers ${best.enforcerAlive}, rushers ${best.rusherAlive}, bolts ${best.bolts}, gore ${best.gore} (spray ${best.goreSpray}, gibs ${best.goreGibs}, decals ${best.goreDecals}), canisters ${best.canisters}`,
      );
      console.log(
        `yard wave ${wave} bolts-and-gore calls ${sample.combined.calls}, triangles ${sample.combined.triangles}, drones ${sample.combined.count}, enforcers ${sample.combined.enforcerAlive}, rushers ${sample.combined.rusherAlive}, bolts ${sample.combined.bolts}, gore ${sample.combined.gore} (spray ${sample.combined.goreSpray}, gibs ${sample.combined.goreGibs}, decals ${sample.combined.goreDecals})`,
      );
      if (
        best.count !== roster.drones ||
        best.enforcerAlive !== roster.enforcers ||
        best.rusherAlive !== roster.rushers
      ) {
        errors.push(
          `yard wave ${wave} peak roster drones ${best.count}, enforcers ${best.enforcerAlive}, rushers ${best.rusherAlive}`,
        );
      }
      if (!(sample.sawBolts && sample.sawGore) || !(best.bolts > 0 || best.gore > 0)) {
        errors.push(
          `yard wave ${wave} peak missed bolts or gore (bolts ${best.bolts}, gore ${best.gore}, saw bolts ${sample.sawBolts}, saw gore ${sample.sawGore})`,
        );
      }
      if (best.canisters !== 0) {
        errors.push(`yard wave ${wave} fielded ${best.canisters} canisters; this arena has none`);
      }
      if (!peak || best.calls > peak.calls || (best.calls === peak.calls && best.triangles > peak.triangles)) {
        peak = best;
      }
    }
    if (!peak) {
      errors.push("yard fight peak was not sampled");
      return;
    }
    console.log(
      `yard fight peak draw calls ${peak.calls}, triangles ${peak.triangles}, wave ${peak.wave}, drones ${peak.count}, enforcers ${peak.enforcerAlive}, rushers ${peak.rusherAlive}, bolts ${peak.bolts}, gore ${peak.gore} (spray ${peak.goreSpray}, gibs ${peak.goreGibs}, decals ${peak.goreDecals}), canisters ${peak.canisters}`,
    );
    if (peak.count !== 4 || peak.enforcerAlive !== 2 || peak.rusherAlive !== 2) {
      errors.push(
        `yard fight peak roster drones ${peak.count}, enforcers ${peak.enforcerAlive}, rushers ${peak.rusherAlive}`,
      );
    }
    if (!(peak.calls > 0 && peak.calls <= YARD_FIGHT_CALLS)) {
      errors.push(`yard fight peak draw calls ${peak.calls} outside 1..${YARD_FIGHT_CALLS}`);
    }
    if (!(peak.triangles > 0 && peak.triangles <= YARD_FIGHT_TRIANGLES)) {
      errors.push(`yard fight peak triangles ${peak.triangles} outside 1..${YARD_FIGHT_TRIANGLES}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    const snap = await page.evaluate(() => window.__fragRun?.snapshot ?? null).catch(() => null);
    errors.push(`yard fight peak failed (${JSON.stringify(snap)}): ${message}`);
  } finally {
    await page.close();
  }
}

async function assertYard(browser, errors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "yard");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`yard unexpected network request: ${url}`);
  });
  try {
    await page.addInitScript(() => {
      window.__fragKeepDrawingBuffer = true;
    });
    await page.goto(`${origin}/?level=yard`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "yard boot");
    assertTitleDraw(await readTitleDraw(page), errors, "yard");
    await playFromTitle(page);
    await waitForSimState(page, (live) => live.phase === "playing", "yard play");
    await assertDrones(page, errors, "yard wave 1");
    // Same 16:9 aspect as 1280x720, a quarter of the pixels. Draw calls follow
    // the camera, not the buffer size. The pose grabs below restore 720p.
    let report = await withViewport(page, { width: 640, height: 360 }, async () => {
      let sample = await readYardDraw(page);
      if (sample.error) {
        const revived = await reviveForDrawCheckpoint(page, errors);
        if (revived) sample = await readYardDraw(page);
      }
      return sample;
    });
    if (report.error) {
      errors.push(`yard ${report.error}`);
      return;
    }
    const quiet = report.quiet;
    console.log(
      `yard checkpoint draw calls ${quiet.calls}, triangles ${quiet.triangles}, wave-1 window max calls ${report.peakCalls}, wave-1 window max triangles ${report.peakTriangles}`,
    );
    if (!(quiet.calls > 0 && quiet.calls <= 33)) {
      errors.push(`yard wave-1 draw calls ${quiet.calls} outside 1..33`);
    }
    if (!(quiet.triangles > 0 && quiet.triangles <= 3655)) {
      errors.push(`yard triangles ${quiet.triangles} outside 1..3655`);
    }
    const shots = [
      ["yard-spawn.png", YARD_VIEWS.spawn],
      ["yard-booth.png", YARD_VIEWS.booth],
      ["yard-trench.png", YARD_VIEWS.trench],
    ];
    const artifacts = "/opt/cursor/artifacts";
    fs.mkdirSync(artifacts, { recursive: true });
    for (const [filename, pose] of shots) {
      const shot = await grabYard(page, pose);
      if (shot.error || !writePng(shot.png, path.join(artifacts, filename))) {
        errors.push(`yard capture ${filename} failed: ${shot.error ?? "not a png"}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`yard smoke failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function readSteadyDraw(page) {
  const frames = await page.evaluate((limit) => {
    const canvas = document.querySelector("canvas");
    if (!(canvas instanceof HTMLCanvasElement) || canvas.fragStats == null || canvas.fragSim == null) {
      return Promise.resolve({ error: "fragStats missing" });
    }
    return new Promise((resolve) => {
      const startSim = canvas.fragSim.sim;
      const startWall = performance.now();
      let lastSim = startSim;
      let lastMove = startWall;
      const samples = [];
      const step = () => {
        const stats = canvas.fragStats;
        const drones = canvas.fragDrones;
        const sim = canvas.fragSim?.sim;
        const hp = Number(document.querySelector("#hud-hp")?.textContent ?? "NaN");
        samples.push({
          calls: stats?.calls ?? 0,
          triangles: stats?.triangles ?? 0,
          lines: stats?.lines ?? 0,
          points: stats?.points ?? 0,
          bolts: typeof drones?.bolts === "number" ? drones.bolts : -1,
          hp,
          sim,
        });
        const elapsed = typeof sim === "number" ? sim - startSim : 0;
        if (typeof sim === "number" && sim > lastSim) {
          lastSim = sim;
          lastMove = performance.now();
        }
        const stalled = performance.now() - lastMove > 15_000;
        const ceiling = performance.now() - startWall > 180_000;
        if (hp > 0 && elapsed < limit && !stalled && !ceiling) requestAnimationFrame(step);
        else resolve(samples);
      };
      requestAnimationFrame(step);
    });
  }, steadyDrawWindowSeconds());
  if (frames?.error) return frames;
  if (!Array.isArray(frames) || frames.length === 0) return { error: "draw checkpoint took no frames" };
  let best = null;
  for (const frame of frames) best = quieterDraw(best, frame);
  if (!best) {
    const last = frames[frames.length - 1];
    return {
      error: `no steady wave-1 frame (last calls ${last.calls}, triangles ${last.triangles}, bolts ${last.bolts}, hp ${last.hp})`,
    };
  }
  return best;
}

const CONSENT_COPY = "FRAG uses Google Analytics to count visits, plays, and installs. No ads, no accounts.";

function boxesOverlap(a, b) {
  if (!a || !b) return false;
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

async function readConsentLayout(page) {
  return page.evaluate(() => {
    const box = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const rect = el.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const px = (el) => (el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : null);
    const strip = document.querySelector("#consent-strip");
    const copy = document.querySelector("#consent-copy");
    const allow = document.querySelector("#consent-allow");
    const deny = document.querySelector("#consent-deny");
    const play = document.querySelector("#title-play");
    const card = document.querySelector("#title-card");
    return {
      hidden: strip instanceof HTMLElement ? strip.hidden : true,
      copy: (copy?.textContent ?? "").trim(),
      allow: (allow?.textContent ?? "").trim(),
      deny: (deny?.textContent ?? "").trim(),
      copyPx: px(copy),
      allowPx: px(allow),
      denyPx: px(deny),
      strip: box(strip),
      allowBox: box(allow),
      denyBox: box(deny),
      play: box(play),
      card: box(card),
      width: window.innerWidth,
      height: window.innerHeight,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  });
}

function assertConsentFits(layout, errors, label) {
  if (layout.hidden) {
    errors.push(`${label}: consent strip is hidden`);
    return;
  }
  if (layout.copy !== CONSENT_COPY) errors.push(`${label}: consent copy is ${JSON.stringify(layout.copy)}`);
  if (layout.allow !== "Allow analytics") errors.push(`${label}: allow button is ${JSON.stringify(layout.allow)}`);
  if (layout.deny !== "No thanks") errors.push(`${label}: deny button is ${JSON.stringify(layout.deny)}`);
  for (const [name, size] of [
    ["copy", layout.copyPx],
    ["allow", layout.allowPx],
    ["deny", layout.denyPx],
  ]) {
    if (!(size >= 14)) errors.push(`${label}: consent ${name} is ${size}px`);
  }
  if (outsideViewport(layout.strip, layout.width, layout.height)) {
    errors.push(`${label}: consent strip overflows at ${layout.width}x${layout.height}`);
  }
  if (outsideViewport(layout.allowBox, layout.width, layout.height) || outsideViewport(layout.denyBox, layout.width, layout.height)) {
    errors.push(`${label}: consent buttons overflow at ${layout.width}x${layout.height}`);
  }
  if (boxesOverlap(layout.strip, layout.play) || boxesOverlap(layout.allowBox, layout.play) || boxesOverlap(layout.denyBox, layout.play)) {
    errors.push(`${label}: consent strip covers Play`);
  }
  const allowWidth = layout.allowBox?.width ?? 0;
  const denyWidth = layout.denyBox?.width ?? 0;
  if (!(allowWidth > 0) || Math.abs(allowWidth - denyWidth) > 1) {
    errors.push(`${label}: consent buttons are not equal (${allowWidth} vs ${denyWidth})`);
  }
}

async function openZonedPage(browser, errors, label, timezoneId) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    timezoneId,
  });
  const page = await context.newPage();
  const requests = [];
  noteConsole(page, errors, label);
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    requests.push(url);
    errors.push(`${label} unexpected network request: ${url}`);
  });
  await page.addInitScript(() => {
    window.__fragSeed = 0;
  });
  await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await waitForDrawnFrame(page, label);
  return { context, page, requests };
}

async function assertConsentZones(browser, errors) {
  let berlin;
  try {
    berlin = await openZonedPage(browser, errors, "consent-berlin", "Europe/Berlin");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`consent berlin failed to open: ${message}`);
    return;
  }
  try {
    const wide = await readConsentLayout(berlin.page);
    if (wide.zone !== "Europe/Berlin") errors.push(`consent berlin zone is ${wide.zone}`);
    assertConsentFits(wide, errors, "consent 1280x720");
    if (wide.width >= 1280 && wide.height >= 720 && outsideViewport(wide.card, wide.width, wide.height)) {
      errors.push(`consent 1280x720: title overflows at ${wide.width}x${wide.height}`);
    }
    await berlin.page.locator("#title-play").focus();
    let focused = "";
    for (let step = 0; step < 16 && focused !== "consent-allow"; step += 1) {
      await berlin.page.keyboard.press("ArrowDown");
      focused = await berlin.page.evaluate(() => document.activeElement?.id ?? "");
    }
    if (focused !== "consent-allow") errors.push(`consent allow was not reached by keyboard (${focused})`);
    await berlin.page.keyboard.press("Tab");
    const tabbed = await berlin.page.evaluate(() => document.activeElement?.id ?? "");
    if (tabbed !== "consent-deny") errors.push(`consent deny was not reached by tab (${tabbed})`);
    await capturePage(berlin.page, "consent-title.png");

    await berlin.page.setViewportSize({ width: 390, height: 844 });
    await berlin.page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    assertConsentFits(await readConsentLayout(berlin.page), errors, "consent 390x844");
    await berlin.page.setViewportSize({ width: 1280, height: 720 });
    await berlin.page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );

    const showing = await berlin.page.locator("#consent-strip").evaluate((el) => el.hidden !== true);
    if (!showing) errors.push("consent strip hid before play");
    await playFromTitle(berlin.page);
    await waitUntilPlaying(berlin.page, "consent play");
    const played = await berlin.page.evaluate(() => ({
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      stored: localStorage.getItem("frag:consent:v1"),
    }));
    if (played.phase !== "playing") errors.push(`consent play left phase ${played.phase}`);
    if (played.stored != null) errors.push(`play wrote consent storage ${played.stored}`);
    if (berlin.requests.length > 0) errors.push(`consent berlin third-party requests: ${berlin.requests.join(", ")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`consent berlin failed: ${message}`);
  } finally {
    await berlin.context.close();
  }

  let york;
  try {
    york = await openZonedPage(browser, errors, "consent-york", "America/New_York");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`consent new york failed to open: ${message}`);
    return;
  }
  try {
    const layout = await readConsentLayout(york.page);
    if (layout.zone !== "America/New_York") errors.push(`consent new york zone is ${layout.zone}`);
    if (!layout.hidden) errors.push("consent strip showed outside Europe");
    await york.page.locator("#title-settings").click();
    const toggle = york.page.locator("#title-settings-form [data-setting='analytics']");
    const opened = await york.page.locator("#title-settings-panel").evaluate((el) => el.hidden === false);
    if (!opened) errors.push("consent settings panel did not open");
    if (!(await toggle.isVisible())) errors.push("analytics toggle is missing in settings");
    const openCard = await york.page.evaluate(() => {
      const card = document.querySelector("#title-card");
      const rect = card instanceof HTMLElement ? card.getBoundingClientRect() : null;
      return {
        left: rect?.left ?? -1,
        top: rect?.top ?? -1,
        right: rect?.right ?? 9999,
        bottom: rect?.bottom ?? 9999,
        width: window.innerWidth,
        height: window.innerHeight,
      };
    });
    if (outsideViewport(openCard, openCard.width, openCard.height)) {
      errors.push(`consent settings overflows at ${openCard.width}x${openCard.height}`);
    }
    await capturePage(york.page, "consent-settings.png");
    const before = await toggle.isChecked();
    await toggle.click();
    const stored = await york.page.evaluate(() => localStorage.getItem("frag:consent:v1"));
    const choice = stored ? JSON.parse(stored).analytics : "";
    if (choice !== (before ? "denied" : "granted")) {
      errors.push(`settings toggle stored ${stored} from checked ${before}`);
    }
    if (york.requests.length > 0) errors.push(`consent new york third-party requests: ${york.requests.join(", ")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`consent new york failed: ${message}`);
  } finally {
    await york.context.close();
  }
}

const DIST_DIR = path.join(root, "dist");

function isInterceptedGa(url) {
  return url.pathname.endsWith("/gtag/js") || url.pathname.includes("/g/collect");
}

function interceptedGaConsole(_type, text) {
  return /gtag\/js|\/g\/collect/.test(text) && /204|ERR_ABORTED|Failed to load resource/.test(text);
}

async function assertProdStaticAnalytics(context, state, errors) {
  for (const pathname of ["/press/", "/guide/", "/arenas/", "/daily/", "/changelog/", "/press", "/guide", "/arenas", "/daily", "/changelog"]) {
    const before = state.gtmHits;
    const staticPage = await context.newPage();
    noteConsole(staticPage, errors, `consent-prod ${pathname}`, interceptedGaConsole);
    const gtagSeen = staticPage.waitForRequest((request) => request.url().includes("/gtag/js"), { timeout: 15_000 });
    try {
      const response = await staticPage.goto(`https://frag.n6s.ai${pathname}`, {
        waitUntil: "domcontentloaded",
        timeout: 20_000,
      });
      if (!response || response.status() !== 200) errors.push(`consent prod ${pathname} status ${response?.status()}`);
      const gtagRequest = await gtagSeen;
      const order = await staticPage.evaluate(() => {
        const layer = window.dataLayer || [];
        const first = layer.findIndex((item) => item && item[0] === "consent" && item[1] === "default");
        const configAt = layer.findIndex((item) => item && item[0] === "config");
        const regional = first >= 0 ? layer[first][2] : null;
        return {
          first,
          configAt,
          analytics: regional ? regional.analytics_storage : "",
          module: [...document.scripts].some((script) => (script.src || "").includes("/assets/pageAnalytics")),
        };
      });
      if (!(order.first >= 0 && order.configAt > order.first)) {
        errors.push(`consent prod ${pathname} consent was not before config (${order.first} then ${order.configAt})`);
      }
      if (order.analytics !== "denied") errors.push(`consent prod ${pathname} regional default ${order.analytics}`);
      if (!order.module) errors.push(`consent prod ${pathname} missing page analytics module`);
      const gtagUrl = new URL(gtagRequest.url());
      if (gtagUrl.searchParams.get("id") !== "G-CQ2QTB54NZ") {
        errors.push(`consent prod ${pathname} measurement id ${gtagUrl.searchParams.get("id")}`);
      }
      if (state.gtmHits !== before + 1) errors.push(`consent prod ${pathname} gtag hits ${state.gtmHits - before}`);
    } finally {
      await staticPage.close().catch(() => {});
    }
  }
}

function contentTypeFor(file) {
  const ext = path.extname(file);
  if (ext === ".html") return "text/html";
  if (ext === ".js") return "text/javascript";
  if (ext === ".webmanifest") return "application/manifest+json";
  if (ext === ".css") return "text/css";
  if (ext === ".json") return "application/json";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".ico") return "image/x-icon";
  if (ext === ".woff2") return "font/woff2";
  return "application/octet-stream";
}

function fileForProdPath(pathname) {
  let rel = pathname.replace(/^\/+/, "");
  try {
    rel = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (rel.includes("\0")) return null;
  const target = rel === "" ? path.join(DIST_DIR, "index.html") : path.resolve(DIST_DIR, rel);
  const rootResolved = path.resolve(DIST_DIR);
  if (target !== rootResolved && !target.startsWith(rootResolved + path.sep)) return null;
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return target;
  const index = path.join(target, "index.html");
  if (target.startsWith(`${rootResolved}${path.sep}`) && fs.existsSync(index) && fs.statSync(index).isFile()) return index;
  return null;
}

function installProdRoutes(context, state) {
  // context.route covers the service worker script. page.route does not.
  return context.route("**/*", (route) => {
    const url = route.request().url();
    let parsed = null;
    try {
      parsed = new URL(url);
    } catch {
      state.leaked.push(url);
      return route.fulfill({ status: 204, body: "" });
    }
    if (isInterceptedGa(parsed)) {
      if (parsed.pathname.endsWith("/gtag/js")) state.gtmHits += 1;
      else state.gaHits += 1;
      return route.fulfill({ status: 204, body: "" });
    }
    if (parsed.hostname === "frag.n6s.ai") {
      const file = fileForProdPath(parsed.pathname);
      if (!file) return route.fulfill({ status: 404, contentType: "text/plain", body: "missing" });
      return route.fulfill({ status: 200, contentType: contentTypeFor(file), body: fs.readFileSync(file) });
    }
    state.leaked.push(url);
    return route.fulfill({ status: 204, body: "" });
  });
}

async function assertConsentProd(browser, errors) {
  // Fresh context on the shared browser. The document and assets are fulfilled
  // from dist, and every Google host is fulfilled in the route, so goto never
  // waits on DNS or on the preview.
  const started = Date.now();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    timezoneId: "Europe/Berlin",
  });
  let page = null;
  const state = { gtmHits: 0, gaHits: 0, leaked: [] };
  try {
    await installProdRoutes(context, state);
    let booted = false;
    let lastError = null;
    for (let attempt = 0; attempt < 2 && !booted; attempt += 1) {
      page = await context.newPage();
      noteConsole(page, errors, "consent-prod", interceptedGaConsole);
      await page.addInitScript(() => {
        window.__fragSeed = 0;
      });
      try {
        await page.goto("https://frag.n6s.ai/", { waitUntil: "domcontentloaded", timeout: 20_000 });
      } catch (error) {
        lastError = error;
        await page.close().catch(() => {});
        page = null;
        if (retryChallengeNavigation(attempt, error)) continue;
        break;
      }
      try {
        await waitForDrawnFrame(page, "consent-prod");
        booted = true;
      } catch (error) {
        lastError = error;
        await page.close().catch(() => {});
        page = null;
        break;
      }
    }
    if (!booted || !page) throw lastError ?? new Error("consent prod did not boot");
    const report = await page.evaluate(() => {
      const layer = window.dataLayer || [];
      let firstDefault = -1;
      let configAt = -1;
      let signals = null;
      for (let i = 0; i < layer.length; i += 1) {
        const item = layer[i];
        if (!item) continue;
        if (item[0] === "consent" && item[1] === "default" && firstDefault < 0) firstDefault = i;
        if (item[0] === "config" && configAt < 0) {
          configAt = i;
          signals = item[2] || null;
        }
      }
      const regional = firstDefault >= 0 ? layer[firstDefault][2] : null;
      return {
        hostname: location.hostname,
        firstDefault,
        configAt,
        analytics: regional ? regional.analytics_storage : "",
        hasDe: !!(regional && Array.isArray(regional.region) && regional.region.includes("DE")),
        signalsOff: !!(
          signals &&
          signals.allow_google_signals === false &&
          signals.allow_ad_personalization_signals === false
        ),
        cookie: document.cookie,
        strip: document.querySelector("#consent-strip") instanceof HTMLElement
          ? document.querySelector("#consent-strip").hidden !== true
          : false,
      };
    });
    if (report.hostname !== "frag.n6s.ai") errors.push(`consent prod host is ${report.hostname}`);
    if (!(report.firstDefault >= 0 && report.configAt > report.firstDefault)) {
      errors.push(`consent default was not before config (${report.firstDefault} then ${report.configAt})`);
    }
    if (report.analytics !== "denied" || !report.hasDe) {
      errors.push(`consent prod regional default is ${report.analytics}, DE ${report.hasDe}`);
    }
    if (!report.signalsOff) errors.push("consent prod config left Google signals on");
    if (!report.strip) errors.push("consent prod strip was hidden before Allow");
    const cookies = await context.cookies("https://frag.n6s.ai/");
    const ga = cookies.filter((cookie) => cookie.name === "_ga" || cookie.name.startsWith("_ga_"));
    const docGa = report.cookie.split(";").map((part) => part.trim()).filter((part) => part.startsWith("_ga"));
    if (ga.length > 0 || docGa.length > 0) {
      errors.push(`_ga was set before Allow (${JSON.stringify(ga.map((cookie) => cookie.name))} ${docGa.join("; ")})`);
    }
    if (state.gtmHits < 1) errors.push("consent prod did not request the intercepted gtag script");
    await assertProdStaticAnalytics(context, state, errors);
    if (state.leaked.length > 0) errors.push(`consent prod hit the network: ${state.leaked.join(", ")}`);
    console.log(
      `consent prod ${Date.now() - started}ms, gtm ${state.gtmHits}, collect stubs ${state.gaHits}, host ${report.hostname}`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`consent prod failed: ${message}`);
  } finally {
    if (page) await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

async function assertTitleSettings(browser, errors) {
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "title-settings");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`title-settings unexpected network request: ${url}`);
  });
  try {
    await page.addInitScript(() => {
      window.__fragBenchHp = 50000;
      window.__fragSeed = 0;
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "title settings boot");
    await page.locator("#title-settings").click();
    const opened = await page.locator("#title-settings-panel").evaluate((el) => el.hidden === false);
    if (!opened) errors.push("title settings panel did not open");
    const setControl = (selector, kind, value) =>
      page.locator(selector).evaluate(
        (el, spec) => {
          if (spec.kind === "check") el.checked = spec.value;
          else el.value = spec.value;
          el.dispatchEvent(new Event(spec.kind === "check" ? "change" : "input", { bubbles: true }));
        },
        { kind, value },
      );
    await setControl("#title-settings-form [data-setting='sensitivity']", "range", "0.20");
    await setControl("#title-settings-form [data-setting='fov']", "range", "90");
    await setControl("#title-settings-form [data-setting='mute']", "check", true);
    await setControl("#title-settings-form [data-setting='invert-y']", "check", true);
    await setControl("#title-settings-form [data-setting='speedometer']", "check", false);
    const stored = await page.evaluate(() => localStorage.getItem("frag:settings:v1"));
    const record = stored ? JSON.parse(stored) : null;
    if (
      !record ||
      record.sensitivity !== 0.2 ||
      record.fov !== 90 ||
      record.muted !== true ||
      record.invertY !== true ||
      record.speedometer !== false
    ) {
      errors.push(`title settings stored ${stored}`);
    }
    await playFromTitle(page);
    const played = await page.evaluate(
      () => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    );
    if (played !== "playing") errors.push(`title settings play left phase ${played}`);
    const view = await readView(page);
    if (!view || view.error) errors.push(`title settings view ${view?.error ?? "missing"}`);
    else {
      const horizontal = horizontalFov(view.verticalFov, view.aspect);
      if (Math.abs(horizontal - 90) > 0.05) errors.push(`title fov did not apply (${horizontal.toFixed(3)})`);
    }
    const muted = await page.locator("#hud-mute").evaluate((el) => ({
      hidden: el.hidden,
      text: (el.textContent ?? "").trim(),
    }));
    if (muted.hidden || muted.text !== "MUTE") errors.push(`title mute did not apply (${JSON.stringify(muted)})`);
    if (!(await page.locator("#hud-speed").evaluate((el) => el.hidden))) {
      errors.push("title speedometer toggle did not apply");
    }
    await page.keyboard.press("Backquote");
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const text = document.querySelector("#fps-readout")?.textContent ?? "";
          return { sim, ready: text.includes("sens 0.20") };
        }),
      (live) => live.ready,
      "title sensitivity",
    );
    await page.keyboard.press("Escape");
    const paused = await page.evaluate(
      () => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    );
    if (paused !== "paused") errors.push(`title settings escape left phase ${paused}`);
    const pause = await page.evaluate(() => ({
      sens: Number(document.querySelector("#setting-sensitivity")?.value),
      fov: Number(document.querySelector("#setting-fov")?.value),
      mute: document.querySelector("#setting-mute")?.checked ?? null,
      invert: document.querySelector("#setting-invert-y")?.checked ?? null,
      speed: document.querySelector("#setting-speedometer")?.checked ?? null,
    }));
    if (pause.sens !== 0.2 || pause.fov !== 90 || pause.mute !== true || pause.invert !== true || pause.speed !== false) {
      errors.push(`pause drawer did not match the title (${JSON.stringify(pause)})`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`title settings failed: ${message}`);
  } finally {
    await context.close();
  }
}

// The level buttons call location.assign. Playwright's click retries when
// that detaches the button, so a second load starts after waitForURL has
// already accepted the first. Waiting out the previous document's load, then
// a 20s wall clock for canvas, times out on the committed yard URL while the
// new document is still booting beside the other pooled page. One DOM click,
// then commit, then boot progress. Phase, pressed, and storage stay.
async function followLevelChoice(page, selector, url, label) {
  await page.locator(selector).waitFor({ state: "visible", timeout: 20_000 });
  const committed = page.waitForURL(url, { timeout: 20_000, waitUntil: "commit" });
  const clicked = page.locator(selector).evaluate((button) => {
    button.click();
  });
  const [navigation, click] = await Promise.allSettled([committed, clicked]);
  if (navigation.status === "rejected") throw navigation.reason;
  if (click.status === "rejected") {
    const message = click.reason instanceof Error ? click.reason.message : String(click.reason);
    if (!/context was destroyed|Target closed|frame was detached/i.test(message)) throw click.reason;
  }
  await waitForBootedCanvas(page, label);
}

async function assertLevelMenu(browser, errors) {
  // Not the default context. The other pooled pages are created with
  // browser.newPage(), so they share its localStorage. This check requires
  // an empty store.
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "level");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`level unexpected network request: ${url}`);
  });
  let step = "open";
  try {
    await page.addInitScript(() => {
      window.__fakePad = {
        connected: true,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      };
      navigator.getGamepads = () => [
        {
          id: "FRAG fake standard pad",
          index: 0,
          connected: true,
          mapping: "standard",
          axes: window.__fakePad.axes,
          buttons: window.__fakePad.buttons,
          timestamp: performance.now(),
          hapticActuators: [],
          vibrationActuator: null,
        },
      ];
    });
    for (const size of [
      { width: 1280, height: 720 },
      { width: 960, height: 600 },
      { width: 640, height: 360 },
      { width: 390, height: 844 },
    ]) {
      step = `title ${size.width}x${size.height}`;
      await page.setViewportSize(size);
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
      await waitForDrawnFrame(page, step);
      await page.waitForFunction(() => document.querySelector("#title-pad-hint")?.hidden === false, null, { timeout: 5_000 });
      const closed = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        const level = document.querySelector("#title-level");
        if (!(card instanceof HTMLElement) || !(level instanceof HTMLElement)) return { missing: true };
        card.scrollTop = 0;
        const cardBox = card.getBoundingClientRect();
        const box = level.getBoundingClientRect();
        const clip = Math.round(
          Math.max(0, cardBox.top - box.top) +
            Math.max(0, box.bottom - cardBox.bottom) +
            Math.max(0, -box.top) +
            Math.max(0, box.bottom - window.innerHeight) +
            Math.max(0, -box.left) +
            Math.max(0, box.right - window.innerWidth),
        );
        return { clip, height: Math.round(box.height) };
      });
      if (closed.missing || closed.clip !== 0) {
        errors.push(`level button clipped at ${size.width}x${size.height} ${JSON.stringify(closed)}`);
      }
      await page.locator("#title-bests").click();
      const opened = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        const back = document.querySelector("#title-bests-back");
        const panel = document.querySelector("#title-bests-panel");
        if (!(card instanceof HTMLElement) || !(back instanceof HTMLElement)) return { missing: true };
        card.scrollTop = 0;
        const cardBox = card.getBoundingClientRect();
        const box = back.getBoundingClientRect();
        const clip = Math.round(
          Math.max(0, cardBox.top - box.top) +
            Math.max(0, box.bottom - cardBox.bottom) +
            Math.max(0, -box.top) +
            Math.max(0, box.bottom - window.innerHeight) +
            Math.max(0, -box.left) +
            Math.max(0, box.right - window.innerWidth),
        );
        return {
          panelHidden: panel instanceof HTMLElement ? panel.hidden : true,
          backHidden: back.hidden || box.height < 1 || getComputedStyle(back).display === "none",
          clip,
          label: (back.textContent ?? "").trim(),
        };
      });
      if (opened.missing || opened.panelHidden || opened.backHidden || opened.clip !== 0 || opened.label !== "Back") {
        errors.push(`bests back missing at ${size.width}x${size.height} ${JSON.stringify(opened)}`);
      }
      await page.keyboard.press("Escape");
      const closedByEsc = await page.evaluate(() => ({
        hidden: document.querySelector("#title-bests-panel")?.hidden ?? false,
        focus: document.activeElement?.id ?? "",
      }));
      if (!closedByEsc.hidden || closedByEsc.focus !== "title-bests") {
        errors.push(`Escape did not close Bests at ${size.width}x${size.height} ${JSON.stringify(closedByEsc)}`);
      }
      const aboutFit = await page.evaluate(() => {
        const about = document.querySelector("#title-about");
        if (!(about instanceof HTMLElement)) return { missing: true };
        const style = getComputedStyle(about);
        return {
          hidden: about.hidden || style.display === "none" || about.getBoundingClientRect().height < 1,
          short: window.innerHeight <= 400,
        };
      });
      if (aboutFit.missing || aboutFit.hidden !== aboutFit.short) {
        errors.push(`title intro visibility at ${size.width}x${size.height} ${JSON.stringify(aboutFit)}`);
      }
      await page.locator("#title-bests").click();
      await page.locator("#title-bests-back").focus();
      await page.evaluate(() => {
        const pad = window.__fakePad;
        if (!pad) return;
        pad.buttons[1] = { pressed: true, touched: true, value: 1 };
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      await page.evaluate(() => {
        const pad = window.__fakePad;
        if (!pad) return;
        pad.buttons[1] = { pressed: false, touched: false, value: 0 };
      });
      await page.waitForFunction(() => document.querySelector("#title-bests-panel")?.hidden === true, null, { timeout: 2_000 }).catch(() => {});
      const closedByPad = await page.evaluate(() => ({
        hidden: document.querySelector("#title-bests-panel")?.hidden ?? false,
        focus: document.activeElement?.id || document.activeElement?.tagName || "",
      }));
      if (!closedByPad.hidden || closedByPad.focus !== "title-bests") {
        errors.push(`pad B did not restore Bests focus at ${size.width}x${size.height} ${JSON.stringify(closedByPad)}`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    step = "load atrium";
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "level menu atrium");
    if ((await page.locator("#title-level-atrium").getAttribute("aria-pressed")) !== "true") {
      errors.push("atrium was not the default level");
    }
    step = "choose yard";
    await page.locator("#title-level").click();
    await followLevelChoice(page, "#title-level-yard", /[?&]level=yard(?:&|$)/, "level menu yard");
    await expectPhase(page, errors, "title", "yard from the menu");
    if ((await page.locator("#title-level-yard").getAttribute("aria-pressed")) !== "true") {
      errors.push("yard choice did not select the yard");
    }
    const keys = await page.evaluate(() => Object.keys(localStorage));
    if (keys.length > 0) errors.push(`level menu wrote storage: ${keys.join(", ")}`);
    step = "choose atrium";
    await page.locator("#title-level").click();
    await followLevelChoice(
      page,
      "#title-level-atrium",
      (url) => !url.searchParams.has("level"),
      "level menu atrium",
    );
    if (!(await page.locator("#title-play").isVisible())) {
      errors.push("atrium choice hid play");
    }
    if ((await page.locator("#title-level-atrium").getAttribute("aria-pressed")) !== "true") {
      errors.push("atrium choice did not clear the url");
    }
    step = "url param";
    await page.goto(`${origin}/?level=yard`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "level menu url");
    if ((await page.locator("#title-level-yard").getAttribute("aria-pressed")) !== "true") {
      throw new Error("url param did not select the yard");
    }
    console.log("level menu atrium default, yard choice, url param wins");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" | ") : String(error);
    let url = "";
    try {
      url = page.url();
    } catch {
      url = "unavailable";
    }
    errors.push(`level menu failed at ${step} (${url}): ${message}`);
  } finally {
    await context.close();
  }
}

async function assertFreePlayMutator(browser, errors) {
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: { width: 1280, height: 720 } });
  noteConsole(page, errors, "free-play-mutator");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`free-play-mutator unexpected network request: ${url}`);
  });
  let step = "open";
  try {
    await page.addInitScript(() => {
      window.__fragBenchHp = 1;
      window.__fragBenchFrags = 15;
    });
    step = "title";
    await runSmokeStep("free-play mutator title", STEP_CEILING_MS, async () => {
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
      await waitForDrawnFrame(page, "free-play mutator title", STEP_CEILING_MS);
    });
    step = "pick glass";
    await page.locator("#title-level").click();
    const chips = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll("#title-mutator-choices button")];
      return nodes.map((node) => ({
        id: node.id,
        text: (node.textContent ?? "").trim(),
        pressed: node.getAttribute("aria-pressed"),
        border: getComputedStyle(node).borderTopColor,
      }));
    });
    const names = chips.map((chip) => chip.text);
    if (names[0] !== "Standard" || !names.includes("Glass Cannon") || names.length !== 6) {
      errors.push(`free-play mutator chips ${JSON.stringify(names)}`);
    }
    const standard = chips.find((chip) => chip.text === "Standard");
    if (standard?.pressed !== "true") errors.push("Standard was not the default mutator");
    for (const size of [
      { width: 1280, height: 720 },
      { width: 960, height: 600 },
      { width: 640, height: 360 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        if (card instanceof HTMLElement) card.scrollTop = 0;
      });
      await settleFrames(page);
      const fold = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        const chips = [...document.querySelectorAll("#title-mutator-choices button")];
        const word = document.querySelector("#title-wordmark");
        const box = (el) => {
          if (!(el instanceof HTMLElement) || el.hidden) return null;
          const rect = el.getBoundingClientRect();
          return { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right, width: rect.width, height: rect.height };
        };
        const inside = (part) =>
          !!part &&
          part.width > 0 &&
          part.height > 0 &&
          part.top >= -1 &&
          part.left >= -1 &&
          part.bottom <= window.innerHeight + 1 &&
          part.right <= window.innerWidth + 1;
        const wordBox = box(word);
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          columns: getComputedStyle(document.querySelector("#title-mutator-choices")).gridTemplateColumns.split(" ").length,
          chips: chips.map((chip) => ({ text: (chip.textContent ?? "").trim(), inside: inside(box(chip)) })),
          overflowX:
            document.documentElement.scrollWidth > window.innerWidth + 1 ||
            (card instanceof HTMLElement && card.scrollWidth > card.clientWidth + 1),
          cardScroll: card instanceof HTMLElement ? card.scrollHeight > card.clientHeight + 1 : false,
          word: inside(wordBox),
        };
      });
      if (fold.chips.length !== 6) errors.push(`mutator grid chip count ${fold.chips.length} at ${size.width}x${size.height}`);
      if (fold.overflowX) errors.push(`mutator grid overflow at ${size.width}x${size.height}`);
      if (!fold.word) errors.push(`mutator grid wordmark clipped at ${size.width}x${size.height}`);
      if (size.width >= 960) {
        if (fold.columns !== 3) errors.push(`mutator grid columns ${fold.columns} at ${size.width}x${size.height}`);
        if (fold.cardScroll) errors.push(`mutator grid title card scrolled at ${size.width}x${size.height}`);
        for (const chip of fold.chips) {
          if (!chip.inside) errors.push(`mutator chip ${JSON.stringify(chip.text)} below the fold at ${size.width}x${size.height}`);
        }
      } else if (fold.columns !== 2) {
        errors.push(`mutator grid columns ${fold.columns} at ${size.width}x${size.height}`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await settleFrames(page);
    await followLevelChoice(page, "#title-mutator-glass", /[?&]mutator=glass(?:&|$)/, "free-play mutator glass");
    await waitForDrawnFrame(page, "free-play mutator glass");
    await page.locator("#title-level").click();
    const glassPressed = await page.locator("#title-mutator-glass").getAttribute("aria-pressed");
    if (glassPressed !== "true") errors.push(`Glass Cannon was not selected (${glassPressed})`);
    const glassStyle = await page.evaluate(() => {
      const chip = document.querySelector("#title-mutator-glass");
      const idle = document.querySelector("#title-mutator-standard");
      const play = document.querySelector("#title-play");
      return {
        glassBorder: chip instanceof HTMLElement ? getComputedStyle(chip).borderTopColor : "",
        glassShadow: chip instanceof HTMLElement ? getComputedStyle(chip).boxShadow : "",
        idleBorder: idle instanceof HTMLElement ? getComputedStyle(idle).borderTopColor : "",
        playBg: play instanceof HTMLElement ? getComputedStyle(play).backgroundColor : "",
      };
    });
    if (glassStyle.idleBorder !== "rgb(0, 229, 255)") {
      errors.push(`unselected mutator border ${glassStyle.idleBorder}`);
    }
    if (glassStyle.glassBorder !== "rgb(255, 46, 159)" || !glassStyle.glassShadow.includes("rgb(255, 46, 159)")) {
      errors.push(`selected mutator style ${JSON.stringify(glassStyle)}`);
    }
    if (glassStyle.playBg !== "rgb(245, 166, 35)") errors.push(`Play fill ${glassStyle.playBg}`);
    step = "play mutated";
    await runSmokeStep(
      "free-play mutator death",
      DEATH_CEILING_MS,
      async () => {
        await playFromTitle(page);
        await waitUntilPlaying(page, "free-play mutator play", STEP_CEILING_MS);
        // The recap checks the mutator and medal lines. A drone hit is not
        // part of that check, and a slow runner can miss the 1 HP player.
        await page.evaluate(() => {
          window.__fragBenchKill = true;
        });
        await waitUntilDead(page, "free-play mutator death");
      },
      async () => {
        await page.goto(`${origin}/?mutator=glass`, { waitUntil: "load", timeout: 20_000 });
        await waitForDrawnFrame(page, "free-play mutator death retry", STEP_CEILING_MS);
      },
    );
    const recap = await page.evaluate(() => ({
      mutator: document.querySelector("#recap-mutator")?.textContent ?? "",
      medal: document.querySelector("#recap-medal")?.textContent ?? "",
      medalHidden: document.querySelector("#recap-medal") instanceof HTMLElement
        ? document.querySelector("#recap-medal").hidden
        : true,
      scores: localStorage.getItem("frag:scores:v1"),
      record: localStorage.getItem("frag:record:v1"),
    }));
    if (recap.mutator !== "Glass Cannon") errors.push(`mutated recap mutator ${JSON.stringify(recap.mutator)}`);
    if (recap.medalHidden || recap.medal !== "BRONZE") {
      errors.push(`mutated recap medal ${JSON.stringify(recap)}`);
    }
    if (recap.scores != null) errors.push(`mutated run wrote scores ${recap.scores}`);
    if (recap.record != null) errors.push(`mutated run wrote record ${recap.record}`);
    await page.setViewportSize({ width: 960, height: 600 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "mutated recap 960x600");
    await page.setViewportSize({ width: 640, height: 360 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "mutated recap 640x360");
    await page.setViewportSize({ width: 1280, height: 720 });
    step = "challenge banner";
    await runSmokeStep("free-play mutator challenge", STEP_CEILING_MS, async () => {
      await page.goto(`${origin}/?level=atrium&seed=4&beat=12&wave=3&mutator=glass`, {
        waitUntil: "load",
        timeout: 20_000,
      });
      await waitForDrawnFrame(page, "free-play mutator challenge", STEP_CEILING_MS);
    });
    const banner = await page.evaluate(() => {
      const line = document.querySelector("#challenge-line");
      return {
        hidden: line instanceof HTMLElement ? line.hidden : true,
        text: line?.textContent ?? "",
      };
    });
    if (banner.hidden || banner.text !== "Beat 12 frags · wave 3 · Atrium · Glass Cannon") {
      errors.push(`mutated challenge banner ${JSON.stringify(banner)}`);
    }
    for (const size of [
      { width: 1280, height: 720 },
      { width: 960, height: 600 },
      { width: 640, height: 360 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        if (card instanceof HTMLElement) card.scrollTop = 0;
      });
      const fit = await page.evaluate(() => {
        const box = (selector) => {
          const el = document.querySelector(selector);
          if (!(el instanceof HTMLElement) || el.hidden) return null;
          const rect = el.getBoundingClientRect();
          return { top: rect.top, left: rect.left, bottom: rect.bottom, right: rect.right };
        };
        const inside = (part) =>
          !!part &&
          part.top >= -1 &&
          part.left >= -1 &&
          part.bottom <= window.innerHeight + 1 &&
          part.right <= window.innerWidth + 1;
        const card = document.querySelector("#title-card");
        return {
          overflowX:
            document.documentElement.scrollWidth > window.innerWidth + 1 ||
            (card instanceof HTMLElement && card.scrollWidth > card.clientWidth + 1),
          word: inside(box("#title-wordmark")),
          play: inside(box("#title-play")),
        };
      });
      if (fit.overflowX) errors.push(`free-play mutator overflow at ${size.width}x${size.height}`);
      if (!fit.word) errors.push(`free-play mutator wordmark clipped at ${size.width}x${size.height}`);
      if (!fit.play) errors.push(`free-play mutator Play clipped at ${size.width}x${size.height}`);
    }
    console.log("free-play mutator picker, mutated death, challenge banner, 960x600 and 640x360");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" | ") : String(error);
    errors.push(`free-play mutator failed at ${step}: ${message}`);
  } finally {
    await context.close();
  }
}

async function readMedalPaceHud(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector);
      if (!(el instanceof HTMLElement)) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        text: (el.textContent ?? "").trim(),
        hidden: el.hidden || style.visibility === "hidden" || style.display === "none",
        color: style.color,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const overlaps = (a, b) =>
      !!a &&
      !!b &&
      !a.hidden &&
      !b.hidden &&
      a.width > 0 &&
      b.width > 0 &&
      a.left < b.right - 0.5 &&
      b.left < a.right - 0.5 &&
      a.top < b.bottom - 0.5 &&
      b.top < a.bottom - 0.5;
    const pace = box("#hud-medal-pace");
    const cross = box("#crosshair");
    const banner = box("#wave-banner");
    const weapons = box("#hud-weapons");
    const wave = box("#hud-wave");
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
      pace,
      inside:
        !!pace &&
        pace.width > 0 &&
        pace.height > 0 &&
        pace.left >= -1 &&
        pace.top >= -1 &&
        pace.right <= window.innerWidth + 1 &&
        pace.bottom <= window.innerHeight + 1,
      overlap: overlaps(pace, cross) || overlaps(pace, banner) || overlaps(pace, weapons) || overlaps(pace, wave),
    };
  });
}

function assertMedalPaceFit(report, errors, label, expected) {
  if (!report?.pace) {
    errors.push(`${label}: medal-pace missing`);
    return;
  }
  if (report.mode !== "play") errors.push(`${label}: hud mode ${report.mode}`);
  if (report.pace.text !== expected) errors.push(`${label}: medal-pace ${JSON.stringify(report.pace.text)}`);
  if (!report.inside) errors.push(`${label}: medal-pace clipped at ${report.width}x${report.height}`);
  if (report.overlap) errors.push(`${label}: medal-pace overlap at ${report.width}x${report.height}`);
}

async function assertMedalPaceHud(browser, errors) {
  const sizes = [
    { width: 1280, height: 720 },
    { width: 960, height: 600 },
    { width: 640, height: 360 },
  ];
  const context = await browser.newContext({ viewport: sizes[0] });
  const page = await context.newPage();
  noteConsole(page, errors, "medal-pace");
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    errors.push(`medal-pace unexpected network request: ${url}`);
  });
  let step = "frag increment";
  try {
    // One atrium boot covers the frag increment, the death, and the restart.
    // The 0/15 atrium checks run after Play Again, which is the same HUD state
    // as a fresh play and drops the extra title load.
    await page.addInitScript(() => {
      window.__fragBenchFrags = 12;
      window.__fragBenchHp = 1;
    });
    await runSmokeStep("medal-pace frag increment", STEP_CEILING_MS, async () => {
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
      await waitForDrawnFrame(page, "medal-pace frag title", STEP_CEILING_MS);
      await playFromTitle(page);
      await waitUntilPlaying(page, "medal-pace frag play", STEP_CEILING_MS);
      await settleFrames(page);
      assertMedalPaceFit(await readMedalPaceHud(page), errors, "medal-pace frag 12", "12/15 BRONZE");
    });

    step = "restart";
    await runSmokeStep(
      "medal-pace death",
      DEATH_CEILING_MS,
      async () => {
        // The recap and the restart are the check. End the 1 HP run directly
        // instead of waiting for a drone hit.
        await page.evaluate(() => {
          window.__fragBenchKill = true;
        });
        await waitUntilDead(page, "medal-pace death");
      },
      async () => {
        await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
        await waitForDrawnFrame(page, "medal-pace death retry", STEP_CEILING_MS);
        await playFromTitle(page);
        await waitUntilPlaying(page, "medal-pace frag play retry", STEP_CEILING_MS);
        await settleFrames(page);
        assertMedalPaceFit(await readMedalPaceHud(page), errors, "medal-pace frag 12", "12/15 BRONZE");
      },
    );
    await waitForRecapArmed(page, "medal-pace recap");
    await page.locator("#play-again").click({ force: true });
    await waitUntilPlaying(page, "medal-pace restart", STEP_CEILING_MS);
    await page.waitForFunction(
      () => (document.querySelector("#hud-medal-pace")?.textContent ?? "").trim() === "0/15 BRONZE",
      undefined,
      { timeout: 5_000 },
    );
    await settleFrames(page);
    assertMedalPaceFit(await readMedalPaceHud(page), errors, "medal-pace restart", "0/15 BRONZE");
    step = "atrium start";
    for (const size of sizes) {
      await page.setViewportSize(size);
      await settleFrames(page);
      assertMedalPaceFit(await readMedalPaceHud(page), errors, `medal-pace atrium ${size.width}x${size.height}`, "0/15 BRONZE");
    }

    step = "yard start";
    await page.addInitScript(() => {
      delete window.__fragBenchFrags;
      delete window.__fragBenchHp;
    });
    await runSmokeStep("medal-pace yard", STEP_CEILING_MS, async () => {
      await page.setViewportSize(sizes[0]);
      await page.goto(`${origin}/?level=yard`, { waitUntil: "load", timeout: 20_000 });
      await waitForDrawnFrame(page, "medal-pace yard title", STEP_CEILING_MS);
      await playFromTitle(page);
      await waitUntilPlaying(page, "medal-pace yard play", STEP_CEILING_MS);
      await settleFrames(page);
      for (const size of sizes) {
        await page.setViewportSize(size);
        await settleFrames(page);
        assertMedalPaceFit(await readMedalPaceHud(page), errors, `medal-pace yard ${size.width}x${size.height}`, "0/12 BRONZE");
      }
    });
    console.log("medal-pace atrium, frag increment, restart, yard, 1280x720 960x600 640x360");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" | ") : String(error);
    errors.push(`medal-pace failed at ${step}: ${message}`);
  } finally {
    await context.close();
  }
}

async function assertBestsOnReload(page, errors) {
  try {
    const before = await page.evaluate(() => localStorage.getItem("frag:scores:v1"));
    if (!before) {
      errors.push("bests reload had no stored run");
      return;
    }
    const stored = JSON.parse(before);
    await page.reload({ waitUntil: "load", timeout: 30_000 });
    await waitForDrawnFrame(page, "bests reload");
    await expectPhase(page, errors, "title", "reload after a run");
    await page.locator("#title-bests").click();
    const shown = await page.evaluate(() => ({
      wave: document.querySelector("#best-wave")?.textContent ?? "",
      frags: document.querySelector("#best-frags")?.textContent ?? "",
      time: document.querySelector("#best-time")?.textContent ?? "",
    }));
    const expected = {
      wave: String(stored.wave),
      frags: String(stored.frags),
      time: formatClock(stored.time),
    };
    if (shown.wave !== expected.wave || shown.frags !== expected.frags || shown.time !== expected.time) {
      errors.push(`bests after a run ${JSON.stringify(shown)} expected ${JSON.stringify(expected)}`);
    } else {
      console.log(`bests after a run wave ${shown.wave} frags ${shown.frags} time ${shown.time}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`bests after a run failed: ${message}`);
  }
}

function copyOgArtifacts() {
  try {
    const artifacts = "/opt/cursor/artifacts";
    fs.mkdirSync(artifacts, { recursive: true });
    for (const name of ["atrium", "yard"]) {
      fs.copyFileSync(path.join(root, "public/og", `${name}.png`), path.join(artifacts, `og-${name}.png`));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`og artifact copy skipped: ${message}`);
  }
}

async function readSpots(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const drones = canvas instanceof HTMLCanvasElement ? canvas.fragDrones : null;
    const pose = canvas instanceof HTMLCanvasElement ? canvas.fragPose : null;
    return {
      y: typeof pose?.y === "number" ? pose.y : null,
      count: drones?.count ?? null,
      spots: (drones?.drones ?? [])
        .filter((drone) => drone.alive)
        .map((drone) => [drone.x, drone.y, drone.z]),
    };
  });
}

function sameSpots(a, b) {
  if (!a || !b || a.spots.length !== b.spots.length || a.spots.length === 0) return false;
  for (let i = 0; i < a.spots.length; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      if (Math.abs(a.spots[i][k] - b.spots[i][k]) > 1e-3) return false;
    }
  }
  return true;
}

function bootMark() {
  const canvas = document.querySelector("canvas");
  const stats = canvas instanceof HTMLCanvasElement ? canvas.fragStats : null;
  const sim = canvas instanceof HTMLCanvasElement && canvas.fragSim ? canvas.fragSim.sim : Number.NaN;
  const drawn = !!stats && stats.calls > 0;
  let mark = "waiting";
  if (document.querySelector("#title-play")) mark = "title";
  if (canvas) mark = "canvas";
  if (stats) mark = "stats";
  if (drawn) mark = "drawn";
  return {
    mark,
    drawn,
    sim: typeof sim === "number" ? sim : Number.NaN,
    calls: stats ? stats.calls : 0,
  };
}

// The title does not advance sim, so the first frame is a render milestone.
// A stall is "no new milestone and no sim", not a fixed deadline on the draw.
async function waitForDrawnFrame(page, label, ceilingMs = SIM_CEILING_MS) {
  const started = Date.now();
  let lastMark = "";
  let lastAdvance = started;
  let lastSim = Number.NEGATIVE_INFINITY;
  for (;;) {
    const sample = await page.evaluate(bootMark);
    if (sample.drawn) return sample;
    const now = Date.now();
    const sim = simOf(sample);
    if (sample.mark !== lastMark || (sim != null && sim > lastSim)) {
      lastMark = sample.mark;
      if (sim != null) lastSim = sim;
      lastAdvance = now;
    }
    if (now - lastAdvance >= SIM_STALL_MS) {
      throw new Error(`${label}: boot stalled at ${lastMark || "waiting"}`);
    }
    if (now - started >= ceilingMs) {
      throw new Error(`${label}: boot ceiling at ${lastMark || "waiting"} sim ${Number.isFinite(lastSim) ? lastSim : "missing"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Same stall budget as the first frame, and the canvas has to be visible.
// A committed document can sit on the yard URL before main.ts appends one.
async function waitForBootedCanvas(page, label) {
  const started = Date.now();
  let lastMark = "";
  let lastAdvance = started;
  let lastSim = Number.NEGATIVE_INFINITY;
  for (;;) {
    let sample = null;
    try {
      sample = await page.evaluate(bootMark);
    } catch {
      sample = null;
    }
    let visible = false;
    try {
      visible = await page.locator("canvas").first().isVisible();
    } catch {
      visible = false;
    }
    if (sample?.drawn && visible) return sample;
    const now = Date.now();
    const mark = sample?.mark || "navigating";
    const sim = sample ? simOf(sample) : null;
    if (mark !== lastMark || (sim != null && sim > lastSim)) {
      lastMark = mark;
      if (sim != null) lastSim = sim;
      lastAdvance = now;
    }
    if (now - lastAdvance >= SIM_STALL_MS) {
      throw new Error(`${label}: boot stalled at ${lastMark || "waiting"}`);
    }
    if (now - started >= SIM_CEILING_MS) {
      throw new Error(`${label}: boot ceiling at ${lastMark || "waiting"} sim ${Number.isFinite(lastSim) ? lastSim : "missing"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function waitUntilPlaying(page, label, ceilingMs = SIM_CEILING_MS) {
  return waitForSimGoal(
    page,
    () =>
      page.evaluate(() => {
        const canvas = document.querySelector("canvas");
        const sim = canvas instanceof HTMLCanvasElement && canvas.fragSim ? canvas.fragSim.sim : Number.NaN;
        return {
          sim: typeof sim === "number" ? sim : Number.NaN,
          playing: document.querySelector("#app-shell")?.getAttribute("data-phase") === "playing",
        };
      }),
    (live) => live.playing,
    label,
    ceilingMs,
  );
}

async function openChallenge(browser, url, label) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    // Console errors and third-party requests from every attempt count,
    // including the navigation that is about to be retried.
    noteConsole(page, errors, label);
    page.on("request", (request) => {
      const req = request.url();
      if (req.startsWith(`${origin}/`) || req === origin || req.startsWith(`${devOrigin}/`) || req === devOrigin || req.startsWith("data:")) return;
      errors.push(`${label} unexpected network request: ${req}`);
    });
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    } catch (error) {
      lastError = error;
      await page.close().catch(() => {});
      if (retryChallengeNavigation(attempt, error)) continue;
      break;
    }
    try {
      await waitForDrawnFrame(page, label);
      return page;
    } catch (error) {
      // A boot or draw stall is not a navigation timeout. Fail this attempt.
      lastError = error;
      await page.close().catch(() => {});
      break;
    }
  }
  const message = lastError instanceof Error ? lastError.message.split("\n")[0] : String(lastError);
  throw new Error(`${label}: ${message}`);
}

async function assertChallenge(browser, errors) {
  copyOgArtifacts();
  let page;
  try {
    page = await openChallenge(
      browser,
      `${origin}/?level=yard&seed=8&beat=14&wave=5`,
      "challenge",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`challenge link failed: ${message}`);
    return;
  }
  try {
    const title = await page.evaluate(() => {
      const line = document.querySelector("#challenge-line");
      return {
        text: line?.textContent ?? "",
        hidden: line instanceof HTMLElement ? line.hidden : true,
        html: line instanceof HTMLElement ? line.innerHTML : "",
      };
    });
    const expected = challengeLine("yard", 14, 5);
    if (title.hidden || title.text !== expected || title.html !== expected) {
      errors.push(`challenge title is ${JSON.stringify(title)}`);
    }
    await capturePage(page, "challenge-title.png");
    const first = await readSpots(page);
    await playFromTitle(page);
    await waitUntilPlaying(page, "challenge play");
    await assertNoGa(page, errors, "challenge play");
    const played = await readSpots(page);
    if (!(Math.abs((played.y ?? 99) - YARD_DECK_Y) < 0.05)) {
      errors.push(`challenge play was not the yard (y ${played.y})`);
    }
    await page.close();
    const again = await openChallenge(browser, `${origin}/?level=yard&seed=8&beat=14&wave=5`, "challenge-replay");
    let second;
    try {
      second = await readSpots(again);
    } finally {
      await again.close();
    }
    const otherPage = await openChallenge(browser, `${origin}/?level=yard&seed=9&beat=14&wave=5`, "challenge-other");
    let other;
    try {
      other = await readSpots(otherPage);
    } finally {
      await otherPage.close();
    }
    if (!sameSpots(first, second)) errors.push(`seed 8 yard spawns differed ${JSON.stringify(first)} / ${JSON.stringify(second)}`);
    if (sameSpots(first, other)) errors.push("seed 8 and seed 9 yard spawns matched");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`challenge link failed: ${message}`);
  } finally {
    await page.close().catch(() => {});
  }

  let malformed;
  try {
    malformed = await openChallenge(
      browser,
      `${origin}/?level=%3Cscript%3Ealert(1)%3C/script%3E&seed=-1&beat=abc&wave=999999999999999`,
      "challenge-bad",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`malformed challenge failed: ${message}`);
    return;
  }
  try {
    const bad = await malformed.evaluate(() => {
      const line = document.querySelector("#challenge-line");
      return {
        text: line?.textContent ?? "",
        hidden: line instanceof HTMLElement ? line.hidden : true,
        leaked: document.documentElement.innerHTML.includes("alert(1)"),
        y: document.querySelector("canvas") instanceof HTMLCanvasElement ? document.querySelector("canvas").fragPose?.y : null,
      };
    });
    if (!bad.hidden || bad.text !== "" || bad.leaked) errors.push(`malformed challenge rendered ${JSON.stringify(bad)}`);
    if (!(Math.abs((bad.y ?? 99) - GROUND_Y) < 0.05)) errors.push(`malformed level was not the atrium (y ${bad.y})`);
    const huge = await openChallenge(
      browser,
      `${origin}/?level=nope&seed=-1&beat=999999999999&wave=-4`,
      "challenge-huge",
    );
    try {
      const shown = await huge.evaluate(() => {
        const line = document.querySelector("#challenge-line");
        return { text: line?.textContent ?? "", html: line instanceof HTMLElement ? line.innerHTML : "" };
      });
      const clamped = challengeLine("atrium", 9999, 1);
      if (shown.text !== clamped || shown.html !== clamped || shown.text.includes("999999999999")) {
        errors.push(`clamped challenge rendered ${JSON.stringify(shown)}`);
      }
      await playFromTitle(huge);
      await waitUntilPlaying(huge, "challenge-huge play");
    } finally {
      await huge.close();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`malformed challenge failed: ${message}`);
  } finally {
    await malformed.close();
  }
}

async function armCopyCapture(page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.evaluate(() => {
    window.__fragCopied = "";
    const remember = (text) => {
      window.__fragCopied = String(text);
    };
    const clip = navigator.clipboard;
    if (clip && typeof clip.writeText === "function") {
      const orig = clip.writeText.bind(clip);
      clip.writeText = async (text) => {
        remember(text);
        return orig(text);
      };
    } else {
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (text) => remember(text) },
        });
      } catch {
        // The fallback field still shows the line.
      }
    }
  });
}

async function assertBeatZero(browser, errors, base, kill) {
  let page;
  try {
    page = await openChallenge(browser, `${base}/?seed=4&beat=0&wave=1`, "beat-zero");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`beat=0 failed: ${message}`);
    return;
  }
  try {
    const title = await page.evaluate(() => {
      const line = document.querySelector("#challenge-line");
      return {
        text: line?.textContent ?? "",
        hidden: line instanceof HTMLElement ? line.hidden : true,
        html: line instanceof HTMLElement ? line.innerHTML : "",
      };
    });
    if (!title.hidden || title.text !== "" || title.html !== "") {
      errors.push(`beat=0 challenge line rendered ${JSON.stringify(title)}`);
    }
    const seeded = await readSpots(page);
    const plain = await openChallenge(browser, `${base}/?seed=4`, "beat-zero-seed");
    let plainSpots;
    try {
      plainSpots = await readSpots(plain);
    } finally {
      await plain.close();
    }
    if (!sameSpots(seeded, plainSpots)) {
      errors.push(`beat=0 did not play seed 4 (${JSON.stringify(seeded)} / ${JSON.stringify(plainSpots)})`);
    }
    await playFromTitle(page);
    await waitUntilPlaying(page, "beat-zero");
    const y = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement ? canvas.fragPose?.y : null;
    });
    if (!(Math.abs((y ?? 99) - GROUND_Y) < 0.05)) errors.push(`beat=0 play y is ${y}`);
    if (!kill) return;
    const killed = await page.evaluate(() => {
      if (typeof window.__fragDamage !== "function") return false;
      window.__fragDamage(500);
      return true;
    });
    if (!killed) {
      errors.push("beat=0 damage hook missing");
      return;
    }
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const verdict = document.querySelector("#recap-challenge");
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
            text: verdict?.textContent ?? "",
            hidden: verdict instanceof HTMLElement ? verdict.hidden : true,
          };
        }),
      (live) => live.dead,
      "beat-zero",
    );
    const recap = await page.evaluate(() => {
      const verdict = document.querySelector("#recap-challenge");
      return {
        text: verdict?.textContent ?? "",
        hidden: verdict instanceof HTMLElement ? verdict.hidden : true,
        html: verdict instanceof HTMLElement ? verdict.innerHTML : "",
      };
    });
    if (!recap.hidden || recap.text !== "" || recap.html !== "") {
      errors.push(`beat=0 recap rendered a verdict ${JSON.stringify(recap)}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`beat=0 failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function assertZeroFragRecap(browser, errors) {
  const page = await openChallenge(browser, `${devOrigin}/?level=yard`, "zero-frag");
  try {
    await playFromTitle(page);
    await waitUntilPlaying(page, "zero-frag");
    const killed = await page.evaluate(() => {
      if (typeof window.__fragDamage !== "function") return false;
      window.__fragDamage(500);
      return true;
    });
    if (!killed) {
      errors.push("zero-frag damage hook missing");
      return;
    }
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const note = document.querySelector("#recap-unrecorded");
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
            note: note?.textContent ?? "",
            noteHidden: note instanceof HTMLElement ? note.hidden : true,
          };
        }),
      (live) => live.dead && live.noteHidden === false && live.note === "No frags — no best recorded",
      "zero-frag",
    );
    const recap = await page.evaluate(() => {
      const badges = [...document.querySelectorAll("#death-recap .recap-badge")];
      const note = document.querySelector("#recap-unrecorded");
      return {
        badges: badges.map((badge) => (badge instanceof HTMLElement ? badge.hidden : true)),
        note: note?.textContent ?? "",
        noteHtml: note instanceof HTMLElement ? note.innerHTML : "",
        stored: Object.keys(localStorage),
        copy: (document.querySelector("#copy-score")?.textContent ?? "").trim(),
        saveHidden: document.querySelector("#save-card") instanceof HTMLElement
          ? document.querySelector("#save-card").hidden
          : null,
        frags: document.querySelector("#recap-frags")?.textContent ?? "",
      };
    });
    if (recap.badges.length !== 3 || recap.badges.some((hidden) => hidden !== true)) {
      errors.push(`zero-frag badges ${JSON.stringify(recap.badges)}`);
    }
    if (recap.note !== "No frags — no best recorded" || recap.noteHtml !== recap.note) {
      errors.push(`zero-frag note ${JSON.stringify({ note: recap.note, html: recap.noteHtml })}`);
    }
    if (recap.stored.length !== 0) errors.push(`zero-frag stored ${recap.stored.join(",")}`);
    if (recap.copy !== "Copy link") errors.push(`zero-frag copy label ${JSON.stringify(recap.copy)}`);
    if (recap.saveHidden !== true) errors.push(`zero-frag Save card hidden ${JSON.stringify(recap.saveHidden)}`);
    if (recap.frags !== "0 frags") errors.push(`zero-frag count ${JSON.stringify(recap.frags)}`);
    await capturePage(page, "zero-frag-recap.png");
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await armCopyCapture(page);
    await page.locator("#copy-score").click({ force: true });
    try {
      await page.waitForFunction(
        () => {
          const label = (document.querySelector("#copy-score")?.textContent ?? "").trim().toLowerCase();
          const line = document.querySelector("#copy-score-line");
          const shown = line instanceof HTMLInputElement && line.hidden === false && line.value.length > 0;
          return label === "copied" || shown || (typeof window.__fragCopied === "string" && window.__fragCopied.length > 0);
        },
        undefined,
        { timeout: 2_000, polling: 50 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`zero-frag copy did not settle: ${message}`);
    }
    const copied = await page.evaluate(async () => {
      const line = document.querySelector("#copy-score-line");
      const field = line instanceof HTMLInputElement && line.hidden === false ? line.value : "";
      const captured = typeof window.__fragCopied === "string" ? window.__fragCopied : "";
      if (captured || field) return captured || field;
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
        try {
          return await navigator.clipboard.readText();
        } catch {
          return "";
        }
      }
      return "";
    });
    if (copied !== "https://frag.n6s.ai/?level=yard\nTry FRAG — Coolant Yard") {
      errors.push(`zero-frag copy is ${JSON.stringify(copied)}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`zero-frag failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function assertRecapMedalDaily(browser, errors) {
  const page = await openChallenge(browser, `${origin}/`, "recap-daily-cta");
  try {
    await playFromTitle(page);
    await waitUntilPlaying(page, "recap-daily-cta");
    // This check is the recap layout and the Play Daily button, not the death.
    await page.evaluate(() => {
      window.__fragBenchKill = true;
    });
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
          };
        }),
      (live) => live.dead,
      "recap-daily-cta",
    );
    const recap = await page.evaluate(() => {
      const gap = document.querySelector("#recap-medal-gap");
      const playDaily = document.querySelector("#play-daily");
      const playAgain = document.querySelector("#play-again");
      const dailyStyle = playDaily instanceof HTMLElement ? getComputedStyle(playDaily) : null;
      const againStyle = playAgain instanceof HTMLElement ? getComputedStyle(playAgain) : null;
      const fragsText = document.querySelector("#recap-frags")?.textContent ?? "";
      const frags = Number.parseInt(fragsText, 10);
      return {
        gap: gap?.textContent ?? "",
        gapHidden: gap instanceof HTMLElement ? gap.hidden : true,
        playDailyHidden: playDaily instanceof HTMLElement ? playDaily.hidden : true,
        playDailyLabel: (playDaily?.textContent ?? "").trim(),
        playAgainLabel: (playAgain?.textContent ?? "").trim(),
        dailyBorder: dailyStyle?.borderTopColor ?? "",
        dailyFill: dailyStyle?.backgroundColor ?? "",
        dailyColor: dailyStyle?.color ?? "",
        dailyTransform: dailyStyle?.textTransform ?? "",
        againFill: againStyle?.backgroundColor ?? "",
        frags: Number.isFinite(frags) ? frags : 0,
        debug: typeof window.__fragDamage === "function",
      };
    });
    const expectedGap = medalGapLine("atrium", recap.frags);
    if (recap.debug) errors.push("recap-daily-cta ran against a debug build");
    if (recap.gapHidden || recap.gap !== expectedGap) {
      errors.push(`free-play medal gap ${JSON.stringify(recap.gap)} expected ${JSON.stringify(expectedGap)} hidden ${recap.gapHidden}`);
    }
    if (recap.playDailyHidden) errors.push("Play Daily stayed hidden after a free-play death");
    if (recap.playDailyLabel !== "Play Daily") errors.push(`Play Daily label ${JSON.stringify(recap.playDailyLabel)}`);
    if (recap.playAgainLabel !== "Play again") errors.push(`Play again label ${JSON.stringify(recap.playAgainLabel)}`);
    if (recap.dailyTransform !== "uppercase") errors.push(`Play Daily transform ${recap.dailyTransform}`);
    if (recap.dailyBorder !== "rgb(0, 229, 255)") errors.push(`Play Daily border ${recap.dailyBorder}`);
    if (recap.dailyColor !== "rgb(244, 246, 251)") errors.push(`Play Daily color ${recap.dailyColor}`);
    if (recap.againFill !== "rgb(245, 166, 35)") errors.push(`Play again fill ${recap.againFill}`);
    await page.setViewportSize({ width: 960, height: 600 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "recap-daily-cta 960x600");
    await page.setViewportSize({ width: 640, height: 360 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "recap-daily-cta 640x360");
    await page.setViewportSize({ width: 1280, height: 720 });
    await settleFrames(page);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await page.locator("#play-daily").click({ force: true });
    const today = utcDateKey(new Date());
    const expected = dailyQuery(today);
    try {
      await page.waitForFunction(
        (query) => location.search.replace(/^\?/, "") === query,
        expected,
        { timeout: 15_000, polling: 50 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`Play Daily did not open today's Daily (${page.url()}): ${message}`);
      return;
    }
    const landed = new URL(page.url());
    if (landed.searchParams.get("daily") !== today) {
      errors.push(`Play Daily url date ${landed.searchParams.get("daily")}`);
    }
    if (`${landed.searchParams.get("level")}&${landed.searchParams.get("seed")}&${landed.searchParams.get("daily")}` !==
      `${new URLSearchParams(expected).get("level")}&${new URLSearchParams(expected).get("seed")}&${today}`) {
      errors.push(`Play Daily url ${landed.search} expected ${expected}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`recap-daily-cta failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function readCopiedLine(page) {
  return page.evaluate(async () => {
    const line = document.querySelector("#copy-score-line");
    const field = line instanceof HTMLInputElement && line.hidden === false ? line.value : "";
    const captured = typeof window.__fragCopied === "string" ? window.__fragCopied : "";
    if (captured || field) return captured || field;
    if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
      try {
        return await navigator.clipboard.readText();
      } catch {
        return "";
      }
    }
    return "";
  });
}

function acceptsCountdown(text, nowMs) {
  if (typeof text !== "string" || text.length === 0) return false;
  return [nowMs - 60_000, nowMs, nowMs + 60_000].some((stamp) => text === nextDailyLine(new Date(stamp)));
}

function dailySeed(day, streak) {
  return JSON.stringify({
    day,
    best: { frags: 2, wave: 1, time: 5 },
    currentStreak: streak,
    longestStreak: streak,
  });
}

function readDailyFit() {
  const card = document.querySelector("#title-card");
  if (card instanceof HTMLElement) card.scrollTop = 0;
  const word = document.querySelector("#title-wordmark");
  const wordRect = word instanceof HTMLElement ? word.getBoundingClientRect() : null;
  const cardRect = card instanceof HTMLElement ? card.getBoundingClientRect() : null;
  const row = (selector) => {
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;
    const hidden = el.hidden || el.closest("[hidden]") !== null;
    if (!hidden) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    return {
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      hidden,
      px: Number.parseFloat(getComputedStyle(el).fontSize),
      inside:
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= -1 &&
        rect.left >= -1 &&
        rect.bottom <= window.innerHeight + 1 &&
        rect.right <= window.innerWidth + 1,
    };
  };
  const inside = (rect) =>
    !!rect &&
    rect.height > 0 &&
    rect.top >= -1 &&
    rect.left >= -1 &&
    rect.bottom <= window.innerHeight + 1 &&
    rect.right <= window.innerWidth + 1;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    wordInside: inside(wordRect),
    cardInside: inside(cardRect),
    title: row("#daily-title"),
    countdown: row("#daily-countdown"),
    keep: row("#daily-keep"),
    stored: localStorage.getItem("frag:daily:v1"),
  };
}

function assertDailyFit(report, errors, label) {
  if (!report) {
    errors.push(`${label}: daily fit missing`);
    return;
  }
  if (!report.wordInside) errors.push(`${label}: wordmark clipped at ${report.width}x${report.height}`);
  if (!report.cardInside) errors.push(`${label}: title card clipped at ${report.width}x${report.height}`);
  for (const row of [report.title, report.countdown, report.keep]) {
    if (!row || row.hidden) continue;
    if (!(row.px >= 14)) errors.push(`${label}: ${JSON.stringify(row.text)} is ${row.px}px`);
    if (!row.inside) errors.push(`${label}: ${JSON.stringify(row.text)} clipped at ${report.width}x${report.height}`);
  }
}

function readRecapFit() {
  const root = document.querySelector("#death-recap");
  if (root instanceof HTMLElement) root.scrollTop = 0;
  const rows = [];
  for (const selector of [
    "#recap-medal-gap",
    "#recap-daily",
    "#recap-streak",
    "#recap-next",
    "#recap-keep",
    "#play-again",
    "#play-daily",
    "#copy-score",
    "#save-card",
    "#recap-title",
    ".recap-hint",
  ]) {
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) {
      rows.push({ selector, missing: true, hidden: true, text: "", px: 0, inside: false });
      continue;
    }
    const hidden = el.hidden || getComputedStyle(el).display === "none";
    if (!hidden) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    rows.push({
      selector,
      missing: false,
      hidden,
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      px: Number.parseFloat(getComputedStyle(el).fontSize),
      inside:
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= -1 &&
        rect.left >= -1 &&
        rect.bottom <= window.innerHeight + 1 &&
        rect.right <= window.innerWidth + 1,
    });
  }
  const recap = root instanceof HTMLElement ? root : null;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    rows,
    overflowX: recap ? recap.scrollWidth > recap.clientWidth + 1 : true,
    pageOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
}

function assertRecapInside(report, errors, label) {
  if (!report) {
    errors.push(`${label}: recap fit missing`);
    return;
  }
  if (report.overflowX) errors.push(`${label}: #death-recap horizontal overflow at ${report.width}x${report.height}`);
  if (report.pageOverflowX) errors.push(`${label}: page horizontal overflow at ${report.width}x${report.height}`);
  for (const row of report.rows ?? []) {
    if (row.missing) {
      errors.push(`${label}: ${row.selector} missing`);
      continue;
    }
    if (row.hidden) continue;
    if (!(row.px >= 14)) errors.push(`${label}: ${row.selector} is ${row.px}px`);
    if (!row.inside) errors.push(`${label}: ${row.selector} clipped at ${report.width}x${report.height}`);
  }
}

async function assertDailyPaintsQuiet(page, errors, label) {
  await page.evaluate(() => {
    const host = window;
    if (host.__fragDailyFrameWatch) return;
    host.__fragDailyFrameWatch = 0;
    const step = () => {
      host.__fragDailyFrameWatch += 1;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  const started = Date.now();
  let lastFrames = -1;
  let lastAdvance = started;
  let sample = { frames: 0, paints: 0, startPaints: 0 };
  const startPaints = await page.evaluate(() => (typeof window.__fragDailyPaints === "number" ? window.__fragDailyPaints : 0));
  for (;;) {
    sample = await page.evaluate(() => ({
      frames: window.__fragDailyFrameWatch ?? 0,
      paints: typeof window.__fragDailyPaints === "number" ? window.__fragDailyPaints : 0,
    }));
    if (sample.frames >= 8) break;
    const now = Date.now();
    if (sample.frames > lastFrames) {
      lastFrames = sample.frames;
      lastAdvance = now;
    } else if (now - lastAdvance >= SIM_STALL_MS) {
      errors.push(`${label}: daily paint watch stalled at ${sample.frames} frames`);
      return;
    }
    if (now - started >= SIM_CEILING_MS) {
      errors.push(`${label}: daily paint watch ceiling at ${sample.frames} frames`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const elapsed = Date.now() - started;
  const allowed = Math.floor(elapsed / 60_000) + 1;
  const delta = sample.paints - startPaints;
  if (delta > allowed) {
    errors.push(`${label}: daily text painted ${delta} times across ${sample.frames} frames in ${elapsed}ms`);
  }
}

async function assertDailyRun(browser, errors) {
  const now = new Date();
  const today = utcDateKey(now);
  const roll = dailyRoll(today);
  const expectedTitle = dailyTitle(now, 0);
  let page;
  try {
    page = await openChallenge(browser, `${devOrigin}/`, "daily");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`daily run failed: ${message}`);
    return;
  }
  try {
    const title = await page.evaluate(() => {
      const line = document.querySelector("#daily-line");
      const button = document.querySelector("#title-daily");
      return {
        text: line?.textContent ?? "",
        px: line instanceof HTMLElement ? Number.parseFloat(getComputedStyle(line).fontSize) : 0,
        label: (button?.textContent ?? "").trim(),
        focusable: button instanceof HTMLElement && button.hasAttribute("data-title-focus"),
      };
    });
    const expectedLine = `${expectedTitle} · ${mutatorLabel(roll.mutator)}`;
    if (title.text !== expectedLine) errors.push(`daily title is ${JSON.stringify(title.text)} expected ${expectedLine}`);
    if (!(title.px >= 14)) errors.push(`daily line is ${title.px}px`);
    if (title.label !== "Daily") errors.push(`daily button is ${JSON.stringify(title.label)}`);
    if (!title.focusable) errors.push("daily button is not keyboard-reachable");
    await page.locator("#title-play").focus();
    await page.keyboard.press("ArrowDown");
    const focused = await page.evaluate(() => document.activeElement?.id ?? "");
    if (focused !== "title-daily") errors.push(`arrow from Play focused ${focused}`);
    await page.locator("#title-daily").click();
    await waitForDrawnFrame(page, "daily");
    const landed = new URL(page.url());
    if (landed.searchParams.get("daily") !== today) {
      errors.push(`daily url date ${landed.searchParams.get("daily")}`);
    }
    if (landed.searchParams.get("level") !== roll.level || landed.searchParams.get("seed") !== String(roll.seed)) {
      errors.push(`daily url ${landed.search} expected ${roll.level} ${roll.seed}`);
    }
    const shown = await page.evaluate(() => document.querySelector("#daily-line")?.textContent ?? "");
    if (shown !== expectedLine) errors.push(`daily title after navigation ${JSON.stringify(shown)}`);
    await assertDailyPaintsQuiet(page, errors, "daily title");
    assertTitleDraw(await readTitleDraw(page), errors, "daily");
    await capturePage(page, "daily-title.png");
    await playFromTitle(page);
    await waitUntilPlaying(page, "daily");
    const y = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement ? canvas.fragPose?.y : null;
    });
    const deck = roll.level === "yard" ? YARD_DECK_Y : GROUND_Y;
    if (!(Math.abs((y ?? 99) - deck) < 0.05)) errors.push(`daily play y is ${y} for ${roll.level}`);
    const granted = await page.evaluate(() => {
      const run = window.__fragRun;
      if (!run || typeof run.grantFrags !== "function") return 0;
      return run.grantFrags(1);
    });
    if (!(granted >= 1)) {
      errors.push(`daily frag grant returned ${granted}`);
      return;
    }
    const killed = await page.evaluate(() => {
      if (typeof window.__fragDamage !== "function") return false;
      window.__fragDamage(500);
      return true;
    });
    if (!killed) {
      errors.push("daily damage hook missing");
      return;
    }
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const best = document.querySelector("#recap-daily");
          const streak = document.querySelector("#recap-streak");
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
            bestHidden: best instanceof HTMLElement ? best.hidden : true,
            streak: streak?.textContent ?? "",
          };
        }),
      (live) => live.dead && live.bestHidden === false && live.streak === "streak 1",
      "daily",
    );
    const recap = await page.evaluate(() => {
      const best = document.querySelector("#recap-daily");
      const streak = document.querySelector("#recap-streak");
      return {
        best: best?.textContent ?? "",
        bestHtml: best instanceof HTMLElement ? best.innerHTML : "",
        streak: streak?.textContent ?? "",
        frags: document.querySelector("#recap-frags")?.textContent ?? "",
        stored: localStorage.getItem("frag:daily:v1"),
      };
    });
    if (recap.frags !== "1 frag") errors.push(`daily recap frags ${JSON.stringify(recap.frags)}`);
    if (!recap.best.startsWith("Daily best · 1 frag") || recap.bestHtml !== recap.best) {
      errors.push(`daily best line ${JSON.stringify(recap)}`);
    }
    if (recap.streak !== "streak 1") errors.push(`daily streak line ${JSON.stringify(recap.streak)}`);
    const dailyCta = await page.evaluate(() => {
      const gap = document.querySelector("#recap-medal-gap");
      const playDaily = document.querySelector("#play-daily");
      return {
        gap: gap?.textContent ?? "",
        gapHidden: gap instanceof HTMLElement ? gap.hidden : true,
        playDailyHidden: playDaily instanceof HTMLElement ? playDaily.hidden : true,
      };
    });
    if (dailyCta.gapHidden || !dailyCta.gap) errors.push(`daily recap medal gap ${JSON.stringify(dailyCta)}`);
    if (dailyCta.playDailyHidden !== true) errors.push("Play Daily stayed visible after today's Daily");
    const hooked = await page.evaluate(() => {
      const next = document.querySelector("#recap-next");
      const keep = document.querySelector("#recap-keep");
      return {
        next: next?.textContent ?? "",
        nextHidden: next instanceof HTMLElement ? next.hidden : true,
        keep: keep?.textContent ?? "",
        keepHidden: keep instanceof HTMLElement ? keep.hidden : true,
        now: Date.now(),
        keys: Object.keys(localStorage).sort(),
      };
    });
    if (hooked.nextHidden || !acceptsCountdown(hooked.next, hooked.now)) {
      errors.push(`daily countdown is ${JSON.stringify(hooked.next)} hidden ${hooked.nextHidden}`);
    }
    if (!hooked.keepHidden || hooked.keep !== "") {
      errors.push(`streak 1 showed a keep line ${JSON.stringify(hooked.keep)}`);
    }
    const dailyKeys = new Set(["frag:contracts:v1", "frag:daily:v1", "frag:record:v1", "frag:scores:v1"]);
    const extraKeys = hooked.keys.filter((key) => !dailyKeys.has(key));
    const missingDaily = ["frag:contracts:v1", "frag:daily:v1", "frag:record:v1", "frag:scores:v1"].filter((key) => !hooked.keys.includes(key));
    if (extraKeys.length > 0 || missingDaily.length > 0) {
      errors.push(`daily storage keys ${hooked.keys.join(", ")}`);
    }
    assertRecapInside(await page.evaluate(readRecapFit), errors, "daily recap 1280x720");
    await page.setViewportSize({ width: 390, height: 844 });
    await settleFrames(page);
    assertRecapInside(await page.evaluate(readRecapFit), errors, "daily recap 390x844");
    await page.setViewportSize({ width: 1280, height: 720 });
    await settleFrames(page);
    let saved = null;
    try {
      saved = JSON.parse(recap.stored ?? "");
    } catch {
      saved = null;
    }
    if (!saved || saved.currentStreak !== 1 || saved.best?.frags !== 1 || saved.day !== today) {
      errors.push(`daily storage ${recap.stored}`);
    }
    await capturePage(page, "daily-recap.png");
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await armCopyCapture(page);
    await page.locator("#copy-score").click({ force: true });
    try {
      await page.waitForFunction(
        () => {
          const label = (document.querySelector("#copy-score")?.textContent ?? "").trim().toLowerCase();
          const line = document.querySelector("#copy-score-line");
          const shown = line instanceof HTMLInputElement && line.hidden === false && line.value.includes("daily=");
          return (
            label === "copied" ||
            shown ||
            (typeof window.__fragCopied === "string" && window.__fragCopied.includes("daily="))
          );
        },
        undefined,
        { timeout: 2_000, polling: 50 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`daily copy did not settle: ${message}`);
    }
    const copied = await readCopiedLine(page);
    const [copiedUrl, copiedLine, copiedMutator] = copied.split("\n");
    const expectedUrl = `https://frag.n6s.ai/?level=${roll.level}&seed=${roll.seed}&beat=1&wave=1&daily=${today}&mutator=${roll.mutator}`;
    if (
      copiedUrl !== expectedUrl ||
      !/^FRAG — Wave 1 \| 1 frag \| \d{2}:\d{2}$/.test(copiedLine ?? "") ||
      copiedMutator !== mutatorLabel(roll.mutator)
    ) {
      errors.push(`daily copy is ${JSON.stringify(copied)}`);
    }
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
    await waitForDrawnFrame(page, "daily return");
    const returned = await page.evaluate(() => ({
      title: document.querySelector("#daily-title")?.textContent ?? "",
      countdown: document.querySelector("#daily-countdown")?.textContent ?? "",
      countdownHidden:
        document.querySelector("#daily-countdown") instanceof HTMLElement
          ? document.querySelector("#daily-countdown").hidden
          : true,
      keepHidden:
        document.querySelector("#daily-keep") instanceof HTMLElement
          ? document.querySelector("#daily-keep").hidden
          : true,
      now: Date.now(),
    }));
    const returnedDay = new Date(returned.now);
    const startedDay = now;
    const rolled = utcDateKey(returnedDay) !== utcDateKey(startedDay);
    if (returned.title !== dailyTitle(returnedDay, 1)) {
      errors.push(`daily title after the run is ${JSON.stringify(returned.title)}`);
    }
    if (rolled) {
      // The run finished on the next UTC day. Yesterday's streak is not today's
      // daily, so the title hides the countdown until today's run is played.
      if (!returned.countdownHidden || returned.countdown !== "") {
        errors.push(`title countdown after the run is ${JSON.stringify(returned.countdown)}`);
      }
    } else if (returned.countdownHidden || !acceptsCountdown(returned.countdown, returned.now)) {
      errors.push(`title countdown after the run is ${JSON.stringify(returned.countdown)}`);
    }
    if (!returned.keepHidden) errors.push("title keep line showed for streak 1");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`daily run failed: ${message}`);
  } finally {
    await page.close();
  }
}

async function openHookPage(context, errors, label, seed, url) {
  const page = await context.newPage();
  noteConsole(page, errors, label);
  page.on("request", (request) => {
    const req = request.url();
    if (req.startsWith(`${origin}/`) || req === origin || req.startsWith(`${devOrigin}/`) || req === devOrigin || req.startsWith("data:")) return;
    errors.push(`${label} unexpected network request: ${req}`);
  });
  await page.addInitScript((raw) => {
    localStorage.setItem("frag:daily:v1", raw);
  }, seed);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await waitForDrawnFrame(page, label);
  return page;
}

async function assertDailyHook(browser, errors) {
  const now = new Date();
  const today = utcDateKey(now);
  const yesterday = previousUtcDay(today);
  const seed = dailySeed(yesterday, 2);
  const roll = dailyRoll(today);
  let context = null;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const risk = await openHookPage(context, errors, "daily-risk", seed, `${devOrigin}/`);
    try {
      const fit = await risk.evaluate(readDailyFit);
      if (fit.stored !== seed) errors.push(`risk load rewrote daily storage ${fit.stored}`);
      if (fit.title?.text !== "Streak 2 · play today to keep it" || fit.title.hidden) {
        errors.push(`risk title is ${JSON.stringify(fit.title)}`);
      }
      if (!fit.countdown?.hidden || !fit.keep?.hidden) {
        errors.push(`risk showed a countdown ${JSON.stringify(fit.countdown)} ${JSON.stringify(fit.keep)}`);
      }
      assertDailyFit(fit, errors, "daily risk 1280x720");
      await capturePage(risk, "daily-risk-1280x720.png");
      await risk.setViewportSize({ width: 390, height: 844 });
      await settleFrames(risk);
      assertDailyFit(await risk.evaluate(readDailyFit), errors, "daily risk 390x844");
      await capturePage(risk, "daily-risk-390x844.png");
      await assertDailyPaintsQuiet(risk, errors, "daily risk");
      await risk.setViewportSize({ width: 1280, height: 720 });
      await risk.goto(`${devOrigin}/?seed=4&daily=2020-01-02`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await waitForDrawnFrame(risk, "daily-past");
      const past = await risk.evaluate(readDailyFit);
      if (past.stored !== seed) errors.push(`past-day link rewrote daily storage ${past.stored}`);
      if (!past.title?.text?.startsWith("Daily ·") || past.title.text.includes("play today")) {
        errors.push(`past-day title is ${JSON.stringify(past.title)}`);
      }
      if (!past.countdown?.hidden || !past.keep?.hidden) {
        errors.push(`past-day title showed a nudge ${JSON.stringify(past.countdown)} ${JSON.stringify(past.keep)}`);
      }
      assertDailyFit(past, errors, "daily past 1280x720");
      await playFromTitle(risk);
      await waitUntilPlaying(risk, "daily-past");
      const granted = await risk.evaluate(() => {
        const run = window.__fragRun;
        if (!run || typeof run.grantFrags !== "function") return 0;
        return run.grantFrags(1);
      });
      if (!(granted >= 1)) errors.push(`past-day frag grant returned ${granted}`);
      const killed = await risk.evaluate(() => {
        if (typeof window.__fragDamage !== "function") return false;
        window.__fragDamage(500);
        return true;
      });
      if (!killed) errors.push("past-day damage hook missing");
      await waitForSimGoal(
        risk,
        () =>
          risk.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            const next = document.querySelector("#recap-next");
            const keep = document.querySelector("#recap-keep");
            const streak = document.querySelector("#recap-streak");
            const best = document.querySelector("#recap-daily");
            return {
              sim,
              dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
              nextHidden: next instanceof HTMLElement ? next.hidden : true,
              keepHidden: keep instanceof HTMLElement ? keep.hidden : true,
              streakHidden: streak instanceof HTMLElement ? streak.hidden : true,
              bestHidden: best instanceof HTMLElement ? best.hidden : true,
              stored: localStorage.getItem("frag:daily:v1"),
            };
          }),
        (live) => live.dead && live.nextHidden && live.keepHidden && live.streakHidden && live.bestHidden,
        "daily-past",
      );
      const afterPast = await risk.evaluate(() => localStorage.getItem("frag:daily:v1"));
      if (afterPast !== seed) errors.push(`past-day recap rewrote daily storage ${afterPast}`);
      await capturePage(risk, "daily-past-recap.png");
    } finally {
      await risk.close().catch(() => {});
    }

    const played = await openHookPage(
      context,
      errors,
      "daily-keep",
      seed,
      `${devOrigin}/?level=${roll.level}&seed=${roll.seed}&daily=${today}`,
    );
    try {
      const before = await played.evaluate(readDailyFit);
      if (before.stored !== seed) errors.push(`keep load rewrote daily storage ${before.stored}`);
      if (before.title?.text !== "Streak 2 · play today to keep it") {
        errors.push(`keep title before play is ${JSON.stringify(before.title)}`);
      }
      assertDailyFit(before, errors, "daily keep 1280x720");
      await playFromTitle(played);
      await waitUntilPlaying(played, "daily-keep");
      const granted = await played.evaluate(() => {
        const run = window.__fragRun;
        if (!run || typeof run.grantFrags !== "function") return 0;
        return run.grantFrags(1);
      });
      if (!(granted >= 1)) {
        errors.push(`keep frag grant returned ${granted}`);
        return;
      }
      const killed = await played.evaluate(() => {
        if (typeof window.__fragDamage !== "function") return false;
        window.__fragDamage(500);
        return true;
      });
      if (!killed) {
        errors.push("keep damage hook missing");
        return;
      }
      await waitForSimGoal(
        played,
        () =>
          played.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            const next = document.querySelector("#recap-next");
            const keep = document.querySelector("#recap-keep");
            const streak = document.querySelector("#recap-streak");
            return {
              sim,
              dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
              next: next?.textContent ?? "",
              nextHidden: next instanceof HTMLElement ? next.hidden : true,
              keep: keep?.textContent ?? "",
              keepHidden: keep instanceof HTMLElement ? keep.hidden : true,
              streak: streak?.textContent ?? "",
              now: Date.now(),
            };
          }),
        (live) => live.dead && live.nextHidden === false && live.keepHidden === false && live.streak === "streak 3",
        "daily-keep",
      );
      const recap = await played.evaluate(() => {
        const next = document.querySelector("#recap-next");
        const keep = document.querySelector("#recap-keep");
        return {
          next: next?.textContent ?? "",
          keep: keep?.textContent ?? "",
          streak: document.querySelector("#recap-streak")?.textContent ?? "",
          now: Date.now(),
          stored: localStorage.getItem("frag:daily:v1"),
        };
      });
      if (recap.streak !== "streak 3") errors.push(`keep recap streak ${JSON.stringify(recap.streak)}`);
      if (!acceptsCountdown(recap.next, recap.now)) errors.push(`keep countdown ${JSON.stringify(recap.next)}`);
      if (recap.keep !== "Come back tomorrow to keep your 3-day streak") {
        errors.push(`keep line ${JSON.stringify(recap.keep)}`);
      }
      let saved = null;
      try {
        saved = JSON.parse(recap.stored ?? "");
      } catch {
        saved = null;
      }
      if (!saved || saved.day !== today || saved.currentStreak !== 3 || saved.longestStreak !== 3) {
        errors.push(`keep storage ${recap.stored}`);
      }
      assertRecapInside(await played.evaluate(readRecapFit), errors, "daily keep recap 1280x720");
      await played.setViewportSize({ width: 390, height: 844 });
      await settleFrames(played);
      assertRecapInside(await played.evaluate(readRecapFit), errors, "daily keep recap 390x844");
      await capturePage(played, "daily-keep-recap.png");
    } finally {
      await played.close().catch(() => {});
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`daily hook failed: ${message}`);
  } finally {
    await context?.close().catch(() => {});
  }
}

async function assertChallengeRecap(browser, errors, spec) {
  const page = await openChallenge(browser, `${devOrigin}/${spec.search}`, spec.label);
  try {
    const title = await page.evaluate(() => {
      const line = document.querySelector("#challenge-line");
      return {
        text: line?.textContent ?? "",
        hidden: line instanceof HTMLElement ? line.hidden : true,
      };
    });
    if (title.text !== spec.line || (spec.line && title.hidden)) {
      errors.push(`${spec.label} title is ${JSON.stringify(title)}`);
    }
    await playFromTitle(page);
    await waitUntilPlaying(page, spec.label);
    const y = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement ? canvas.fragPose?.y : null;
    });
    if (!(Math.abs((y ?? 99) - spec.y) < 0.05)) errors.push(`${spec.label} play y is ${y}`);
    if (spec.frags > 0) {
      const granted = await page.evaluate((count) => {
        const run = window.__fragRun;
        if (!run || typeof run.grantFrags !== "function") return 0;
        return run.grantFrags(count);
      }, spec.frags);
      if (!(granted >= spec.frags)) {
        errors.push(`${spec.label} frag grant returned ${granted}`);
        return;
      }
    }
    const killed = await page.evaluate(() => {
      if (typeof window.__fragDamage !== "function") return false;
      window.__fragDamage(500);
      return true;
    });
    if (!killed) {
      errors.push(`${spec.label} damage hook missing`);
      return;
    }
    await waitForSimGoal(
      page,
      () =>
        page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          const verdict = document.querySelector("#recap-challenge");
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
            text: verdict?.textContent ?? "",
          };
        }),
      (live) => live.dead && live.text.length > 0,
      spec.label,
    );
    const recap = await page.evaluate(() => {
      const verdict = document.querySelector("#recap-challenge");
      return {
        text: verdict?.textContent ?? "",
        html: verdict instanceof HTMLElement ? verdict.innerHTML : "",
      };
    });
    if (recap.text !== spec.verdict || recap.html !== spec.verdict) {
      errors.push(`${spec.label} recap is ${JSON.stringify(recap)}`);
    }
    await capturePage(page, spec.shot);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${spec.label} failed: ${message}`);
  } finally {
    await page.close();
  }
}

function readTouchWarning() {
  const dialog = document.querySelector("#touch-warning");
  const heading = document.querySelector("#touch-warning-title");
  const body = document.querySelector("#touch-warning-copy");
  const button = document.querySelector("#touch-warning-dismiss");
  const px = (el) => (el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : 0);
  const style = dialog instanceof HTMLElement ? getComputedStyle(dialog) : null;
  const shown =
    dialog instanceof HTMLElement &&
    dialog.hidden !== true &&
    style.display !== "none" &&
    style.visibility !== "hidden";
  return {
    present: dialog instanceof HTMLElement,
    shown,
    role: dialog?.getAttribute("role") ?? "",
    heading: (heading?.textContent ?? "").trim(),
    body: (body?.textContent ?? "").trim(),
    button: (button?.textContent ?? "").trim(),
    headingPx: px(heading),
    bodyPx: px(body),
    buttonPx: px(button),
    focused: document.activeElement instanceof Element ? document.activeElement.id : "",
  };
}

function assertTouchWarningShown(state, errors, label) {
  if (!state?.present || !state.shown) errors.push(`${label}: touch warning hidden`);
  if (state?.role !== "alertdialog") errors.push(`${label}: role is ${JSON.stringify(state?.role)}`);
  if (state?.heading !== "Keyboard and mouse, or a controller") errors.push(`${label}: heading is ${JSON.stringify(state?.heading)}`);
  if (state?.body !== "FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.") {
    errors.push(`${label}: body is ${JSON.stringify(state?.body)}`);
  }
  if (state?.button !== "Play anyway") errors.push(`${label}: button is ${JSON.stringify(state?.button)}`);
  for (const [name, size] of [
    ["heading", state?.headingPx],
    ["body", state?.bodyPx],
    ["button", state?.buttonPx],
  ]) {
    if (!(size >= 14)) errors.push(`${label}: ${name} is ${size}px`);
  }
  if (state?.focused !== "touch-warning-dismiss") {
    errors.push(`${label}: focus is ${state?.focused || "nothing"}`);
  }
}

function assertTouchWarningHidden(state, errors, label) {
  if (!state?.present) errors.push(`${label}: touch warning is missing`);
  else if (state.shown) errors.push(`${label}: touch warning showed on a desktop pointer`);
}

function readStorageKeys() {
  return {
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
    consent: localStorage.getItem("frag:consent:v1"),
    settings: localStorage.getItem("frag:settings:v1"),
  };
}

function assertStorageUntouched(before, after, errors, label) {
  if (after.consent != null) errors.push(`${label}: wrote frag:consent:v1 ${after.consent}`);
  if (after.settings != null) errors.push(`${label}: wrote frag:settings:v1 ${after.settings}`);
  const local = after.local.filter((key) => !before.local.includes(key));
  const session = after.session.filter((key) => !before.session.includes(key));
  if (local.length > 0 || session.length > 0) {
    errors.push(`${label}: new storage keys ${local.concat(session).join(", ")}`);
  }
}

function elementHit(selector) {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return "missing";
  const rect = el.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (hit === el || (hit instanceof Node && el.contains(hit))) return selector;
  return hit instanceof Element ? hit.id || hit.tagName : "none";
}

function consentBehindWarning() {
  const strip = document.querySelector("#consent-strip");
  const dialog = document.querySelector("#touch-warning");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!(strip instanceof HTMLElement) || !(dialog instanceof HTMLElement)) {
    return { zone, stripHidden: true, covered: false, hit: "missing" };
  }
  const rect = strip.getBoundingClientRect();
  const hit = document.elementFromPoint(Math.min(rect.right - 8, rect.left + 24), rect.top + rect.height / 2);
  return {
    zone,
    stripHidden: strip.hidden === true,
    covered: hit === dialog || dialog.contains(hit),
    hit: hit instanceof Element ? hit.id || hit.tagName : "none",
  };
}

async function closeSmokeSurface(page, context) {
  if (page) {
    await page
      .evaluate(() => {
        if (document.pointerLockElement) document.exitPointerLock();
      })
      .catch(() => {});
    await page.close().catch(() => {});
  }
  await context?.close().catch(() => {});
}

// Installed on this context before its page exists, and nowhere else.
// browser.newPage shares the default context.
async function armCoarseOnly(context) {
  await context.addInitScript(() => {
    const forced = {
      "(pointer: coarse)": true,
      "(any-pointer: fine)": false,
      "(any-hover: hover)": false,
    };
    const native = window.matchMedia.bind(window);
    const list = (query, matches) => ({
      matches,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false;
      },
    });
    window.matchMedia = (query) => {
      if (Object.prototype.hasOwnProperty.call(forced, query)) return list(query, forced[query]);
      return native(query);
    };
  });
}

async function assertDesktopPointer(browser, errors) {
  let context = null;
  let page = null;
  try {
    context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    page = await context.newPage();
    noteConsole(page, errors, "touch-desktop");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
      errors.push(`touch-desktop unexpected network request: ${url}`);
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "touch-desktop");
    assertTouchWarningHidden(await page.evaluate(readTouchWarning), errors, "desktop 1280x720");
    await capturePage(page, "touch-warning-desktop.png");
    await page.setViewportSize({ width: 960, height: 600 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    assertTouchWarningHidden(await page.evaluate(readTouchWarning), errors, "desktop 960x600");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`touch-desktop failed: ${message}`);
  } finally {
    await closeSmokeSurface(page, context);
  }
}

const CONTROL_LINES = [
  "WASD move",
  "Mouse look",
  "Space jump",
  "Left mouse fire",
  "Right mouse charged burst",
  "1 / 2 / Q / Scroll swap",
  "R reload",
  "Esc pause",
  "M mute",
];

function readControlFit(spec) {
  const { rootSelector, listSelector, headingSelector, anchorSelector, muteSelector } = spec;
  const root = document.querySelector(rootSelector);
  if (root instanceof HTMLElement) root.scrollTop = 0;
  const anchor = document.querySelector(anchorSelector);
  const anchorRect = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : null;
  const heading = document.querySelector(headingSelector);
  const headingPx = heading instanceof HTMLElement ? Number.parseFloat(getComputedStyle(heading).fontSize) : 0;
  const lines = [...document.querySelectorAll(`${listSelector} li`)].map((el) => {
    if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    return {
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
      px: el instanceof HTMLElement ? Number.parseFloat(getComputedStyle(el).fontSize) : 0,
      inside:
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left >= -1 &&
        rect.top >= -1 &&
        rect.right <= window.innerWidth + 1 &&
        rect.bottom <= window.innerHeight + 1,
    };
  });
  let muteInside = true;
  let mutePx = 14;
  if (muteSelector) {
    muteInside = false;
    const mute = [...document.querySelectorAll(muteSelector)].find((el) =>
      (el.textContent ?? "").replace(/\s+/g, " ").trim().startsWith("Mute"),
    );
    if (mute instanceof HTMLElement) {
      mute.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = mute.getBoundingClientRect();
      mutePx = Number.parseFloat(getComputedStyle(mute).fontSize);
      muteInside =
        rect.width > 0 &&
        rect.top >= -1 &&
        rect.bottom <= window.innerHeight + 1 &&
        rect.left >= -1 &&
        rect.right <= window.innerWidth + 1;
    }
  }
  return {
    heading: (heading?.textContent ?? "").replace(/\s+/g, " ").trim(),
    headingPx,
    lines,
    anchorInside:
      !!anchorRect &&
      anchorRect.width > 0 &&
      anchorRect.height > 0 &&
      anchorRect.top >= -1 &&
      anchorRect.bottom <= window.innerHeight + 1,
    muteInside,
    mutePx,
    warningHidden: document.querySelector("#touch-warning") instanceof HTMLElement
      ? document.querySelector("#touch-warning").hidden === true
      : false,
  };
}

function readTitleFold() {
  const card = document.querySelector("#title-card");
  const screen = document.querySelector(".title-screen");
  if (!(card instanceof HTMLElement) || !(screen instanceof HTMLElement)) return null;
  card.scrollTop = 0;
  const last = card.querySelector("#title-controls li:last-child");
  const cardBox = card.getBoundingClientRect();
  const lastBox = last instanceof HTMLElement ? last.getBoundingClientRect() : null;
  const screenStyle = getComputedStyle(screen);
  const cardStyle = getComputedStyle(card);
  const pad = Number.parseFloat(screenStyle.paddingTop) + Number.parseFloat(screenStyle.paddingBottom);
  const border = Number.parseFloat(cardStyle.borderTopWidth) + Number.parseFloat(cardStyle.borderBottomWidth);
  const countdown = document.querySelector("#daily-countdown");
  const keep = document.querySelector("#daily-keep");
  return {
    scrollTop: card.scrollTop,
    scrollHeight: card.scrollHeight,
    clientHeight: card.clientHeight,
    limit: Math.round(screen.clientHeight - pad - border),
    lastText: last instanceof HTMLElement ? (last.textContent ?? "").replace(/\s+/g, " ").trim() : "",
    lastTop: lastBox?.top ?? -1,
    lastBottom: lastBox?.bottom ?? -1,
    cardTop: cardBox.top,
    cardBottom: cardBox.bottom,
    countdown: (countdown?.textContent ?? "").replace(/\s+/g, " ").trim(),
    countdownHidden: countdown instanceof HTMLElement ? countdown.hidden : true,
    keep: (keep?.textContent ?? "").replace(/\s+/g, " ").trim(),
    keepHidden: keep instanceof HTMLElement ? keep.hidden : true,
  };
}

function assertTitleFold(fold, errors, label) {
  if (!fold) {
    errors.push(`${label}: title card missing`);
    return;
  }
  console.log(
    `title card ${label}: scrollHeight ${fold.scrollHeight} clientHeight ${fold.clientHeight} limit ${fold.limit}`,
  );
  if (fold.scrollTop !== 0 || fold.scrollHeight > fold.clientHeight + 1) {
    errors.push(
      `${label}: title card scrolls at scrollTop ${fold.scrollTop} (${fold.scrollHeight} > ${fold.clientHeight})`,
    );
  } else if (
    fold.lastText !== "M mute" ||
    fold.lastBottom > fold.cardBottom + 1 ||
    fold.lastTop < fold.cardTop - 1
  ) {
    errors.push(
      `${label}: last control ${JSON.stringify(fold.lastText)} sits outside the card (${fold.lastTop.toFixed(0)}–${fold.lastBottom.toFixed(0)} vs ${fold.cardTop.toFixed(0)}–${fold.cardBottom.toFixed(0)})`,
    );
  }
}

function readSettingsOverrun(spec) {
  const card = document.querySelector(spec.card);
  const form = document.querySelector(spec.form);
  if (!(card instanceof HTMLElement) || !(form instanceof HTMLElement)) return { missing: true, rows: [] };
  const cardBox = card.getBoundingClientRect();
  const rows = [];
  for (const el of form.querySelectorAll("input, label, span")) {
    if (!(el instanceof HTMLElement) || el.closest("[hidden]")) continue;
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const left = cardBox.left - rect.left;
    const right = rect.right - cardBox.right;
    const top = cardBox.top - rect.top;
    const bottom = rect.bottom - cardBox.bottom;
    if (left > 0 || right > 0 || top > 0 || bottom > 0) {
      rows.push({
        id: el.getAttribute("data-setting") || (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32),
        left,
        right,
        top,
        bottom,
      });
    }
  }
  return { missing: false, rows };
}

function assertSettingsInside(fit, errors, label) {
  if (!fit || fit.missing) {
    errors.push(`${label}: settings card missing`);
    return;
  }
  for (const row of fit.rows) {
    errors.push(
      `${label}: ${JSON.stringify(row.id)} overruns the card by left ${row.left} right ${row.right} top ${row.top} bottom ${row.bottom}`,
    );
  }
}

function assertControlFit(fit, errors, label, mute) {
  if (!fit) {
    errors.push(`${label}: controls missing`);
    return;
  }
  if (fit.heading !== "Controls") errors.push(`${label}: heading is ${JSON.stringify(fit.heading)}`);
  if (!(fit.headingPx >= 14)) errors.push(`${label}: heading is ${fit.headingPx}px`);
  if (!fit.anchorInside) errors.push(`${label}: heading anchor clipped at scroll 0`);
  const shown = (fit.lines ?? []).map((row) => row.text);
  if (shown.join("\n") !== CONTROL_LINES.join("\n")) {
    errors.push(`${label}: lines are ${JSON.stringify(shown)}`);
  }
  for (const row of fit.lines ?? []) {
    if (!(row.px >= 14)) errors.push(`${label}: ${JSON.stringify(row.text)} is ${row.px}px`);
    if (!row.inside) errors.push(`${label}: ${JSON.stringify(row.text)} clipped`);
  }
  if (mute) {
    if (!fit.muteInside) errors.push(`${label}: Mute is clipped`);
    if (!(fit.mutePx >= 14)) errors.push(`${label}: Mute is ${fit.mutePx}px`);
  }
  if (fit.warningHidden !== true) errors.push(`${label}: touch warning covered the controls`);
}

async function assertControlCards(browser, errors) {
  const sizes = [
    { width: 1280, height: 720 },
    { width: 960, height: 600 },
    { width: 640, height: 360 },
    { width: 390, height: 844 },
  ];
  let context = null;
  let page = null;
  try {
    context = await browser.newContext({ viewport: sizes[0] });
    page = await context.newPage();
    noteConsole(page, errors, "controls");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
      errors.push(`controls unexpected network request: ${url}`);
    });
    for (const size of sizes) {
      const label = `controls ${size.width}x${size.height}`;
      await page.setViewportSize(size);
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
      await waitForDrawnFrame(page, label);
      if (size.width === 1280 && size.height === 720) {
        const fold = await page.evaluate(readTitleFold);
        assertTitleFold(fold, errors, "controls 1280x720");
        await page.evaluate(() => {
          const now = new Date();
          const day = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
          localStorage.setItem(
            "frag:daily:v1",
            JSON.stringify({
              day,
              best: { frags: 2, wave: 1, time: 5 },
              currentStreak: 12,
              longestStreak: 12,
            }),
          );
        });
        await page.reload({ waitUntil: "domcontentloaded", timeout: 20_000 });
        await waitForDrawnFrame(page, "controls 1280x720 countdown");
        const hooked = await page.evaluate(readTitleFold);
        if (!hooked?.countdown.startsWith("Next daily in ") || hooked.countdownHidden) {
          errors.push(`controls 1280x720 countdown line is ${JSON.stringify(hooked?.countdown)}`);
        }
        if (hooked?.keep !== "Come back tomorrow to keep your 12-day streak" || hooked.keepHidden) {
          errors.push(`controls 1280x720 streak line is ${JSON.stringify(hooked?.keep)}`);
        }
        assertTitleFold(hooked, errors, "controls 1280x720 countdown+streak");
        await page.evaluate(() => localStorage.removeItem("frag:daily:v1"));
        await page.reload({ waitUntil: "domcontentloaded", timeout: 20_000 });
        await waitForDrawnFrame(page, "controls 1280x720 reset");
      }
      assertControlFit(
        await page.evaluate(readControlFit, {
          rootSelector: "#title-card",
          listSelector: "#title-controls",
          headingSelector: "#title-controls-heading",
          anchorSelector: "#title-wordmark",
          muteSelector: "",
        }),
        errors,
        label,
        false,
      );
      await capturePage(page, `controls-title-${size.width}x${size.height}.png`);
      await page.locator("#title-settings").click();
      assertControlFit(
        await page.evaluate(readControlFit, {
          rootSelector: "#title-card",
          listSelector: "#title-controls",
          headingSelector: "#title-controls-heading",
          anchorSelector: "#title-wordmark",
          muteSelector: "#title-settings-form label",
        }),
        errors,
        `${label} settings`,
        true,
      );
      assertSettingsInside(
        await page.evaluate(readSettingsOverrun, { card: "#title-card", form: "#title-settings-form" }),
        errors,
        `${label} settings`,
      );
      await capturePage(page, `controls-settings-${size.width}x${size.height}.png`);
      await page.locator("#title-settings").click();
      await playFromTitle(page);
      await waitUntilPlaying(page, `${label} play`);
      await page.keyboard.press("Escape");
      await waitForSimState(page, (live) => live.phase === "paused", `${label} pause`);
      assertControlFit(
        await page.evaluate(readControlFit, {
          rootSelector: "#pause .panel",
          listSelector: "#pause-controls",
          headingSelector: "#pause-controls-heading",
          anchorSelector: "#pause-title",
          muteSelector: "#pause-settings label",
        }),
        errors,
        `${label} pause`,
        true,
      );
      assertSettingsInside(
        await page.evaluate(readSettingsOverrun, { card: "#pause .panel", form: "#pause-settings" }),
        errors,
        `${label} pause settings`,
      );
      await capturePage(page, `controls-pause-${size.width}x${size.height}.png`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`controls card failed: ${message}`);
  } finally {
    await closeSmokeSurface(page, context);
  }
}

async function assertTouchWarning(browser, errors) {
  await assertDesktopPointer(browser, errors);
  let context = null;
  let page = null;
  try {
    context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      timezoneId: "Europe/Berlin",
    });
    await armCoarseOnly(context);
    page = await context.newPage();
    noteConsole(page, errors, "touch-warning");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
      errors.push(`touch-warning unexpected network request: ${url}`);
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await waitForDrawnFrame(page, "touch-warning");
    assertTouchWarningShown(await page.evaluate(readTouchWarning), errors, "touch-warning");
    const stacked = await page.evaluate(consentBehindWarning);
    if (stacked.zone !== "Europe/Berlin") errors.push(`touch-warning zone is ${stacked.zone}`);
    if (stacked.stripHidden) errors.push("touch-warning: Berlin consent strip was hidden");
    if (!stacked.covered) errors.push(`touch-warning: consent strip was not behind the warning (${stacked.hit})`);
    await capturePage(page, "touch-warning.png");
    const before = await page.evaluate(readStorageKeys);
    if (before.local.length > 0 || before.session.length > 0) {
      errors.push(`touch-warning stored on load: ${before.local.concat(before.session).join(", ")}`);
    }
    assertStorageUntouched(before, before, errors, "touch-warning load");
    await page.keyboard.press("Escape");
    const closed = await page.evaluate(readTouchWarning);
    if (closed.shown) errors.push("touch-warning stayed up after Esc");
    const restored = await page.evaluate(() => (document.activeElement instanceof Element ? document.activeElement.id : ""));
    if (restored !== "title-play") errors.push(`touch-warning restored focus to ${restored || "nothing"}`);
    assertConsentFits(await readConsentLayout(page), errors, "touch-warning consent");
    const playHit = await page.evaluate(elementHit, "#title-play");
    if (playHit !== "#title-play") errors.push(`touch-warning Play hit ${playHit}`);
    const dailyHit = await page.evaluate(elementHit, "#title-daily");
    if (dailyHit !== "#title-daily") errors.push(`touch-warning Daily hit ${dailyHit}`);
    await playFromTitle(page);
    await waitUntilPlaying(page, "touch-warning play");
    try {
      await page.waitForFunction(() => document.pointerLockElement != null, undefined, {
        timeout: 2_000,
        polling: 50,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      errors.push(`touch-warning play did not lock the pointer: ${message}`);
    }
    const playing = await page.evaluate(() => ({
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      titleHidden:
        document.querySelector("#title") instanceof HTMLElement ? document.querySelector("#title").hidden : null,
    }));
    if (playing.phase !== "playing") errors.push(`touch-warning play left phase ${playing.phase}`);
    if (playing.titleHidden !== true) errors.push("touch-warning title stayed up after play");
    assertStorageUntouched(before, await page.evaluate(readStorageKeys), errors, "touch-warning play");
    await page.evaluate(() => {
      if (document.pointerLockElement) document.exitPointerLock();
    });
    await page.reload({ waitUntil: "load", timeout: 15_000 });
    await waitForDrawnFrame(page, "touch-warning reload");
    assertTouchWarningShown(await page.evaluate(readTouchWarning), errors, "touch-warning reload");
    assertStorageUntouched(before, await page.evaluate(readStorageKeys), errors, "touch-warning reload");
    await page.keyboard.press("Escape");
    await page.locator("#title-daily").click();
    await page.waitForURL(/[?&]daily=/, { timeout: 15_000 });
    await waitForDrawnFrame(page, "touch-warning daily");
    const afterDaily = await page.evaluate(readTouchWarning);
    if (!afterDaily.shown) errors.push("touch-warning hid after Daily");
    const dailyPhase = await page.evaluate(() => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "");
    if (dailyPhase !== "title") errors.push(`touch-warning Daily left phase ${dailyPhase}`);
    assertStorageUntouched(before, await page.evaluate(readStorageKeys), errors, "touch-warning daily");
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`touch-warning failed: ${message}`);
  } finally {
    await closeSmokeSurface(page, context);
  }
}

try {
  const smokeStarted = Date.now();
  await waitForPort(20_000);
  startDevServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--enable-precise-memory-info",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  });
  smokeBrowser = browser;
  let loadSampleBusy = false;
  const loadTimer = setInterval(() => {
    if (loadSampleBusy) return;
    loadSampleBusy = true;
    logCaseLoad("tick")
      .catch(() => {})
      .finally(() => {
        loadSampleBusy = false;
      });
  }, 15_000);
  let keepBackgroundAwake = false;
  const armPage = async (page) => {
    await page.addInitScript(() => {
      window.__fragSeed = 0;
    });
    if (!keepBackgroundAwake) return;
    // A background page would otherwise report hidden and freeze its sim.
    // The hidden-tab check runs on the main page before this is enabled.
    await page.addInitScript(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    });
  };
  const openPage = browser.newPage.bind(browser);
  const openContext = browser.newContext.bind(browser);
  browser.newPage = async (options) => {
    const page = await openPage(options);
    await armPage(page);
    return page;
  };
  browser.newContext = async (options) => {
    const context = await openContext(options);
    const openContextPage = context.newPage.bind(context);
    context.newPage = async (pageOptions) => {
      const page = await openContextPage(pageOptions);
      await armPage(page);
      return page;
    };
    return context;
  };
  const report = { sample: null, stats: null };
  let mainPage = null;
  try {
    await timeCase("opt-in", async () => {
      report.sample = await sampleOptInFrame(browser, errors);
    });
    const sample = report.sample ?? { error: "opt-in missing" };
    if (sample.error) errors.push(sample.error);
    else if (!sample.width || !sample.height) errors.push("canvas has no pixels");
    else if (sample.colored < 8) {
      errors.push(
        `canvas does not show a rendered object (${sample.colored} non-background samples)`,
      );
    }

    const mainMark = Date.now();
    console.log("case start main-page");
    let page;
    let stats;
    await withCaseCeiling("main-page", async () => {
    page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    mainPage = page;
    if (process.env.FRAG_SLOW_FRAMES === "1") await installSlowFrames(page);
    noteConsole(page, errors, "");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
      errors.push(`unexpected network request: ${url}`);
    });
    await armTitleVisibleClock(page);

    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 15_000 });
    await page.waitForSelector("canvas", { timeout: 5_000 });
    await assertDrones(page, errors, "at load");
    const storedOnLoad = await page.evaluate(() => Object.keys(localStorage));
    if (storedOnLoad.length > 0) {
      errors.push(`localStorage was not empty on load: ${storedOnLoad.join(", ")}`);
    }
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );

    const cold = await readTitleTiming(page);
    const coldMs = typeof cold.ms === "number" ? cold.ms.toFixed(1) : "missing";
    console.log(`cold load to title visible ${coldMs}ms`);
    if (
      cold.error ||
      !cold.shown ||
      !cold.drawn ||
      !(typeof cold.ms === "number" && cold.ms >= 0 && cold.ms < 2000)
    ) {
      errors.push(
        `cold load to title visible ${coldMs}ms (shown ${cold.shown}, drawn ${cold.drawn}${cold.error ? `, ${cold.error}` : ""})`,
      );
    }
    assertTitleDraw(await readTitleDraw(page), errors, "atrium");
    await capturePage(page, "title.png");
    assertTouchWarningHidden(await page.evaluate(readTouchWarning), errors, "desktop 1280x720");
    await page.locator("#title-settings").click();
    const analyticsToggle = page.locator("#title-settings-form [data-setting='analytics']");
    if (!(await analyticsToggle.isVisible())) errors.push("normal build hid the analytics toggle");
    const analyticsDisplay = await analyticsToggle.evaluate((el) => {
      const label = el.closest("label");
      return label instanceof HTMLElement ? getComputedStyle(label).display : "absent";
    });
    if (analyticsDisplay === "none" || analyticsDisplay === "absent") {
      errors.push(`normal build analytics row display is ${analyticsDisplay}`);
    }
    await capturePage(page, "title-settings.png");
    await page.locator("#title-settings").click();

    assertHorizontalFov(await readView(page), errors, "initial viewport");
    await assertCanvasAspect(page, errors, "initial viewport");
    await assertReadableType(page, errors, "720p");
    await assertTitleMenu(page, errors, "720p", true);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await assertTitleMenu(page, errors, "1080p", true);
    await page.setViewportSize({ width: 1280, height: 480 });
    await assertTitleMenu(page, errors, "480p", false);
    await page.setViewportSize({ width: 1280, height: 720 });

    await assertShellFlow(page, errors);
    await assertNoGa(page, errors, "preview play");
    await assertReadableType(page, errors, "720p");
    await assertHudLayout(page, errors, "720p");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    await assertReadableType(page, errors, "1280x800");
    await assertHudLayout(page, errors, "1280x800");
    await assertLabelGlyphs(page, errors);
    await assertCanvasAspect(page, errors, "after resize 1280x800");

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    await assertReadableType(page, errors, "1080p");
    await assertHudLayout(page, errors, "1080p");
    assertHorizontalFov(await readView(page), errors, "after resize 1920x1080");
    await assertCanvasAspect(page, errors, "after resize 1920x1080");

    await page.setViewportSize({ width: 1280, height: 480 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    await assertReadableType(page, errors, "480p");
    await assertHudLayout(page, errors, "480p");
    await assertCanvasAspect(page, errors, "after resize 1280x480");

    await timeCase("steady-draw", async () => {
      // 640x240 is the same aspect as the 1280x480 hud check. Draw calls follow
      // the camera. The sample is restored to 1280x480 before the later resizes.
      report.stats = await withViewport(page, { width: 640, height: 240 }, async () => {
        let stats = await readSteadyDraw(page);
        if (stats.error) {
          const revived = await reviveForDrawCheckpoint(page, errors);
          if (revived) stats = await readSteadyDraw(page);
        }
        return stats;
      });
    });
    stats = report.stats ?? { error: "steady draw missing" };
    if (stats.error) errors.push(stats.error);
    else {
      console.log(
        `normal checkpoint draw calls ${stats.calls}, triangles ${stats.triangles}, lines ${stats.lines}, points ${stats.points}, live bolts ${stats.bolts}`,
      );
      if (!(stats.triangles > 0 && stats.triangles <= 50_000)) {
        errors.push(`renderer triangles ${stats.triangles} outside 1..50000`);
      }
      if (!(stats.calls > 0 && stats.calls <= 33)) {
        errors.push(`renderer draw calls ${stats.calls} outside 1..33`);
      }
    }

    // No page.screenshot here. On software GL the bloom frame occupies the
    // compositor, and Playwright's capture waits for that frame until it times out.
    // The opt-in buffer page already counted the canvas colors. This play page
    // does not preserve the drawing buffer and does not read pixels.

    await page.setViewportSize({ width: 900, height: 700 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    assertHorizontalFov(await readView(page), errors, "after resize 900x700");
    await assertCanvasAspect(page, errors, "after resize 900x700");

    await page.setViewportSize({ width: 700, height: 900 });
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
        }),
    );
    assertHorizontalFov(await readView(page), errors, "after resize 700x900");
    await assertCanvasAspect(page, errors, "after resize 700x900");

    await assertHiddenTabDoesNotSpike(page, errors);
    caseTimings.push({ name: "main-page", ms: Date.now() - mainMark });
    console.log(`case main-page ${((Date.now() - mainMark) / 1000).toFixed(1)}s`);
    await logCaseLoad("main-page");
    });
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    });
    keepBackgroundAwake = true;
    await page.setViewportSize({ width: 480, height: 270 });
    await holdAnimationFrames(page);
    // These cases type and lock the pointer. A second page steals focus and
    // the reload key never lands, so they run alone while the main page is parked.
    await timeCase("pause-resume", () => assertPauseResume(browser, errors));
    await timeCase("jump-pad", () => assertJumpPadSpeed(browser, errors));
    await timeCase("stationary", () => assertStationaryDamage(browser, errors));
    await timeCase("throttled-fire", () => assertThrottledFire(browser, errors));
    await releaseAnimationFrames(page);

    const devFollowUps = [
      { name: "beat-zero-dev", run: () => assertBeatZero(browser, errors, devOrigin, true) },
      { name: "daily", run: () => assertDailyRun(browser, errors) },
      {
        name: "challenge-beaten",
        run: () =>
          assertChallengeRecap(browser, errors, {
            search: "?seed=4&beat=1&wave=1",
            label: "challenge-beaten",
            line: challengeLine("atrium", 1, 1),
            y: GROUND_Y,
            verdict: "Challenge beaten",
            shot: "challenge-beaten.png",
            frags: 1,
          }),
      },
      { name: "zero-frag", run: () => assertZeroFragRecap(browser, errors) },
      { name: "recap-daily-cta", run: () => assertRecapMedalDaily(browser, errors) },
      {
        name: "challenge-missed",
        run: () =>
          assertChallengeRecap(browser, errors, {
            search: "?level=yard&seed=4&beat=14&wave=5",
            label: "challenge-missed",
            line: challengeLine("yard", 14, 5),
            y: YARD_DECK_Y,
            verdict: "Challenge missed",
            shot: "challenge-missed.png",
          }),
      },
      { name: "yard-fight", run: () => measureYardFight(browser, errors) },
    ];
    const queue = [
      {
        name: "main-soak",
        run: async () => {
          await timeCase("long-run", () => assertLongRun(page, errors));
          await timeCase("context-loss", () => assertContextLoss(page, errors));
          await page.close().catch(() => {});
          mainPage = null;
        },
      },
      {
        name: "dev-smoke",
        run: async () => {
          try {
            await runDevSmoke(browser, errors);
          } finally {
            queue.push(...devFollowUps);
          }
        },
      },
      { name: "yard", run: () => assertYard(browser, errors) },
      { name: "challenge", run: () => assertChallenge(browser, errors) },
      { name: "consent-zones", run: () => assertConsentZones(browser, errors) },
      { name: "charge-glow", run: () => assertChargeGlow(browser, errors) },
      { name: "title-settings", run: () => assertTitleSettings(browser, errors) },
      { name: "level-menu", run: () => assertLevelMenu(browser, errors) },
      { name: "free-play-mutator", run: () => assertFreePlayMutator(browser, errors) },
      { name: "medal-pace", run: () => assertMedalPaceHud(browser, errors) },
      { name: "beat-zero-preview", run: () => assertBeatZero(browser, errors, origin, false) },
      { name: "consent-prod", run: () => assertConsentProd(browser, errors) },
    ];
    await runPool(queue);
    // After the pool. Contracts reloads, and a reload beside another WebGL page
    // stalled the canvas on CI. The touch case locks the pointer and reloads
    // for the same reason. Its context is closed before the portal iframe is
    // the only WebGL page.
    await timeCase("contracts", () => assertContractsUi(browser, errors, origin));
    await timeCase("touch-warning", () => assertTouchWarning(browser, errors));
    await timeCase("controls-card", () => assertControlCards(browser, errors));
    await timeCase("daily-hook", () => assertDailyHook(browser, errors));
    // A press page cannot background a live sim. A second context beside the yard
    // case left CI without the host iframe.
    await timeCase("portal-iframe", () =>
      assertPortalFrame(browser, errors, {
        noteConsole,
        readTitleDraw,
        assertTitleDraw,
        capturePage,
        waitForPort,
        waitForSimGoal,
        root,
        host,
      }),
    );
    await timeCase("press", () => assertPress(browser, origin, errors));
    await timeCase("guide", () => assertGuide(browser, origin, errors));
    await timeCase("arenas-daily", () => assertArenasDaily(browser, origin, errors));
    await timeCase("mutators", () => assertMutators(browser, origin, errors));
    await timeCase("changelog", () => assertChangelog(browser, origin, errors));
    for (const context of browser.contexts()) {
      for (const open of context.pages()) await open.close().catch(() => {});
    }
    await timeCase("weekly", () => assertWeekly(browser, origin, errors));

    if (errors.length > 0) {
      console.log(errors.join("\n"));
      console.error(errors.join("\n"));
      if (previewLog.trim()) console.error(previewLog);
      process.exitCode = 1;
    } else {
      console.log(
        `smoke passed: canvas ${sample.width}x${sample.height}, ${sample.colored} non-background samples, draw calls ${stats.calls}, triangles ${stats.triangles}, lines ${stats.lines}, points ${stats.points}, 105° horizontal fov, title -> play -> hud 100 / 0 armor / 40+40 -> W moves forward -> fire drops ammo -> R reloads -> M mutes -> damage arcs -> pause -> resume -> reload, readable type at 480p, 720p, 1280x800, and 1080p, death recap -> click restart -> 100/0/40+40 wave 1, hitmarker mounted, no console warnings, no ReadPixels stall, no third-party requests, local scores only`,
      );
    }
  } finally {
    clearInterval(loadTimer);
    logCaseTimings(Date.now() - smokeStarted);
    if (mainPage) {
      await releaseAnimationFrames(mainPage).catch(() => {});
      await mainPage.close().catch(() => {});
    }
    await browser.close().catch(() => {});
    stopDevServer();
    await devServerExited();
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  if (errors.length > 0) console.error(errors.join("\n"));
  if (previewLog.trim()) console.error(previewLog);
  process.exitCode = 1;
} finally {
  stopPreview();
  await previewExited();
  stopDevServer();
  await devServerExited();
}
