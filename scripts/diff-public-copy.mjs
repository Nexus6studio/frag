// Public copy check for FRAG-063B. If origin/main still has the keyboard-and-mouse
// strings, this script applies the approved replacements to that baseline. If
// main already has the controller copy, the replacements are no-ops. Either way
// it fails when the working tree (and dist/, when present) differs in any other way.
// FRAG-064 lets index.html UI markup change for title, chip, recap, and hint
// polish. Public slices of index.html and dist/index.html still match main
// byte for byte: title, meta, canonical, JSON-LD, #title-warning, #title-about,
// and the touch warning block.
// Weekly lines are stripped from the working tree only while the base still
// lacks them. After the Weekly merge, origin/main already has those lines, so
// the check compares the tree as-is and stays idempotent on main.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { indexPublicDiff } from "./index-public-copy.mjs";

const root = path.resolve(import.meta.dirname, "..");
const base = process.env.FRAG_COPY_BASE ?? "origin/main";

const TOUCH_TITLE_OLD = "Keyboard and mouse";
const TOUCH_TITLE_NEW = "Keyboard and mouse, or a controller";
const TOUCH_COPY_OLD = "FRAG needs a keyboard and mouse. Touch alone can't play.";
const TOUCH_COPY_NEW = "FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.";
const GUIDE_DESC_OLD =
  "Play FRAG, a free cyberpunk browser FPS with two levels, two weapons, and daily mutators. Nothing to install, no account, keyboard and mouse.";
const GUIDE_DESC_NEW =
  "Play FRAG, a free cyberpunk browser FPS with two levels, two weapons, and daily mutators. Nothing to install, no account. Keyboard and mouse, or a controller.";
const ARENAS_DESC_OLD =
  "FRAG levels, enemies, and medal thresholds. The Atrium and the Coolant Yard. Keyboard and mouse.";
const ARENAS_DESC_NEW =
  "FRAG levels, enemies, and medal thresholds. The Atrium and the Coolant Yard. Keyboard and mouse, or a controller.";
const DAILY_DESC_OLD =
  "FRAG daily challenge. One UTC-seeded run per day. Daily mutators, medals, and a local streak. Keyboard and mouse.";
const DAILY_DESC_NEW =
  "FRAG daily challenge. One UTC-seeded run per day. Daily mutators, medals, and a local streak. Keyboard and mouse, or a controller.";
const FAQ_OLD = "No. FRAG needs a keyboard and mouse. Touch alone can't play.";
const FAQ_NEW = "No. FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.";
const FAQ_PAD =
  '["Can I use a controller?", "Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before."]';
const FAQ_PAD_HTML =
  "<h3>Can I use a controller?</h3><p>Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before.</p>";
const CONTROLLER_LINE =
  "Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses. Standard layout, such as Xbox or PlayStation controllers.";
const PRESS_CONTROLS_OLD =
  "WASD moves. The mouse looks. Space jumps. Left mouse fires, right mouse charges a burst, and R reloads. Esc pauses. M mutes.";
const PRESS_CONTROLS_NEW = `${PRESS_CONTROLS_OLD} ${CONTROLLER_LINE}`;
const LLMS_CONTROLS =
  "Controls: WASD to move, mouse to look, Space to jump, left mouse to fire, right mouse for a charged burst, 1 / 2 / Q / Scroll to swap weapons, R to reload, Esc to pause, M to mute.";
const CHANGELOG_SUMMARY =
  "Controller support: play with a standard controller, with look sensitivity and invert Y in Settings.";
const README_OLD = "There is no gamepad or touch input.";
const README_NEW = `${CONTROLLER_LINE}\n\nThere is no touch input.`;

const SOURCE_FILES = [
  "README.md",
  "src/guide.ts",
  "src/crawl.ts",
  "src/arenas.ts",
  "src/daily-page.ts",
  "src/changelog.ts",
  "src/mutators-page.ts",
  "src/touch-warning.ts",
  "vite.config.ts",
];

