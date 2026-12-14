import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { llmsTxt, pressPage, robotsTxt, sitemapXml } from "../src/crawl.ts";

const root = path.resolve(import.meta.dirname, "..");
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

test("preview build sets the same noindex flag as staging", () => {
  const preview = fs.readFileSync(path.join(root, ".github/workflows/deploy-preview.yml"), "utf8");
  const staging = fs.readFileSync(path.join(root, ".github/workflows/deploy-staging.yml"), "utf8");
  const buildStep = (yaml) => yaml.split("- name: Build\n")[1]?.split("\n      - name:")[0] ?? "";
  assert.match(buildStep(staging), /VITE_FRAG_NOINDEX:\s*"1"/);
  assert.match(buildStep(preview), /VITE_FRAG_NOINDEX:\s*"1"/);
  assert.match(preview, /^permissions:\n {2}contents: read\n/m);
});

test("robots.txt allows production and blocks staging", () => {
  const prod = robotsTxt(false);
  assert.match(prod, /^User-agent: \*$/m);
  assert.match(prod, /^Allow: \/$/m);
  assert.doesNotMatch(prod, /^Disallow:/m);
  assert.match(prod, new RegExp(`^Sitemap: ${PROD_ORIGIN.replace(/[.]/g, "\\.")}/sitemap\\.xml$`, "m"));

  const staged = robotsTxt(true);
  assert.match(staged, /^User-agent: \*$/m);
  assert.match(staged, /^Disallow: \/$/m);
  assert.doesNotMatch(staged, /^Allow:/m);
  assert.doesNotMatch(staged, /Sitemap:/);
});

function parseSitemap(xml) {
  assert.match(xml, /^<\?xml/);
  assert.doesNotMatch(xml, /<html[\s>]/i);
  assert.doesNotMatch(xml, /<!doctype html/i);
  const doc = xml.replace(/<\?xml[^?]*\?>/, "").trim();
  const tagRe = /<(\/?)([A-Za-z0-9:-]+)([^>]*)>/g;
  const stack = [];
  const locs = [];
  let lastIndex = 0;
  for (const match of doc.matchAll(tagRe)) {
    const text = doc.slice(lastIndex, match.index);
    if (text.trim()) {
      if (stack.at(-1) !== "loc") throw new Error(`text outside loc: ${text.trim()}`);
      locs.push(text.trim());
    }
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
  return locs;
}

function jsonLd(html) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(match, "JSON-LD missing");
  return { raw: match[1], data: JSON.parse(match[1]) };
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

test("the built site serves crawl files and a press page", { timeout: 180_000 }, () => {
  const prodDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-crawl-prod-"));
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-crawl-stage-"));
  const prodBuild = viteBuild(prodDir, false);
  assert.equal(prodBuild.status, 0, `${prodBuild.stdout}\n${prodBuild.stderr}`);
  const stageBuild = viteBuild(stageDir, true);
  assert.equal(stageBuild.status, 0, `${stageBuild.stdout}\n${stageBuild.stderr}`);

  const xml = fs.readFileSync(path.join(prodDir, "sitemap.xml"), "utf8");
  assert.equal(xml, sitemapXml());
  const locs = parseSitemap(xml);
  assert.deepEqual(locs, [`${PROD_ORIGIN}/`, `${PROD_ORIGIN}/press/`]);

  assert.equal(fs.readFileSync(path.join(prodDir, "robots.txt"), "utf8"), robotsTxt(false));
  assert.equal(fs.readFileSync(path.join(stageDir, "robots.txt"), "utf8"), robotsTxt(true));
  assert.match(fs.readFileSync(path.join(stageDir, "index.html"), "utf8"), /<meta name="robots" content="noindex"/);

  const llms = fs.readFileSync(path.join(prodDir, "llms.txt"), "utf8");
  assert.equal(llms, llmsTxt());
  assert.match(llms, /Atrium/);
  assert.match(llms, /Coolant Yard/);
  assert.match(llms, /Controls:/);
  assert.match(llms, /\?level=&seed=&beat=&wave=/);
  assert.match(llms, /&daily=YYYY-MM-DD/);
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/`));

  const html = fs.readFileSync(path.join(prodDir, "press/index.html"), "utf8");
  assert.equal(html, pressPage());
  assert.match(html, /count visits, plays, and installs/);
  assert.doesNotMatch(html, /mailto:/i);
  assert.doesNotMatch(html, EMAIL);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /googletagmanager|google-analytics|gtag\(/i);
  assert.match(html, new RegExp(`rel="canonical" href="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/"`));
  assert.match(html, new RegExp(`property="og:url" content="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/"`));
  assert.match(html, /Play now/);
  assert.match(html, /https:\/\/github\.com\/Nexus6studio\/frag/);
  assert.match(html, /by Nexus6 Studio/);
  const card = jsonLd(html);
  assert.equal(card.data["@type"], "VideoGame");
  assert.equal(String(card.data.offers.price), "0");
  assert.equal(card.data.offers.priceCurrency, "USD");
  assert.equal(card.data.author.name, "Nexus6 Studio");
  assert.equal(card.data.url, `${PROD_ORIGIN}/press/`);
  assert.doesNotMatch(html, /aggregateRating|reviewCount|ratingValue/i);
  assert.equal(JSON.stringify(card.data).includes("aggregateRating"), false);

  const hash = crypto.createHash("sha256").update(card.raw, "utf8").digest("base64");
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`), "press JSON-LD is not allowed by CSP");
  const exclude = config.navigationFallback.exclude.join("\n");
  assert.match(exclude, /xml/);
  assert.match(exclude, /txt/);
  assert.match(exclude, /sitemap\.xml/);
  assert.match(exclude, /robots\.txt/);
  assert.match(exclude, /llms\.txt/);
  assert.match(config.mimeTypes[".xml"], /xml/);
  assert.match(config.mimeTypes[".txt"], /text\/plain/);
  for (const [route, type] of [
    ["/sitemap.xml", /xml/],
    ["/robots.txt", /text\/plain/],
    ["/llms.txt", /text\/plain/],
  ]) {
    const found = config.routes.find((entry) => entry.route === route);
    assert.ok(found, route);
    assert.match(found.headers["Content-Type"], type);
  }

  for (const name of ["atrium.webp", "atrium-well.webp", "yard.webp", "yard-trench.webp"]) {
    const file = path.join(prodDir, "press", name);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF", name);
    assert.equal(buf.subarray(8, 12).toString("ascii"), "WEBP", name);
    assert.ok(buf.length > 4_000, name);
    assert.match(html, new RegExp(`src="/press/${name}"`));
    assert.match(html, new RegExp(`alt="[^"]+"[^>]*src="/press/${name}"|src="/press/${name}"[^>]*alt="[^"]+"`));
  }
});
