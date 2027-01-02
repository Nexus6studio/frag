import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  GA_CONFIG,
  GA_MEASUREMENT_ID,
  installAnalytics,
  mountProductAnalytics,
  publishAnalyticsChoice,
  track,
} from "../src/analytics.ts";
import { installAnalytics as installStub, mountProductAnalytics as mountStub, track as trackStub } from "../src/analytics-stub.ts";
import { PROD_ORIGIN, playMode } from "../src/challenge.ts";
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
  "script-src 'self' 'sha256-VPI6dZ+bIM/QkiZKm2vvptyldUto6sTnJE88cuGVooQ=' 'sha256-h11xE8y8ZwBB50c6xUIGQN6HSJBa4PIfAMx1ljXiD5w=' 'sha256-oPGjkWUjVIx50WLADT+ly4J+tF825FEGw/jns1XPA20=' 'sha256-x3IByZNsnmllTcgVijb/4xmJkTvsFTY0tolQsXVJZ00=' 'sha256-PlDf2xR8x1iPW3dmNkA84qOyszAyDdXI6wB5nMcLOYA=' 'sha256-8PA9x7NOFXBIwpH4u74qe6azXSGRJ/GPnCtCk8PJDvg=' 'sha256-pPJJJghonCMUI32Y6xveJZK/LsJRUMsvuyFN3csMdZs=' 'sha256-nsaVTIeaBCAy8A6LOb3y52iMptkfP9bd8w3qELLFeBg=' 'sha256-pMEMfYbqCsPalaDPqrzx5NK0BgHDTmuGZLdLbaE6QwU=' 'sha256-j6sIdACuzNxpprQjrLphc+Mh7in6pCA1CFZ/NVEqfyI=' 'sha256-drVoVSfMUtAtJbXWgfmNuauTgFsTXUFc+Abw3vwtgIU=' 'sha256-jekz60lx71z5J27e8Cm9Lh+EmtK5ZaJmo8xHW4WDhXk=' 'sha256-ko9yz+fB9GxWbt3I1OAK8ZuAMjf1VPai/p7ROIsyVlc=' 'sha256-Kiq8uScbi/YfbuBRMAkPl9FPUVUpsLWdi6rKaoIQlyo=' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.google-analytics.com https://www.googletagmanager.com",
  "font-src 'self'",
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com",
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

function events(layer) {
  return [...(layer ?? [])].filter((item) => item[0] === "event").map((item) => ({ name: item[1], params: item[2] }));
}

function assertSafeParams(params) {
  const blob = JSON.stringify(params);
  assert.doesNotMatch(blob, /seed|https?:|:\/\/|www\./i);
  for (const [key, value] of Object.entries(params)) {
    assert.notEqual(key, "seed");
    assert.notEqual(key, "url");
    if (typeof value === "string") {
      assert.ok(value.length <= 16, `${key}=${value}`);
      assert.doesNotMatch(value, /seed|https?:|:\/\/|www\./i);
    } else {
      assert.equal(typeof value, "number");
      assert.equal(Number.isInteger(value), true);
      assert.ok(value >= 0);
    }
  }
}

function stubZone(zone) {
  const real = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function DateTimeFormat() {
    return { resolvedOptions: () => ({ timeZone: zone }) };
  };
  return () => {
    Intl.DateTimeFormat = real;
  };
}

function grantedProd() {
  const storage = memory();
  writeAnalyticsChoice("granted", { localStorage: storage });
  const prod = page("frag.n6s.ai", storage);
  installAnalytics();
  return prod;
}

test("play mode is daily, else a seed, else free", () => {
  assert.equal(playMode("", false), "free");
  assert.equal(playMode("?level=yard", false), "free");
  assert.equal(playMode("?seed=", false), "free");
  assert.equal(playMode("?seed=nope", false), "free");
  assert.equal(playMode("?seed=1.5", false), "free");
  assert.equal(playMode("?seed=1", false), "challenge");
  assert.equal(playMode("?level=yard&seed=8&beat=14&wave=5", false), "challenge");
  assert.equal(playMode("?seed=4&beat=0&wave=1", false), "challenge");
  assert.equal(playMode("?seed=1", true), "daily");
  assert.equal(playMode("", true), "daily");
});

