import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ATRIUM_SPAWN, createAtriumHull } from "../src/atrium.ts";
import {
  BEAT_MAX,
  PROD_ORIGIN,
  SEED_MAX,
  SHARE_DESCRIPTION,
  WAVE_MAX,
  activeChallenge,
  challengeLine,
  challengeUrl,
  challengeVerdict,
  parseChallenge,
  randomSeed,
  resolveRun,
  shareText,
} from "../src/challenge.ts";
import { createFight } from "../src/fight.ts";
import { createHitboxWorld } from "../src/hitbox.ts";
import { SIM_DT } from "../src/move.ts";
import { createPlayerState } from "../src/player/state.ts";
import { scoreLine } from "../src/scores.ts";
import { mulberry32, rollWavePlan } from "../src/seed.ts";
import { waveSpawnCounts } from "../src/waves.ts";
import { yardWavePlan } from "../src/yard-waves.ts";
import {
  YARD_BOUNDS,
  YARD_PARAPET_TOP,
  YARD_PROPS,
  YARD_SPAWN,
  YARD_SPAWNS,
  YARD_WISP_SEEDS,
  createYardHull,
} from "../src/yard.ts";
import { YARD_OPENING_GRACE } from "../src/yard-waves.ts";

const root = path.resolve(import.meta.dirname, "..");
const atriumHull = createAtriumHull();
const yardHull = createYardHull();

