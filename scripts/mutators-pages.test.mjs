import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { playMode, PROD_ORIGIN } from "../src/challenge.ts";
import { dailySession } from "../src/daily.ts";
import { MUTATOR_EFFECT, dailyPage } from "../src/daily-page.ts";
import { MUTATORS } from "../src/mutator.ts";
import {
  MUTATORS_DESCRIPTION,
  MUTATORS_TITLE,
  MUTATORS_URL,
  mutatorPage,
  mutatorPageDescription,
  mutatorPageJsonLd,
  mutatorPageTitle,
  mutatorPageUrl,
  mutatorPlayUrl,
  mutatorSuggestedLevel,
  mutatorsIndexJsonLd,
  mutatorsIndexPage,
} from "../src/mutators-page.ts";
import { RECORD_KEY, awardMedal, createRecordBook } from "../src/record.ts";
import { SCORES_KEY, createScoreBook } from "../src/scores.ts";

const root = path.resolve(import.meta.dirname, "..");
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const HOW_TO_PLAY =
  "Pick it in Free Play from the title mutator picker, or it comes up in the Daily on some days.";
const prod = { hostname: "frag.n6s.ai", dev: false };
const now = new Date("2026-12-31T12:00:00Z");

function jsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, "JSON-LD missing");
  return JSON.parse(match[1]);
}

