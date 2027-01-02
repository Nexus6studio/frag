import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { dailyRoll, utcDateKey } from "../src/daily.ts";
import { dailyPage } from "../src/daily-page.ts";
import { arenasPage } from "../src/arenas.ts";
import { MUTATORS, mutatorForDay, mutatorName } from "../src/mutator.ts";

const root = path.resolve(import.meta.dirname, "..");

function pngInfo(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", file);
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR", file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function metaContent(html, attr, key) {
  const forward = new RegExp(`<meta\\s[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, "i");
  const reverse = new RegExp(`<meta\\s[^>]*content="([^"]*)"[^>]*${attr}="${key}"`, "i");
  const match = html.match(forward) ?? html.match(reverse);
  assert.ok(match, `${attr}="${key}"`);
  return match[1];
}

function pageScript(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, "daily script missing");
  return match[1];
}

function datesCoveringMutators() {
  const found = new Map();
  for (let i = 0; i < 60 && found.size < MUTATORS.length; i += 1) {
    const day = utcDateKey(new Date(Date.UTC(2026, 11, 1 + i)));
    const id = mutatorForDay(day);
    if (!found.has(id)) found.set(id, day);
  }
  assert.equal(found.size, MUTATORS.length, "need one date for each mutator");
  return [...found.values()];
}

async function runDailyScript(iso, clipboard) {
  const html = dailyPage();
  const script = pageScript(html);
  let copied = "";
  const button = {
    textContent: "Copy daily link",
    addEventListener(type, fn) {
      if (type === "click") this.click = fn;
    },
  };
  const play = {
    href: `${PROD_ORIGIN}/`,
    setAttribute(name, value) {
      if (name === "href") this.href = value;
    },
  };
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(iso);
      else super(...args);
    }
  }
  const context = {
    Date: FakeDate,
    document: {
      getElementById(id) {
        if (id === "daily-play") return play;
        if (id === "daily-copy") return button;
        return null;
      },
      createElement() {
        return {
          value: "",
          style: {},
          setAttribute() {},
          select() {},
        };
      },
      body: {
        appendChild() {},
        removeChild() {},
      },
      execCommand() {
        return true;
      },
    },
    navigator: clipboard,
    setTimeout() {
      return 0;
    },
  };
  vm.runInNewContext(script, context);
  assert.equal(typeof button.click, "function");
  button.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { play, button, written: clipboard.clipboard?.writeText };
}

test("daily and arenas share images are 1200 by 630, under 300 KB, and wired", () => {
  const assets = fs.readFileSync(path.join(root, "ASSETS.md"), "utf8");
  const daily = dailyPage();
  const arenas = arenasPage();
  for (const [rel, html, url] of [
    ["public/og-daily.png", daily, `${PROD_ORIGIN}/og-daily.png`],
    ["public/og-arenas.png", arenas, `${PROD_ORIGIN}/og-arenas.png`],
  ]) {
    const info = pngInfo(path.join(root, rel));
    assert.equal(info.width, 1200, rel);
    assert.equal(info.height, 630, rel);
    assert.ok(info.bytes < 300 * 1024, `${rel} is ${info.bytes} bytes`);
    assert.ok(assets.includes(`| ${rel} |`), `${rel} missing from ASSETS.md`);
    assert.equal(metaContent(html, "property", "og:image"), url);
    assert.equal(metaContent(html, "name", "twitter:image"), url);
    assert.equal(metaContent(html, "property", "og:image:width"), "1200");
    assert.equal(metaContent(html, "property", "og:image:height"), "630");
    assert.ok(metaContent(html, "property", "og:image:alt").length > 0);
  }
  assert.match(daily, /id="daily-copy"/);
  assert.match(daily, /Copy daily link/);
  assert.match(daily, /class="copy"/);
  assert.match(daily, /background: transparent/);
  assert.match(daily, /border: 1px solid #00e5ff/);
  assert.equal((daily.match(/class="play"/g) ?? []).length, 1);
  assert.match(daily, /id="weekly-play"/);
  assert.doesNotMatch(daily, /class="play" id="weekly-play"/);
});

test("daily page mutator selection matches the live daily roll", async () => {
  const days = datesCoveringMutators();
  const names = new Set();
  for (const day of days) {
    let written = "";
    const clipboard = {
      clipboard: {
        writeText: async (value) => {
          written = value;
        },
      },
    };
    const result = await runDailyScript(`${day}T15:00:00Z`, clipboard);
    const live = dailyRoll(day);
    const name = mutatorName(live.mutator);
    names.add(live.mutator);
    assert.equal(result.play.href, `${PROD_ORIGIN}/?daily=${day}`);
    assert.equal(written, `${PROD_ORIGIN}/?daily=${day}\nFRAG — Daily ${day} · ${name}`);
    assert.equal(mutatorForDay(day), live.mutator);
    assert.equal(result.button.textContent, "Copied");
  }
  assert.equal(names.size, MUTATORS.length);
});
