import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pressPage } from "../src/crawl.ts";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { lockRetryVisible, PORTAL_HOME_HREF, PORTAL_HOME_TEXT, PORTAL_RETRY_TEXT, portalBuild } from "../src/portal.ts";
import { packDir, unpackZip } from "./pack-portal.mjs";

const root = path.resolve(import.meta.dirname, "..");
const GA_ID = "G-CQ2QTB54NZ";
// itch.io's upload limit for one file.
const ITCH_FILE_LIMIT = 1024 * 1024 * 1024;

test("portal chrome stays off unless the build asked for it", () => {
  assert.equal(portalBuild(), false);
  assert.equal(PORTAL_HOME_HREF, "https://frag.n6s.ai/");
  assert.equal(PORTAL_HOME_HREF, `${PROD_ORIGIN}/`);
  assert.equal(PORTAL_HOME_TEXT, "Play full at frag.n6s.ai");
  assert.equal(PORTAL_RETRY_TEXT, "Click to play");
  const hidden = { portal: false, phase: "playing", locked: false, refused: true, dead: false };
  assert.equal(lockRetryVisible(hidden), false);
  assert.equal(lockRetryVisible({ ...hidden, portal: true }), true);
  assert.equal(lockRetryVisible({ ...hidden, portal: true, locked: true }), false);
  assert.equal(lockRetryVisible({ ...hidden, portal: true, refused: false }), false);
  assert.equal(lockRetryVisible({ ...hidden, portal: true, dead: true }), false);
  assert.equal(lockRetryVisible({ ...hidden, portal: true, phase: "title" }), false);
  assert.equal(lockRetryVisible({ ...hidden, portal: true, phase: "paused" }), false);

  const page = pressPage(true);
  assert.match(page, /src="\.\/atrium\.webp"/);
  assert.match(page, /src="\.\.\/og\/atrium\.png"/);
  assert.doesNotMatch(page, /src="\/press\//);
  assert.doesNotMatch(page, /src="\/og\//);
  assert.match(page, /This copy does not load analytics/);
  assert.equal(pressPage().includes('src="/press/atrium.webp"'), true);
});

test("the portal build uses relative assets and omits the GA4 tag", { timeout: 180_000 }, () => {
  const build = spawnSync("npm", ["run", "build:portal"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, VITE_FRAG_PORTAL: "1" },
  });
  assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);

  const dist = path.join(root, "dist-portal");
  assert.equal(fs.existsSync(path.join(dist, "index.html")), true);
  assert.equal(fs.existsSync(path.join(dist, "staticwebapp.config.json")), false, "portal zip kept the SWA rewrite");

  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  assert.match(html, /(?:src|href)="\.\/assets\//);
  assert.equal(rootAttrs(html).length, 0, rootAttrs(html).join(", "));
  assert.match(html, /data-frag-portal/);
  assert.match(html, /\.setting-check\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.match(html, /max-height:\s*540px/);
  assert.match(html, /#title-settings-panel:not\(\[hidden\]\)/);
  assert.match(html, /overflow-y:\s*auto/);
  const analyticsLabels = [
    ...html.matchAll(/<label class="setting-check"([^>]*)>\s*<input data-setting="analytics"/g),
  ];
  assert.equal(analyticsLabels.length, 2);
  for (const label of analyticsLabels) assert.match(label[1], /\bhidden\b/);

  const source = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.equal(
    [...source.matchAll(/<label class="setting-check">\s*<input data-setting="analytics"/g)].length,
    2,
  );
  assert.match(source, /id="title-guide" href="\/guide\/"/);
  assert.doesNotMatch(source, /data-frag-portal/);
  assert.doesNotMatch(source, /\.setting-check\[hidden\]/);

  const files = walk(dist);
  const hits = [];
  let bundled = "";
  for (const file of files) {
    const ext = path.extname(file);
    if (!TEXT.has(ext)) continue;
    const text = fs.readFileSync(file, "utf8");
    if (ext === ".js") bundled += text;
    const rel = path.relative(dist, file);
    for (const ref of rootAssetRefs(text)) hits.push(`${rel}: ${ref}`);
  }
  assert.deepEqual(hits, []);
  assert.doesNotMatch(bundled, new RegExp(GA_ID));
  assert.doesNotMatch(bundled, /googletagmanager/);
  assert.doesNotMatch(bundled, /gtag\s*\(/);
  assertNoGtagReach(bundled, "portal bundle");
  assert.doesNotMatch(html, new RegExp(GA_ID));
  assert.doesNotMatch(html, /googletagmanager/);
  assert.doesNotMatch(html, /gtag\s*\(/);
  assert.match(bundled, /https:\/\/frag\.n6s\.ai\//);
  assert.match(html, /id="title-guide" href="https:\/\/frag\.n6s\.ai\/guide\/" target="_blank" rel="noopener"/);
  assert.match(html, /href="https:\/\/frag\.n6s\.ai\/arenas\/" target="_blank" rel="noopener">Arenas<\/a>/);
  assert.match(html, /href="https:\/\/frag\.n6s\.ai\/mutators\/" target="_blank" rel="noopener">Mutators<\/a>/);
  assert.match(html, /href="https:\/\/frag\.n6s\.ai\/daily\/" target="_blank" rel="noopener">Daily<\/a>/);
  assert.match(html, /href="https:\/\/frag\.n6s\.ai\/changelog\/" target="_blank" rel="noopener">Changelog<\/a>/);
  assert.match(html, /href="https:\/\/frag\.n6s\.ai\/press\/" target="_blank" rel="noopener">Press<\/a>/);
  assert.doesNotMatch(html, /href="\/arenas\/"/);
  assert.doesNotMatch(html, /href="\/mutators\/"/);
  assert.doesNotMatch(html, /href="\/daily\/"/);
  assert.doesNotMatch(html, /href="\/changelog\/"/);
  assert.doesNotMatch(html, /href="\/press\/"/);
  assert.match(html, /href="\.\/favicon-48\.png"/);
  assert.equal(fs.existsSync(path.join(dist, "404.html")), false);
  assert.doesNotMatch(html, /href="\/guide\/"/);
  const guide = fs.readFileSync(path.join(dist, "guide/index.html"), "utf8");
  assert.match(guide, /src="\.\.\/press\/atrium\.webp"/);
  assert.doesNotMatch(guide, /src="\/press\//);
  assert.doesNotMatch(guide, /src="\/og\//);
  const arenas = fs.readFileSync(path.join(dist, "arenas/index.html"), "utf8");
  assert.match(arenas, /src="\.\.\/press\/atrium\.webp"/);
  assert.doesNotMatch(arenas, /src="\/press\//);
  assert.equal(fs.existsSync(path.join(dist, "daily/index.html")), true);
  assert.equal(fs.existsSync(path.join(dist, "mutators/index.html")), true);
  assert.equal(fs.existsSync(path.join(dist, "mutators/glass/index.html")), true);
  assert.match(guide, /This packaged copy does not install/);
  assert.match(bundled, /Play full at frag\.n6s\.ai/);
  assert.match(bundled, /Click to play/);

  const zip = path.join(os.tmpdir(), `frag-portal-test-${process.pid}.zip`);
  const bytes = packDir(dist, zip);
  assert.ok(bytes > 0 && bytes < ITCH_FILE_LIMIT, `portal zip is ${bytes} bytes`);
  console.log(`portal zip bytes ${bytes}`);
  const unzipped = path.join(os.tmpdir(), `frag-portal-test-${process.pid}`);
  unpackZip(zip, unzipped);
  assert.equal(fs.existsSync(path.join(unzipped, "index.html")), true);
  assert.equal(fs.existsSync(path.join(unzipped, "dist-portal", "index.html")), false);
  for (const file of walk(unzipped)) {
    const ext = path.extname(file);
    if (ext !== ".js" && ext !== ".html") continue;
    assertNoGtagReach(fs.readFileSync(file, "utf8"), path.relative(unzipped, file));
  }
  fs.rmSync(zip, { force: true });
  fs.rmSync(unzipped, { recursive: true, force: true });
});

const TEXT = new Set([".html", ".js", ".css", ".svg", ".webmanifest"]);

function walk(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else found.push(full);
  }
  return found;
}

function rootAttrs(html) {
  return [...html.matchAll(/(?:src|href)\s*=\s*(["'])(\/(?!\/)[^"']*)\1/gi)].map((match) => match[2]);
}

const PRODUCT_EVENTS = ["play_start", "run_end", "challenge_open", "share_copy", "app_installed", "launch_standalone"];

function assertNoGtagReach(text, label) {
  assert.doesNotMatch(text, /gtag|dataLayer|googletagmanager|google-analytics/, label);
  assert.doesNotMatch(text, new RegExp(GA_ID), label);
  for (const name of PRODUCT_EVENTS) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(name, from);
      if (at < 0) break;
      const slice = text.slice(Math.max(0, at - 160), at + name.length + 160);
      assert.doesNotMatch(slice, /gtag|dataLayer|googletagmanager/, `${label} ${name}`);
      from = at + name.length;
    }
  }
}

function rootAssetRefs(text) {
  const refs = new Set(rootAttrs(text));
  for (const match of text.matchAll(/url\(\s*(["']?)(\/(?!\/)[^"')]+)\1\s*\)/gi)) refs.add(match[2]);
  for (const match of text.matchAll(/(["'])(\/(?:assets|src|og|press|favicon)[^"']*)\1/g)) refs.add(match[2]);
  return [...refs];
}
