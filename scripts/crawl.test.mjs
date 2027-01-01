import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { arenasPage } from "../src/arenas.ts";
import { changelogFeed, changelogPage } from "../src/changelog.ts";
import { llmsTxt, pressPage, robotsTxt, sitemapXml } from "../src/crawl.ts";
import { dailyPage } from "../src/daily-page.ts";
import { guidePage } from "../src/guide.ts";
import { MUTATORS } from "../src/mutator.ts";
import { mutatorPage, mutatorPageJsonLd, mutatorsIndexJsonLd, mutatorsIndexPage } from "../src/mutators-page.ts";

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

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

function titleWarningSentence() {
  const title = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const match = title.match(/id="title-warning"[^>]*>([^<]+)</);
  assert.ok(match, "title warning missing");
  return match[1].trim();
}

test("press shows the title and guide content warning once", () => {
  const sentence = titleWarningSentence();
  assert.equal(sentence, CONTENT_WARNING);
  assert.equal(guidePage().split(sentence).length - 1, 1, "guide warning drifted from the title screen");
  for (const portal of [false, true]) {
    const html = pressPage(portal);
    const count = html.split(sentence).length - 1;
    assert.equal(count, 1, `press warning drifted (portal=${portal})`);
    const at = html.indexOf(sentence);
    const fact = html.indexOf("<h2>Fact sheet</h2>");
    assert.ok(at > html.indexOf("<h1>FRAG</h1>") && fact > at, "warning is not beside the fact sheet");
  }
});

