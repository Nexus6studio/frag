// Grep the 12 sitemap pages plus llms.txt in a built dist/ (or a served origin)
// for the FRAG-063B controller copy. Fails if any page still says FRAG needs
// only a keyboard and mouse, or if any page suggests phone or tablet play.
//
// Usage:
//   node scripts/grep-public-copy.mjs
//   node scripts/grep-public-copy.mjs dist
//   node scripts/grep-public-copy.mjs https://<preview-or-staging>

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const TOUCH_TITLE = "Keyboard and mouse, or a controller";
const TOUCH_COPY = "FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.";
const OLD_TOUCH_COPY = "FRAG needs a keyboard and mouse. Touch alone can't play.";
const OLD_TOUCH_TITLE = "Keyboard and mouse";
const CONTROLLER_LINE =
  "Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses. Standard layout, such as Xbox or PlayStation controllers.";
const GUIDE_DESCRIPTION =
  "Play FRAG, a free cyberpunk browser FPS with two levels, two weapons, and daily mutators. Nothing to install, no account. Keyboard and mouse, or a controller.";
const ARENAS_DESCRIPTION =
  "FRAG levels, enemies, and medal thresholds. The Atrium and the Coolant Yard. Keyboard and mouse, or a controller.";
const DAILY_DESCRIPTION =
  "FRAG daily challenge. One UTC-seeded run per day. Daily mutators, medals, and a local streak. Keyboard and mouse, or a controller.";
const FAQ_PHONE = "No. FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.";
const FAQ_PAD_Q = "Can I use a controller?";
const FAQ_PAD_A =
  "Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before.";
const CHANGELOG_LINE =
  "Controller support: play with a standard controller, with look sensitivity and invert Y in Settings.";

const PAGES = [
  { url: "/", file: "index.html" },
  { url: "/press/", file: "press/index.html" },
  { url: "/guide/", file: "guide/index.html" },
  { url: "/arenas/", file: "arenas/index.html" },
  { url: "/mutators/", file: "mutators/index.html" },
  { url: "/mutators/low-grav/", file: "mutators/low-grav/index.html" },
  { url: "/mutators/glass/", file: "mutators/glass/index.html" },
  { url: "/mutators/rushers/", file: "mutators/rushers/index.html" },
  { url: "/mutators/overcharge/", file: "mutators/overcharge/index.html" },
  { url: "/mutators/blackout/", file: "mutators/blackout/index.html" },
  { url: "/daily/", file: "daily/index.html" },
  { url: "/changelog/", file: "changelog/index.html" },
];

const PHONE_PLAY = [
  /play(?:s|ing)? on (?:a |your )?(?:phone|tablet)/i,
  /(?:phone|tablet) play/i,
  /works on (?:a |your )?(?:phone|tablet)/i,
  /(?:phone|tablet)s? (?:are|is) supported/i,
  /touch controls/i,
  /play with touch/i,
];

const target = process.argv[2] ?? "dist";
const remote = target.startsWith("http://") || target.startsWith("https://");
const errors = [];

function fail(message) {
  errors.push(message);
}

function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
}

function parseJsonLd(label, html) {
  const blocks = jsonLdBlocks(html);
  if (blocks.length === 0) {
    fail(`${label}: JSON-LD missing`);
    return [];
  }
  const parsed = [];
  for (const raw of blocks) {
    try {
      parsed.push(JSON.parse(raw));
    } catch (error) {
      fail(`${label}: JSON-LD is not valid JSON (${error instanceof Error ? error.message : error})`);
    }
  }
  return parsed;
}

function mentionsOnlyKeyboard(text) {
  if (text.includes(OLD_TOUCH_COPY)) return true;
  if (text.includes("Nothing to install, no account, keyboard and mouse.")) return true;
  if (/(^|[^,]) Keyboard and mouse\./.test(text) && !text.includes("Keyboard and mouse, or a controller.")) {
    return /Keyboard and mouse\./.test(text);
  }
  if (text.includes(">Keyboard and mouse<") || text.includes(`>${OLD_TOUCH_TITLE}</`)) return true;
  return false;
}

function suggestsPhoneOrTablet(text) {
  const stripped = text.replaceAll("Does it work on a phone or tablet?", "");
  return PHONE_PLAY.some((pattern) => pattern.test(stripped));
}

