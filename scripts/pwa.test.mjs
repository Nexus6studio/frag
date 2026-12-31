import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { killFragServiceWorker, serviceWorkerDisabled } from "../src/pwa.ts";

const root = path.resolve(import.meta.dirname, "..");
const vite = path.join(root, "node_modules/vite/bin/vite.js");
const SIM_STALL_MS = 15_000;
const SIM_CEILING_MS = 180_000;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

test("the kill switch is the nosw query or the disable flag", async () => {
  assert.equal(serviceWorkerDisabled("?nosw=1", undefined), true);
  assert.equal(serviceWorkerDisabled("?level=atrium&nosw=1", undefined), true);
  assert.equal(serviceWorkerDisabled("nosw=1", undefined), true);
  assert.equal(serviceWorkerDisabled("?nosw=0", undefined), false);
  assert.equal(serviceWorkerDisabled("", undefined), false);
  assert.equal(serviceWorkerDisabled("?play=1", "1"), true);

  const deleted = [];
  let unregistered = 0;
  await killFragServiceWorker({
    serviceWorker: {
      async getRegistrations() {
        return [
          {
            async unregister() {
              unregistered += 1;
              return true;
            },
          },
        ];
      },
    },
    caches: {
      async keys() {
        return ["frag-v-aaaaaaa", "keep-me", "frag-v-bbbbbbb"];
      },
      async delete(name) {
        deleted.push(name);
        return true;
      },
    },
  });
  assert.deepEqual(deleted, ["frag-v-aaaaaaa", "frag-v-bbbbbbb"]);
  assert.equal(unregistered, 1);

  const order = [];
  await killFragServiceWorker({
    serviceWorker: {
      controller: {
        postMessage(message, transfer) {
          order.push(`stop:${message}`);
          const port = transfer?.[0];
          port?.postMessage("ok");
          port?.close();
        },
      },
      async getRegistrations() {
        order.push("regs");
        return [
          {
            async unregister() {
              order.push("unregister");
              return true;
            },
          },
        ];
      },
    },
    caches: {
      async keys() {
        order.push("keys");
        return ["frag-v-aaaaaaa"];
      },
      async delete(name) {
        order.push(`delete:${name}`);
        return true;
      },
    },
  });
  assert.deepEqual(order, ["stop:frag-nosw", "regs", "unregister", "keys", "delete:frag-v-aaaaaaa"]);
});

test("install icons are the procedural originals", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "frag-icons-"));
  const ran = spawnSync(process.execPath, [path.join(root, "scripts/pwa-icons.mjs"), out], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(ran.status, 0, ran.stderr);
  for (const [name, size] of [
    ["icon-192.png", 192],
    ["icon-512.png", 512],
  ]) {
    const shipped = fs.readFileSync(path.join(root, "public/icons", name));
    const fresh = fs.readFileSync(path.join(out, name));
    assert.deepEqual(shipped, fresh, name);
    assert.deepEqual(pngSize(shipped), { width: size, height: size });
  }
  for (const name of ["favicon-48.png", "favicon.ico"]) {
    const shipped = fs.readFileSync(path.join(root, "public", name));
    const fresh = fs.readFileSync(path.join(out, name));
    assert.deepEqual(shipped, fresh, name);
  }
  assert.deepEqual(pngSize(fs.readFileSync(path.join(root, "public/favicon-48.png"))), { width: 48, height: 48 });
  const ico = fs.readFileSync(path.join(root, "public/favicon.ico"));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico[6], 48);
  assert.equal(ico[7], 48);
  assert.deepEqual(ico.subarray(22), fs.readFileSync(path.join(root, "public/favicon-48.png")));
  fs.rmSync(out, { recursive: true, force: true });
});

test("hashed assets cache for a year and entry files stay fresh", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  const cacheOf = (route) => {
    const found = config.routes.find((entry) => entry.route === route);
    return found?.headers?.["Cache-Control"] ?? config.globalHeaders?.["Cache-Control"] ?? "";
  };

  const assets = cacheOf("/assets/*");
  assert.match(assets, /\bpublic\b/);
  assert.match(assets, /\bmax-age=31536000\b/);
  assert.match(assets, /\bimmutable\b/);

  assert.equal(cacheOf("/sw.js"), "no-cache");

  for (const route of [
    "/",
    "/index.html",
    "/guide/*",
    "/press/*",
    "/arenas/*",
    "/daily/*",
    "/changelog/*",
    "/mutators/*",
    "/manifest.webmanifest",
    "/robots.txt",
    "/sitemap.xml",
    "/llms.txt",
    "/feed.xml",
  ]) {
    assert.doesNotMatch(cacheOf(route), /\bimmutable\b/, route);
  }
});