function parseSitemap(xml) {
  assert.match(xml, /^<\?xml/);
  assert.doesNotMatch(xml, /<html[\s>]/i);
  assert.doesNotMatch(xml, /<!doctype html/i);
  const doc = xml.replace(/<\?xml[^?]*\?>/, "").trim();
  const tagRe = /<(\/?)([A-Za-z0-9:-]+)([^>]*)>/g;
  const stack = [];
  const locs = [];
  const lastmods = [];
  let lastIndex = 0;
  for (const match of doc.matchAll(tagRe)) {
    const text = doc.slice(lastIndex, match.index);
    if (text.trim()) {
      const open = stack.at(-1);
      if (open === "loc") locs.push(text.trim());
      else if (open === "lastmod") lastmods.push(text.trim());
      else throw new Error(`text outside loc: ${text.trim()}`);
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
  return { locs, lastmods };
}

function assertSitemapLastmod(xml) {
  const { locs, lastmods } = parseSitemap(xml);
  assert.equal(locs.length, 12);
  assert.equal(lastmods.length, 12);
  for (const lastmod of lastmods) {
    assert.match(lastmod, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(new Date(`${lastmod}T00:00:00Z`).toISOString().slice(0, 10), lastmod);
  }
  return locs;
}

function analyticsTags(html) {
  return [...html.matchAll(/<script type="module" src="(\/assets\/[^"]+\.js)"><\/script>/g)].map((match) => match[1]);
}

function withoutAnalytics(html) {
  return html.replace(/\n *<script type="module" src="\/assets\/[^"]+\.js"><\/script>/, "");
}

function chunkWithGtag(dir, entry) {
  const pending = [entry];
  const seen = new Set();
  let found = "";
  while (pending.length > 0) {
    const href = pending.pop();
    if (!href || seen.has(href)) continue;
    seen.add(href);
    const file = path.join(dir, href.replace(/^\/+/, ""));
    const text = fs.readFileSync(file, "utf8");
    if (text.includes("googletagmanager.com/gtag/js")) found = text;
    for (const match of text.matchAll(/["'](\.\/[^"']+\.js)["']/g)) {
      pending.push(path.posix.join(path.posix.dirname(href), match[1]));
    }
  }
  return found;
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

test("dist sitemap lists twelve canonical urls with a lastmod date", { timeout: 180_000 }, () => {
  const dist = path.join(root, "dist");
  const built = viteBuild(dist, false);
  assert.equal(built.status, 0, `${built.stdout}\n${built.stderr}`);
  const xml = fs.readFileSync(path.join(dist, "sitemap.xml"), "utf8");
  const locs = assertSitemapLastmod(xml);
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
    `${PROD_ORIGIN}/changelog/`,
  ]);
});

test("the built site serves crawl files, a press page, and a guide", { timeout: 180_000 }, async () => {
  const prodDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-crawl-prod-"));
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-crawl-stage-"));
  const prodBuild = viteBuild(prodDir, false);
  assert.equal(prodBuild.status, 0, `${prodBuild.stdout}\n${prodBuild.stderr}`);
  const stageBuild = viteBuild(stageDir, true);
  assert.equal(stageBuild.status, 0, `${stageBuild.stdout}\n${stageBuild.stderr}`);

  const xml = fs.readFileSync(path.join(prodDir, "sitemap.xml"), "utf8");
  assert.equal(xml, sitemapXml());
  const locs = assertSitemapLastmod(xml);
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
    `${PROD_ORIGIN}/changelog/`,
  ]);

  assert.equal(fs.readFileSync(path.join(prodDir, "robots.txt"), "utf8"), robotsTxt(false));
  assert.equal(fs.readFileSync(path.join(stageDir, "robots.txt"), "utf8"), robotsTxt(true));
  assert.match(fs.readFileSync(path.join(stageDir, "index.html"), "utf8"), /<meta name="robots" content="noindex"/);

  const llms = fs.readFileSync(path.join(prodDir, "llms.txt"), "utf8");
  assert.equal(llms, llmsTxt());
  assert.match(llms, /Atrium/);
  assert.match(llms, /Coolant Yard/);
  assert.match(llms, /Controls:/);
  assert.match(
    llms,
    /Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses\. Standard layout, such as Xbox or PlayStation controllers\./,
  );
  assert.match(llms, /\?level=&seed=&beat=&wave=/);
  assert.match(llms, /&daily=YYYY-MM-DD/);
  assert.match(llms, /&mutator=<id>/);
  assert.match(llms, /\?weekly=/);
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/guide/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/arenas/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/low-grav/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/glass/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/rushers/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/overcharge/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/mutators/blackout/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/daily/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/changelog/`));
  assert.match(llms, new RegExp(`${PROD_ORIGIN.replace(/[.]/g, "\\.")}/feed\\.xml`));

  const html = fs.readFileSync(path.join(prodDir, "press/index.html"), "utf8");
  const tags = analyticsTags(html);
  assert.deepEqual(tags, analyticsTags(fs.readFileSync(path.join(prodDir, "guide/index.html"), "utf8")));
  assert.equal(tags.length, 1);
  const gtagChunk = chunkWithGtag(prodDir, tags[0]);
  const consentAt = gtagChunk.indexOf("consent");
  const gtagAt = gtagChunk.indexOf("googletagmanager.com/gtag/js");
  assert.ok(consentAt >= 0 && gtagAt > consentAt, "gtag script is not after consent");
  assert.match(gtagChunk, /G-CQ2QTB54NZ/);
  assert.equal(withoutAnalytics(html), pressPage());
  const sentence = titleWarningSentence();
  assert.equal(html.split(sentence).length - 1, 1);
  assert.equal(fs.readFileSync(path.join(stageDir, "press/index.html"), "utf8").split(sentence).length - 1, 1);
  assert.match(html, /count visits, plays, and installs/);
  assert.doesNotMatch(html, /mailto:/i);
  assert.doesNotMatch(html, EMAIL);
  assert.doesNotMatch(withoutAnalytics(html), /<script[^>]+src=/i);
  assert.doesNotMatch(html, /googletagmanager|google-analytics|gtag\(/i);
  assert.match(html, new RegExp(`rel="canonical" href="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/"`));
  assert.match(html, new RegExp(`property="og:url" content="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/press/"`));
  assert.match(html, /Play now/);
  assert.match(html, /https:\/\/github\.com\/Nexus6studio\/frag/);
  assert.match(html, /by Nexus6Studio/);
  const card = jsonLd(html);
  assert.equal(card.data["@type"], "VideoGame");
  assert.equal(String(card.data.offers.price), "0");
  assert.equal(card.data.offers.priceCurrency, "USD");
  assert.equal(card.data.author.name, "Nexus6Studio");
  assert.equal(card.data.url, `${PROD_ORIGIN}/press/`);
  assert.doesNotMatch(html, /aggregateRating|reviewCount|ratingValue/i);
  assert.equal(JSON.stringify(card.data).includes("aggregateRating"), false);

  const guideHtml = fs.readFileSync(path.join(prodDir, "guide/index.html"), "utf8");
  assert.equal(withoutAnalytics(guideHtml), guidePage());
  const stageGuide = fs.readFileSync(path.join(stageDir, "guide/index.html"), "utf8");
  assert.equal(analyticsTags(stageGuide).length, 1);
  assert.equal(withoutAnalytics(stageGuide), guidePage());
  const stagePress = fs.readFileSync(path.join(stageDir, "press/index.html"), "utf8");
  assert.deepEqual(analyticsTags(stagePress), analyticsTags(stageGuide));
  const guideCard = jsonLd(guideHtml);
  assert.equal(guideCard.data["@type"], "FAQPage");

  const arenasHtml = fs.readFileSync(path.join(prodDir, "arenas/index.html"), "utf8");
  const dailyHtml = fs.readFileSync(path.join(prodDir, "daily/index.html"), "utf8");
  assert.equal(withoutAnalytics(arenasHtml), arenasPage());
  assert.equal(withoutAnalytics(dailyHtml), dailyPage());
  const changelogHtml = fs.readFileSync(path.join(prodDir, "changelog/index.html"), "utf8");
  assert.equal(withoutAnalytics(changelogHtml), changelogPage());
  const mutatorsHtml = fs.readFileSync(path.join(prodDir, "mutators/index.html"), "utf8");
  assert.equal(withoutAnalytics(mutatorsHtml), mutatorsIndexPage());
  assert.equal(fs.readFileSync(path.join(prodDir, "feed.xml"), "utf8"), changelogFeed());
  assert.deepEqual(analyticsTags(arenasHtml), tags);
  assert.deepEqual(analyticsTags(dailyHtml), tags);
  assert.deepEqual(analyticsTags(changelogHtml), tags);
  assert.deepEqual(analyticsTags(mutatorsHtml), tags);
  const stageArenas = fs.readFileSync(path.join(stageDir, "arenas/index.html"), "utf8");
  const stageDaily = fs.readFileSync(path.join(stageDir, "daily/index.html"), "utf8");
  const stageChangelog = fs.readFileSync(path.join(stageDir, "changelog/index.html"), "utf8");
  const stageMutators = fs.readFileSync(path.join(stageDir, "mutators/index.html"), "utf8");
  assert.equal(withoutAnalytics(stageArenas), arenasPage());
  assert.equal(withoutAnalytics(stageDaily), dailyPage());
  assert.equal(withoutAnalytics(stageChangelog), changelogPage());
  assert.equal(withoutAnalytics(stageMutators), mutatorsIndexPage());
  assert.equal(fs.readFileSync(path.join(stageDir, "feed.xml"), "utf8"), changelogFeed());
  assert.deepEqual(analyticsTags(stageArenas), analyticsTags(stageGuide));
  assert.deepEqual(analyticsTags(stageDaily), analyticsTags(stageGuide));
  assert.deepEqual(analyticsTags(stageChangelog), analyticsTags(stageGuide));
  assert.deepEqual(analyticsTags(stageMutators), analyticsTags(stageGuide));
  assert.equal(stageArenas.split(sentence).length - 1, 1);
  assert.equal(stageDaily.split(sentence).length - 1, 2);
  assert.equal(stageChangelog.split(sentence).length - 1, 1);
  for (const row of MUTATORS) {
    const built = fs.readFileSync(path.join(prodDir, `mutators/${row.id}/index.html`), "utf8");
    assert.equal(withoutAnalytics(built), mutatorPage(row.id), row.id);
    assert.equal(built.split(sentence).length - 1, 1, row.id);
  }

  const hash = crypto.createHash("sha256").update(card.raw, "utf8").digest("base64");
  const guideHash = crypto.createHash("sha256").update(guideCard.raw, "utf8").digest("base64");
  const arenasCard = jsonLd(arenasHtml);
  const dailyCard = jsonLd(dailyHtml);
  const arenasHash = crypto.createHash("sha256").update(arenasCard.raw, "utf8").digest("base64");
  const dailyHash = crypto.createHash("sha256").update(dailyCard.raw, "utf8").digest("base64");
  const changelogCard = jsonLd(changelogHtml);
  const changelogHash = crypto.createHash("sha256").update(changelogCard.raw, "utf8").digest("base64");
  const dailyScripts = [...dailyHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(dailyScripts.length, 2, "daily page must keep the Daily and Weekly inline scripts");
  const dailyScriptHash = crypto.createHash("sha256").update(dailyScripts[0][1], "utf8").digest("base64");
  const weeklyScriptHash = crypto.createHash("sha256").update(dailyScripts[1][1], "utf8").digest("base64");
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`), "press JSON-LD is not allowed by CSP");
  assert.ok(
    config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${guideHash}'`),
    "guide JSON-LD is not allowed by CSP",
  );
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${arenasHash}'`), "arenas JSON-LD is not allowed by CSP");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${dailyHash}'`), "daily JSON-LD is not allowed by CSP");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${changelogHash}'`), "changelog JSON-LD is not allowed by CSP");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${dailyScriptHash}'`), "daily play script is not allowed by CSP");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${weeklyScriptHash}'`), "weekly play script is not allowed by CSP");
  const mutatorsIndexHash = crypto.createHash("sha256").update(mutatorsIndexJsonLd(), "utf8").digest("base64");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${mutatorsIndexHash}'`), "mutators JSON-LD is not allowed by CSP");
  for (const row of MUTATORS) {
    const hash = crypto.createHash("sha256").update(mutatorPageJsonLd(row.id), "utf8").digest("base64");
    assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`), `${row.id} JSON-LD is not allowed by CSP`);
  }
  assert.equal(config.navigationFallback, undefined);
  assert.deepEqual(config.responseOverrides, { "404": { rewrite: "/404.html", statusCode: 404 } });
  const missingPage = fs.readFileSync(path.join(prodDir, "404.html"), "utf8");
  assert.match(missingPage, /<meta name="robots" content="noindex"/);
  assert.doesNotMatch(missingPage, /rel="canonical"/);
  assert.match(missingPage, /href="\/"/);
  assert.doesNotMatch(missingPage, /googletagmanager|gtag\(/i);
  assert.match(config.mimeTypes[".xml"], /xml/);
  assert.match(config.mimeTypes[".txt"], /text\/plain/);
  for (const [route, type] of [
    ["/sitemap.xml", /xml/],
    ["/robots.txt", /text\/plain/],
    ["/llms.txt", /text\/plain/],
    ["/feed.xml", /atom\+xml|xml/],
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

  await assertStagingGuide(stageDir);
});

function serveStatic(dir) {
  const rootDir = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.includes("\0")) {
      res.writeHead(400);
      res.end();
      return;
    }
    if (pathname.endsWith("/")) pathname += "index.html";
    const full = path.resolve(rootDir, pathname.slice(1));
    if (full !== rootDir && !full.startsWith(`${rootDir}${path.sep}`)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("missing");
      return;
    }
    const ext = path.extname(full);
    const type =
      ext === ".html"
        ? "text/html; charset=utf-8"
        : ext === ".txt"
          ? "text/plain; charset=utf-8"
          : ext === ".xml"
            ? "application/xml; charset=utf-8"
            : "application/octet-stream";
    res.writeHead(200, { "Content-Type": type });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function assertStagingGuide(dir) {
  const server = await serveStatic(dir);
  try {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const origin = `http://127.0.0.1:${port}`;
    const guide = await fetch(`${origin}/guide/`);
    assert.equal(guide.status, 200);
    assert.match(guide.headers.get("content-type") ?? "", /text\/html/);
    const body = await guide.text();
    assert.equal(withoutAnalytics(body), guidePage());
    assert.equal(analyticsTags(body).length, 1);
    assert.match(body, /id="faq"/);
    assert.doesNotMatch(body, /id="title-play"|id="app-shell"/);
    assert.doesNotMatch(body, /googletagmanager|google-analytics|gtag\(/i);
    for (const [pathname, page] of [
      ["/arenas/", arenasPage()],
      ["/daily/", dailyPage()],
      ["/changelog/", changelogPage()],
      ["/mutators/", mutatorsIndexPage()],
    ]) {
      const served = await fetch(`${origin}${pathname}`);
      assert.equal(served.status, 200, pathname);
      const servedBody = await served.text();
      assert.equal(withoutAnalytics(servedBody), page, pathname);
      assert.doesNotMatch(servedBody, /id="title-play"|id="app-shell"/);
    }
    const feed = await fetch(`${origin}/feed.xml`);
    assert.equal(feed.status, 200);
    assert.equal(await feed.text(), changelogFeed());
    const missing = await fetch(`${origin}/guide/missing`);
    assert.equal(missing.status, 404);
    assert.doesNotMatch(await missing.text(), /id="title-play"/);
    const robots = await fetch(`${origin}/robots.txt`);
    const robotsBody = await robots.text();
    assert.match(robotsBody, /^Disallow: \/$/m);
    assert.doesNotMatch(robotsBody, /^Allow:/m);
    const home = await fetch(`${origin}/`);
    assert.match(await home.text(), /<meta name="robots" content="noindex"/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