test("each product event fires once with its params", () => {
  const prod = grantedProd();
  try {
    const expected = [
      ["play_start", { level: "atrium", mode: "free" }],
      ["play_start", { level: "yard", mode: "daily" }],
      ["play_start", { level: "atrium", mode: "challenge" }],
      ["play_start", { level: "atrium", mode: "weekly" }],
      ["run_end", { level: "atrium", mode: "free", wave: 1, frags: 0, streak: 0 }],
      ["run_end", { level: "yard", mode: "daily", wave: 4, frags: 9, streak: 3 }],
      ["challenge_open", { level: "yard" }],
      ["share_copy", { level: "atrium", mode: "challenge" }],
      ["app_installed", {}],
      ["launch_standalone", {}],
    ];
    for (const [name, params] of expected) track(name, params);
    const fired = events(prod.win.dataLayer);
    assert.equal(fired.length, expected.length);
    for (let i = 0; i < expected.length; i += 1) {
      assert.equal(fired[i].name, expected[i][0]);
      assert.deepEqual(fired[i].params, expected[i][1]);
      assertSafeParams(fired[i].params);
    }
    assertArgumentsEntries(prod.win.dataLayer);
    const held = fired.length;
    track("challenge_open", { level: "atrium" });
    track("launch_standalone", {});
    assert.equal(events(prod.win.dataLayer).length, held);
    track("play_start", { level: "yard", mode: "free" });
    track("share_copy", { level: "yard", mode: "free" });
    assert.equal(events(prod.win.dataLayer).length, held + 2);
    assert.equal(prod.scripts.length, 1);
  } finally {
    prod.restore();
  }
});

test("track does nothing unless the prod tag is already loaded and consent allows it", () => {
  const parked = page("localhost");
  try {
    installAnalytics();
    parked.restore();
    const storage = memory();
    writeAnalyticsChoice("granted", { localStorage: storage });
    const prod = page("frag.n6s.ai", storage);
    try {
      track("play_start", { level: "atrium", mode: "free" });
      track("app_installed");
      assert.equal(prod.scripts.length, 0);
      assert.equal(prod.win.dataLayer, undefined);
      assert.equal(prod.win.gtag, undefined);
    } finally {
      prod.restore();
    }
  } finally {
    parked.restore();
  }

  for (const hostname of ["localhost", "127.0.0.1", "white-stone-012345678-staging.azurestaticapps.net"]) {
    const storage = memory();
    writeAnalyticsChoice("granted", { localStorage: storage });
    const host = page(hostname, storage);
    try {
      installAnalytics();
      track("run_end", { level: "yard", mode: "challenge", wave: 2, frags: 3, streak: 0 });
      mountProductAnalytics("?seed=8", "yard");
      assert.equal(host.scripts.length, 0, hostname);
      assert.equal(host.win.dataLayer, undefined, hostname);
      assert.equal(events(host.win.dataLayer).length, 0, hostname);
    } finally {
      host.restore();
    }
  }

  const deniedZone = stubZone("America/New_York");
  const deniedStore = memory();
  writeAnalyticsChoice("denied", { localStorage: deniedStore });
  const denied = page("frag.n6s.ai", deniedStore);
  try {
    installAnalytics();
    const beforeEvents = events(denied.win.dataLayer).length;
    track("play_start", { level: "atrium", mode: "free" });
    track("run_end", { level: "atrium", mode: "free", wave: 1, frags: 1, streak: 0 });
    track("share_copy", { level: "atrium", mode: "free" });
    track("app_installed");
    mountProductAnalytics("?seed=3&level=yard", "yard");
    assert.equal(events(denied.win.dataLayer).length, beforeEvents);
    publishAnalyticsChoice("granted");
    track("play_start", { level: "yard", mode: "challenge" });
    const afterGrant = events(denied.win.dataLayer);
    assert.deepEqual(afterGrant.at(-1), { name: "play_start", params: { level: "yard", mode: "challenge" } });
    publishAnalyticsChoice("denied");
    const held = events(denied.win.dataLayer).length;
    track("share_copy", { level: "yard", mode: "challenge" });
    assert.equal(events(denied.win.dataLayer).length, held);
  } finally {
    denied.restore();
    deniedZone();
  }

  const europe = stubZone("Europe/Berlin");
  const unset = page("frag.n6s.ai", memory());
  try {
    installAnalytics();
    const beforeEvents = events(unset.win.dataLayer).length;
    track("play_start", { level: "atrium", mode: "free" });
    mountProductAnalytics("?seed=1", "atrium");
    assert.equal(events(unset.win.dataLayer).length, beforeEvents);
    assert.equal(unset.scripts.length, 1);
  } finally {
    unset.restore();
    europe();
  }

  const europeGrant = stubZone("Europe/Berlin");
  const europeStore = memory();
  writeAnalyticsChoice("granted", { localStorage: europeStore });
  const allowed = page("frag.n6s.ai", europeStore);
  try {
    installAnalytics();
    track("share_copy", { level: "atrium", mode: "daily" });
    assert.deepEqual(events(allowed.win.dataLayer).at(-1), {
      name: "share_copy",
      params: { level: "atrium", mode: "daily" },
    });
  } finally {
    allowed.restore();
    europeGrant();
  }

  const york = stubZone("America/New_York");
  const open = page("frag.n6s.ai", memory());
  try {
    installAnalytics();
    track("play_start", { level: "yard", mode: "free" });
    assert.deepEqual(events(open.win.dataLayer).at(-1), {
      name: "play_start",
      params: { level: "yard", mode: "free" },
    });
  } finally {
    open.restore();
    york();
  }
});