test("the built app is installable offline and the kill switch clears it", { timeout: 300_000 }, async () => {
  const normalDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-pwa-"));
  const portalDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-pwa-portal-"));
  const disableDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-pwa-off-"));
  const dirs = [normalDir, portalDir, disableDir];
  let server;
  let browser;
  let swReplace = null;
  let siteRoot = normalDir;
  try {
    const normal = viteBuild(normalDir, {});
    assert.equal(normal.status, 0, `${normal.stdout}\n${normal.stderr}`);
    const portal = viteBuild(portalDir, { VITE_FRAG_PORTAL: "1" });
    assert.equal(portal.status, 0, `${portal.stdout}\n${portal.stderr}`);
    const disable = viteBuild(disableDir, { VITE_FRAG_DISABLE_SW: "1" });
    assert.equal(disable.status, 0, `${disable.stdout}\n${disable.stderr}`);

    assertShell(normalDir, expectedBuildId());
    assertPortalOff(portalDir);
    assertDisableBuild(disableDir);
    assertHostingConfig();

    server = await listen((req, res) => serve(req, res, () => siteRoot, () => swReplace));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    await assertMime(origin);

    browser = await chromium.launch({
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

    await withContext(browser, origin, async (page) => {
      const pageErrors = [];
      const outcomes = new Map();
      let trackAssets = false;
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("response", (response) => {
        if (!trackAssets) return;
        const asset = gameAsset(response.url(), origin);
        if (!asset) return;
        outcomes.set(asset, response.status() >= 400 ? `status ${response.status()}` : "ok");
      });
      page.on("requestfailed", (request) => {
        if (!trackAssets) return;
        const asset = gameAsset(request.url(), origin);
        if (!asset || outcomes.get(asset) === "ok") return;
        outcomes.set(asset, request.failure()?.errorText ?? "failed");
      });

      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
      const armed = await waitForProgress(
        page,
        "service worker",
        readSw,
        (sample) => sample.controller && sample.frag.length === 1 && sample.urls.some((url) => url.startsWith("/assets/") && url.endsWith(".js")),
      );
      assert.equal(armed.urls.includes("/robots.txt"), false);
      assert.equal(armed.urls.includes("/sitemap.xml"), false);
      assert.equal(armed.urls.includes("/llms.txt"), false);
      assert.equal(armed.urls.some((url) => url.startsWith("/press/")), false);
      assert.equal(armed.urls.some((url) => url.includes("/guide")), false);
      await page.evaluate(() => fetch("/robots.txt"));
      const afterBypass = await page.evaluate(readSw);
      assert.equal(afterBypass.urls.includes("/robots.txt"), false);
      await page.evaluate(async () => {
        const response = await fetch("/guide/");
        if (!response.ok) throw new Error(`guide ${response.status}`);
        const text = await response.text();
        if (!text.includes('id="faq"')) throw new Error("guide fetch was not the guide");
        if (text.includes('id="title-play"')) throw new Error("guide fetch was the game");
      });
      const afterGuide = await page.evaluate(readSw);
      assert.equal(afterGuide.urls.some((url) => url.includes("/guide")), false);

      trackAssets = true;
      await page.context().setOffline(true);
      await page.reload({ waitUntil: "load", timeout: 30_000 });
      await waitForProgress(
        page,
        "offline title",
        readBoot,
        (sample) => sample.phase === "title" && sample.canvas && sample.play,
      );
      const before = await page.evaluate(readBoot);
      await page.locator("#title-play").click();
      const playing = await waitForProgress(
        page,
        "offline play",
        readBoot,
        (sample) => sample.phase === "playing" && sample.frames > before.frames,
      );
      const stepped = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const canvas = document.querySelector("canvas");
            const start = canvas && canvas.fragSim ? canvas.fragSim.frames : 0;
            let left = 8;
            const step = () => {
              left -= 1;
              if (left > 0) {
                requestAnimationFrame(step);
                return;
              }
              const sim = canvas.fragSim;
              resolve({ start, frames: sim ? sim.frames : 0, sim: sim ? sim.sim : 0 });
            };
            requestAnimationFrame(step);
          }),
      );
      assert.ok(stepped.frames > stepped.start, `frames ${stepped.start} -> ${stepped.frames}`);
      assert.ok(stepped.sim > 0, `sim ${stepped.sim}`);
      assert.equal(playing.phase, "playing");
      assert.deepEqual(pageErrors, []);
      assert.deepEqual([...outcomes.entries()].filter(([, value]) => value !== "ok"), []);

      const guideTab = await page.context().newPage();
      let servedGame = false;
      try {
        await guideTab.goto(`${origin}/guide/`, { waitUntil: "commit", timeout: 15_000 });
        const offlineHtml = await guideTab.content();
        servedGame = offlineHtml.includes('id="title-play"') || offlineHtml.includes('id="app-shell"');
      } catch {
        servedGame = false;
      }
      assert.equal(servedGame, false);
      const offlineCaches = await page.evaluate(readSw);
      assert.equal(offlineCaches.urls.some((url) => url.includes("/guide")), false);
      await guideTab.close();
    });

    await withContext(browser, origin, async (page) => {
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
      await waitForProgress(page, "kill-switch prime", readSw, (sample) => sample.controller && sample.frag.length === 1);
      await page.goto(`${origin}/?nosw=1`, { waitUntil: "load", timeout: 30_000 });
      await waitForProgress(page, "nosw", readSw, (sample) => sample.regs === 0 && sample.frag.length === 0);
      await page.reload({ waitUntil: "load", timeout: 30_000 });
      const cleared = await waitForProgress(
        page,
        "nosw stayed off",
        readSw,
        (sample) => sample.regs === 0 && sample.frag.length === 0 && sample.controller === false,
      );
      const boot = await page.evaluate(readBoot);
      assert.equal(boot.phase, "title");
      assert.equal(boot.play, true);
      assert.deepEqual(cleared.frag, []);
    });

    await withContext(browser, origin, async (page) => {
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
      const first = await waitForProgress(page, "upgrade prime", readSw, (sample) => sample.controller && sample.frag.length === 1);
      const previous = first.frag[0];
      swReplace = { from: previous, to: "frag-v-c0ffee1" };
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration) throw new Error("missing registration");
        await registration.update();
      });
      const next = await waitForProgress(
        page,
        "cache upgrade",
        readSw,
        (sample) => sample.frag.includes("frag-v-c0ffee1") && !sample.frag.includes(previous),
      );
      assert.deepEqual(next.frag, ["frag-v-c0ffee1"]);
      swReplace = null;
    });

    await withContext(browser, origin, async (page) => {
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
      await waitForProgress(page, "disable prime", readSw, (sample) => sample.controller && sample.frag.length === 1);
      siteRoot = disableDir;
      await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
      const cleared = await waitForProgress(page, "disable flag", readSw, (sample) => sample.regs === 0 && sample.frag.length === 0);
      const boot = await waitForProgress(page, "disable title", readBoot, (sample) => sample.phase === "title" && sample.play);
      assert.equal(boot.play, true);
      assert.deepEqual(cleared.frag, []);
      await page.reload({ waitUntil: "load", timeout: 30_000 });
      const stayed = await waitForProgress(
        page,
        "disable stayed off",
        readSw,
        (sample) => sample.regs === 0 && sample.frag.length === 0 && sample.controller === false,
      );
      assert.deepEqual(stayed.frag, []);
    });
  } finally {
    swReplace = null;
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function viteBuild(outDir, extra) {
  const env = { ...process.env };
  delete env.VITE_FRAG_PORTAL;
  delete env.VITE_FRAG_DISABLE_SW;
  delete env.VITE_FRAG_NOINDEX;
  Object.assign(env, extra);
  return spawnSync(process.execPath, [vite, "build", "--outDir", outDir, "--emptyOutDir"], {
    cwd: root,
    encoding: "utf8",
    env,
  });
}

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
      .toLowerCase();
  } catch {
    return "dev";
  }
}

