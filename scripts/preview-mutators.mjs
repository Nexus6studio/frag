// Live preview checks for /mutators/ pages, crawl files, OG cards, and home viewports.
// Usage: node scripts/preview-mutators.mjs https://<pull-request-preview>
// Aborts googletagmanager.com, google-analytics.com, and analytics.google.com.

import { chromium } from "playwright";
import { PROD_ORIGIN } from "../src/challenge.ts";
import { MUTATORS } from "../src/mutator.ts";
import {
  MUTATORS_TITLE,
  MUTATORS_URL,
  mutatorPageTitle,
  mutatorPageUrl,
  mutatorPlayUrl,
} from "../src/mutators-page.ts";

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!origin.startsWith("https://") && !origin.startsWith("http://")) {
  console.error("usage: node scripts/preview-mutators.mjs https://<preview>");
  process.exit(2);
}

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const errors = [];

function note(message) {
  errors.push(message);
  console.error(message);
}

function isGa(url) {
  return (
    url.includes("googletagmanager.com") ||
    url.includes("google-analytics.com") ||
    url.includes("analytics.google.com")
  );
}

async function head(pathname) {
  return fetch(`${origin}${pathname}`, { redirect: "manual" });
}

const pages = [
  { path: "/mutators/", title: MUTATORS_TITLE, canonical: MUTATORS_URL, play: "" },
  ...MUTATORS.map((row) => ({
    path: `/mutators/${row.id}/`,
    title: mutatorPageTitle(row.id),
    canonical: mutatorPageUrl(row.id),
    play: mutatorPlayUrl(row.id),
  })),
];

for (const page of pages) {
  const response = await head(page.path);
  const body = await response.text();
  if (response.status !== 200) note(`${page.path} status ${response.status}`);
  if (!body.includes(`rel="canonical" href="${page.canonical}"`)) note(`${page.path} canonical`);
  if (!body.includes(`<title>${page.title}</title>`)) note(`${page.path} title`);
  if (body.includes('id="title-play"') || body.includes('id="app-shell"')) note(`${page.path} served the game`);
  if (page.play) {
    const warningAt = body.indexOf(CONTENT_WARNING);
    const playAt = body.indexOf(`href="${page.play}"`);
    if (warningAt < 0 || playAt < warningAt) note(`${page.path} warning is not before Play`);
  }
  const slashless = page.path.replace(/\/$/, "");
  const redirect = await head(slashless);
  await redirect.arrayBuffer();
  const local = origin.startsWith("http://127.0.0.1") || origin.startsWith("http://localhost");
  if (!local) {
    if (redirect.status !== 301) note(`${slashless} status ${redirect.status}`);
    const location = redirect.headers.get("location") ?? "";
    if (!location.endsWith(page.path) && location !== page.path) note(`${slashless} location ${location}`);
  }
}

const unknown = await head("/mutators/not-a-mutator/");
await unknown.arrayBuffer();
const localOrigin = origin.startsWith("http://127.0.0.1") || origin.startsWith("http://localhost");
if (!localOrigin && unknown.status !== 404) note(`unknown mutator status ${unknown.status}`);

const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((match) => match[1]);
if (locs.length !== 12) note(`sitemap urls ${locs.length}`);
if (lastmods.length !== 12) note(`sitemap lastmod ${lastmods.length}`);
for (const page of pages) {
  if (!locs.includes(page.canonical)) note(`sitemap missing ${page.canonical}`);
}

const llms = await (await fetch(`${origin}/llms.txt`)).text();
for (const page of pages) {
  if (!llms.includes(page.canonical)) note(`llms.txt missing ${page.canonical}`);
}

for (const image of ["/og/mutators.png", ...MUTATORS.map((row) => `/og/mutator-${row.id}.png`)]) {
  const response = await fetch(`${origin}${image}`);
  if (response.status !== 200) note(`${image} status ${response.status}`);
  await response.arrayBuffer();
}

const robots = await (await fetch(`${origin}/robots.txt`)).text();
if (origin.includes("frag.n6s.ai") && !origin.includes("staging")) {
  // Production is not this check's target. Preview and staging disallow all.
} else if (!/^Disallow: \/$/m.test(robots) && origin.startsWith("https://")) {
  note(`robots.txt ${JSON.stringify(robots)}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", (route) => {
    if (isGa(route.request().url())) return route.abort();
    return route.continue();
  });

  async function visit(pathname, viewport) {
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    const response = await page.goto(`${origin}${pathname}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (!response || response.status() !== 200) note(`${pathname} ${viewport.width}x${viewport.height} status ${response?.status()}`);
    const overflow = await page.evaluate(() => {
      const root = document.documentElement;
      return { overflow: root.scrollWidth > root.clientWidth + 1, scrollWidth: root.scrollWidth, clientWidth: root.clientWidth };
    });
    if (overflow.overflow) {
      note(`${pathname} ${viewport.width}x${viewport.height} overflow ${overflow.scrollWidth} > ${overflow.clientWidth}`);
    }
    if (consoleErrors.length > 0) {
      note(`${pathname} ${viewport.width}x${viewport.height} console ${consoleErrors.join(" | ")}`);
    }
    await page.close();
  }

  for (const page of pages) {
    await visit(page.path, { width: 1280, height: 720 });
    await visit(page.path, { width: 390, height: 844 });
  }
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 960, height: 600 },
    { width: 640, height: 360 },
    { width: 390, height: 844 },
  ]) {
    await visit("/", viewport);
  }

  const home = await context.newPage();
  await home.setViewportSize({ width: 640, height: 360 });
  await home.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await home.waitForSelector("#title-settings", { timeout: 20_000 });
  const footer = await home.evaluate(() => {
    const links = [...document.querySelectorAll("#title-footer a")].map((node) => (node.textContent ?? "").trim());
    const settings = document.querySelector("#title-settings");
    const card = document.querySelector("#title-card");
    const footerBox = document.querySelector("#title-footer")?.getBoundingClientRect();
    const settingsBox = settings?.getBoundingClientRect();
    const cardBox = card?.getBoundingClientRect();
    const settingsVisible =
      settingsBox && cardBox ? settingsBox.top >= cardBox.top - 1 && settingsBox.bottom <= cardBox.bottom + 1 : false;
    const overlap =
      settingsVisible && footerBox && settingsBox
        ? !(
            footerBox.right < settingsBox.left ||
            footerBox.left > settingsBox.right ||
            footerBox.bottom < settingsBox.top ||
            footerBox.top > settingsBox.bottom
          )
        : false;
    return { links, overlap };
  });
  if (footer.links.join(",") !== "Guide,Arenas,Mutators,Daily,Changelog,Press") {
    note(`footer order ${footer.links.join(",")}`);
  }
  if (footer.overlap) note("640x360 footer overlaps Settings");
  await home.close();

  const daily = await context.newPage();
  await daily.goto(`${origin}/daily/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  for (const row of MUTATORS) {
    const href = await daily.locator(`a[href="${PROD_ORIGIN}/mutators/${row.id}/"]`).count();
    if (href < 1) note(`/daily/ missing ${row.name} link`);
  }
  await daily.close();

  for (const pathname of ["/guide/", "/press/", "/arenas/", "/daily/", "/changelog/"]) {
    const page = await context.newPage();
    await page.goto(`${origin}${pathname}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const has = await page.locator(`a[href="${PROD_ORIGIN}/mutators/"]`).count();
    if (has < 1) note(`${pathname} missing Mutators nav`);
    await page.close();
  }
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.error(`${errors.length} preview mutator checks failed`);
  process.exit(1);
}
console.log("preview mutators checks passed");