async function load(rel, urlPath) {
  if (remote) {
    const origin = target.replace(/\/$/, "");
    const response = await fetch(`${origin}${urlPath}`);
    const body = await response.text();
    if (response.status !== 200) fail(`${urlPath}: status ${response.status}`);
    return body;
  }
  const file = path.join(target, rel);
  if (!fs.existsSync(file)) {
    fail(`${file} is missing`);
    return "";
  }
  return fs.readFileSync(file, "utf8");
}

const bodies = new Map();
for (const page of PAGES) {
  bodies.set(page.url, await load(page.file, page.url));
}
const llms = await load("llms.txt", "/llms.txt");
const feed = remote || fs.existsSync(path.join(target, "feed.xml")) ? await load("feed.xml", "/feed.xml") : "";

for (const page of PAGES) {
  const html = bodies.get(page.url) ?? "";
  if (!html) continue;
  if (html.includes(OLD_TOUCH_COPY)) fail(`${page.url}: still says FRAG needs only a keyboard and mouse`);
  if (mentionsOnlyKeyboard(html)) fail(`${page.url}: still says FRAG needs only a keyboard and mouse`);
  if (suggestsPhoneOrTablet(html)) fail(`${page.url}: suggests phone or tablet play`);
  if (page.url !== "/") parseJsonLd(page.url, html);
  else parseJsonLd(page.url, html);
}

if (llms.includes(OLD_TOUCH_COPY) || mentionsOnlyKeyboard(llms)) {
  fail("llms.txt: still says FRAG needs only a keyboard and mouse");
}
if (suggestsPhoneOrTablet(llms)) fail("llms.txt: suggests phone or tablet play");
if (!llms.includes(CONTROLLER_LINE)) fail("llms.txt: missing the controller controls line");

const home = bodies.get("/") ?? "";
if (!home.includes(`id="touch-warning-title">${TOUCH_TITLE}<`)) fail("/: touch warning title drifted");
if (!home.includes(`id="touch-warning-copy"`) || !home.includes(TOUCH_COPY)) fail("/: touch warning copy drifted");
if (!home.includes("Touch alone can't play.")) fail("/: touch warning no longer says touch alone can't play");

for (const url of ["/arenas/", "/daily/", "/changelog/", "/mutators/low-grav/", "/mutators/glass/", "/mutators/rushers/", "/mutators/overcharge/", "/mutators/blackout/"]) {
  const html = bodies.get(url) ?? "";
  if (!html.includes(TOUCH_COPY)) fail(`${url}: missing the touch warning sentence`);
  if (!html.includes("Touch alone can't play.")) fail(`${url}: touch warning no longer says touch alone can't play`);
}

const guide = bodies.get("/guide/") ?? "";
if ((guide.split(GUIDE_DESCRIPTION).length - 1) < 4) {
  fail("/guide/: description tags drifted");
}
if (!guide.includes(FAQ_PHONE)) fail("/guide/: phone or tablet FAQ drifted");
if (!guide.includes(`<h3>${FAQ_PAD_Q}</h3><p>${FAQ_PAD_A}</p>`)) fail("/guide/: controller FAQ missing");
if (!guide.includes(CONTROLLER_LINE)) fail("/guide/: missing the controller controls line");
if (!guide.includes('id="controls"')) fail("/guide/: #controls missing");

const arenas = bodies.get("/arenas/") ?? "";
if (!arenas.includes(ARENAS_DESCRIPTION)) fail("/arenas/: meta description drifted");
if (arenas && !JSON.stringify(parseJsonLd("/arenas/", arenas)).includes(ARENAS_DESCRIPTION)) {
  fail("/arenas/: JSON-LD description drifted");
}

const daily = bodies.get("/daily/") ?? "";
if (!daily.includes(DAILY_DESCRIPTION)) fail("/daily/: meta description drifted");
if (daily && !JSON.stringify(parseJsonLd("/daily/", daily)).includes(DAILY_DESCRIPTION)) {
  fail("/daily/: JSON-LD description drifted");
}

const press = bodies.get("/press/") ?? "";
if (!press.includes(CONTROLLER_LINE)) fail("/press/: missing the controller controls line");

const changelog = bodies.get("/changelog/") ?? "";
if (!changelog.includes(CHANGELOG_LINE)) fail("/changelog/: missing the 2027-01-01 controller entry");
if (feed && !feed.includes(CHANGELOG_LINE)) fail("/feed.xml: missing the 2027-01-01 controller entry");
if (feed && !feed.includes("2027-01-01")) fail("/feed.xml: missing 2027-01-01");

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`public copy grep passed for ${remote ? target : path.resolve(target)} (${PAGES.length} sitemap URLs + llms.txt)`);