function assertShell(dir, sha) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.name, "FRAG");
  assert.equal(manifest.short_name, "FRAG");
  assert.notEqual(manifest.name, "Frag");
  assert.notEqual(manifest.short_name, "Frag");
  assert.equal(manifest.description, "Fast cyberpunk arena FPS. Plays in your browser.");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#0a0b10");
  assert.equal(manifest.theme_color, "#0a0b10");
  assert.deepEqual(
    manifest.icons.map((icon) => icon.sizes),
    ["192x192", "512x512"],
  );
  assert.deepEqual(pngSize(fs.readFileSync(path.join(dir, "icons/icon-192.png"))), { width: 192, height: 192 });
  assert.deepEqual(pngSize(fs.readFileSync(path.join(dir, "icons/icon-512.png"))), { width: 512, height: 512 });

  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"\s*\/?>/);
  assert.match(html, /<link rel="icon" href="\/favicon-48\.png" sizes="48x48" type="image\/png"/);
  assert.equal(fs.existsSync(path.join(dir, "favicon.ico")), true);
  assert.equal(fs.existsSync(path.join(dir, "favicon-48.png")), true);
  const missingPage = fs.readFileSync(path.join(dir, "404.html"), "utf8");
  assert.match(missingPage, /name="robots" content="noindex"/);
  assert.doesNotMatch(missingPage, /canonical/);
  const sw = fs.readFileSync(path.join(dir, "sw.js"), "utf8");
  assert.match(sw, new RegExp(`frag-v-${sha}`));
  assert.match(sw, /mode === "navigate" && url\.pathname !== "\/" && url\.pathname !== "\/index\.html"\) return/);
  for (const token of ["/press/", "/guide/", "/arenas/", "/daily/", "/changelog/", "/mutators/", "/feed.xml", "/robots.txt", "/sitemap.xml", "/llms.txt", "googletagmanager.com", "google-analytics.com"]) {
    assert.ok(sw.includes(token), token);
  }
  const precache = JSON.parse(sw.match(/const PRECACHE = (\[[\s\S]*?\]);/)[1]);
  assert.ok(precache.includes("/manifest.webmanifest"));
  assert.equal(precache.includes("/robots.txt"), false);
  assert.equal(precache.includes("/sitemap.xml"), false);
  assert.equal(precache.includes("/llms.txt"), false);
  assert.equal(precache.some((url) => url.startsWith("/press/")), false);
  assert.equal(precache.some((url) => url.includes("/guide")), false);
  assert.equal(precache.some((url) => url.includes("/arenas")), false);
  assert.equal(precache.some((url) => url.includes("/daily")), false);
  assert.equal(precache.some((url) => url.includes("/changelog")), false);
  assert.equal(precache.some((url) => url.includes("/mutators")), false);
  assert.equal(precache.includes("/feed.xml"), false);
  const shipped = fs
    .readdirSync(path.join(dir, "assets"))
    .filter((name) => name.endsWith(".js") || name.endsWith(".css"))
    .map((name) => `/assets/${name}`);
  for (const url of shipped) assert.ok(precache.includes(url), url);
  const bundled = fs
    .readdirSync(path.join(dir, "assets"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(dir, "assets", name), "utf8"))
    .join("\n");
  assert.match(bundled, /serviceWorker\.register\("\/sw\.js"/);
  assert.doesNotMatch(`${html}\n${bundled}\n${sw}`, /beforeinstallprompt/);
}