const DIST_FILES = [
  "index.html",
  "llms.txt",
  "feed.xml",
  "guide/index.html",
  "press/index.html",
  "arenas/index.html",
  "daily/index.html",
  "changelog/index.html",
  "mutators/index.html",
  "mutators/low-grav/index.html",
  "mutators/glass/index.html",
  "mutators/rushers/index.html",
  "mutators/overcharge/index.html",
  "mutators/blackout/index.html",
];

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function ensureBase() {
  try {
    git(["rev-parse", "--verify", base]);
  } catch {
    git(["fetch", "--no-tags", "origin", "main"]);
  }
}

function show(file) {
  return git(["show", `${base}:${file}`]);
}

function stableAssets(text) {
  // Game bundles change hash when play code changes. Public copy does not.
  return text.replace(/\/assets\/[A-Za-z0-9_-]+\.(js|css)/g, "/assets/asset.$1");
}

function replaceAll(text, from, to) {
  return text.split(from).join(to);
}

function insertAfter(text, marker, addition) {
  const at = text.indexOf(marker);
  if (at < 0) return text;
  return `${text.slice(0, at + marker.length)}${addition}${text.slice(at + marker.length)}`;
}

function applyGuideFaqJson(text) {
  const needle = `"text":"${FAQ_NEW}"}`;
  const addition = `}},{"@type":"Question","name":"Can I use a controller?","acceptedAnswer":{"@type":"Answer","text":"Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before."}`;
  if (!text.includes(needle) || text.includes("Can I use a controller?")) return text;
  return text.replace(needle, `${needle.slice(0, -1)}${addition}`);
}

function applyChangelogSource(text) {
  if (text.includes('date: "2027-01-01"')) return text;
  return text.replace(
    'export const CHANGELOG_ENTRIES: ReadonlyArray<ChangelogEntry> = [\n  {\n    date: "2026-12-25",',
    `export const CHANGELOG_ENTRIES: ReadonlyArray<ChangelogEntry> = [\n  {\n    date: "2027-01-01",\n    title: "Controller support",\n    summary:\n      "${CHANGELOG_SUMMARY}",\n  },\n  {\n    date: "2026-12-25",`,
  );
}

function applyChangelogHtml(text) {
  if (text.includes('id="2027-01-01"')) return text;
  return text.replace(
    `<p>${TOUCH_COPY_NEW}</p>\n      <article id="2026-12-25">`,
    `<p>${TOUCH_COPY_NEW}</p>\n      <article id="2027-01-01"><h2>2027-01-01</h2><p>${CHANGELOG_SUMMARY}</p></article><article id="2026-12-25">`,
  );
}

function applyChangelogJsonLd(text) {
  if (text.includes("2027-01-01 Controller support")) return text;
  return text.replace(
    '{"@type":"ListItem","position":1,"name":"2026-12-25 Free-Play Mutator Picker, mutator challenge links, and ARC-4 Scattergun","url":"https://frag.n6s.ai/changelog/#2026-12-25"}',
    '{"@type":"ListItem","position":1,"name":"2027-01-01 Controller support","url":"https://frag.n6s.ai/changelog/#2027-01-01"},{"@type":"ListItem","position":1,"name":"2026-12-25 Free-Play Mutator Picker, mutator challenge links, and ARC-4 Scattergun","url":"https://frag.n6s.ai/changelog/#2026-12-25"}',
  ).replace(/"position":(\d+)/g, (match, value, offset, whole) => {
    void match;
    void whole;
    void offset;
    return `"position":${value}`;
  });
}

function bumpChangelogPositions(text) {
  if (!text.includes("2027-01-01 Controller support")) return text;
  if (!text.includes('"position":1,"name":"2026-12-25 ')) return text;
  return text.replace(
    /"position":(\d+),"name":"(2026-12-\d{2} )/g,
    (_, position, rest) => `"position":${Number(position) + 1},"name":"${rest}`,
  );
}

