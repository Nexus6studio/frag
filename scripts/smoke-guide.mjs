// Served /guide/ page. DOM measurements only: type size, overflow, alt text.

import { PROD_ORIGIN } from "../src/challenge.ts";

const REQUIRED_FAQ = [
  ["Is FRAG free?", "Yes, it's free in the browser with no download or account."],
  ["Does it work on a phone or tablet?", "No. FRAG needs a keyboard and mouse, or a controller. Touch alone can't play."],
  [
    "Can I use a controller?",
    "Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before.",
  ],
  ["Is it Quake?", "No. It's an original game inspired by classic arena shooters, with no id code or assets."],
  ["Is there gore?", "Yes, blood and gibs on fictional enemies only, with a warning before play."],
  ["Does it save my scores?", "Yes, on this device only."],
];

async function assertGuidePage(browser, origin, errors, viewport) {
  const label = `guide ${viewport.width}x${viewport.height}`;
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
    const response = await page.goto(`${origin}/guide/`, { waitUntil: "load", timeout: 15_000 });
    if (!response || response.status() !== 200) errors.push(`${label}: status ${response?.status()}`);
    const finalUrl = page.url();
    if (!finalUrl.endsWith("/guide/") && !finalUrl.endsWith("/guide/index.html")) {
      errors.push(`${label}: url ${finalUrl}`);
    }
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
      const script = document.querySelector('script[type="application/ld+json"]');
      let linked = [];
      let type = "";
      try {
        const data = JSON.parse(script?.textContent ?? "");
        type = data["@type"] ?? "";
        linked = (data.mainEntity ?? []).map((entry) => [entry.name ?? "", entry.acceptedAnswer?.text ?? ""]);
      } catch (error) {
        type = error instanceof Error ? error.message : "json";
      }
      const visible = [...document.querySelectorAll("#faq h3")].map((heading) => {
        const answer = heading.nextElementSibling;
        return [(heading.textContent ?? "").trim(), (answer?.textContent ?? "").trim()];
      });
      const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
      const ogUrl = document.querySelector('meta[property="og:url"]')?.getAttribute("content") ?? "";
      const ogImage = document.querySelector('meta[property="og:image"]')?.getAttribute("content") ?? "";
      return {
        overflow: root.scrollWidth > root.clientWidth + 1,
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        small,
        imgs,
        type,
        linked,
        visible,
        title: document.title,
        canonical,
        ogUrl,
        ogImage,
        game: document.querySelector("#title-play") !== null || document.querySelector("#app-shell") !== null,
        ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
      };
    });
    if (layout.game) errors.push(`${label}: served the game`);
    if (layout.ga) errors.push(`${label}: analytics tag`);
    if (layout.overflow) errors.push(`${label}: horizontal overflow ${layout.scrollWidth} > ${layout.clientWidth}`);
    if (layout.small.length > 0) errors.push(`${label}: text under 14px ${layout.small.join(", ")}`);
    if (layout.imgs.length !== 4) errors.push(`${label}: expected 4 images, saw ${layout.imgs.length}`);
    for (const img of layout.imgs) {
      if (!img.alt || !img.alt.trim()) errors.push(`${label}: img missing alt ${img.src}`);
      if (!(img.width > 0)) errors.push(`${label}: img failed to load ${img.src}`);
    }
    if (layout.type !== "FAQPage") errors.push(`${label}: JSON-LD ${layout.type}`);
    if (JSON.stringify(layout.visible) !== JSON.stringify(layout.linked)) {
      errors.push(`${label}: FAQ JSON-LD does not match the visible text`);
    }
    if (JSON.stringify(layout.visible) !== JSON.stringify(REQUIRED_FAQ)) {
      errors.push(`${label}: FAQ text drifted`);
    }
    const guideUrl = `${PROD_ORIGIN}/guide/`;
    if (layout.canonical !== guideUrl) errors.push(`${label}: canonical ${layout.canonical}`);
    if (layout.ogUrl !== guideUrl) errors.push(`${label}: og:url ${layout.ogUrl}`);
    if (layout.ogImage !== `${PROD_ORIGIN}/og/atrium.png`) errors.push(`${label}: og:image ${layout.ogImage}`);
    if (layout.title !== "FRAG — free cyberpunk browser FPS guide, controls, and weapons") {
      errors.push(`${label}: title ${layout.title}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    errors.push(`${label}: ${message}`);
  } finally {
    await page.close();
  }
  if (consoleErrors.length > 0) errors.push(`${label}: console ${consoleErrors.join(" | ")}`);
  if (third.length > 0) errors.push(`${label}: third-party ${[...new Set(third)].join(", ")}`);
}

export async function assertGuide(browser, origin, errors) {
  const sitemap = await fetch(`${origin}/sitemap.xml`);
  const xml = await sitemap.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const wanted = [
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
  ];
  if (sitemap.status !== 200 || locs.join("\n") !== wanted.join("\n")) {
    errors.push(`sitemap locs ${locs.join(" ")} status ${sitemap.status}`);
  }
  const llms = await fetch(`${origin}/llms.txt`);
  const llmsBody = await llms.text();
  if (llms.status !== 200 || !llmsBody.includes(`${PROD_ORIGIN}/guide/`)) {
    errors.push("llms.txt does not name /guide/");
  }
  await assertGuidePage(browser, origin, errors, { width: 1280, height: 720 });
  await assertGuidePage(browser, origin, errors, { width: 390, height: 844 });
}
