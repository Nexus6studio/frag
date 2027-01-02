// Serves the unzipped portal zip from a subpath and loads it in an iframe on
// another origin. The game host does not rewrite missing paths.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { dailyTitle, nextDailyLine, previousUtcDay, utcDateKey } from "../src/daily.ts";
import { packDir, unpackZip } from "./pack-portal.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".ico": "image/x-icon",
  ".map": "application/json",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function startFiles(rootDir, port, host, mount) {
  const rootPath = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname !== mount && !pathname.startsWith(`${mount}/`)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("not found");
      return;
    }
    let rel = pathname.slice(mount.length).replace(/^\/+/, "");
    if (rel.endsWith("/")) rel = rel.slice(0, -1);
    let file = path.resolve(rootPath, rel);
    if (file !== rootPath && !file.startsWith(`${rootPath}${path.sep}`)) {
      res.writeHead(403, { "Cache-Control": "no-store" });
      res.end("forbidden");
      return;
    }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("not found");
      return;
    }
    const type = MIME[path.extname(file)] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, host);
  return server;
}

function startHost(port, host, gameUrl) {
  const server = http.createServer((_req, res) => {
    const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>portal host</title>
    <style>
      html, body { margin: 0; height: 100%; background: #1b1030; color: #f4f6fb; font: 14px ui-sans-serif, system-ui, sans-serif; }
      body { display: flex; flex-direction: column; height: 100%; }
      p { margin: 0; padding: 6px 10px; }
      iframe { flex: 1; width: 100%; border: 0; background: #0a0b10; }
    </style>
  </head>
  <body>
    <p>cross-origin host</p>
    <iframe id="game" title="FRAG" src="${gameUrl}" allow="fullscreen"></iframe>
  </body>
</html>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
  });
  server.listen(port, host);
  return server;
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function gameFrame(page) {
  const iframe = page.locator("#game");
  await iframe.waitFor({ state: "attached", timeout: 15_000 });
  const handle = await iframe.elementHandle();
  const frame = handle ? await handle.contentFrame() : null;
  if (!frame) throw new Error("portal iframe has no document");
  await frame.waitForSelector("canvas", { timeout: 20_000 });
  await frame.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas");
      const stats = canvas instanceof HTMLCanvasElement ? canvas.fragStats : null;
      return !!stats && stats.calls > 0;
    },
    undefined,
    { timeout: 20_000, polling: 50 },
  );
  return frame;
}

async function armGestures(frame) {
  // This Chromium grants pointer lock inside a cross-origin iframe, so the
  // first request is refused once. The retry click uses the real lock.
  await frame.evaluate(() => {
    const proto = Element.prototype;
    window.__fragGestures = [];
    window.__fragRefuseLock = true;
    if (proto.__fragGesturesArmed) return;
    proto.__fragGesturesArmed = true;
    const fullscreen = proto.requestFullscreen;
    const lock = proto.requestPointerLock;
    proto.requestFullscreen = function (...args) {
      window.__fragGestures.push("fullscreen");
      return fullscreen.apply(this, args);
    };
    proto.requestPointerLock = function (...args) {
      window.__fragGestures.push("pointer-lock");
      if (window.__fragRefuseLock) {
        window.__fragRefuseLock = false;
        return Promise.reject(new DOMException("refused", "SecurityError"));
      }
      return lock.apply(this, args);
    };
  });
}

function gestureCount(list, name) {
  return (list ?? []).filter((item) => item === name).length;
}

// Short iframes. 960x600 already clears the full title card. 640x360 does not.
const PORTAL_VIEWPORTS = [
  { width: 960, height: 600 },
  { width: 640, height: 360 },
];

function outsideBox(box, width, height) {
  if (!box || !(box.width > 0) || !(box.height > 0)) return true;
  return box.left < -1 || box.top < -1 || box.right > width + 1 || box.bottom > height + 1;
}

async function presentPortal(page, frame, size) {
  // Play asks for fullscreen in the same click as the pointer lock. A granted
  // fullscreen refuses later viewport changes, so leave it before sizing.
  // The gesture assert still counts the request.
  await frame
    .evaluate(async () => {
      if (!document.fullscreenElement || typeof document.exitFullscreen !== "function") return;
      try {
        await document.exitFullscreen();
      } catch {
        // The size check below reports the viewport that remains.
      }
    })
    .catch(() => {});
  await page.setViewportSize(size);
  await page.evaluate(() => {
    const note = document.querySelector("p");
    if (note instanceof HTMLElement) note.hidden = true;
    const iframe = document.querySelector("#game");
    if (!(iframe instanceof HTMLElement)) return;
    iframe.style.position = "fixed";
    iframe.style.inset = "0";
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "0";
    iframe.style.flex = "none";
  });
  await frame.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
      }),
  );
}