function applyFeed(text) {
  if (text.includes("changelog/#2027-01-01")) return text;
  const entry = [
    "  <entry>",
    "    <title>Controller support</title>",
    '    <link href="https://frag.n6s.ai/changelog/#2027-01-01" rel="alternate" type="text/html" />',
    "    <id>https://frag.n6s.ai/changelog/#2027-01-01</id>",
    "    <updated>2027-01-01T00:00:00Z</updated>",
    `    <summary>${CHANGELOG_SUMMARY}</summary>`,
    "  </entry>",
  ].join("\n");
  return text
    .replace("<updated>2026-12-25T00:00:00Z</updated>", "<updated>2027-01-01T00:00:00Z</updated>")
    .replace("  <entry>\n    <title>Free-Play Mutator Picker, mutator challenge links, and ARC-4 Scattergun</title>", `${entry}\n  <entry>\n    <title>Free-Play Mutator Picker, mutator challenge links, and ARC-4 Scattergun</title>`);
}

function applyAllowed(file, text) {
  let next = text;
  next = replaceAll(next, TOUCH_COPY_OLD, TOUCH_COPY_NEW);
  next = replaceAll(next, FAQ_OLD, FAQ_NEW);
  next = replaceAll(next, GUIDE_DESC_OLD, GUIDE_DESC_NEW);
  next = replaceAll(next, ARENAS_DESC_OLD, ARENAS_DESC_NEW);
  next = replaceAll(next, DAILY_DESC_OLD, DAILY_DESC_NEW);
  if (!next.includes(PRESS_CONTROLS_NEW)) next = replaceAll(next, PRESS_CONTROLS_OLD, PRESS_CONTROLS_NEW);
  if (file === "index.html" || file.endsWith("index.html") && file === "index.html") {
    next = replaceAll(next, `id="touch-warning-title">${TOUCH_TITLE_OLD}<`, `id="touch-warning-title">${TOUCH_TITLE_NEW}<`);
  }
  if (file === "index.html") {
    next = replaceAll(next, `id="touch-warning-title">${TOUCH_TITLE_OLD}<`, `id="touch-warning-title">${TOUCH_TITLE_NEW}<`);
  }
  if (file === "README.md") next = replaceAll(next, README_OLD, README_NEW);
  if (file === "src/touch-warning.ts") {
    next = replaceAll(
      next,
      "one note that Frag needs a keyboard and mouse.",
      "one note that Frag needs a keyboard and mouse, or a controller.",
    );
  }
  if (file === "src/guide.ts") {
    if (!next.includes('"Can I use a controller?"')) {
      next = replaceAll(
        next,
        `["Does it work on a phone or tablet?", "${FAQ_NEW}"],`,
        `["Does it work on a phone or tablet?", "${FAQ_NEW}"],\n  [\n    "Can I use a controller?",\n    "Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before.",\n  ],`,
      );
    }
    if (!next.includes("CONTROLLER_LINE")) {
      next = next.replace(
        "export const GUIDE_DESCRIPTION =\n  \"" + GUIDE_DESC_NEW + "\";\n",
        "export const GUIDE_DESCRIPTION =\n  \"" + GUIDE_DESC_NEW + "\";\n\nconst CONTROLLER_LINE =\n  \"" + CONTROLLER_LINE + "\";\n",
      );
    }
    if (!next.includes("<p>${CONTROLLER_LINE}</p>")) {
      next = next.replace(
        '<ul id="controls">${controls}</ul>',
        '<ul id="controls">${controls}</ul>\n      <p>${CONTROLLER_LINE}</p>',
      );
    }
  }
  if (file === "guide/index.html" || file === "dist/guide/index.html") {
    next = applyGuideFaqJson(next);
    if (!next.includes(FAQ_PAD_HTML)) {
      next = next.replace(
        `<h3>Does it work on a phone or tablet?</h3><p>${FAQ_NEW}</p>`,
        `<h3>Does it work on a phone or tablet?</h3><p>${FAQ_NEW}</p>${FAQ_PAD_HTML}`,
      );
    }
    if (!next.includes(CONTROLLER_LINE)) {
      next = next.replace("</ul>\n      <h2>Weapons</h2>", `</ul>\n      <p>${CONTROLLER_LINE}</p>\n      <h2>Weapons</h2>`);
    }
  }
  if (file === "src/crawl.ts" && !next.includes(`    "${CONTROLLER_LINE}",`)) {
    next = insertAfter(next, `    "${LLMS_CONTROLS}",\n    "",\n`, `    "${CONTROLLER_LINE}",\n    "",\n`);
  }
  if (file === "llms.txt" && !next.includes(`${CONTROLLER_LINE}\n`)) {
    next = insertAfter(next, `${LLMS_CONTROLS}\n\n`, `${CONTROLLER_LINE}\n\n`);
  }
  if (file === "src/changelog.ts") next = applyChangelogSource(next);
  if (file === "changelog/index.html") {
    next = applyChangelogHtml(next);
    next = bumpChangelogPositions(applyChangelogJsonLd(next));
  }
  if (file === "feed.xml") next = applyFeed(next);
  return next;
}

