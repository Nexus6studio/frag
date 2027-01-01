// Headless fake-pad run, viewport fit, and a mouse-vs-pad score sample.
// Serves dist/ with vite preview. Does not deploy.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_PAD_PORT ?? 4177);
const origin = `http://${host}:${port}`;
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 960, height: 600 },
  { width: 640, height: 360 },
  { width: 390, height: 844 },
];

const errors = [];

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

async function overflow(page) {
  return page.evaluate(() => {
    const card = document.querySelector("#title-card");
    const hint = document.querySelector("#title-pad-hint");
    const box = card instanceof HTMLElement ? card.getBoundingClientRect() : null;
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      card: box
        ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
        : null,
      hintHidden: hint instanceof HTMLElement ? hint.hidden : true,
      hintText: hint?.textContent ?? "",
      padSettingsHidden: [...document.querySelectorAll("[data-pad-setting]")].every(
        (node) => node instanceof HTMLElement && node.hidden,
      ),
    };
  });
}

function installPad() {
  window.__padLockRequests = 0;
  const proto = HTMLCanvasElement.prototype;
  if (!proto.__padLockWrapped) {
    const original = proto.requestPointerLock;
    proto.requestPointerLock = function (...args) {
      window.__padLockRequests += 1;
      return original.apply(this, args);
    };
    proto.__padLockWrapped = true;
  }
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
    if (state.connected != null) pad.connected = state.connected;
    if (state.axes) pad.axes = state.axes;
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

function phase(page) {
  return page.locator("#app-shell").getAttribute("data-phase");
}

async function waitPhase(page, wanted, label) {
  try {
    await page.waitForFunction(
      (phaseName) => document.querySelector("#app-shell")?.getAttribute("data-phase") === phaseName,
      wanted,
      { timeout: 4_000, polling: 50 },
    );
  } catch {
    errors.push(`${label}: phase ${await phase(page)} wanted ${wanted}`);
  }
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  console.error("dist/index.html is missing; run npm run build first");
  process.exit(1);
}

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

const browser = await chromium.launch({ headless: true });
try {
  await waitForPort(20_000);

  for (const viewport of VIEWPORTS) {
    const page = await browser.newPage({ viewport });
    note(page, `${viewport.width}x${viewport.height}`);
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 20_000 });
    const fit = await overflow(page);
    if (!fit.hintHidden) errors.push(`${viewport.width}x${viewport.height}: controller hint showed with no pad`);
    if (!fit.padSettingsHidden) errors.push(`${viewport.width}x${viewport.height}: pad settings showed with no pad`);
    if (fit.card && (fit.card.left < -1 || fit.card.right > fit.width + 1)) {
      errors.push(`${viewport.width}x${viewport.height}: title overflow ${JSON.stringify(fit.card)}`);
    }
    await assertNoGa(page, `${viewport.width}x${viewport.height}`);
    await page.close();
  }

  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(page, "fake-pad");
  await page.addInitScript(installPad);
  await page.addInitScript(() => {
    window.__fragSeed = 1;
  });
  await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20_000 });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(200);
  const hint = await page.locator("#title-pad-hint").evaluate((el) => ({ hidden: el.hidden, text: el.textContent }));
  if (hint.hidden || hint.text !== "Controller connected · A to start") {
    errors.push(`hint ${JSON.stringify(hint)}`);
  }

  await pulse(page, 0);
  await waitPhase(page, "playing", "A start");
  const locksAfterStart = await page.evaluate(() => window.__padLockRequests ?? 0);
  if (locksAfterStart !== 0) errors.push(`pointer lock requested ${locksAfterStart} times on pad start`);
  if ((await page.evaluate(() => document.pointerLockElement != null)) === true) {
    errors.push("pointer locked during pad play");
  }

  await setPad(page, { axes: [0, -1, 0.4, 0], buttons: Array(17).fill(0) });
  await page.waitForTimeout(250);
  const moved = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return canvas instanceof HTMLCanvasElement ? canvas.fragPose : null;
  });
  if (!moved || !Number.isFinite(moved.z)) errors.push("pad move produced no pose");

  await setPad(page, { axes: [0, 0, 0, 0], buttons: (() => { const b = Array(17).fill(0); b[7] = 1; return b; })() });
  await page.waitForTimeout(300);
  await setPad(page, { buttons: Array(17).fill(0) });
  const shots = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return canvas instanceof HTMLCanvasElement ? canvas.fragSim?.shots ?? 0 : 0;
  });
  if (!(shots > 0)) errors.push(`RT fire produced ${shots} shots`);

  await pulse(page, 5);
  const weapon = await page.evaluate(() => document.querySelector("#hud-ammo")?.textContent ?? "");
  await pulse(page, 4);
  if (!weapon) errors.push("weapon swap left ammo unread");

  await setPad(page, { buttons: (() => { const b = Array(17).fill(0); b[6] = 1; return b; })() });
  await page.waitForTimeout(500);
  const charging = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return canvas instanceof HTMLCanvasElement ? canvas.fragSim?.charging === true || (canvas.fragSim?.charge ?? 0) > 0 : false;
  });
  await setPad(page, { buttons: Array(17).fill(0) });
  await page.waitForTimeout(80);
  if (!charging) {
    const after = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement ? canvas.fragSim : null;
    });
    if (!(after?.shots > shots)) errors.push(`LT charge did not start or fire: ${JSON.stringify(after)}`);
  }

  await pulse(page, 9);
  await waitPhase(page, "paused", "Start pause");
  await pulse(page, 9);
  await waitPhase(page, "playing", "Start resume");

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await waitPhase(page, "paused", "blur pause");
  await pulse(page, 0);
  await waitPhase(page, "playing", "A resume");

  await page.evaluate(() => {
    window.__fakePad.connected = false;
  });
  await waitPhase(page, "paused", "disconnect pause");
  await page.evaluate(() => {
    window.__fakePad.connected = true;
  });
  await pulse(page, 9);
  await waitPhase(page, "playing", "resume after reconnect");

  const deadline = Date.now() + 75_000;
  while (Date.now() < deadline) {
    const mode = await page.evaluate(() => document.querySelector("#hud")?.getAttribute("data-mode"));
    if (mode === "dead") break;
    await setPad(page, {
      axes: [0, -0.4, 0.2, 0],
      buttons: (() => {
        const b = Array(17).fill(0);
        b[7] = 1;
        return b;
      })(),
    });
    await page.waitForTimeout(200);
  }
  const endMode = await page.evaluate(() => document.querySelector("#hud")?.getAttribute("data-mode"));
  if (endMode !== "dead") errors.push(`fake-pad run did not finish, hud ${endMode}`);
  else {
    await page.waitForTimeout(1100);
    await pulse(page, 0);
    await page.waitForTimeout(200);
  }
  const locks = await page.evaluate(() => window.__padLockRequests ?? 0);
  if (locks !== 0) errors.push(`pointer lock requested ${locks} times during the pad run`);
  await assertNoGa(page, "fake-pad");
  await page.close();

  const scores = { mouse: null, pad: null };
  scores.mouse = await runBot(browser, "mouse");
  scores.pad = await runBot(browser, "pad");
  console.log(`score sample mouse ${JSON.stringify(scores.mouse)} pad ${JSON.stringify(scores.pad)}`);

  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
  } else {
    console.log("gamepad headless passed");
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  if (previewLog.trim()) console.error(previewLog);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  preview.kill("SIGTERM");
}

