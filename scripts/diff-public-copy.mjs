// Byte-identical check for public copy that PR A must not change.
// Compares the working tree (and dist/, when present) against origin/main.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const base = process.env.FRAG_COPY_BASE ?? "origin/main";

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
  "scripts/guide.test.mjs",
  "scripts/arenas-daily.test.mjs",
  "scripts/changelog.test.mjs",
  "scripts/smoke-guide.mjs",
  "scripts/check-copy.mjs",
];

const DIST_FILES = [
  "llms.txt",
  "guide/index.html",
  "press/index.html",
  "arenas/index.html",
  "daily/index.html",
  "changelog/index.html",
  "mutators/index.html",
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

function jsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  return match ? match[1] : null;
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
  const before = show(file);
  const after = fs.readFileSync(path.join(root, file), "utf8");
  if (before !== after) errors.push(`${file} differs from ${base}`);
}

const indexBefore = show("index.html");
const indexAfter = fs.readFileSync(path.join(root, "index.html"), "utf8");
if (jsonLd(indexBefore) !== jsonLd(indexAfter)) errors.push(`index.html JSON-LD differs from ${base}`);
if (!indexAfter.includes("FRAG needs a keyboard and mouse. Touch alone can't play.")) {
  errors.push("index.html lost the keyboard and mouse touch warning");
}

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
    const before = fs.readFileSync(other, "utf8");
    const after = fs.readFileSync(built, "utf8");
    if (before !== after) errors.push(`dist/${file} differs from ${base}`);
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`public copy matches ${base} (${SOURCE_FILES.length} source files, JSON-LD, keyboard-and-mouse tests)`);
