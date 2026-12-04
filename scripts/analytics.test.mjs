import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GA_MEASUREMENT_ID, installAnalytics } from "../src/analytics.ts";
import { PROD_ORIGIN } from "../src/challenge.ts";

const root = path.resolve(import.meta.dirname, "..");
const GTAG_SRC = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'sha256-bai+fQDjuiNVNnAmljm7i3RdQc/z+D9Tn2w83cSdRgQ=' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.google-analytics.com https://www.googletagmanager.com",
  "font-src 'self'",
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

function page(hostname) {
  const scripts = [];
  const created = [];
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
  };
  const win = {};
  globalThis.window = win;
  globalThis.document = {
    createElement(tag) {
      const node = { tag, async: false, src: "" };
      created.push(node);
      return node;
    },
    head: {
      appendChild(node) {
        scripts.push(node);
        return node;
      },
    },
  };
  globalThis.location = { hostname };
  return {
    scripts,
    created,
    win,
    restore() {
      globalThis.window = previous.window;
      globalThis.document = previous.document;
      globalThis.location = previous.location;
    },
  };
}

test("gtag loads only on frag.n6s.ai", () => {
  assert.equal(GA_MEASUREMENT_ID, "G-CQ2QTB54NZ");
  assert.equal(new URL(PROD_ORIGIN).hostname, "frag.n6s.ai");
  const source = fs.readFileSync(path.join(root, "src/analytics.ts"), "utf8");
  assert.equal(source.split(GA_MEASUREMENT_ID).length - 1, 1);

  const prod = page("frag.n6s.ai");
  try {
    installAnalytics();
    assert.equal(prod.scripts.length, 1);
    assert.equal(prod.created.length, 1);
    assert.equal(prod.scripts[0].tag, "script");
    assert.equal(prod.scripts[0].async, true);
    assert.equal(prod.scripts[0].src, GTAG_SRC);
    assert.equal(typeof prod.win.gtag, "function");
    assert.equal(prod.win.dataLayer.length, 2);
    assert.equal(prod.win.dataLayer[0][0], "js");
    assert.ok(prod.win.dataLayer[0][1] instanceof Date);
    assert.deepEqual(prod.win.dataLayer[1], ["config", GA_MEASUREMENT_ID]);
  } finally {
    prod.restore();
  }

  for (const hostname of [
    "white-stone-012345678-staging.azurestaticapps.net",
    "white-stone-012345678-42.westus2.azurestaticapps.net",
    "localhost",
    "127.0.0.1",
  ]) {
    const host = page(hostname);
    try {
      installAnalytics();
      assert.equal(host.scripts.length, 0, hostname);
      assert.equal(host.created.length, 0, hostname);
      assert.equal(host.win.dataLayer, undefined, hostname);
      assert.equal(host.win.gtag, undefined, hostname);
    } finally {
      host.restore();
    }
  }
});

test("the tag is installed once from main and not inlined in index.html", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(html, /googletagmanager|gtag\(|G-CQ2QTB54NZ/);
  const main = fs.readFileSync(path.join(root, "src/main.ts"), "utf8");
  assert.equal(main.match(/installAnalytics\(/g)?.length, 1);
});

test("the game CSP allows only the GA4 hosts", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.globalHeaders["Content-Security-Policy"], CSP);
  const comingSoon = JSON.parse(
    fs.readFileSync(path.join(root, "coming-soon/staticwebapp.config.json"), "utf8"),
  );
  assert.doesNotMatch(comingSoon.globalHeaders["Content-Security-Policy"], /google/i);
});