async function capturePortal(page, frame, capturePage, filename) {
  // The host page is static. The game loop is in the iframe, and a moving
  // canvas makes the capture wait out its deadline. Parking that loop is
  // optional: a failed shot must not fail the smoke.
  try {
    await frame.evaluate(() => {
      if (window.__fragFrameHold) return;
      const native = window.requestAnimationFrame.bind(window);
      const queued = [];
      window.requestAnimationFrame = (callback) => {
        queued.push(callback);
        return queued.length;
      };
      window.__fragFrameHold = { native, queued };
    });
    await capturePage(page, filename);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`portal capture ${filename} skipped: ${message}`);
  } finally {
    await frame
      .evaluate(() => {
        const hold = window.__fragFrameHold;
        if (!hold) return;
        delete window.__fragFrameHold;
        window.requestAnimationFrame = hold.native;
        const queued = hold.queued.splice(0);
        for (const callback of queued) hold.native(callback);
      })
      .catch(() => {});
  }
}

async function readTitleChrome(frame) {
  return frame.evaluate(() => {
    const describe = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        text: (el.innerText ?? "").replace(/\s+/g, " ").trim(),
        px: Number.parseFloat(style.fontSize),
        hidden: el.closest("[hidden]") !== null || style.display === "none",
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const card = document.querySelector("#title-card");
    if (card instanceof HTMLElement) card.scrollTop = 0;
    const wordmark = describe(document.querySelector("#title-wordmark"));
    const reach = (selector) => {
      const el = document.querySelector(selector);
      if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      return describe(el);
    };
    const controls = [...document.querySelectorAll("#title-controls li")].map((el) => {
      if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      return describe(el);
    });
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      wordmark,
      warning: reach("#title-warning"),
      about: reach("#title-about"),
      daily: reach("#daily-line"),
      play: reach("#title-play"),
      dailyButton: reach("#title-daily"),
      settings: reach("#title-settings"),
      bests: reach("#title-bests"),
      level: reach("#title-level"),
      credits: reach(".title-credits"),
      assets: reach(".title-credits a[href*='ASSETS.md']"),
      license: reach(".title-credits a[href*='LICENSE']"),
      home: reach("#portal-home"),
      build: reach("#build-hash"),
      controlsHeading: reach("#title-controls-heading"),
      controls,
    };
  });
}

async function readOpenSettings(frame) {
  return frame.evaluate(() => {
    const frameBox = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const shown = (el) => {
      if (!(el instanceof HTMLElement)) return false;
      if (el.closest("[hidden]")) return false;
      const style = getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden";
    };
    const card = document.querySelector("#title-card");
    if (card instanceof HTMLElement) card.scrollTop = 0;
    const word = document.querySelector("#title-wordmark");
    let wordHidden = true;
    let wordClipped = false;
    if (word instanceof HTMLElement) {
      const style = getComputedStyle(word);
      wordHidden = word.closest("[hidden]") !== null || style.display === "none" || style.visibility === "hidden";
      if (!wordHidden) {
        const rect = word.getBoundingClientRect();
        wordClipped =
          !(rect.width > 0) ||
          !(rect.height > 0) ||
          rect.left < -1 ||
          rect.top < -1 ||
          rect.right > window.innerWidth + 1 ||
          rect.bottom > window.innerHeight + 1;
        let node = word.parentElement;
        while (node && !wordClipped) {
          const style = getComputedStyle(node);
          const clips = style.overflowY === "hidden" || style.overflowY === "clip" || style.overflowY === "auto" || style.overflowY === "scroll";
          if (clips) {
            const port = node.getBoundingClientRect();
            if (
              rect.top < port.top - 1 ||
              rect.bottom > port.bottom + 1 ||
              rect.left < port.left - 1 ||
              rect.right > port.right + 1
            ) {
              wordClipped = true;
            }
          }
          node = node.parentElement;
        }
      }
    }
    const controls = [];
    for (const label of document.querySelectorAll("#title-settings-form label")) {
      if (!(label instanceof HTMLElement) || !shown(label)) continue;
      // Scroll the card, not the iframe. A control that cannot be brought
      // fully into the card's visible box is clipped, not reachable.
      label.scrollIntoView({ block: "nearest", inline: "nearest" });
      const box = frameBox(label);
      const port = card instanceof HTMLElement ? card.getBoundingClientRect() : null;
      const inCard =
        !!port &&
        box.top >= port.top - 1 &&
        box.bottom <= port.bottom + 1 &&
        box.left >= port.left - 1 &&
        box.right <= port.right + 1;
      controls.push({
        text: (label.innerText ?? "").replace(/\s+/g, " ").trim(),
        px: Number.parseFloat(getComputedStyle(label).fontSize),
        box,
        inside: insideViewport(box) && inCard,
      });
    }
    function insideViewport(box) {
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.left >= -1 &&
        box.top >= -1 &&
        box.right <= window.innerWidth + 1 &&
        box.bottom <= window.innerHeight + 1
      );
    }
    const panel = document.querySelector("#title-settings-panel");
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      open: panel instanceof HTMLElement && panel.hidden === false,
      wordHidden,
      wordClipped,
      controls,
    };
  });
}