function assertPortalOff(dir) {
  assert.equal(fs.existsSync(path.join(dir, "sw.js")), false);
  assert.equal(fs.existsSync(path.join(dir, "manifest.webmanifest")), false);
  assert.equal(fs.existsSync(path.join(dir, "icons")), false);
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.doesNotMatch(html, /rel="manifest"/);
  const bundled = walk(dir)
    .filter((file) => file.endsWith(".js"))
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n");
  assert.doesNotMatch(bundled, /serviceWorker\.register/);
}

function assertDisableBuild(dir) {
  const sw = fs.readFileSync(path.join(dir, "sw.js"), "utf8");
  assert.match(sw, /unregister/);
  assert.doesNotMatch(sw, /cache\.addAll/);
  const bundled = fs
    .readdirSync(path.join(dir, "assets"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(dir, "assets", name), "utf8"))
    .join("\n");
  assert.doesNotMatch(bundled, /serviceWorker\.register/);
  assert.match(bundled, /unregister/);
  assert.match(bundled, /frag-v-/);
}

function assertHostingConfig() {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.navigationFallback, undefined);
  assert.deepEqual(config.responseOverrides["404"], { rewrite: "/404.html", statusCode: 404 });
  assert.equal(config.mimeTypes[".js"], "application/javascript");
  assert.equal(config.mimeTypes[".webmanifest"], "application/manifest+json");
  assert.equal(config.mimeTypes[".png"], "image/png");
  const sw = config.routes.find((entry) => entry.route === "/sw.js");
  assert.equal(sw.headers["Cache-Control"], "no-cache");
  assert.equal(sw.headers["Content-Type"], "application/javascript");
  const manifest = config.routes.find((entry) => entry.route === "/manifest.webmanifest");
  assert.equal(manifest.headers["Content-Type"], "application/manifest+json");
  const icons = config.routes.find((entry) => entry.route === "/icons/*");
  assert.equal(icons.headers["Content-Type"], "image/png");
}

