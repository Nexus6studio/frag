// Preview checks for the real 404, crawlable favicon, and home social tags.
// Usage: node scripts/preview-seo.mjs https://<pull-request-preview>

import { chromium } from "playwright";

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!origin.startsWith("https://")) {
  console.error("usage: node scripts/preview-seo.mjs https://<pull-request-preview>");
  process.exit(2);
}

const errors = [];

function note(message) {
  errors.push(message);
  console.error(message);
}

async function resolves(pathname) {
  const response = await fetch(`${origin}${pathname}`, { redirect: "manual" });
  if (response.status === 200) return response;
  if (response.status === 301 || response.status === 302) {
    const next = new URL(response.headers.get("location") ?? "", origin);
    const followed = await fetch(next, { redirect: "manual" });
    if (followed.status !== 200) note(`${pathname} redirected to ${next.pathname} status ${followed.status}`);
    return followed;
  }
  note(`${pathname} status ${response.status}`);
  return response;
}

const missing = await fetch(`${origin}/this-page-is-not-real`, { redirect: "manual" });
const missingBody = await missing.text();
if (missing.status !== 404) note(`unknown path status ${missing.status}`);
if (!/name="robots" content="noindex"/.test(missingBody)) note("404 page is missing noindex");
if (/rel="canonical"/i.test(missingBody)) note("404 page has a canonical");
if (/id="title-play"|id="app-shell"/.test(missingBody)) note("404 page served the game");

for (const pathname of ["/", "/press/", "/guide/", "/press", "/guide", "/favicon.ico", "/favicon-48.png", "/sw.js", "/manifest.webmanifest"]) {
  await resolves(pathname);
}

const home = await (await fetch(`${origin}/`)).text();
for (const snippet of [
  'property="og:title" content="FRAG — free cyberpunk browser FPS"',
  'property="og:type" content="website"',
  'property="og:site_name" content="FRAG by Nexus6Studio"',
  'property="og:image:alt" content="FRAG: the Atrium arena"',
  'name="twitter:title" content="FRAG — free cyberpunk browser FPS"',
  'name="twitter:image:alt" content="FRAG: the Atrium arena"',
  '<a href="/press/">Press</a>',
  'rel="icon" href="/favicon-48.png" sizes="48x48" type="image/png"',
]) {
  if (!home.includes(snippet)) note(`home missing ${snippet}`);
}

const sw = await fetch(`${origin}/sw.js`);
if (!/javascript/.test(sw.headers.get("content-type") ?? "")) note(`sw.js type ${sw.headers.get("content-type")}`);
const manifest = await fetch(`${origin}/manifest.webmanifest`);
if (!/manifest/.test(manifest.headers.get("content-type") ?? "")) {
  note(`manifest type ${manifest.headers.get("content-type")}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: "allow" });
  for (const pathname of ["/", "/press/", "/guide/", "/this-page-is-not-real"]) {
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    const response = await page.goto(`${origin}${pathname}`, { waitUntil: "load", timeout: 30_000 });
    const status = response?.status() ?? 0;
    if (pathname === "/this-page-is-not-real") {
      if (status !== 404) note(`${pathname} browser status ${status}`);
    } else if (status !== 200) note(`${pathname} browser status ${status}`);
    const unexpected = consoleErrors.filter((line) => {
      if (pathname !== "/this-page-is-not-real") return true;
      return !/Failed to load resource: the server responded with a status of 404/.test(line);
    });
    if (unexpected.length > 0) note(`${pathname} console ${unexpected.join(" | ")}`);
    if (pathname === "/") {
      const script = await page.evaluate(async () => {
        if (!("serviceWorker" in navigator)) return "missing";
        const ready = await navigator.serviceWorker.ready;
        return ready.active?.scriptURL ?? "inactive";
      });
      if (!String(script).endsWith("/sw.js")) note(`service worker ${script}`);
    }
    await page.close();
  }
  await context.close();
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.error(`preview seo failed: ${errors.length}`);
  process.exit(1);
}
console.log(`preview seo passed for ${origin}`);