function pngInfo(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function memory(initial) {
  const values = new Map(initial ?? []);
  const writes = [];
  return {
    writes,
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      writes.push(key);
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

test("mutator pages match the live table, Daily effect text, and Play URLs", () => {
  assert.deepEqual(
    MUTATORS.map((row) => row.id),
    ["low-grav", "glass", "rushers", "overcharge", "blackout"],
  );
  const index = mutatorsIndexPage();
  assert.match(index, /<h1>FRAG mutators<\/h1>/);
  assert.match(index, new RegExp(`<title>${MUTATORS_TITLE}</title>`));
  assert.match(index, new RegExp(`rel="canonical" href="${MUTATORS_URL.replace(/[.]/g, "\\.")}"`));
  assert.equal(MUTATORS_DESCRIPTION.length < 160, true);
  assert.equal(index.includes(mutatorsIndexJsonLd()), true);
  const indexLd = jsonLd(index);
  assert.equal(indexLd["@type"], "WebPage");
  assert.equal(indexLd.isPartOf.url, `${PROD_ORIGIN}/`);
  assert.doesNotMatch(index, /<script[^>]+src=/i);
  assert.doesNotMatch(index, /fonts\.googleapis|cdn\./i);
  assert.doesNotMatch(index, /Quake/i);
  const indexVisible = index
    .replace(/<!DOCTYPE html>/i, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(indexVisible, /!/);

  const titles = new Set([MUTATORS_TITLE]);
  const descriptions = new Set([MUTATORS_DESCRIPTION]);
  const daily = dailyPage();

  for (const row of MUTATORS) {
    const html = mutatorPage(row.id);
    const title = mutatorPageTitle(row.id);
    const description = mutatorPageDescription(row.id);
    assert.equal(title, `FRAG — ${row.name} mutator`);
    assert.equal(description, MUTATOR_EFFECT[row.id]);
    assert.equal(description.length < 160, true, row.id);
    assert.equal(titles.has(title), false, title);
    assert.equal(descriptions.has(description), false, description);
    titles.add(title);
    descriptions.add(description);
    assert.match(html, new RegExp(`<h1>${row.name}</h1>`));
    assert.match(html, new RegExp(`<title>${title}</title>`));
    assert.match(html, new RegExp(`rel="canonical" href="${mutatorPageUrl(row.id).replace(/[.]/g, "\\.")}"`));
    assert.match(html, new RegExp(MUTATOR_EFFECT[row.id].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(daily, new RegExp(MUTATOR_EFFECT[row.id].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(daily, new RegExp(`href="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/${row.id}/">${row.name}</a>`));
    assert.match(html, new RegExp(HOW_TO_PLAY.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(html, /The Atrium and the Coolant Yard are both playable/);
    const suggested = mutatorSuggestedLevel(row.id);
    if (row.id === "rushers" || row.id === "overcharge") {
      assert.equal(suggested, "yard");
      assert.match(html, /Suggested level: the Coolant Yard/);
    } else {
      assert.equal(suggested, "atrium");
      assert.match(html, /Suggested level: the Atrium/);
    }
    assert.equal(html.split(CONTENT_WARNING).length - 1, 1);
    const warningAt = html.indexOf(CONTENT_WARNING);
    const playAt = html.indexOf(`href="${mutatorPlayUrl(row.id)}"`);
    assert.ok(warningAt >= 0 && playAt > warningAt, `${row.id} warning must precede Play`);
    assert.equal(mutatorPlayUrl(row.id), `${PROD_ORIGIN}/?level=${suggested}&mutator=${row.id}`);
    assert.equal((html.match(/class="play"/g) ?? []).length, 1);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/mutators\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/daily\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/arenas\/"/);
    for (const other of MUTATORS) {
      if (other.id === row.id) continue;
      assert.match(html, new RegExp(`href="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/${other.id}/"`));
    }
    const ld = jsonLd(html);
    assert.equal(ld["@type"], "WebPage");
    assert.equal(ld.url, mutatorPageUrl(row.id));
    assert.equal(ld.isPartOf.url, `${PROD_ORIGIN}/`);
    assert.equal(html.includes(mutatorPageJsonLd(row.id)), true);
    const visible = html
      .replace(/<!DOCTYPE html>/i, "")
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<style[\s\S]*?<\/style>/g, "");
    assert.doesNotMatch(visible, /!/);
    assert.doesNotMatch(html, /Quake/i);
    assert.doesNotMatch(html, /Server Spire/);
    assert.doesNotMatch(html, /<script[^>]+src=/i);
    assert.doesNotMatch(html, /border-radius:\s*[1-9]/);
    assert.doesNotMatch(html, /h1[^\{]*\{[^}]*border-bottom/);
    if (row.id === "glass") {
      assert.match(html, /1\.5x/);
      assert.match(html, /2x/);
    }
    if (row.id === "blackout") {
      assert.equal(html.includes(CONTENT_WARNING), true);
      assert.doesNotMatch(html, /flashing lights besides|extra flashing/i);
    }
  }

  const glass = MUTATORS.find((row) => row.id === "glass");
  assert.equal(glass.playerDamage, 1.5);
  assert.equal(glass.enemyDamage, 2);
  assert.equal(MUTATOR_EFFECT.glass, "The player takes 1.5x damage. Enemies take 2x damage.");
});

test("prod Play links start Free Play with the suggested level and mutator, and leave Standard bests", () => {
  const priorScores = JSON.stringify({ wave: 4, frags: 20, time: 30 });
  const priorRecord = JSON.stringify({
    medals: { atrium: "silver", yard: null },
    wave: 4,
    days: ["2026-12-16"],
  });
  for (const row of MUTATORS) {
    const href = mutatorPlayUrl(row.id);
    assert.equal(href.startsWith("https://frag.n6s.ai/?level="), true, href);
    const search = new URL(href).search;
    assert.equal(search.includes("seed="), false, href);
    const session = dailySession(search, now, 1, prod);
    assert.equal(session.mutator, row.id, href);
    assert.equal(session.run.level, mutatorSuggestedLevel(row.id), href);
    assert.equal(session.record, false, href);
    assert.equal(session.persist, false, href);
    assert.equal(playMode(search, session.record), "free", href);
    const storage = memory([
      [SCORES_KEY, priorScores],
      [RECORD_KEY, priorRecord],
    ]);
    const scores = createScoreBook({ localStorage: storage });
    const record = createRecordBook({ localStorage: storage });
    const run = { wave: 9, frags: 60, time: 40 };
    if (session.persist) scores.record(run);
    awardMedal(record, {
      persist: session.persist,
      level: session.run.level,
      run,
      day: "2026-12-31",
    });
    assert.equal(storage.getItem(SCORES_KEY), priorScores, href);
    assert.equal(storage.getItem(RECORD_KEY), priorRecord, href);
    assert.deepEqual(storage.writes, [], href);
  }
});

test("mutator OG cards are 1200 by 630, under 300 KB, and listed in ASSETS.md", () => {
  const assets = fs.readFileSync(path.join(root, "ASSETS.md"), "utf8");
  const pages = [
    ["public/og/mutators.png", mutatorsIndexPage(), `${PROD_ORIGIN}/og/mutators.png`],
    ...MUTATORS.map((row) => [
      `public/og/mutator-${row.id}.png`,
      mutatorPage(row.id),
      `${PROD_ORIGIN}/og/mutator-${row.id}.png`,
    ]),
  ];
  for (const [rel, html, url] of pages) {
    const info = pngInfo(path.join(root, rel));
    assert.equal(info.width, 1200, rel);
    assert.equal(info.height, 630, rel);
    assert.ok(info.bytes < 300 * 1024, `${rel} is ${info.bytes} bytes`);
    assert.ok(assets.includes(`| ${rel} |`), `${rel} missing from ASSETS.md`);
    assert.match(html, new RegExp(`property="og:image" content="${url.replace(/[.]/g, "\\.")}"`));
    assert.match(html, new RegExp(`name="twitter:image" content="${url.replace(/[.]/g, "\\.")}"`));
    assert.match(html, /property="og:image:width" content="1200"/);
    assert.match(html, /property="og:image:height" content="630"/);
    assert.match(html, /property="og:image:alt" content="[^"]+"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
  }
});

test("mutator JSON-LD hashes are allowed by CSP and slashless paths 301", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.trailingSlash, "auto");
  const hashes = [mutatorsIndexJsonLd(), ...MUTATORS.map((row) => mutatorPageJsonLd(row.id))];
  for (const raw of hashes) {
    const hash = crypto.createHash("sha256").update(raw, "utf8").digest("base64");
    assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`), hash);
  }
  const pairs = [
    ["/mutators", "/mutators/"],
    ...MUTATORS.map((row) => [`/mutators/${row.id}`, `/mutators/${row.id}/`]),
  ];
  for (const [from, to] of pairs) {
    const found = config.routes.find((entry) => entry.route === from);
    assert.ok(found, from);
    assert.equal(found.redirect, to);
    assert.equal(found.statusCode, 301);
  }
});