async function runBot(browser, kind) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  note(page, `${kind}-bot`);
  await page.addInitScript(() => {
    window.__fragSeed = 1;
  });
  if (kind === "pad") await page.addInitScript(installPad);
  await page.goto(`${origin}/?seed=1`, { waitUntil: "load", timeout: 20_000 });
  await page.waitForSelector("canvas", { timeout: 20_000 });
  if (kind === "mouse") {
    await page.locator("#title-play").click();
    await page.waitForTimeout(200);
  } else {
    await pulse(page, 0);
    await waitPhase(page, "playing", "pad bot start");
  }
  const until = Date.now() + 12_000;
  while (Date.now() < until) {
    const aim = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const snap = canvas.fragDrones;
      const pose = canvas.fragPose;
      const view = canvas.fragView;
      if (!snap || !pose || !view) return null;
      const live = (snap.drones ?? []).filter((drone) => drone.alive);
      if (live.length === 0) return { yaw: view.yaw, pitch: view.pitch, tx: view.yaw, ty: view.pitch };
      let best = live[0];
      let bestD = Infinity;
      for (const drone of live) {
        const d = Math.hypot(drone.x - pose.x, drone.z - pose.z);
        if (d < bestD) {
          best = drone;
          bestD = d;
        }
      }
      const dx = best.x - pose.x;
      const dy = best.y + 0.9 - (pose.y + 1.45);
      const dz = best.z - pose.z;
      const yaw = (Math.atan2(-dx, -dz) * 180) / Math.PI;
      const pitch = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
      return { yaw: view.yaw, pitch: view.pitch, tx: yaw, ty: pitch };
    });
    if (aim) {
      let dyaw = aim.tx - aim.yaw;
      while (dyaw > 180) dyaw -= 360;
      while (dyaw < -180) dyaw += 360;
      const dpitch = aim.ty - aim.pitch;
      if (kind === "mouse") {
        await page.mouse.move(640 + dyaw * 4, 360 - dpitch * 4);
        await page.mouse.down();
      } else {
        const lookX = Math.max(-1, Math.min(1, -dyaw / 25));
        const lookY = Math.max(-1, Math.min(1, -dpitch / 25));
        const buttons = Array(17).fill(0);
        buttons[7] = 1;
        await setPad(page, { axes: [0, 0, lookX, lookY], buttons });
      }
    }
    await page.waitForTimeout(80);
  }
  if (kind === "mouse") await page.mouse.up().catch(() => {});
  const snap = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const hud = document.querySelector("#hud");
    return {
      frags: canvas instanceof HTMLCanvasElement ? canvas.fragDrones?.frags ?? null : null,
      wave: canvas instanceof HTMLCanvasElement ? canvas.fragDrones?.wave ?? null : null,
      hp: document.querySelector("#hud-hp")?.textContent ?? null,
      mode: hud?.getAttribute("data-mode") ?? null,
    };
  });
  await page.close();
  return snap;
}