const PORTAL_CONTROL_LINES = [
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

async function assertPortalControlsOpen(frame, errors, label) {
  const fit = await frame.evaluate(() => {
    const card = document.querySelector("#title-card");
    if (card instanceof HTMLElement) card.scrollTop = 0;
    const word = document.querySelector("#title-wordmark");
    const wordRect = word instanceof HTMLElement ? word.getBoundingClientRect() : null;
    const lines = [...document.querySelectorAll("#title-controls li")].map((el) => {
      if (el instanceof HTMLElement) el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = el.getBoundingClientRect();
      return {
        text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
        px: Number.parseFloat(getComputedStyle(el).fontSize),
        inside:
          rect.height > 0 &&
          rect.top >= -1 &&
          rect.bottom <= window.innerHeight + 1 &&
          rect.left >= -1 &&
          rect.right <= window.innerWidth + 1,
      };
    });
    return {
      wordInside:
        !!wordRect && wordRect.height > 0 && wordRect.top >= -1 && wordRect.bottom <= window.innerHeight + 1,
      lines,
    };
  });
  if (!fit.wordInside) errors.push(`${label}: wordmark clipped at scroll 0`);
  const shown = fit.lines.map((row) => row.text);
  if (shown.join("\n") !== PORTAL_CONTROL_LINES.join("\n")) {
    errors.push(`${label}: controls are ${JSON.stringify(shown)}`);
  }
  for (const row of fit.lines) {
    if (!(row.px >= 14)) errors.push(`${label}: ${JSON.stringify(row.text)} is ${row.px}px`);
    if (!row.inside) errors.push(`${label}: ${JSON.stringify(row.text)} clipped`);
  }
}

function assertSettingsFit(report, errors, label) {
  if (!report?.open) {
    errors.push(`${label}: settings panel did not open`);
    return;
  }
  if (report.wordClipped) errors.push(`${label}: wordmark clipped`);
  const wanted = ["Mouse sensitivity", "Field of view", "Mute", "Invert Y", "Speedometer"];
  for (const name of wanted) {
    const control = report.controls.find((row) => row.text.startsWith(name));
    if (!control) {
      errors.push(`${label}: ${name} missing`);
      continue;
    }
    if (!(control.px >= 14)) errors.push(`${label}: ${name} is ${control.px}px`);
    if (!control.inside) {
      const box = control.box;
      errors.push(
        `${label}: ${name} clipped at ${box.left.toFixed(0)},${box.top.toFixed(0)} ${box.right.toFixed(0)},${box.bottom.toFixed(0)} in ${report.width}x${report.height}`,
      );
    }
  }
  if (report.controls.some((row) => row.text.startsWith("Analytics"))) {
    errors.push(`${label}: analytics row is visible`);
  }
  console.log(
    `portal settings ${label}: ${report.controls.length} controls, wordmark ${report.wordHidden ? "hidden" : report.wordClipped ? "clipped" : "inside"} at ${report.width}x${report.height}`,
  );
}

function assertTitleFits(report, errors, label) {
  if (!report) {
    errors.push(`${label}: title chrome missing`);
    return;
  }
  if (report.width == null || report.height == null) {
    errors.push(`${label}: iframe size missing`);
    return;
  }
  const parts = [
    ["wordmark", report.wordmark],
    ["warning", report.warning],
    ["about", report.about],
    ["daily", report.daily],
    ["play", report.play],
    ["daily button", report.dailyButton],
    ["settings", report.settings],
    ["bests", report.bests],
    ["level", report.level],
    ["credits", report.credits],
    ["assets", report.assets],
    ["license", report.license],
    ["play full", report.home],
    ["build", report.build],
    ["controls", report.controlsHeading],
  ];
  const controlLines = [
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
  const shownLines = (report.controls ?? []).map((row) => row.text);
  if (shownLines.join("\n") !== controlLines.join("\n")) {
    errors.push(`${label}: controls are ${JSON.stringify(shownLines)}`);
  }
  parts.push(...controlLines.map((line, index) => [line, report.controls?.[index]]));
  for (const [name, part] of parts) {
    if (!part) {
      errors.push(`${label}: ${name} missing`);
      continue;
    }
    // Short titles hide the intro. Spec: 32px buttons, 4px gaps, two columns.
    if (name === "about" && report.height <= 400) {
      if (!part.hidden) errors.push(`${label}: about still visible`);
      continue;
    }
    if (part.hidden) errors.push(`${label}: ${name} hidden`);
    if (!(part.px >= 14)) errors.push(`${label}: ${name} is ${part.px}px`);
    if (outsideBox(part, report.width, report.height)) {
      errors.push(
        `${label}: ${name} clipped at ${part.left.toFixed(0)},${part.top.toFixed(0)} ${part.right.toFixed(0)},${part.bottom.toFixed(0)} in ${report.width}x${report.height}`,
      );
    }
  }
  if (report.daily && !report.daily.text.startsWith("Daily")) {
    errors.push(`${label}: daily line is ${JSON.stringify(report.daily.text)}`);
  }
  if (report.controlsHeading && report.controlsHeading.text !== "Controls") {
    errors.push(`${label}: controls heading is ${JSON.stringify(report.controlsHeading.text)}`);
  }
  if (report.home && report.home.text !== "Play full at frag.n6s.ai") {
    errors.push(`${label}: play full text is ${JSON.stringify(report.home.text)}`);
  }
  console.log(
    `portal title ${label}: wordmark ${report.wordmark?.top.toFixed(0) ?? "?"},${report.wordmark?.bottom.toFixed(0) ?? "?"} play-full ${report.home?.top.toFixed(0) ?? "?"},${report.home?.bottom.toFixed(0) ?? "?"} at ${report.width}x${report.height}`,
  );
}

async function readPlayHud(frame) {
  return frame.evaluate(() => {
    const measure = (el) => {
      if (!(el instanceof HTMLElement)) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        text: (el.innerText ?? "").replace(/\s+/g, " ").trim(),
        px: Number.parseFloat(style.fontSize),
        display: style.display,
        visibility: style.visibility,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const stat = (id) => {
      const root = document.querySelector(id);
      const label = root?.querySelector(".hud-label") ?? null;
      const value = root?.querySelector(".hud-value") ?? null;
      return {
        box: measure(root),
        labelPx: label instanceof HTMLElement ? Number.parseFloat(getComputedStyle(label).fontSize) : 0,
        valuePx: value instanceof HTMLElement ? Number.parseFloat(getComputedStyle(value).fontSize) : 0,
      };
    };
    const hp = stat("#hud-hp-stat");
    const armor = stat("#hud-armor-stat");
    const ammo = stat("#hud-ammo-stat");
    const overlaps = (a, b) =>
      !!a &&
      !!b &&
      a.width > 0 &&
      b.width > 0 &&
      a.left < b.right - 0.5 &&
      b.left < a.right - 0.5 &&
      a.top < b.bottom - 0.5 &&
      b.top < a.bottom - 0.5;
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
      hp,
      armor,
      ammo,
      wave: measure(document.querySelector("#hud-wave")),
      banner: measure(document.querySelector("#wave-banner")),
      speed: measure(document.querySelector("#hud-speed")),
      cross: measure(document.querySelector("#crosshair")),
      weapons: measure(document.querySelector("#hud-weapons")),
      pace: measure(document.querySelector("#hud-medal-pace")),
      overlap: overlaps(hp.box, armor.box) || overlaps(armor.box, ammo.box) || overlaps(hp.box, ammo.box),
    };
  });
}

function assertHudFits(report, errors, label) {
  if (!report) {
    errors.push(`${label}: hud missing`);
    return;
  }
  if (report.mode !== "play") errors.push(`${label}: hud mode ${report.mode}`);
  for (const [name, stat] of [
    ["HP", report.hp],
    ["ARMOR", report.armor],
    ["AMMO", report.ammo],
  ]) {
    if (!stat?.box || outsideBox(stat.box, report.width, report.height)) {
      errors.push(`${label}: ${name} clipped`);
      continue;
    }
    if (!(stat.labelPx >= 14)) errors.push(`${label}: ${name} label is ${stat.labelPx}px`);
    if (!(stat.valuePx >= 14)) errors.push(`${label}: ${name} value is ${stat.valuePx}px`);
    if (!stat.box.text) errors.push(`${label}: ${name} blank`);
  }
  if (report.overlap) errors.push(`${label}: hud stats overlap`);
  for (const [name, box, required] of [
    ["wave", report.wave, false],
    ["banner", report.banner, false],
    ["speed", report.speed, true],
    ["crosshair", report.cross, true],
    ["medal-pace", report.pace, true],
  ]) {
    const shown = !!box && box.display !== "none" && box.visibility !== "hidden" && box.width > 0 && box.height > 0;
    if (!shown) {
      if (required) errors.push(`${label}: ${name} clipped`);
      continue;
    }
    if (outsideBox(box, report.width, report.height)) errors.push(`${label}: ${name} clipped`);
    else if (name !== "crosshair" && !(box.px >= 14)) errors.push(`${label}: ${name} is ${box.px}px`);
  }
  if (report.pace?.text !== "0/15 BRONZE" && report.pace?.text !== "0/12 BRONZE") {
    errors.push(`${label}: medal-pace ${JSON.stringify(report.pace?.text ?? "")}`);
  }
  const paceOverlap = (a, b) =>
    !!a &&
    !!b &&
    a.width > 0 &&
    b.width > 0 &&
    a.display !== "none" &&
    b.display !== "none" &&
    a.visibility !== "hidden" &&
    b.visibility !== "hidden" &&
    a.left < b.right - 0.5 &&
    b.left < a.right - 0.5 &&
    a.top < b.bottom - 0.5 &&
    b.top < a.bottom - 0.5;
  if (
    paceOverlap(report.pace, report.cross) ||
    paceOverlap(report.pace, report.banner) ||
    paceOverlap(report.pace, report.weapons) ||
    paceOverlap(report.pace, report.wave)
  ) {
    errors.push(`${label}: medal-pace overlap`);
  }
  console.log(`portal hud ${label}: mode ${report.mode} at ${report.width}x${report.height}`);
}

async function assertPortalTouchWarningHidden(frame, errors, label) {
  const state = await frame.evaluate(() => {
    const dialog = document.querySelector("#touch-warning");
    if (!(dialog instanceof HTMLElement)) return { present: false, shown: false };
    const style = getComputedStyle(dialog);
    const shown = dialog.hidden !== true && style.display !== "none" && style.visibility !== "hidden";
    return { present: true, shown };
  });
  if (!state.present) errors.push(`${label}: touch warning is missing`);
  else if (state.shown) errors.push(`${label}: touch warning showed on a desktop pointer`);
}

function portalDailySeed(day, streak) {
  return JSON.stringify({
    day,
    best: { frags: 2, wave: 1, time: 5 },
    currentStreak: streak,
    longestStreak: streak,
  });
}

async function reloadPortalDaily(page, raw) {
  const current = await gameFrame(page);
  const url = current.url();
  await current.evaluate((stored) => {
    localStorage.setItem("frag:daily:v1", stored);
  }, raw);
  await current.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
  return gameFrame(page);
}

function portalHookReport() {
  const next = document.querySelector("#daily-countdown");
  const keep = document.querySelector("#daily-keep");
  const title = document.querySelector("#daily-title");
  return {
    title: title?.textContent ?? "",
    countdown: next?.textContent ?? "",
    countdownHidden: next instanceof HTMLElement ? next.hidden : true,
    keep: keep?.textContent ?? "",
    keepHidden: keep instanceof HTMLElement ? keep.hidden : true,
    now: Date.now(),
    stored: localStorage.getItem("frag:daily:v1"),
  };
}

async function assertPortalDailyLines(page, frame, errors, capturePage) {
  const now = new Date();
  const today = utcDateKey(now);
  const played = portalDailySeed(today, 3);
  try {
    frame = await reloadPortalDaily(page, played);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`portal daily reload failed: ${message}`);
    return frame;
  }
  for (const size of PORTAL_VIEWPORTS) {
    const label = `portal daily ${size.width}x${size.height}`;
    await presentPortal(page, frame, size);
    const live = await frame.evaluate(portalHookReport);
    if (live.stored !== played) errors.push(`${label}: storage changed ${live.stored}`);
    if (live.title !== dailyTitle(new Date(live.now), 3)) {
      errors.push(`${label}: title is ${JSON.stringify(live.title)}`);
    }
    if (live.countdownHidden || live.countdown !== nextDailyLine(new Date(live.now))) {
      const previous = nextDailyLine(new Date(live.now - 60_000));
      if (live.countdownHidden || (live.countdown !== previous && live.countdown !== nextDailyLine(new Date(live.now + 60_000)))) {
        errors.push(`${label}: countdown is ${JSON.stringify(live.countdown)}`);
      }
    }
    if (live.keepHidden || live.keep !== "Come back tomorrow to keep your 3-day streak") {
      errors.push(`${label}: keep line is ${JSON.stringify(live.keep)}`);
    }
    const chrome = await readTitleChrome(frame);
    assertTitleFits(chrome, errors, label);
    await capturePortal(page, frame, capturePage, `portal-daily-${size.width}x${size.height}.png`);
  }

  const due = portalDailySeed(previousUtcDay(today), 3);
  try {
    frame = await reloadPortalDaily(page, due);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`portal risk reload failed: ${message}`);
    return frame;
  }
  for (const size of PORTAL_VIEWPORTS) {
    const label = `portal risk ${size.width}x${size.height}`;
    await presentPortal(page, frame, size);
    const live = await frame.evaluate(portalHookReport);
    if (live.stored !== due) errors.push(`${label}: storage changed ${live.stored}`);
    if (live.title !== "Streak 3 · play today to keep it") {
      errors.push(`${label}: title is ${JSON.stringify(live.title)}`);
    }
    if (!live.countdownHidden || !live.keepHidden) {
      errors.push(`${label}: showed a countdown ${JSON.stringify(live.countdown)} ${JSON.stringify(live.keep)}`);
    }
    const chrome = await readTitleChrome(frame);
    if (!chrome?.wordmark || chrome.wordmark.hidden || outsideBox(chrome.wordmark, chrome.width, chrome.height)) {
      errors.push(`${label}: wordmark clipped`);
    }
    if (!chrome?.daily || chrome.daily.hidden || outsideBox(chrome.daily, chrome.width, chrome.height)) {
      errors.push(`${label}: daily line clipped`);
    }
    if (chrome?.daily && !(chrome.daily.px >= 14)) errors.push(`${label}: daily line is ${chrome.daily.px}px`);
    await capturePortal(page, frame, capturePage, `portal-risk-${size.width}x${size.height}.png`);
  }
  return frame;
}