function pngSize(buf) {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function walk(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else found.push(full);
  }
  return found;
}

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function serve(req, res, rootOf, replaceOf) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.includes("\0")) {
    res.writeHead(400);
    res.end();
    return;
  }
  if (pathname.endsWith("/")) pathname += "index.html";
  const rootDir = path.resolve(rootOf());
  const full = path.resolve(rootDir, pathname.slice(1));
  if (full !== rootDir && !full.startsWith(rootDir + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (pathname === "/sw.js") {
    let body = fs.readFileSync(full);
    const swap = replaceOf();
    if (swap) body = Buffer.from(body.toString("utf8").replaceAll(swap.from, swap.to));
    res.writeHead(200, {
      "Content-Type": "application/javascript",
      "Cache-Control": "no-cache",
      "Content-Length": Buffer.byteLength(body),
    });
    res.end(body);
    return;
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404);
    res.end();
    return;
  }
  const body = fs.readFileSync(full);
  res.writeHead(200, {
    "Content-Type": MIME[path.extname(full)] ?? "application/octet-stream",
    "Content-Length": body.length,
  });
  res.end(body);
}

async function assertMime(origin) {
  const manifest = await fetch(`${origin}/manifest.webmanifest`);
  assert.equal(manifest.headers.get("content-type"), "application/manifest+json");
  const manifestJson = await manifest.json();
  assert.equal(manifestJson.name, "FRAG");
  assert.equal(manifestJson.short_name, "FRAG");
  assert.notEqual(manifestJson.name, "Frag");
  assert.notEqual(manifestJson.short_name, "Frag");
  const sw = await fetch(`${origin}/sw.js`);
  assert.equal(sw.headers.get("content-type"), "application/javascript");
  assert.match(sw.headers.get("cache-control") ?? "", /no-cache/);
  const icon = await fetch(`${origin}/icons/icon-192.png`);
  assert.equal(icon.headers.get("content-type"), "image/png");
  assert.equal((await icon.arrayBuffer()).byteLength > 32, true);
}

async function withContext(browser, origin, run) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    serviceWorkers: "allow",
  });
  try {
    const page = await context.newPage();
    await run(page, origin);
  } finally {
    await context.close();
  }
}

function readSw() {
  return navigator.serviceWorker.getRegistrations().then(async (regs) => {
    const keys = await caches.keys();
    const frag = keys.filter((key) => key.startsWith("frag-v-"));
    let urls = [];
    if (frag.length > 0) {
      const cache = await caches.open(frag[0]);
      const requests = await cache.keys();
      urls = requests.map((request) => new URL(request.url).pathname);
    }
    return {
      regs: regs.length,
      controller: navigator.serviceWorker.controller !== null,
      frag,
      urls,
    };
  });
}

function readBoot() {
  const canvas = document.querySelector("canvas");
  const sim = canvas && canvas.fragSim ? canvas.fragSim : null;
  const play = document.querySelector("#title-play");
  return {
    phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
    canvas: canvas instanceof HTMLCanvasElement,
    play: play instanceof HTMLElement,
    frames: sim ? sim.frames : 0,
    sim: sim ? sim.sim : 0,
  };
}

function gameAsset(raw, origin) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const pathname = url.pathname;
  if (pathname === "/" || pathname === "/index.html" || pathname === "/manifest.webmanifest") return pathname;
  if (pathname.startsWith("/assets/") || pathname.startsWith("/icons/")) return pathname;
  return null;
}

async function waitForProgress(page, label, read, done) {
  const started = Date.now();
  let lastToken = "";
  let lastAdvance = started;
  for (;;) {
    let sample;
    try {
      sample = await page.evaluate(read);
    } catch {
      sample = { navigating: true };
    }
    if (!sample.navigating && done(sample)) return sample;
    const now = Date.now();
    const token = JSON.stringify(sample);
    if (token !== lastToken) {
      lastToken = token;
      lastAdvance = now;
    }
    if (now - lastAdvance >= SIM_STALL_MS) throw new Error(`${label} stalled at ${token}`);
    if (now - started >= SIM_CEILING_MS) throw new Error(`${label} ceiling at ${token}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
