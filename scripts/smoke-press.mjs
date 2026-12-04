// Press page and crawl-file checks. Kept out of scripts/smoke.mjs so a
// harness-only change can merge without rewriting this flow.

import fs from "node:fs";
import path from "node:path";
import { PROD_ORIGIN } from "../src/challenge.ts";

const root = path.resolve(import.meta.dirname, "..");

async function assertServed(origin, errors, pathname, allowedTypes, inspect) {
  let response;
  try {
    response = await fetch(`${origin}${pathname}`);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${pathname}: ${message}`);
    return;
  }
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  const body = await response.text();
  const html = /<!doctype html/i.test(body) || /<html[\s>]/i.test(body);
  if (!response.ok) errors.push(`${pathname}: status ${response.status}`);
  if (html) errors.push(`${pathname}: HTML fallback`);
  if (!allowedTypes.some((item) => type.includes(item))) {
    errors.push(`${pathname}: content-type ${type || "missing"}`);
  }
  const problem = inspect(body);
  if (problem) errors.push(`${pathname}: ${problem}`);
}

async function capturePress(page, filename) {
  const targets = [path.join("/opt/cursor/artifacts", filename), path.join(root, "smoke-artifacts", filename)];
  let session = null;
  try {
    session = await page.context().newCDPSession(page);
    const shot = await Promise.race([
      session.send("Page.captureScreenshot", { format: "png" }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("cdp timeout")), 8_000)),
    ]);
    const bytes = Buffer.from(shot.data, "base64");
    for (const target of targets) {
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
        console.log(`press capture ${target}`);
      } catch (error) {
        const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
        console.log(`press capture ${filename} skipped at ${target}: ${message}`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.log(`press capture ${filename} skipped: ${message}`);
  } finally {
    if (session) await session.detach().catch(() => {});
  }
}

async function assertPressPage(browser, origin, errors, viewport, shot) {
  const label = `press ${viewport.width}x${viewport.height}`;
  const page = await browser.newPage({ viewport });
  const consoleErrors = [];
  const third = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => {
    consoleErrors.push(error.message);
  });
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:")) return;
    third.push(url);
  });
  try {
    const response = await page.goto(`${origin}/press/`, { waitUntil: "load", timeout: 15_000 });
    if (!response || response.status() !== 200) errors.push(`${label}: status ${response?.status()}`);
    const layout = await page.evaluate(() => {
      const root = document.documentElement;
      const small = [];
      for (const el of document.querySelectorAll("body *")) {
        if (!(el instanceof HTMLElement)) continue;
        if (!el.innerText || !el.innerText.trim()) continue;
        const size = Number.parseFloat(getComputedStyle(el).fontSize);
        if (!(size >= 14)) small.push(`${el.tagName.toLowerCase()} ${size}`);
      }
      const imgs = [...document.querySelectorAll("img")].map((img) => ({
        alt: img.getAttribute("alt"),
        src: img.getAttribute("src"),
        width: img.naturalWidth,
      }));
      return {
        overflow: root.scrollWidth > root.clientWidth + 1,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        small,
        imgs,
      };
    });
    if (layout.overflow) {
      errors.push(`${label}: horizontal overflow ${layout.scrollWidth} > ${layout.clientWidth}`);
    }
    if (layout.small.length > 0) errors.push(`${label}: text under 14px ${layout.small.join(", ")}`);
    if (layout.imgs.length < 5) errors.push(`${label}: expected 5 images, saw ${layout.imgs.length}`);
    for (const img of layout.imgs) {
      if (!img.alt || !img.alt.trim()) errors.push(`${label}: img missing alt ${img.src}`);
      if (!(img.width > 0)) errors.push(`${label}: img failed to load ${img.src}`);
    }
    await capturePress(page, shot);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: ${message}`);
  } finally {
    await page.close();
  }
  if (consoleErrors.length > 0) errors.push(`${label}: console ${consoleErrors.join(" | ")}`);
  if (third.length > 0) errors.push(`${label}: third-party ${[...new Set(third)].join(", ")}`);
}

export async function assertPress(browser, origin, errors) {
  const game = `${PROD_ORIGIN}/`;
  const press = `${PROD_ORIGIN}/press/`;
  await assertServed(origin, errors, "/sitemap.xml", ["application/xml", "text/xml"], (body) => {
    if (!body.includes(`<loc>${game}</loc>`) || !body.includes(`<loc>${press}</loc>`)) return "missing prod urls";
    return "";
  });
  await assertServed(origin, errors, "/robots.txt", ["text/plain"], (body) => {
    if (!new RegExp(`Sitemap:\\s*${PROD_ORIGIN.replace(/[.]/g, "\\.")}/sitemap\\.xml`).test(body)) {
      return "missing sitemap line";
    }
    if (/^Disallow:\s*\//m.test(body)) return "disallows the prod preview";
    return "";
  });
  await assertPressPage(browser, origin, errors, { width: 1280, height: 720 }, "press-desktop.png");
  await assertPressPage(browser, origin, errors, { width: 390, height: 844 }, "press-mobile.png");
}