async function assertPortalGuideLink(frame, errors, label) {
  const link = await frame.evaluate(() => {
    const el = document.querySelector("#title-guide");
    if (!(el instanceof HTMLAnchorElement)) return null;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      text: (el.textContent ?? "").trim(),
      href: el.getAttribute("href"),
      target: el.getAttribute("target"),
      rel: el.getAttribute("rel"),
      px: Number.parseFloat(style.fontSize),
      hidden: el.closest("[hidden]") !== null || style.display === "none",
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  if (!link) {
    errors.push(`${label}: guide link missing`);
    return;
  }
  if (link.hidden) errors.push(`${label}: guide link hidden`);
  if (link.text !== "Guide") errors.push(`${label}: guide text ${JSON.stringify(link.text)}`);
  if (link.href !== `${PROD_ORIGIN}/guide/`) errors.push(`${label}: guide href ${link.href}`);
  if (link.target !== "_blank") errors.push(`${label}: guide target ${link.target}`);
  if (!String(link.rel ?? "").split(/\s+/).includes("noopener")) errors.push(`${label}: guide rel ${link.rel}`);
  if (!(link.px >= 14)) errors.push(`${label}: guide is ${link.px}px`);
  if (outsideBox(link, link.vw, link.vh)) {
    errors.push(
      `${label}: guide clipped at ${link.left.toFixed(0)},${link.top.toFixed(0)} ${link.right.toFixed(0)},${link.bottom.toFixed(0)} in ${link.vw}x${link.vh}`,
    );
  }
}

export async function assertPortalFrame(browser, errors, helpers) {
  const { noteConsole, readTitleDraw, assertTitleDraw, capturePage, waitForPort, waitForSimGoal, root, host } =
    helpers;
  const gamePort = Number(process.env.FRAG_PORTAL_PORT ?? 4185);
  const hostPort = Number(process.env.FRAG_PORTAL_HOST_PORT ?? 4186);
  const gameOrigin = `http://${host}:${gamePort}`;
  const hostOrigin = `http://${host}:${hostPort}`;
  const mount = "/games/frag";
  const gameUrl = `${gameOrigin}${mount}/`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "frag-portal-"));
  let files = null;
  let parent = null;
  let context = null;
  try {
    const dist = path.join(root, "dist-portal");
    if (!fs.existsSync(path.join(dist, "index.html"))) {
      execFileSync("npm", ["run", "build:portal"], {
        cwd: root,
        stdio: "inherit",
        env: { ...process.env, VITE_FRAG_PORTAL: "1" },
      });
    }
    const zip = path.join(work, "frag-portal.zip");
    const unzipped = path.join(work, "unpacked");
    const bytes = packDir(dist, zip);
    console.log(`portal zip bytes ${bytes}`);
    unpackZip(zip, unzipped);
    if (!fs.existsSync(path.join(unzipped, "index.html"))) {
      errors.push("portal zip has no index.html at the archive root");
      return;
    }
    if (fs.existsSync(path.join(unzipped, "dist-portal"))) {
      errors.push("portal zip nested the dist-portal directory");
      return;
    }

    const missing = await new Promise((resolve, reject) => {
      files = startFiles(unzipped, gamePort, host, mount);
      files.once("listening", () => resolve());
      files.once("error", reject);
    });
    void missing;
    await waitForPort(10_000, gamePort, gameOrigin);
    const gone = await fetch(`${gameUrl}does-not-exist`);
    if (gone.status !== 404) errors.push(`portal server rewrote a missing path (${gone.status})`);

    await new Promise((resolve, reject) => {
      parent = startHost(hostPort, host, gameUrl);
      parent.once("listening", () => resolve());
      parent.once("error", reject);
    });
    await waitForPort(10_000, hostPort, hostOrigin);

    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      timezoneId: "Europe/Berlin",
    });
    const page = await context.newPage();
    noteConsole(page, errors, "portal");
    page.on("request", (request) => {
      const url = request.url();
      if (url.startsWith(`${gameOrigin}/`) || url === gameOrigin) return;
      if (url.startsWith(`${hostOrigin}/`) || url === hostOrigin) return;
      if (url.startsWith("data:") || url.startsWith("blob:")) return;
      errors.push(`portal third-party request: ${url}`);
    });

    const hostPage = await fetch(`${hostOrigin}/`);
    const hostHtml = await hostPage.text();
    if (!hostHtml.includes('id="game"')) {
      errors.push(`portal host response ${hostPage.status} has no iframe`);
      return;
    }
    // domcontentloaded: the parent load event waits on the iframe's game, and a
    // busy runner can spend that wait before the iframe element is queried.
    const response = await page.goto(`${hostOrigin}/`, { waitUntil: "domcontentloaded", timeout: 20_000 });
    const seen = await page.content();
    console.log(`portal document ${page.url()} status ${response?.status() ?? "none"} iframe ${seen.includes('id="game"')}`);
    if (!response || !response.ok()) errors.push(`portal host navigation status ${response?.status() ?? "none"}`);
    let frame;
    try {
      frame = await gameFrame(page);
    } catch (error) {
      const url = page.url();
      const snippet = await page.content().then((html) => html.slice(0, 240)).catch(() => "");
      const detail = error instanceof Error ? error.message.split("\n").slice(0, 6).join(" ") : String(error);
      throw new Error(`${detail} url ${url} html ${snippet}`);
    }
    const placed = await frame.evaluate(() => ({ origin: location.origin, path: location.pathname }));
    const parentOrigin = await page.evaluate(() => location.origin);
    if (placed.origin === parentOrigin) errors.push(`portal iframe origin ${placed.origin} is not cross-origin`);
    if (placed.path !== `${mount}/` && placed.path !== `${mount}/index.html`) {
      errors.push(`portal iframe path is ${placed.path}`);
    }
    const assets = await frame.evaluate(() =>
      [...document.querySelectorAll("script[src], link[href]")].map(
        (el) => el.getAttribute("src") || el.getAttribute("href") || "",
      ),
    );
    for (const asset of assets) {
      if (asset.startsWith("/") && !asset.startsWith("//")) errors.push(`portal root asset ${asset}`);
    }
    assertTitleDraw(await readTitleDraw(frame), errors, "portal");
    await assertPortalTouchWarningHidden(frame, errors, "portal desktop");
    const home = await frame.evaluate(() => {
      const link = document.querySelector("#portal-home");
      if (!(link instanceof HTMLAnchorElement)) return null;
      return {
        href: link.getAttribute("href"),
        target: link.getAttribute("target"),
        rel: link.getAttribute("rel"),
        text: (link.textContent ?? "").trim(),
      };
    });
    if (!home) errors.push("portal title is missing the full-game link");
    else {
      if (home.href !== "https://frag.n6s.ai/") errors.push(`portal home href is ${home.href}`);
      if (home.target !== "_blank") errors.push(`portal home target is ${home.target}`);
      if (!String(home.rel).split(/\s+/).includes("noopener")) errors.push(`portal home rel is ${home.rel}`);
      if (home.text !== "Play full at frag.n6s.ai") errors.push(`portal home text is ${home.text}`);
    }
    await capturePage(page, "portal-iframe-title.png");
    const zone = await frame.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (zone !== "Europe/Berlin") errors.push(`portal zone is ${zone}`);

    for (const size of PORTAL_VIEWPORTS) {
      const label = `portal ${size.width}x${size.height}`;
      await presentPortal(page, frame, size);
      await assertPortalTouchWarningHidden(frame, errors, label);
      const chrome = await readTitleChrome(frame);
      if (chrome.width !== size.width || chrome.height !== size.height) {
        errors.push(`${label}: iframe is ${chrome.width}x${chrome.height}`);
      }
      assertTitleFits(chrome, errors, label);
      await assertPortalGuideLink(frame, errors, label);
      await capturePortal(page, frame, capturePage, `portal-title-${size.width}x${size.height}.png`);
      await frame.locator("#title-settings").click();
      await frame.evaluate(
        () =>
          new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
          }),
      );
      assertSettingsFit(await readOpenSettings(frame), errors, `${label} settings`);
      await assertPortalControlsOpen(frame, errors, `${label} settings`);
      await capturePortal(page, frame, capturePage, `portal-settings-${size.width}x${size.height}.png`);
      await frame.evaluate(() => document.querySelector("#title-settings")?.click());
    }

    frame = await assertPortalDailyLines(page, frame, errors, capturePage);

    const beforeSettings = await frame.evaluate(() => localStorage.getItem("frag:consent:v1"));
    if (beforeSettings != null) errors.push(`portal stored consent before settings (${beforeSettings})`);
    await frame.locator("#title-settings").click();
    const consent = await frame.evaluate(() => {
      const strip = document.querySelector("#consent-strip");
      const rows = [...document.querySelectorAll("[data-setting='analytics']")].map((input) => {
        const label = input instanceof Element ? input.closest("label") : null;
        if (!(label instanceof HTMLElement)) return { display: "absent", rects: 0 };
        return {
          display: getComputedStyle(label).display,
          rects: label.getClientRects().length,
        };
      });
      const box = document.querySelector("#title-settings-form [data-setting='analytics']");
      if (box instanceof HTMLElement) box.focus();
      return {
        stored: localStorage.getItem("frag:consent:v1"),
        stripHidden: strip instanceof HTMLElement ? strip.hidden === true : false,
        stripDisplay: strip instanceof HTMLElement ? getComputedStyle(strip).display : "missing",
        rows,
        focused: box instanceof HTMLElement && document.activeElement === box,
        open:
          document.querySelector("#title-settings-panel") instanceof HTMLElement &&
          document.querySelector("#title-settings-panel").hidden === false,
      };
    });
    if (!consent.open) errors.push("portal settings panel did not open");
    if (consent.stored != null) errors.push(`portal settings wrote frag:consent:v1 ${consent.stored}`);
    if (!consent.stripHidden || consent.stripDisplay !== "none") {
      errors.push(`portal consent strip hidden ${consent.stripHidden} display ${consent.stripDisplay}`);
    }
    if (consent.rows.length === 0) {
      console.log("portal analytics row absent");
    } else if (consent.rows.some((row) => row.display !== "none" || row.rects > 0)) {
      errors.push(`portal analytics row ${JSON.stringify(consent.rows)}`);
    }
    if (consent.focused) errors.push("portal analytics toggle is focusable");
    await frame.locator("#title-settings").click();

    await armGestures(frame);
    await frame.locator("#title-play").click();
    let gestures = await frame.evaluate(() => window.__fragGestures ?? []);
    if (gestureCount(gestures, "pointer-lock") < 1 || gestureCount(gestures, "fullscreen") < 1) {
      errors.push(`portal play click gestures ${JSON.stringify(gestures)}`);
    }
    await frame.waitForSelector("#portal-lock", { state: "visible", timeout: 5_000 });
    const retry = (await frame.locator("#portal-lock").innerText()).trim();
    if (retry !== "Click to play") errors.push(`portal retry label is ${JSON.stringify(retry)}`);
    const beforeLock = gestureCount(gestures, "pointer-lock");
    await frame.locator("#portal-lock").click();
    gestures = await frame.evaluate(() => window.__fragGestures ?? []);
    if (gestureCount(gestures, "pointer-lock") <= beforeLock) {
      errors.push(`portal retry did not ask for the pointer again ${JSON.stringify(gestures)}`);
    }
    await frame.waitForFunction(() => document.pointerLockElement instanceof HTMLCanvasElement, undefined, {
      timeout: 5_000,
      polling: 50,
    });
    const playing = await frame.evaluate(() => ({
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      hidden: document.querySelector("#portal-lock") instanceof HTMLElement
        ? document.querySelector("#portal-lock").hidden
        : null,
    }));
    if (playing.phase !== "playing") errors.push(`portal lock retry left phase ${playing.phase}`);
    if (playing.hidden !== true) errors.push("portal retry stayed up after the lock");

    await waitForSimGoal(
      frame,
      () =>
        frame.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          return {
            sim,
            mode: document.querySelector("#hud")?.getAttribute("data-mode") ?? "",
          };
        }),
      (live) => live.mode === "play",
      "portal hud",
    );
    for (const size of PORTAL_VIEWPORTS) {
      const label = `portal play ${size.width}x${size.height}`;
      await presentPortal(page, frame, size);
      await waitForSimGoal(
        frame,
        () =>
          frame.evaluate(() => {
            const canvas = document.querySelector("canvas");
            const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
            return { sim, width: window.innerWidth, height: window.innerHeight };
          }),
        (live) => live.width === size.width && live.height === size.height,
        label,
      );
      assertHudFits(await readPlayHud(frame), errors, label);
      await capturePortal(page, frame, capturePage, `portal-play-${size.width}x${size.height}.png`);
    }
    // The portal check is the recap layout inside the iframe, not the death.
    await frame.evaluate(() => {
      window.__fragBenchKill = true;
    });
    await waitForSimGoal(
      frame,
      () =>
        frame.evaluate(() => {
          const canvas = document.querySelector("canvas");
          const sim = canvas instanceof HTMLCanvasElement ? canvas.fragSim?.sim : Number.NaN;
          return {
            sim,
            dead: document.querySelector("#hud")?.getAttribute("data-mode") === "dead",
          };
        }),
      (live) => live.dead,
      "portal recap",
    );
    for (const size of PORTAL_VIEWPORTS) {
      const label = `portal recap ${size.width}x${size.height}`;
      await presentPortal(page, frame, size);
      const fit = await frame.evaluate(() => {
        const root = document.querySelector("#death-recap");
        if (root instanceof HTMLElement) root.scrollTop = 0;
        const buttons = ["#play-again", "#play-daily", "#copy-score", "#save-card", "#recap-title"].map((selector) => {
          const el = document.querySelector(selector);
          if (!(el instanceof HTMLElement) || el.hidden || getComputedStyle(el).display === "none") {
            return { selector, hidden: true, inside: true };
          }
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          const rect = el.getBoundingClientRect();
          return {
            selector,
            hidden: false,
            inside:
              rect.width > 0 &&
              rect.height > 0 &&
              rect.top >= -1 &&
              rect.left >= -1 &&
              rect.bottom <= window.innerHeight + 1 &&
              rect.right <= window.innerWidth + 1,
          };
        });
        const gap = document.querySelector("#recap-medal-gap");
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          overflowX: root instanceof HTMLElement ? root.scrollWidth > root.clientWidth + 1 : true,
          pageOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          gap: gap?.textContent ?? "",
          gapHidden: gap instanceof HTMLElement ? gap.hidden : true,
          buttons,
        };
      });
      if (fit.overflowX) errors.push(`${label}: #death-recap horizontal overflow`);
      if (fit.pageOverflowX) errors.push(`${label}: page horizontal overflow`);
      if (fit.gapHidden || !fit.gap) errors.push(`${label}: medal gap missing`);
      for (const button of fit.buttons) {
        if (!button.hidden && !button.inside) errors.push(`${label}: ${button.selector} clipped`);
      }
      await capturePortal(page, frame, capturePage, `portal-recap-${size.width}x${size.height}.png`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`portal iframe failed: ${message}`);
  } finally {
    await context?.close().catch(() => {});
    await closeServer(parent);
    await closeServer(files);
    fs.rmSync(work, { recursive: true, force: true });
  }
}
