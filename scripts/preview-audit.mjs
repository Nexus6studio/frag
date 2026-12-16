// Preview checks for the GA header change.
// Usage: node scripts/preview-audit.mjs https://<pull-request-preview>
// Google tag and collect requests are fulfilled locally with 204.

import { chromium } from "playwright";

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!origin.startsWith("https://")) {
  console.error("usage: node scripts/preview-audit.mjs https://<pull-request-preview>");
  process.exit(2);
}

const CONNECT_SRC =
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com https://www.google.com";
const PAGES = ["/", "/press/", "/guide/"];
const errors = [];

function note(message) {
  errors.push(message);
  console.error(message);
}

function isGa(url) {
  return url.includes("/gtag/js") || url.includes("/g/collect");
}

for (const pathname of PAGES) {
  const response = await fetch(`${origin}${pathname}`, { redirect: "manual" });
  const csp = response.headers.get("content-security-policy") ?? "";
  const referrer = response.headers.get("referrer-policy") ?? "";
  if (response.status !== 200) note(`${pathname} status ${response.status}`);
  if (!csp.includes(CONNECT_SRC)) note(`${pathname} CSP missing ${CONNECT_SRC}`);
  if (referrer !== "strict-origin-when-cross-origin") note(`${pathname} Referrer-Policy ${JSON.stringify(referrer)}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (isGa(url)) return route.fulfill({ status: 204, body: "" });
    return route.continue();
  });
  const homeGa = [];
  for (const pathname of PAGES) {
    const page = await context.newPage();
    const consoleErrors = [];
    const ga = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => {
      consoleErrors.push(error.message);
    });
    page.on("request", (request) => {
      if (isGa(request.url())) ga.push(request.url());
    });
    page.on("requestfailed", (request) => {
      if (!request.url().startsWith(origin) && !isGa(request.url())) note(`${pathname} failed ${request.url()}`);
    });
    const response = await page.goto(`${origin}${pathname}`, { waitUntil: "load", timeout: 30_000 });
    if (!response || response.status() !== 200) note(`${pathname} browser status ${response?.status()}`);
    if (pathname === "/") homeGa.push(...ga);
    else if (ga.join("\n") !== homeGa.join("\n")) {
      note(`${pathname} gtag requests differ from /: ${ga.join(" ") || "(none)"} vs ${homeGa.join(" ") || "(none)"}`);
    }
    const moduleSrc = await page.evaluate(() => {
      const script = [...document.scripts].find((item) => (item.src || "").includes("/assets/pageAnalytics"));
      return script ? script.src : "";
    });
    if (pathname === "/") {
      if (moduleSrc) note("/ loaded the press/guide analytics entry");
    } else if (!moduleSrc) {
      note(`${pathname} did not load the page analytics module`);
    } else {
      const bundle = await bundledGtag(moduleSrc);
      const consentAt = bundle.indexOf("consent");
      const gtagAt = bundle.indexOf("googletagmanager.com/gtag/js");
      if (!(consentAt >= 0 && gtagAt > consentAt)) note(`${pathname} gtag loader is not after consent`);
      if (!bundle.includes("G-CQ2QTB54NZ")) note(`${pathname} measurement id missing`);
    }
    if (consoleErrors.length > 0) note(`${pathname} console ${consoleErrors.join(" | ")}`);
    if (ga.length > 0) note(`${pathname} requested gtag on a non-production host`);
    await page.close();
  }
  await context.close();
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.error(`preview audit failed: ${errors.length}`);
  process.exit(1);
}
console.log(`preview audit passed for ${origin}`);

async function bundledGtag(entryUrl, seen = new Set()) {
  if (seen.has(entryUrl)) return "";
  seen.add(entryUrl);
  const text = await (await fetch(entryUrl)).text();
  let all = text;
  const base = new URL(entryUrl);
  for (const match of text.matchAll(/["'](\.\/[^"']+\.js)["']/g)) {
    all += `\n${await bundledGtag(new URL(match[1], base).href, seen)}`;
  }
  return all;
}
