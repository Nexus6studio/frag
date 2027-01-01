import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PROD_ORIGIN } from "../src/challenge.ts";
import {
  CHANGELOG_ENTRIES,
  CHANGELOG_TITLE,
  CHANGELOG_URL,
  FEED_URL,
  changelogFeed,
  changelogJsonLd,
  changelogPage,
} from "../src/changelog.ts";
import { llmsTxt, pressPage, sitemapXml } from "../src/crawl.ts";
import { dailyPage } from "../src/daily-page.ts";
import { arenasPage } from "../src/arenas.ts";
import { guidePage } from "../src/guide.ts";

const root = path.resolve(import.meta.dirname, "..");
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const DATES = ["2027-01-01", "2026-12-25", "2026-12-24", "2026-12-21", "2026-12-17", "2026-12-14", "2026-12-07"];

function jsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, "JSON-LD missing");
  return JSON.parse(match[1]);
}

function firstPlayIndex(html) {
  const hrefs = [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)];
  const play = hrefs.find((match) => {
    const href = match[1];
    return href === `${PROD_ORIGIN}/` || href.startsWith(`${PROD_ORIGIN}/?`);
  });
  assert.ok(play, "play link missing");
  return play.index ?? html.indexOf(play[0]);
}

function parseXml(xml) {
  assert.match(xml, /^<\?xml/);
  assert.doesNotMatch(xml, /<html[\s>]/i);
  const doc = xml.replace(/<\?xml[^?]*\?>/, "").trim();
  const tagRe = /<(\/?)([A-Za-z0-9:-]+)([^>]*)>/g;
  const stack = [];
  let lastIndex = 0;
  for (const match of doc.matchAll(tagRe)) {
    lastIndex = match.index + match[0].length;
    const name = match[2];
    const selfClosing = /\/\s*$/.test(match[3]);
    if (selfClosing) continue;
    if (match[1] === "/") {
      const open = stack.pop();
      if (open !== name) throw new Error(`mismatched ${open} and ${name}`);
    } else {
      stack.push(name);
    }
  }
  if (stack.length > 0) throw new Error(`unclosed ${stack.join(",")}`);
  if (doc.slice(lastIndex).trim()) throw new Error("trailing markup");
}