test("page-load events fire once and a bad seed does not", () => {
  const storage = memory();
  writeAnalyticsChoice("granted", { localStorage: storage });
  const prod = page("frag.n6s.ai", storage);
  const listeners = [];
  prod.win.addEventListener = (type, fn) => {
    listeners.push([type, fn]);
  };
  prod.win.matchMedia = (query) => ({ matches: query === "(display-mode: standalone)" });
  try {
    installAnalytics();
    mountProductAnalytics("?level=atrium&seed=4", "yard");
    mountProductAnalytics("?seed=9", "atrium");
    const fired = events(prod.win.dataLayer);
    assert.deepEqual(
      fired.map((item) => item.name),
      ["challenge_open", "launch_standalone"],
    );
    assert.deepEqual(fired[0].params, { level: "yard" });
    assert.deepEqual(fired[1].params, {});
    const installed = listeners.filter(([type]) => type === "appinstalled");
    assert.equal(installed.length, 1);
    installed[0][1]();
    const names = events(prod.win.dataLayer).map((item) => item.name);
    assert.deepEqual(names, ["challenge_open", "launch_standalone", "app_installed"]);
    assert.deepEqual(events(prod.win.dataLayer).at(-1).params, {});
    for (const item of events(prod.win.dataLayer)) assertSafeParams(item.params);
  } finally {
    prod.restore();
  }

  for (const search of ["", "?level=yard", "?seed=", "?seed=abc", "?seed=1.2", "?SEED=1"]) {
    const host = grantedProd();
    host.win.matchMedia = () => ({ matches: false });
    host.win.addEventListener = () => {};
    try {
      mountProductAnalytics(search, "atrium");
      const names = events(host.win.dataLayer).map((item) => item.name);
      assert.deepEqual(names, [], search);
    } finally {
      host.restore();
    }
  }
});

test("no event param is a long string, a seed, or a url", () => {
  const prod = grantedProd();
  try {
    track("run_end", {
      level: "yard",
      mode: "daily",
      wave: 3,
      frags: 8,
      streak: 2,
      seed: 1654321987,
      url: "https://frag.n6s.ai/?seed=1654321987",
      note: "seventeen chars!!",
    });
    track("play_start", {
      level: "https://frag.n6s.ai/?seed=1",
      mode: "free text that is too long",
      wave: 1.5,
      frags: -4,
      streak: Number.NaN,
    });
    const fired = events(prod.win.dataLayer);
    assert.deepEqual(fired[0], {
      name: "run_end",
      params: { level: "yard", mode: "daily", wave: 3, frags: 8, streak: 2 },
    });
    assert.deepEqual(fired[1], { name: "play_start", params: {} });
    const blob = JSON.stringify(fired);
    assert.doesNotMatch(blob, /seed|https?:|:\/\/|frag\.n6s|seventeen/i);
    for (const item of fired) assertSafeParams(item.params);
  } finally {
    prod.restore();
  }
});

test("the frame loop does not call track", () => {
  const main = fs.readFileSync(path.join(root, "src/main.ts"), "utf8");
  const frameStart = main.indexOf("function frame(");
  const frameEnd = main.indexOf("requestAnimationFrame(frame)");
  assert.ok(frameStart > 0 && frameEnd > frameStart);
  assert.doesNotMatch(main.slice(frameStart, frameEnd), /\btrack\(/);
  assert.match(main, /track\("play_start"/);
  assert.match(main, /track\("run_end"/);
  assert.match(main, /track\("share_copy"/);
  assert.match(main, /mountProductAnalytics\(/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "src/hud/hud.ts"), "utf8"), /from "\.\.\/analytics/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "src/shell.ts"), "utf8"), /analytics/);
});

test("the portal stub cannot reach gtag", () => {
  const stub = fs.readFileSync(path.join(root, "src/analytics-stub.ts"), "utf8");
  assert.doesNotMatch(stub, /gtag|dataLayer|googletagmanager|G-CQ2QTB54NZ/);
  const host = page("frag.n6s.ai");
  try {
    installStub();
    mountStub("?seed=1", "yard");
    trackStub("play_start", { level: "atrium", mode: "free" });
    trackStub("run_end", { level: "yard", mode: "daily", wave: 2, frags: 4, streak: 1 });
    assert.equal(host.scripts.length, 0);
    assert.equal(host.win.gtag, undefined);
    assert.equal(host.win.dataLayer, undefined);
  } finally {
    host.restore();
  }
});

test("the game CSP allows only the GA4 hosts", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.globalHeaders["Content-Security-Policy"], CSP);
  assert.equal(config.globalHeaders["Referrer-Policy"], "strict-origin-when-cross-origin");
  const entry = fs.readFileSync(path.join(root, "src/page-analytics.ts"), "utf8");
  assert.match(entry, /from "\.\/analytics\.ts"/);
  assert.equal(entry.match(/installAnalytics\(/g)?.length, 1);
  assert.doesNotMatch(entry, /G-|googletagmanager/);
  const comingSoon = JSON.parse(
    fs.readFileSync(path.join(root, "coming-soon/staticwebapp.config.json"), "utf8"),
  );
  assert.doesNotMatch(comingSoon.globalHeaders["Content-Security-Policy"], /google/i);
});
