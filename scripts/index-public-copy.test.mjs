import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { extractIndexPublic, indexPublicDiff, serializeIndexPublic } from "./index-public-copy.mjs";

const root = path.resolve(import.meta.dirname, "..");

function mainIndex() {
  return execFileSync("git", ["show", "origin/main:index.html"], { cwd: root, encoding: "utf8" });
}

test("index.html public parts match main byte for byte", () => {
  const main = mainIndex();
  const current = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.equal(indexPublicDiff(main, current), null);
  assert.equal(serializeIndexPublic(current), serializeIndexPublic(main));
  const kinds = new Set(extractIndexPublic(current).map((part) => part.kind));
  for (const kind of ["title", "meta", "canonical", "jsonld", "title-warning", "title-about", "touch-warning"]) {
    assert.equal(kinds.has(kind), true, `missing public ${kind}`);
  }
});

test("a meta description change fails the public index check", () => {
  const main = mainIndex();
  const changed = main.replace(
    'content="FRAG is a free browser FPS. Fight in a cyberpunk arena with no install. Two levels come with it: the Atrium and the Coolant Yard."',
    'content="changed description"',
  );
  assert.notEqual(changed, main);
  assert.equal(indexPublicDiff(main, changed), "meta changed");
});

test("a JSON-LD change fails the public index check", () => {
  const main = mainIndex();
  const changed = main.replace('"@type":"VideoGame"', '"@type":"Game"');
  assert.notEqual(changed, main);
  assert.equal(indexPublicDiff(main, changed), "jsonld changed");
});
