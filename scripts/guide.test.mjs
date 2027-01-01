import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { challengeVerdict, PROD_ORIGIN } from "../src/challenge.ts";
import { playerControlLines } from "../src/controls.ts";
import { llmsTxt, pressPage, sitemapXml } from "../src/crawl.ts";
import { streakAtRiskLine } from "../src/daily.ts";
import { GUIDE_DESCRIPTION, GUIDE_FAQ, GUIDE_TITLE, GUIDE_URL, guideJsonLd, guidePage } from "../src/guide.ts";
import { serviceWorkerSource } from "../src/sw-doc.ts";
import { WISP_TELEGRAPH } from "../src/wisp.ts";

const root = path.resolve(import.meta.dirname, "..");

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

function faqPairs(html) {
  const block = html.split('<section id="faq">')[1]?.split("</section>")[0] ?? "";
  return [...block.matchAll(/<h3>([^<]*)<\/h3><p>([^<]*)<\/p>/g)].map((match) => [match[1], match[2]]);
}

function controlLines(html) {
  const block = html.split('<ul id="controls">')[1]?.split("</ul>")[0] ?? "";
  return [...block.matchAll(/<li>([^<]*)<\/li>/g)].map((match) => match[1]);
}

test("the guide FAQ matches its JSON-LD and the required answers", () => {
  assert.ok(GUIDE_FAQ.length >= 5 && GUIDE_FAQ.length <= 7);
  const html = guidePage();
  const visible = faqPairs(html);
  const data = JSON.parse(guideJsonLd());
  assert.equal(data["@type"], "FAQPage");
  const linked = data.mainEntity.map((entry) => [entry.name, entry.acceptedAnswer.text]);
  assert.deepEqual(visible, linked);
  assert.deepEqual(visible, REQUIRED_FAQ);
  assert.equal(html.includes(guideJsonLd()), true);
  assert.match(html, new RegExp(`rel="canonical" href="${GUIDE_URL.replace(/[.]/g, "\\.")}"`));
  assert.match(html, new RegExp(`property="og:url" content="${GUIDE_URL.replace(/[.]/g, "\\.")}"`));
  assert.match(html, new RegExp(`property="og:image" content="${PROD_ORIGIN.replace(/[.]/g, "\\.")}/og/atrium\\.png"`));
  assert.match(html, new RegExp(`<title>${GUIDE_TITLE}</title>`));
  assert.match(html, new RegExp(`name="description" content="${GUIDE_DESCRIPTION.replace(/[.]/g, "\\.")}"`));
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /googletagmanager|google-analytics|gtag\(/i);
  assert.doesNotMatch(html, /localStorage|sessionStorage/);
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
  assert.equal(imgs.length, 4);
  for (const img of imgs) assert.match(img, /alt="[^"]+"/);
});

test("the guide controls match playerControlLines and the tips stay tied to the code", () => {
  const html = guidePage();
  assert.deepEqual(controlLines(html), [...playerControlLines()]);
  assert.match(
    html,
    /<\/ul>\s*<p>Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses\. Standard layout, such as Xbox or PlayStation controllers\.<\/p>/,
  );
  assert.ok(WISP_TELEGRAPH > 0);
  assert.match(html, /a glow announces the burst/);
  assert.match(html, /flechette carbine/);
  assert.match(html, /ARC-4 Scattergun/);
  assert.match(html, /1 \/ 2 \/ Q \/ Scroll swap/);
  const enforcer = fs.readFileSync(path.join(root, "src/enforcer.ts"), "utf8");
  assert.match(enforcer, /a round stops on a wall/);
  assert.match(html, /a wall stops its stun-blaster/);
  const rusher = fs.readFileSync(path.join(root, "src/rusher.ts"), "utf8");
  assert.match(rusher, /during the windup is a miss/);
  assert.match(html, /strafing out of reach during that windup makes the lunge miss/);
  assert.equal(streakAtRiskLine(1, false), null);
  assert.match(streakAtRiskLine(2, false) ?? "", /play today to keep it/);
  assert.match(streakAtRiskLine(2, true) ?? "", /Come back tomorrow/);
  assert.match(html, /play today to keep it/);
  assert.match(html, /come back tomorrow/);
  assert.equal(challengeVerdict({ frags: 2, wave: 3 }, { beat: 1, wave: 1 }), "Challenge beaten");
  assert.equal(challengeVerdict({ frags: 0, wave: 1 }, { beat: 2, wave: 1 }), "Challenge missed");
  assert.match(html, /Challenge beaten or Challenge missed/);
  assert.match(html, /Contains blood and gibs on fictional enemies/);
  assert.match(html, /There is no last wave/);
});

