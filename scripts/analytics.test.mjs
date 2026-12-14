import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GA_CONFIG, GA_MEASUREMENT_ID, installAnalytics, publishAnalyticsChoice } from "../src/analytics.ts";
import { PROD_ORIGIN } from "../src/challenge.ts";
import {
  CONSENT_KEY,
  CONSENT_WAIT_MS,
  analyticsToggleChecked,
  baselineConsentDefault,
  consentStripVisible,
  readAnalyticsChoice,
  regionalConsentDefault,
  writeAnalyticsChoice,
} from "../src/consent.ts";

/** EEA member states, then GB and CH. The legal gate, not the time-zone prompt. */
const CONSENT_REGIONS = [
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  "IS",
  "LI",
  "NO",
  "GB",
  "CH",
];

const root = path.resolve(import.meta.dirname, "..");
const GTAG_SRC = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'sha256-bai+fQDjuiNVNnAmljm7i3RdQc/z+D9Tn2w83cSdRgQ=' 'sha256-AvfJuvfyzwWWY2pd+pQ5bzT5r3ywMfxaOECBGT7cdKM=' 'sha256-1zgUoQCQNvNuzX8GZK2Aze8Amh2uCVVkbvT7x7E2urg=' https://www.googletagmanager.com",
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

function memory(initial) {
  const values = new Map(initial ?? []);
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    keys() {
      return [...values.keys()];
    },
  };
}

function page(hostname, storage = null) {
  const scripts = [];
  const created = [];
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
  };
  const win = {};
  if (storage) win.localStorage = storage;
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
    assert.equal(prod.win.dataLayer.length, 4);
    assert.equal(prod.win.dataLayer[0][0], "consent");
    assert.equal(prod.win.dataLayer[0][1], "default");
    assert.equal(prod.win.dataLayer[1][0], "consent");
    assert.equal(prod.win.dataLayer[1][1], "default");
    assert.ok(prod.win.dataLayer[0][2].region.includes("DE"));
    assert.equal(prod.win.dataLayer[0][2].analytics_storage, "denied");
    assert.equal(prod.win.dataLayer[1][2].analytics_storage, "granted");
    assert.equal(prod.win.dataLayer[1][2].region, undefined);
    const configAt = prod.win.dataLayer.findIndex((item) => item[0] === "config");
    assert.ok(configAt > 1, "consent default was not queued before config");
    assert.equal(prod.win.dataLayer[configAt - 1][0], "js");
    assert.ok(prod.win.dataLayer[configAt - 1][1] instanceof Date);
    assert.deepEqual([...prod.win.dataLayer[configAt]], ["config", GA_MEASUREMENT_ID, GA_CONFIG]);
    assertArgumentsEntries(prod.win.dataLayer);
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

function assertArgumentsEntries(layer) {
  for (const entry of layer) {
    assert.equal(Object.prototype.toString.call(entry), "[object Arguments]");
  }
}

function adKeys(command) {
  return Object.keys(command)
    .filter((key) => key.startsWith("ad_"))
    .sort();
}

test("the regional default lists the EEA, the UK, and Switzerland and denies every ad signal", () => {
  const regional = regionalConsentDefault();
  const baseline = baselineConsentDefault();
  assert.deepEqual([...regional.region].sort(), [...CONSENT_REGIONS].sort());
  assert.equal(new Set(regional.region).size, CONSENT_REGIONS.length);
  assert.equal(regional.analytics_storage, "denied");
  assert.equal(regional.wait_for_update, CONSENT_WAIT_MS);
  assert.equal(CONSENT_WAIT_MS, 500);
  assert.deepEqual(adKeys(regional), ["ad_personalization", "ad_storage", "ad_user_data"]);
  for (const key of adKeys(regional)) assert.equal(regional[key], "denied", key);
  assert.equal(baseline.analytics_storage, "granted");
  assert.equal(baseline.region, undefined);
  assert.equal(baseline.wait_for_update, undefined);
  assert.deepEqual(adKeys(baseline), ["ad_personalization", "ad_storage", "ad_user_data"]);
  for (const key of adKeys(baseline)) assert.equal(baseline[key], "denied", key);
});

test("a stored choice and a settings change update analytics_storage", () => {
  const storage = memory();
  writeAnalyticsChoice("granted", { localStorage: storage });
  const prod = page("frag.n6s.ai", storage);
  try {
    installAnalytics();
    const layer = prod.win.dataLayer;
    const updateAt = layer.findIndex((item) => item[0] === "consent" && item[1] === "update");
    const configAt = layer.findIndex((item) => item[0] === "config");
    assert.ok(updateAt >= 0 && updateAt < configAt, "stored choice was not queued before config");
    assert.deepEqual(layer[updateAt][2], { analytics_storage: "granted" });

    publishAnalyticsChoice("denied");
    const updates = layer.filter((item) => item[0] === "consent" && item[1] === "update");
    assert.deepEqual(updates.at(-1)[2], { analytics_storage: "denied" });
    assert.deepEqual(JSON.parse(storage.getItem(CONSENT_KEY)), { analytics: "denied" });
    assertArgumentsEntries(layer);
  } finally {
    prod.restore();
  }

  const staging = memory();
  const host = page("localhost", staging);
  try {
    installAnalytics();
    publishAnalyticsChoice("granted");
    assert.equal(host.win.dataLayer, undefined);
    assert.equal(host.win.gtag, undefined);
    assert.deepEqual(JSON.parse(staging.getItem(CONSENT_KEY)), { analytics: "granted" });
  } finally {
    host.restore();
  }
});

test("corrupt consent storage resets cleanly", () => {
  const storage = memory();
  for (const raw of ["not-json", "{", "null", "42", "[]", "true", "{}", '{"analytics":"yes"}', '"granted"']) {
    storage.setItem(CONSENT_KEY, raw);
    assert.equal(readAnalyticsChoice({ localStorage: storage }), null, raw);
    assert.deepEqual(storage.keys(), [], raw);
  }

  storage.setItem(CONSENT_KEY, JSON.stringify({ analytics: "denied", extra: true }));
  assert.equal(readAnalyticsChoice({ localStorage: storage }), "denied");
  assert.deepEqual(storage.keys(), [CONSENT_KEY]);

  assert.equal(readAnalyticsChoice({ localStorage: memory() }), null);
  assert.equal(consentStripVisible(null, "Europe/Berlin"), true);
  assert.equal(consentStripVisible(null, "America/New_York"), false);
  assert.equal(consentStripVisible("granted", "Europe/Berlin"), false);
  assert.equal(consentStripVisible(null, "UTC"), false);
  assert.equal(analyticsToggleChecked(null, "Europe/Berlin"), false);
  assert.equal(analyticsToggleChecked(null, "America/New_York"), true);
  assert.equal(analyticsToggleChecked("denied", "America/New_York"), false);
  assert.equal(analyticsToggleChecked("granted", "Europe/Paris"), true);
});

test("the game CSP allows only the GA4 hosts", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.globalHeaders["Content-Security-Policy"], CSP);
  const comingSoon = JSON.parse(
    fs.readFileSync(path.join(root, "coming-soon/staticwebapp.config.json"), "utf8"),
  );
  assert.doesNotMatch(comingSoon.globalHeaders["Content-Security-Policy"], /google/i);
});