const WEEKLY_LLMS = "Weekly Gauntlet links use ?weekly=YYYY-Www and can add &beat=<total>.";

function stripWeekly(file, text) {
  let next = text;
  if (file === "index.html") {
    next = next.replace('\n            <button id="title-weekly" type="button" data-title-focus>Weekly</button>', "");
    next = next.replace('\n          <p id="weekly-line" class="title-warning"></p>', "");
    next = next.replace(",\n      #weekly-line {", " {");
    next = next.replace("\n      #weekly-line[hidden],", "");
    next = next.replace("\n      .title-card:has(#title-level-panel:not([hidden])) #weekly-line,", "");
  }
  if (file === "src/crawl.ts") {
    next = next.replace(`\n    "",\n    "${WEEKLY_LLMS}",`, "");
  }
  if (file === "llms.txt") {
    next = next.replace(`\n${WEEKLY_LLMS}\n`, "");
  }
  if (file === "src/daily-page.ts" || file === "daily/index.html") {
    next = next.replace(/\nconst WEEKLY_COPY_LABEL = "Copy weekly link";/, "");
    next = next.replace(/\n\/\*\* Fills this week's[\s\S]*?\)\(\);`;\n/, "");
    next = next.replace(/\n      <h2>Weekly Gauntlet<\/h2>[\s\S]*?<\/p>\n    <\/main>/, "\n    </main>");
    next = next.replace(/\n    <script>\$\{WEEKLY_PLAY_SCRIPT\}<\/script>/, "");
    next = next.replace(/\n    <script>\(function\(\)\{function isoWeekId[\s\S]*?<\/script>/, "");
  }
  return next;
}

const WEEKLY_PLAY_OLD =
  'function thirdLevel(week){var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();return Math.floor(unit*2)===0?"the Atrium":"the Coolant Yard";}';
const WEEKLY_ROUNDS_OLD =
  'if(rounds)rounds.textContent="Round 1 · the Atrium. Round 2 · the Coolant Yard. Round 3 · "+thirdLevel(week)+" · "+mutatorName(week)+".";';

/** Keep Weekly copy when the base already has it. Strip it only on a pre-Weekly base. */
function comparable(file, baseline, text) {
  if (baseline.includes("?weekly=") || baseline.includes("Weekly Gauntlet") || baseline.includes('id="title-weekly"')) {
    return text;
  }
  return stripWeekly(file, text);
}

/** Keep Contracts copy when the base already has it. Strip it only on a pre-Contracts base. */
function comparableContracts(baseline, text) {
  if (baseline.includes('id="record-contracts"') || baseline.includes('id="title-contracts"')) return text;
  return stripContracts("index.html", text);
}

function stripContracts(file, text) {
  if (file !== "index.html") return text;
  let next = text;
  next = next.replace('\n              <p id="record-contracts" hidden>Contracts 0 of 24</p>', "");
  next = next.replace(
    '\n              <button\n                id="title-contracts"\n                type="button"\n                data-title-focus\n                hidden\n                aria-expanded="false"\n                aria-controls="title-contracts-panel"\n              >\n                Contracts\n              </button>',
    "",
  );
  next = next.replace('\n              <div id="title-contracts-panel" class="contracts-panel" hidden></div>', "");
  next = next.replace(
    "\n      #title-contracts {\n        width: 100%;\n        min-height: 32px;\n        margin-top: 4px;\n        padding: 4px 12px;\n        border: 1px solid rgba(0, 229, 255, 0.85);\n        background: transparent;\n        color: #f4f6fb;\n        font-size: 16px;\n        letter-spacing: 0.04em;\n        text-align: left;\n      }\n\n      .contracts-panel {\n        display: flex;\n        flex-direction: column;\n        gap: 8px;\n        margin-top: 8px;\n      }\n\n      .contracts-panel[hidden] {\n        display: none;\n      }\n\n      .contracts-group {\n        margin: 0;\n        color: #f4f6fb;\n        font-size: 16px;\n        font-weight: 700;\n        line-height: 1.35;\n      }\n\n      .contracts-row {\n        margin: 0;\n        color: #f4f6fb;\n        font-size: 16px;\n        font-weight: 400;\n        line-height: 1.35;\n      }",
    "",
  );
  return next;
}

/** Allow only the exact PR C /daily/ weekly-script and play-link replacements. */
function applyGauntletDaily(file, text) {
  if (file !== "src/daily-page.ts" && file !== "daily/index.html") return text;
  let next = text;
  if (!next.includes('from "./weekly.ts"') && file === "src/daily-page.ts") {
    next = next.replace(
      'import { MUTATORS } from "./mutator.ts";\n',
      'import { MUTATORS } from "./mutator.ts";\nimport { WEEKLY_LEVELS, weeklyLevelName } from "./weekly.ts";\n',
    );
  }
  next = next.replace('<a class="play" id="weekly-play"', '<a class="copy" id="weekly-play"');
  if (file === "src/daily-page.ts" && next.includes(WEEKLY_PLAY_OLD)) {
    next = next.replace(
      "  `function thirdLevel(week){var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();return Math.floor(unit*2)===0?\"the Atrium\":\"the Coolant Yard\";}` +\n",
      "  `var levels=${JSON.stringify(WEEKLY_LEVELS.map((row) => [row.id, weeklyLevelName(row.id), row.since]))};` +\n  `function levelsForWeek(week){var out=[];for(var i=0;i<levels.length;i++){if(week>=levels[i][2])out.push(levels[i]);}return out;}` +\n  `function levelName(week,slot){var list=levelsForWeek(week);var row=list[slot]||list[0]||levels[0];return row?row[1]:\"the Atrium\";}` +\n  `function thirdLevel(week){var list=levelsForWeek(week);var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();var index=Math.min(Math.max(list.length,1)-1,Math.floor(unit*Math.max(list.length,1)));return (list[index]||list[0]||levels[0]||[\"atrium\",\"the Atrium\"])[1];}` +\n",
    );
    next = next.replace(
      '  `if(rounds)rounds.textContent="Round 1 · the Atrium. Round 2 · the Coolant Yard. Round 3 · "+thirdLevel(week)+" · "+mutatorName(week)+".";` +',
      '  `if(rounds)rounds.textContent="Round 1 · "+levelName(week,0)+". Round 2 · "+levelName(week,1)+". Round 3 · "+thirdLevel(week)+" · "+mutatorName(week)+".";` +',
    );
  }
  if (file === "daily/index.html" && next.includes('function thirdLevel(week){var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();return Math.floor(unit*2)===0?"the Atrium":"the Coolant Yard";}')) {
    next = next.replace(
      'function thirdLevel(week){var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();return Math.floor(unit*2)===0?"the Atrium":"the Coolant Yard";}',
      'var levels=[["atrium","the Atrium","2020-W01"],["yard","the Coolant Yard","2020-W01"]];function levelsForWeek(week){var out=[];for(var i=0;i<levels.length;i++){if(week>=levels[i][2])out.push(levels[i]);}return out;}function levelName(week,slot){var list=levelsForWeek(week);var row=list[slot]||list[0]||levels[0];return row?row[1]:"the Atrium";}function thirdLevel(week){var list=levelsForWeek(week);var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();var index=Math.min(Math.max(list.length,1)-1,Math.floor(unit*Math.max(list.length,1)));return (list[index]||list[0]||levels[0]||["atrium","the Atrium"])[1];}',
    );
  }
  next = next.replace(
    WEEKLY_ROUNDS_OLD,
    'if(rounds)rounds.textContent="Round 1 · "+levelName(week,0)+". Round 2 · "+levelName(week,1)+". Round 3 · "+thirdLevel(week)+" · "+mutatorName(week)+".";',
  );
  return next;
}

ensureBase();
const errors = [];
let mainDistDir = null;

function ensureMainDist() {
  if (mainDistDir) return mainDistDir;
  const dir = path.join(root, ".copy-main-dist");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const work = path.join(dir, "src");
  git(["worktree", "add", "--detach", work, base]);
  try {
    fs.symlinkSync(path.join(root, "node_modules"), path.join(work, "node_modules"));
    execFileSync("npm", ["run", "build"], { cwd: work, stdio: "inherit" });
    fs.cpSync(path.join(work, "dist"), path.join(dir, "dist"), { recursive: true });
  } finally {
    git(["worktree", "remove", "--force", work]);
  }
  mainDistDir = path.join(dir, "dist");
  return mainDistDir;
}

for (const file of SOURCE_FILES) {
  const before = applyGauntletDaily(file, applyAllowed(file, show(file)));
  const after = comparableContracts(before, comparable(file, before, fs.readFileSync(path.join(root, file), "utf8")));
  if (before !== after) errors.push(`${file} differs from ${base} beyond the FRAG-063B copy`);
}

function assertIndexPublic(label, beforeHtml, afterHtml) {
  if (!afterHtml.includes(TOUCH_COPY_NEW)) {
    errors.push(`${label} lost the keyboard and mouse, or a controller touch warning`);
  }
  if (!afterHtml.includes(`id="touch-warning-title">${TOUCH_TITLE_NEW}<`)) {
    errors.push(`${label} lost the controller touch warning title`);
  }
  const diff = indexPublicDiff(beforeHtml, afterHtml);
  if (diff) errors.push(`${label} public copy differs from ${base}: ${diff}`);
}

assertIndexPublic(
  "index.html",
  applyAllowed("index.html", show("index.html")),
  comparableContracts(applyAllowed("index.html", show("index.html")), fs.readFileSync(path.join(root, "index.html"), "utf8")),
);

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  for (const file of DIST_FILES) {
    const built = path.join(dist, file);
    if (!fs.existsSync(built)) {
      errors.push(`dist/${file} is missing`);
      continue;
    }
    const mainDist = ensureMainDist();
    const other = path.join(mainDist, file);
    if (!fs.existsSync(other)) {
      errors.push(`main dist/${file} is missing`);
      continue;
    }
    const after = fs.readFileSync(built, "utf8");
    if (file === "index.html") {
      assertIndexPublic(
        "dist/index.html",
        applyAllowed("index.html", fs.readFileSync(other, "utf8")),
        comparableContracts(fs.readFileSync(other, "utf8"), after),
      );
      continue;
    }
    const before = stableAssets(applyGauntletDaily(file, applyAllowed(file, fs.readFileSync(other, "utf8"))));
    if (before !== stableAssets(comparable(file, before, after))) {
      errors.push(`dist/${file} differs from ${base} beyond the FRAG-063B copy`);
    }
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`public copy matches ${base} plus FRAG-063B controller strings (${SOURCE_FILES.length} source files)`);