function boot(level, seed, legacy) {
  const yard = level === "yard";
  const table = yard ? yardWavePlan : (wave) => waveSpawnCounts(wave);
  return createFight({
    hull: yard ? yardHull : atriumHull,
    player: createPlayerState({ hp: 50000 }),
    hitboxes: createHitboxWorld(),
    origin: yard ? YARD_SPAWN : ATRIUM_SPAWN,
    ...(legacy
      ? { compose: table }
      : {
          seed,
          compose: (wave) => rollWavePlan(table(wave), seed, wave),
        }),
    ...(yard
      ? {
          bounds: YARD_BOUNDS,
          spawns: YARD_SPAWNS,
          blocked: () => false,
          forbidCenter: false,
          canisterPlacements: [],
          parapetY: YARD_PARAPET_TOP,
          openingGrace: YARD_OPENING_GRACE,
          wispSeeds: YARD_WISP_SEEDS,
          wispCovers: YARD_PROPS.map((prop) => ({ x: prop.x, z: prop.z })),
        }
      : {}),
  });
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function pos(point) {
  return [round(point.x), round(point.y), round(point.z)];
}

function mark(fight) {
  const snap = fight.snapshot();
  return {
    wave: snap.wave,
    plan: { drones: snap.count, enforcers: snap.enforcerAlive, rushers: snap.rusherAlive },
    drones: snap.drones.filter((drone) => drone.alive).map(pos),
    enforcers: snap.enforcerUnits.filter((unit) => unit.alive).map(pos),
    rushers: fight.rushers.units.filter((unit) => unit.alive).map((unit) => pos(unit.position)),
  };
}

function course(fight, feet) {
  const marks = [];
  for (let i = 0; i < 4; i += 1) {
    assert.equal(fight.wisps.phase, "fighting", `wave step ${i} was ${fight.wisps.phase}`);
    marks.push(mark(fight));
    fight.killAll();
    let stepped = 0;
    while (fight.wisps.phase !== "fighting" && stepped < 4) {
      fight.update(SIM_DT, feet);
      stepped += SIM_DT;
    }
  }
  return marks;
}

test("mulberry32 replays one stream and a different seed diverges", () => {
  const a = mulberry32(4);
  const b = mulberry32(4);
  const c = mulberry32(5);
  const first = [a(), a(), a()];
  assert.deepEqual(first, [b(), b(), b()]);
  assert.notDeepEqual(first, [c(), c(), c()]);
});

test("challenge params clamp, and bad input never becomes markup", () => {
  assert.equal(parseChallenge("").level, "atrium");
  assert.equal(parseChallenge("").seed, null);
  assert.equal(parseChallenge("?level=yard&seed=12").seed, 12);
  assert.equal(parseChallenge("?level=<script>alert(1)</script>").level, "atrium");
  assert.equal(parseChallenge("?seed=-1").seed, 0);
  assert.equal(parseChallenge("?seed=abc").seed, null);
  assert.equal(parseChallenge("?seed=1.5").seed, null);
  assert.equal(parseChallenge("?seed=1e2").seed, null);
  assert.equal(parseChallenge(`?seed=${"9".repeat(30)}`).seed, SEED_MAX);
  assert.equal(parseChallenge("?beat=abc").beat, null);
  assert.equal(parseChallenge("?beat=-4").beat, 0);
  assert.equal(parseChallenge(`?beat=${"9".repeat(24)}`).beat, BEAT_MAX);
  assert.equal(parseChallenge("?wave=-4").wave, 1);
  assert.equal(parseChallenge("?wave=0").wave, 1);
  assert.equal(parseChallenge(`?wave=${"9".repeat(24)}`).wave, WAVE_MAX);
  assert.equal(parseChallenge("%%%").level, "atrium");
  assert.doesNotThrow(() => parseChallenge("?level=<script>&seed=-1&beat=abc&wave=999999999999"));

  const clamped = parseChallenge("?level=nope&seed=-1&beat=999999999999&wave=-4");
  const line = challengeLine(clamped.level, clamped.beat, clamped.wave);
  assert.equal(line, "Beat 9999 frags · wave 1 · Atrium");
  assert.equal(line.includes("<"), false);
  assert.equal(line.includes("script"), false);
  assert.equal(line.includes("999999999999"), false);

  const yard = parseChallenge("?level=yard&seed=8&beat=14&wave=5");
  assert.equal(challengeLine(yard.level, yard.beat, yard.wave), "Beat 14 frags · wave 5 · Coolant Yard");
  assert.equal(randomSeed(() => 0), 0);
  assert.equal(randomSeed(() => 1), SEED_MAX);
  assert.equal(resolveRun("?seed=abc", 9).seed, 9);
  assert.equal(resolveRun("?seed=-3", 9).seed, 0);
  assert.equal(resolveRun("", 4).seed, 4);
});

test("a copied score is the prod challenge link plus the score line", () => {
  const run = { wave: 5, frags: 14, time: 83 };
  const text = shareText("yard", 8, run);
  const [url, line] = text.split("\n");
  assert.equal(url, `${PROD_ORIGIN}/?level=yard&seed=8&beat=14&wave=5`);
  assert.equal(line, scoreLine(run));
  assert.equal(challengeUrl("atrium", -5, 3, 2), `${PROD_ORIGIN}/?level=atrium&seed=0&beat=3&wave=2`);
  assert.equal(challengeVerdict({ frags: 14, wave: 5 }, { beat: 14, wave: 5 }), "Challenge beaten");
  assert.equal(challengeVerdict({ frags: 13, wave: 5 }, { beat: 14, wave: 5 }), "Challenge missed");
  assert.equal(challengeVerdict({ frags: 20, wave: 4 }, { beat: 14, wave: 5 }), "Challenge missed");
  assert.equal(challengeVerdict({ frags: 0, wave: 1 }, null), null);
});

test("an incoming beat of 0 is not a challenge", () => {
  const parsed = parseChallenge("?level=yard&seed=4&beat=0&wave=1");
  assert.equal(parsed.level, "yard");
  assert.equal(parsed.seed, 4);
  assert.equal(parsed.beat, 0);
  assert.equal(parsed.wave, 1);
  assert.equal(activeChallenge(parsed), null);
  assert.equal(resolveRun("?seed=4&beat=0&wave=1", 9).seed, 4);
  assert.equal(challengeVerdict({ frags: 0, wave: 1 }, { beat: 0, wave: 1 }), null);
  assert.equal(challengeVerdict({ frags: 4, wave: 2 }, { beat: 0, wave: 1 }), null);
  assert.equal(challengeVerdict({ frags: 0, wave: 1 }, null), null);
  assert.equal(challengeVerdict({ frags: 1, wave: 1 }, { beat: 1, wave: 1 }), "Challenge beaten");
  assert.equal(challengeVerdict({ frags: 0, wave: 1 }, activeChallenge(parsed)), null);
});

test("a 0-frag copy is the plain level link and a frag keeps the challenge url", () => {
  const quiet = shareText("yard", 8, { wave: 3, frags: 0, time: 40 });
  assert.equal(quiet, `${PROD_ORIGIN}/?level=yard\nTry FRAG — Coolant Yard`);
  assert.equal(quiet.includes("seed="), false);
  assert.equal(quiet.includes("beat="), false);
  assert.equal(quiet.includes("wave="), false);
  assert.equal(shareText("atrium", 3, { wave: 2, frags: 0, time: 1 }), `${PROD_ORIGIN}/?level=atrium\nTry FRAG — Atrium`);
  const scored = shareText("yard", 8, { wave: 5, frags: 1, time: 83 });
  const [url, line] = scored.split("\n");
  assert.equal(url, `${PROD_ORIGIN}/?level=yard&seed=8&beat=1&wave=5`);
  assert.equal(line, scoreLine({ wave: 5, frags: 1, time: 83 }));
});

test("the same seed and level replay wave composition and spawn order", () => {
  for (const level of ["atrium", "yard"]) {
    const feet = level === "yard" ? YARD_SPAWN : ATRIUM_SPAWN;
    const table = level === "yard" ? yardWavePlan : (wave) => waveSpawnCounts(wave);
    const legacy = course(boot(level, 0, true), feet);
    const zero = course(boot(level, 0, false), feet);
    assert.deepEqual(zero, legacy, `${level} seed 0 moved the original roster`);
    for (let wave = 1; wave <= 4; wave += 1) {
      assert.deepEqual(zero[wave - 1].plan, table(wave), `${level} seed 0 wave ${wave}`);
    }

    const runs = [0, 1, 2].map(() => course(boot(level, 4, false), feet));
    assert.deepEqual(runs[1], runs[0]);
    assert.deepEqual(runs[2], runs[0]);
    const other = course(boot(level, 5, false), feet);
    assert.notDeepEqual(other, runs[0], `${level} seeds 4 and 5 matched`);
    assert.deepEqual(runs[0][0].plan, table(1));
    assert.deepEqual(other[0].plan, table(1));

    const fight = boot(level, 6, false);
    const first = mark(fight);
    fight.wisps.restart(feet);
    assert.deepEqual(mark(fight), first);
  }
});

function pngInfo(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

test("index.html titles the game and repeats the share description", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /<title>FRAG — free cyberpunk browser FPS<\/title>/);
  assert.equal(metaContent(html, "name", "description"), SHARE_DESCRIPTION);
  assert.equal(metaContent(html, "name", "description"), metaContent(html, "property", "og:description"));
});