test("crawl files name the guide and the footer link is in the title", () => {
  const locs = [...sitemapXml().matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locs, [
    `${PROD_ORIGIN}/`,
    `${PROD_ORIGIN}/press/`,
    GUIDE_URL,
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
  assert.match(llmsTxt(), new RegExp(`Guide: ${GUIDE_URL.replace(/[.]/g, "\\.")}`));
  assert.match(pressPage(), new RegExp(`href="${GUIDE_URL.replace(/[.]/g, "\\.")}">Guide</a>`));
  const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const footer = index.split('id="title-footer"')[1]?.split("</p>")[0] ?? "";
  const footerLinks = [...footer.matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((match) => ({
    attrs: match[1],
    text: match[2],
  }));
  assert.deepEqual(
    footerLinks.map((link) => link.text),
    ["Guide", "Arenas", "Mutators", "Daily", "Changelog", "Press"],
  );
  assert.match(footerLinks[0].attrs, /id="title-guide"/);
  assert.match(footerLinks[0].attrs, /href="\/guide\/"/);
  assert.match(footerLinks[1].attrs, /href="\/arenas\/"/);
  assert.match(footerLinks[2].attrs, /href="\/mutators\/"/);
  assert.match(footerLinks[3].attrs, /href="\/daily\/"/);
  assert.match(footerLinks[4].attrs, /href="\/changelog\/"/);
  assert.match(footerLinks[5].attrs, /href="\/press\/"/);
  const portal = guidePage(true);
  assert.match(portal, /src="\.\.\/press\/atrium\.webp"/);
  assert.doesNotMatch(portal, /src="\/press\//);
  assert.doesNotMatch(portal, /src="\/og\//);
  assert.match(portal, /This packaged copy does not install/);
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.navigationFallback, undefined);
  assert.equal(config.responseOverrides["404"].rewrite, "/404.html");
  assert.equal(config.responseOverrides["404"].statusCode, 404);
  const hash = crypto.createHash("sha256").update(guideJsonLd(), "utf8").digest("base64");
  assert.ok(config.globalHeaders["Content-Security-Policy"].includes(`'sha256-${hash}'`));
  const sw = serviceWorkerSource("abc1234", ["/"]);
  assert.match(sw, /"\/guide\/"/);
  assert.equal(sw.includes('"/guide"'), true);
  assert.doesNotMatch(sw, /PRECACHE = \["\/guide/);
});

test("the guide snippet title and description are the search copy", () => {
  const title = "FRAG — free cyberpunk browser FPS guide, controls, and weapons";
  const description =
    "Play FRAG, a free cyberpunk browser FPS with two levels, two weapons, and daily mutators. Nothing to install, no account. Keyboard and mouse, or a controller.";
  assert.equal(GUIDE_TITLE, title);
  assert.equal(GUIDE_DESCRIPTION, description);
  const html = guidePage();
  assert.match(html, new RegExp(`<title>${title}</title>`));
  assert.match(html, new RegExp(`name="description" content="${description.replace(/[.]/g, "\\.")}"`));
  assert.match(html, new RegExp(`property="og:title" content="${title}"`));
  assert.match(html, new RegExp(`property="og:description" content="${description.replace(/[.]/g, "\\.")}"`));
  assert.match(html, new RegExp(`name="twitter:title" content="${title}"`));
  assert.match(html, new RegExp(`name="twitter:description" content="${description.replace(/[.]/g, "\\.")}"`));
  assert.match(html, /rel="canonical" href="https:\/\/frag\.n6s\.ai\/guide\/"/);
  assert.match(html, /Contains blood and gibs on fictional enemies, plus flashing lights\./);
});

test("slashless page paths 301 to the trailing-slash canonical", () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, "public/staticwebapp.config.json"), "utf8"));
  assert.equal(config.trailingSlash, "auto");
  const pairs = [
    ["/guide", "/guide/"],
    ["/press", "/press/"],
    ["/arenas", "/arenas/"],
    ["/daily", "/daily/"],
    ["/changelog", "/changelog/"],
    ["/mutators", "/mutators/"],
    ["/mutators/low-grav", "/mutators/low-grav/"],
    ["/mutators/glass", "/mutators/glass/"],
    ["/mutators/rushers", "/mutators/rushers/"],
    ["/mutators/overcharge", "/mutators/overcharge/"],
    ["/mutators/blackout", "/mutators/blackout/"],
  ];
  for (const [from, to] of pairs) {
    const found = config.routes.find((entry) => entry.route === from);
    assert.ok(found, from);
    assert.equal(found.redirect, to);
    assert.equal(found.statusCode, 301);
    const canonical = config.routes.find((entry) => entry.route === to);
    assert.equal(canonical?.redirect, undefined, to);
  }
  const assets = config.routes.find((entry) => entry.route === "/assets/*");
  assert.equal(assets.headers["Cache-Control"], "public, max-age=31536000, immutable");
  const sw = config.routes.find((entry) => entry.route === "/sw.js");
  assert.equal(sw.headers["Cache-Control"], "no-cache");
  assert.equal(config.navigationFallback, undefined);
});
