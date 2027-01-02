import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { llmsTxt, pressPage, sitemapXml } from "../src/crawl.ts";
import { dailySession, utcDateKey } from "../src/daily.ts";
import { GUIDE_URL, guidePage } from "../src/guide.ts";
import { MEDAL_TABLE } from "../src/medals.ts";
import { MUTATORS } from "../src/mutator.ts";
import {
  ARENAS_TITLE,
  ARENAS_URL,
  arenasJsonLd,
  arenasPage,
} from "../src/arenas.ts";
import {
  DAILY_PAGE_TITLE,
  DAILY_PAGE_URL,
  dailyPage,
  dailyPageJsonLd,
} from "../src/daily-page.ts";

const root = path.resolve(import.meta.dirname, "..");
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const GLASS = MUTATORS.find((row) => row.id === "glass");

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

test("arenas and daily pages match live mutators, medals, crawl files, and warnings", () => {
  assert.ok(GLASS);
  assert.equal(GLASS.name, "Glass Cannon");
  assert.equal(GLASS.playerDamage, 1.5);
  assert.equal(GLASS.enemyDamage, 2);
  assert.deepEqual(MEDAL_TABLE.atrium, { bronze: 15, silver: 35, gold: 60 });
  assert.deepEqual(MEDAL_TABLE.yard, { bronze: 12, silver: 30, gold: 50 });

  const arenas = arenasPage();
  const daily = dailyPage();
  assert.match(arenas, new RegExp(`<title>${ARENAS_TITLE}</title>`));
  assert.match(daily, new RegExp(`<title>${DAILY_PAGE_TITLE}</title>`));
  assert.equal(ARENAS_TITLE === "FRAG — arenas and enemies" || ARENAS_TITLE === "FRAG — levels and enemies", true);
  assert.equal(DAILY_PAGE_TITLE, "FRAG — daily challenge and mutators");
  assert.match(arenas, new RegExp(`rel="canonical" href="${ARENAS_URL.replace(/[.]/g, "\\.")}"`));
  assert.match(daily, new RegExp(`rel="canonical" href="${DAILY_PAGE_URL.replace(/[.]/g, "\\.")}"`));
  assert.equal(ARENAS_URL, `${PROD_ORIGIN}/arenas/`);
  assert.equal(DAILY_PAGE_URL, `${PROD_ORIGIN}/daily/`);

  for (const html of [arenas, daily]) {
    const warnings = html === daily ? 2 : 1;
    assert.equal(html.split(CONTENT_WARNING).length - 1, warnings);
    assert.ok(html.indexOf(CONTENT_WARNING) < firstPlayIndex(html), "warning must precede the play link");
    if (html === daily) {
      const weeklyPlay = html.indexOf('id="weekly-play"');
      const weeklyWarning = html.lastIndexOf(CONTENT_WARNING);
      assert.ok(weeklyWarning >= 0 && weeklyPlay > weeklyWarning, "weekly warning must precede the weekly play link");
      assert.match(html, /Copy weekly link/);
      assert.match(html, /Weekly Gauntlet/);
    }
    assert.match(html, /keyboard and mouse, or a controller/);
    assert.match(html, /FRAG needs a keyboard and mouse, or a controller\. Touch alone can't play\./);
    assert.doesNotMatch(html, /FRAG needs a keyboard and mouse\. Touch alone can't play\./);
    assert.match(html, /Nexus6Studio/);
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
    assert.match(html, /#f4f6fb/i);
    assert.match(html, /#d5d8e2/i);
    assert.match(html, /#f5a623/i);
    assert.equal((html.match(/class="play"/g) ?? []).length, 1);
    if (html === daily) {
      assert.match(html, /id="weekly-play"/);
      assert.doesNotMatch(html, /class="play" id="weekly-play"/);
    }
    assert.doesNotMatch(html, /border-radius:\s*[1-9]/);
    assert.doesNotMatch(html, /h1[^\{]*\{[^}]*border-bottom/);
  }

  assert.match(arenas, /the Atrium/);
  assert.match(arenas, /the Coolant Yard/);
  assert.match(arenas, /An enclosed arena with a central well, a concourse, catwalks, ramps, and stairs/);
  assert.match(arenas, /An open rooftop with coolant trenches, tanks, a raised control booth, and one jump pad/);
  assert.match(arenas, /WISP-4 drone/);
  assert.match(arenas, /UNIT-7 Hound/);
  assert.match(arenas, /Cyber-Ganger Rusher/);
  assert.match(arenas, /flechette carbine/);
  assert.match(arenas, /charged pierce burst/);
  assert.match(arenas, /ARC-4 Scattergun/);
  assert.match(arenas, /1 \/ 2 \/ Q \/ Scroll/);
  assert.match(arenas, /href="https:\/\/frag\.n6s\.ai\/\?level=atrium"/);
  assert.match(arenas, /href="https:\/\/frag\.n6s\.ai\/\?level=yard"/);
  assert.match(arenas, /src="\/press\/atrium\.webp"/);
  assert.match(arenas, /src="\/press\/yard\.webp"/);
  assert.match(arenas, />15</);
  assert.match(arenas, />35</);
  assert.match(arenas, />60</);
  assert.match(arenas, />12</);
  assert.match(arenas, />30</);
  assert.match(arenas, />50</);
  for (const [level, row] of Object.entries(MEDAL_TABLE)) {
    assert.match(arenas, new RegExp(`${row.bronze}`));
    assert.match(arenas, new RegExp(`${row.silver}`));
    assert.match(arenas, new RegExp(`${row.gold}`));
    void level;
  }

  const arenasLd = jsonLd(arenas);
  assert.equal(JSON.stringify(arenasLd).includes(PROD_ORIGIN + "/"), true);
  const arenasTypes = JSON.stringify(arenasLd);
  assert.match(arenasTypes, /WebPage/);
  assert.match(arenasTypes, /ItemList/);
  assert.equal(arenas.includes(arenasJsonLd()), true);

  assert.match(daily, /UTC/);
  assert.match(daily, /no ads, no accounts/i);
  assert.match(daily, /this device/);
  assert.match(daily, /Service Record/);
  assert.match(daily, /Bronze/);
  assert.match(daily, /Silver/);
  assert.match(daily, /Gold/);
  for (const row of MUTATORS) {
    assert.match(daily, new RegExp(row.name));
  }
  assert.match(daily, /1\.5/);
  assert.match(daily, /2x|2×|takes 2/);
  assert.match(daily, /id="daily-play"/);
  const today = utcDateKey(new Date("2026-12-21T15:00:00Z"));
  const live = dailySession(`?daily=${today}`, new Date("2026-12-21T15:00:00Z"), 9);
  assert.equal(live.record, true);
  assert.equal(live.day, today);
  assert.equal(dailySession("?daily=1", new Date("2026-12-21T15:00:00Z"), 9).record, false);

  const dailyLd = jsonLd(daily);
  const dailyTypes = JSON.stringify(dailyLd);
  assert.match(dailyTypes, /WebPage/);
  assert.ok(/FAQPage|HowTo/.test(dailyTypes));
  assert.equal(JSON.stringify(dailyLd).includes(PROD_ORIGIN + "/"), true);
  assert.equal(daily.includes(dailyPageJsonLd()), true);

  const locs = [...sitemapXml().matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locs, [
    `${PROD_ORIGIN}/`,
    `${PROD_ORIGIN}/press/`,
    GUIDE_URL,
    ARENAS_URL,
    `${PROD_ORIGIN}/mutators/`,
    `${PROD_ORIGIN}/mutators/low-grav/`,
    `${PROD_ORIGIN}/mutators/glass/`,
    `${PROD_ORIGIN}/mutators/rushers/`,
    `${PROD_ORIGIN}/mutators/overcharge/`,
    `${PROD_ORIGIN}/mutators/blackout/`,
    DAILY_PAGE_URL,
    `${PROD_ORIGIN}/changelog/`,
  ]);

  const llms = llmsTxt();
  assert.match(llms, /FRAG/);
  assert.match(llms, /Nexus6Studio/);
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/arenas/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/daily/`));
  assert.match(llms, new RegExp(CONTENT_WARNING.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  for (const row of MUTATORS) assert.match(llms, new RegExp(row.name));
  assert.match(llms, /1\.5/);
  assert.match(llms, /Bronze/);
  assert.match(llms, /Silver/);
  assert.match(llms, /Gold/);
  assert.doesNotMatch(llms, /Server Spire/);
  assert.doesNotMatch(llms, /!/);

  for (const html of [guidePage(), pressPage(), arenas, daily]) {
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/guide\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/press\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/arenas\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/daily\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/mutators\/"/);
    assert.match(html, /href="https:\/\/frag\.n6s\.ai\/changelog\/"/);
  }

  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.navigationFallback, undefined);
  const assets = config.routes.find((entry) => entry.route === "/assets/*");
  assert.match(assets.headers["Cache-Control"], /\bimmutable\b/);
  const arenasHash = crypto.createHash("sha256").update(arenasJsonLd(), "utf8").digest("base64");
  const dailyHash = crypto.createHash("sha256").update(dailyPageJsonLd(), "utf8").digest("base64");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${arenasHash}'`));
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${dailyHash}'`));
  const dailyScripts = [...daily.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(dailyScripts.length, 2, "daily page must keep the Daily and Weekly inline scripts");
  for (const script of dailyScripts) {
    const scriptHash = crypto.createHash("sha256").update(script[1], "utf8").digest("base64");
    assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${scriptHash}'`));
  }

  const portalArenas = arenasPage(true);
  const portalDaily = dailyPage(true);
  assert.match(portalArenas, /src="\.\.\/press\/atrium\.webp"/);
  assert.doesNotMatch(portalArenas, /src="\/press\//);
  assert.doesNotMatch(portalDaily, /src="\/press\//);
});