test("share images are 1200 by 630 and under 300 KB, with provenance rows", () => {
  const assets = fs.readFileSync(path.join(root, "ASSETS.md"), "utf8");
  for (const name of ["atrium", "yard"]) {
    const rel = `public/og/${name}.png`;
    const info = pngInfo(path.join(root, rel));
    assert.equal(info.width, 1200, rel);
    assert.equal(info.height, 630, rel);
    assert.ok(info.bytes < 300 * 1024, `${rel} is ${info.bytes} bytes`);
    assert.ok(assets.includes(`| ${rel} |`), `${rel} missing from ASSETS.md`);
  }
});

function readHtml(dir) {
  return fs.readFileSync(path.join(dir, "index.html"), "utf8");
}

function jsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, "JSON-LD missing");
  return { raw: match[1], data: JSON.parse(match[1]) };
}

function metaContent(html, attr, key) {
  const forward = new RegExp(`<meta\\s[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, "i");
  const reverse = new RegExp(`<meta\\s[^>]*content="([^"]*)"[^>]*${attr}="${key}"`, "i");
  const match = html.match(forward) ?? html.match(reverse);
  assert.ok(match, `${attr}="${key}"`);
  return match[1];
}

function assertShareCard(html, label) {
  assert.match(html, /<title>FRAG — free cyberpunk browser FPS<\/title>/, `${label} title`);
  const description = metaContent(html, "name", "description");
  const og = metaContent(html, "property", "og:description");
  assert.equal(description, og, `${label} description`);
  assert.equal(description, SHARE_DESCRIPTION, `${label} description`);
  assert.match(html, new RegExp(SHARE_DESCRIPTION.replace(/[.]/g, "\\.")), `${label} description`);
  assert.match(html, /id="title-about"/);
  assert.equal(metaContent(html, "property", "og:title"), "FRAG — free cyberpunk browser FPS");
  assert.equal(metaContent(html, "property", "og:type"), "website");
  assert.equal(metaContent(html, "property", "og:site_name"), "FRAG by Nexus6Studio");
  assert.equal(metaContent(html, "property", "og:image:alt"), "FRAG: the Atrium arena");
  assert.equal(metaContent(html, "name", "twitter:title"), "FRAG — free cyberpunk browser FPS");
  assert.equal(metaContent(html, "name", "twitter:image:alt"), "FRAG: the Atrium arena");
  assert.match(html, /<link rel="icon" href="\/favicon-48\.png" sizes="48x48" type="image\/png"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:url" content="https:\/\/frag\.n6s\.ai\//);
  assert.match(html, /property="og:image" content="https:\/\/frag\.n6s\.ai\/og\/atrium\.png"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /name="twitter:image" content="https:\/\/frag\.n6s\.ai\/og\/atrium\.png"/);
  assert.match(html, /rel="canonical" href="https:\/\/frag\.n6s\.ai\//);
  assert.doesNotMatch(html, /aggregateRating|reviewCount|ratingValue/i);
  const card = jsonLd(html);
  assert.equal(card.data["@type"], "VideoGame");
  assert.equal(card.data.name, "FRAG");
  assert.equal(card.data.description, SHARE_DESCRIPTION);
  assert.equal(card.data.url, `${PROD_ORIGIN}/`);
  assert.equal(card.data.genre, "First-person shooter");
  assert.equal(card.data.gamePlatform, "Web browser");
  assert.equal(card.data.applicationCategory, "Game");
  assert.equal(String(card.data.offers.price), "0");
  assert.equal(card.data.author.name, "Nexus6Studio");
  assert.equal(card.data.image, `${PROD_ORIGIN}/og/atrium.png`);
  return card;
}

function viteBuild(outDir, noindex) {
  const env = { ...process.env };
  if (noindex) env.VITE_FRAG_NOINDEX = "1";
  else delete env.VITE_FRAG_NOINDEX;
  const vite = path.join(root, "node_modules/vite/bin/vite.js");
  return spawnSync(process.execPath, [vite, "build", "--outDir", outDir, "--emptyOutDir"], {
    cwd: root,
    encoding: "utf8",
    env,
  });
}

test("the built page carries the prod share card, and only staging is noindex", { timeout: 180_000 }, () => {
  const prodDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-prod-"));
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-staging-"));
  const prodBuild = viteBuild(prodDir, false);
  assert.equal(prodBuild.status, 0, `${prodBuild.stdout}\n${prodBuild.stderr}`);
  const stageBuild = viteBuild(stageDir, true);
  assert.equal(stageBuild.status, 0, `${stageBuild.stdout}\n${stageBuild.stderr}`);

  const prod = readHtml(prodDir);
  assert.doesNotMatch(prod, /name="robots"/);
  const prodCard = assertShareCard(prod, "prod");
  const hash = crypto.createHash("sha256").update(prodCard.raw, "utf8").digest("base64");
  for (const file of [
    path.join(root, "public/staticwebapp.config.json"),
    path.join(prodDir, "staticwebapp.config.json"),
    path.join(stageDir, "staticwebapp.config.json"),
  ]) {
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`), file);
  }

  const staged = readHtml(stageDir);
  assert.match(staged, /<meta name="robots" content="noindex"\s*\/?>/);
  assertShareCard(staged, "staging");
  assert.doesNotMatch(readHtml(prodDir), /name="robots"/);
});