test("changelog page, Atom feed, sitemap, and llms.txt stay in sync", () => {
  assert.equal(CHANGELOG_URL, `${PROD_ORIGIN}/changelog/`);
  assert.equal(FEED_URL, `${PROD_ORIGIN}/feed.xml`);
  assert.deepEqual(
    CHANGELOG_ENTRIES.map((entry) => entry.date),
    DATES,
  );

  const html = changelogPage();
  assert.match(html, new RegExp(`<title>${CHANGELOG_TITLE}</title>`));
  assert.match(html, new RegExp(`rel="canonical" href="${CHANGELOG_URL.replace(/[.]/g, "\\.")}"`));
  assert.match(
    html,
    /<link rel="alternate" type="application\/atom\+xml" title="FRAG changelog" href="https:\/\/frag\.n6s\.ai\/feed\.xml" \/>/,
  );
  assert.equal(html.split(CONTENT_WARNING).length - 1, 1);
  assert.ok(html.indexOf(CONTENT_WARNING) < firstPlayIndex(html), "warning must precede the play link");
  assert.match(html, /Nexus6Studio/);
  assert.match(html, /keyboard and mouse, or a controller/);
  assert.match(html, /FRAG needs a keyboard and mouse, or a controller\. Touch alone can't play\./);
  assert.match(html, /Controller support: play with a standard controller, with look sensitivity and invert Y in Settings\./);
  const visible = html
    .replace(/<!DOCTYPE html>/i, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(visible, /!/);
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}]/u);
  assert.doesNotMatch(html, /Quake/i);
  assert.doesNotMatch(html, /Server Spire/);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /fonts\.googleapis|cdn\./i);
  assert.match(html, /#0a0b10/i);
  assert.match(html, /#14151c/i);
  assert.match(html, /#f4f6fb/i);
  assert.match(html, /#d5d8e2/i);
  assert.match(html, /#f5a623/i);
  assert.equal((html.match(/class="play"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /border-radius:\s*[1-9]/);
  assert.doesNotMatch(html, /h1[^\{]*\{[^}]*border-bottom/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);

  assert.match(html, /Free-Play Mutator Picker/);
  assert.match(html, /&amp;mutator=/);
  assert.match(html, /PNG Save card/);
  assert.match(html, /ARC-4 Scattergun/);
  assert.match(html, /1 \/ 2 \/ Q \/ Scroll/);
  assert.match(html, /next medal gap/);
  assert.match(html, /Play Daily/);
  assert.match(html, /1200x630 OG cards/);
  assert.match(html, /Copy daily link/);
  assert.match(html, /1200x630 PNG/);
  assert.match(html, /\/arenas\//);
  assert.match(html, /\/daily\//);
  assert.match(html, /immutable long-cache/);
  assert.match(html, /Daily Mutators/);
  assert.match(html, /Bronze, Silver, and Gold/);
  assert.match(html, /Service Record/);
  assert.match(html, /\/guide\//);
  assert.match(html, /FAQ/);
  assert.match(html, /offline/);
  assert.match(html, /frag\.n6s\.ai/);
  assert.match(html, /The Atrium/);
  assert.match(html, /the Coolant Yard/);
  assert.match(html, /Daily Challenge/);
  assert.match(html, /Challenge Links/);

  const datesInPage = [...html.matchAll(/id="(\d{4}-\d{2}-\d{2})"/g)].map((match) => match[1]);
  assert.deepEqual(datesInPage, DATES);
  for (let i = 1; i < DATES.length; i += 1) {
    assert.ok(html.indexOf(`id="${DATES[i - 1]}"`) < html.indexOf(`id="${DATES[i]}"`));
  }

  const card = jsonLd(html);
  const types = JSON.stringify(card);
  assert.match(types, /WebPage/);
  assert.match(types, /ItemList/);
  assert.equal(JSON.stringify(card).includes(`${PROD_ORIGIN}/`), true);
  assert.equal(html.includes(changelogJsonLd()), true);
  const items = card["@graph"].find((node) => node["@type"] === "ItemList").itemListElement;
  assert.equal(items.length, 7);
  for (const [index, date] of DATES.entries()) {
    assert.equal(items[index].url, `${CHANGELOG_URL}#${date}`);
  }

  const feed = changelogFeed();
  parseXml(feed);
  assert.match(feed, /<feed xmlns="http:\/\/www.w3.org\/2005\/Atom">/);
  assert.match(feed, /<title>FRAG changelog<\/title>/);
  assert.match(feed, new RegExp(`<id>${CHANGELOG_URL.replace(/[.]/g, "\\.")}<\\/id>`));
  assert.match(feed, /<updated>2027-01-01T00:00:00Z<\/updated>/);
  const feedDates = [...feed.matchAll(/changelog\/#(\d{4}-\d{2}-\d{2})/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(feedDates)], DATES);
  for (const date of DATES) {
    assert.match(feed, new RegExp(`https://frag\\.n6s\\.ai/changelog/#${date}`));
    assert.match(feed, new RegExp(`<updated>${date}T00:00:00Z</updated>`));
    assert.match(html, new RegExp(`id="${date}"`));
  }
  assert.equal((feed.match(/<entry>/g) ?? []).length, 7);
  assert.match(feed, /Controller support: play with a standard controller, with look sensitivity and invert Y in Settings\./);
  assert.doesNotMatch(feed, /Server Spire/);
  assert.doesNotMatch(feed, /!/);

  const locs = [...sitemapXml().matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.equal(locs.length, 12);
  assert.deepEqual(locs, [
    `${PROD_ORIGIN}/`,
    `${PROD_ORIGIN}/press/`,
    `${PROD_ORIGIN}/guide/`,
    `${PROD_ORIGIN}/arenas/`,
    `${PROD_ORIGIN}/mutators/`,
    `${PROD_ORIGIN}/mutators/low-grav/`,
    `${PROD_ORIGIN}/mutators/glass/`,
    `${PROD_ORIGIN}/mutators/rushers/`,
    `${PROD_ORIGIN}/mutators/overcharge/`,
    `${PROD_ORIGIN}/mutators/blackout/`,
    `${PROD_ORIGIN}/daily/`,
    CHANGELOG_URL,
  ]);

  const llms = llmsTxt();
  assert.match(llms, new RegExp(`Changelog: ${CHANGELOG_URL.replace(/[.]/g, "\\.")}`));
  assert.match(llms, new RegExp(`Feed: ${FEED_URL.replace(/[.]/g, "\\.")}`));
  assert.match(llms, /&mutator=<id>/);
  assert.doesNotMatch(llms, /Server Spire/);
  assert.doesNotMatch(llms, /!/);

  for (const page of [guidePage(), pressPage(), arenasPage(), dailyPage(), html]) {
    assert.match(page, /href="https:\/\/frag\.n6s\.ai\/changelog\/"/);
  }
  for (const page of [guidePage(), pressPage(), arenasPage(), dailyPage()]) {
    assert.match(page, />Changelog</);
  }

  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.navigationFallback, undefined);
  const assets = config.routes.find((entry) => entry.route === "/assets/*");
  assert.match(assets.headers["Cache-Control"], /\bimmutable\b/);
  const feedRoute = config.routes.find((entry) => entry.route === "/feed.xml");
  assert.ok(feedRoute, "/feed.xml route");
  assert.match(feedRoute.headers["Content-Type"], /atom\+xml|xml/);
  const hash = crypto.createHash("sha256").update(changelogJsonLd(), "utf8").digest("base64");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`));
  assert.doesNotMatch(config.globalHeaders["Content-Security-Policy"], /unsafe-inline.*script-src|script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(config.globalHeaders["Content-Security-Policy"], /unsafe-eval/);
});
