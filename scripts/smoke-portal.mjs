// Serves the unzipped portal zip from a subpath and loads it in an iframe on
// another origin. The game host does not rewrite missing paths.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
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

export async function assertPortalFrame(browser, errors, helpers) {
  const { noteConsole, readTitleDraw, assertTitleDraw, capturePage, waitForPort, root, host } = helpers;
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

    context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
