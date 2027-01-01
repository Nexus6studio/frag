// Crawl files and the static press page. URLs come from PROD_ORIGIN so a
// staging build still names https://frag.n6s.ai. Only robots.txt changes
// when VITE_FRAG_NOINDEX=1.

import { ARENAS_URL } from "./arenas.ts";
import { PROD_ORIGIN } from "./challenge.ts";
import { CHANGELOG_URL, FEED_URL } from "./changelog.ts";
import { DAILY_PAGE_URL } from "./daily-page.ts";
import { GUIDE_URL } from "./guide.ts";
import { MUTATORS } from "./mutator.ts";
import { MUTATORS_URL, mutatorPageUrl } from "./mutators-page.ts";

export const PRESS_PITCH =
  "FRAG is a free first-person shooter that runs in a desktop browser, with nothing to install. You take a flechette carbine into the Atrium or the Coolant Yard and fight until you drop.";

const PRESS_DESCRIPTION =
  "FRAG is a free first-person shooter that runs in a desktop browser, with nothing to install.";

const PRESS_TITLE = "FRAG — press";

const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

const PRESS_URL = `${PROD_ORIGIN}/press/`;
const GAME_URL = `${PROD_ORIGIN}/`;
const KEY_ART = `${PROD_ORIGIN}/og/atrium.png`;

const PRIVACY_ASKED =
  "FRAG uses Google Analytics on frag.n6s.ai to count visits, plays, and installs, and players in the EU, UK, and Switzerland are asked first.";
const PRIVACY_LOCAL =
  "There are no ads and no accounts, and scores stay on your device.";

export function robotsTxt(noindex: boolean): string {
  if (noindex) return "User-agent: *\nDisallow: /\n";
  return `User-agent: *\nAllow: /\n\nSitemap: ${PROD_ORIGIN}/sitemap.xml\n`;
}

export function sitemapXml(lastmod = new Date().toISOString().slice(0, 10)): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastmod)) throw new Error(`sitemap lastmod ${lastmod}`);
  const urls = [
    GAME_URL,
    PRESS_URL,
    GUIDE_URL,
    ARENAS_URL,
    MUTATORS_URL,
    ...MUTATORS.map((row) => mutatorPageUrl(row.id)),
    DAILY_PAGE_URL,
    CHANGELOG_URL,
  ];
  const body = urls.map((loc) => `  <url><loc>${loc}</loc><lastmod>${lastmod}</lastmod></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function llmsTxt(): string {
  return [
    "# FRAG",
    "",
    PRESS_PITCH,
    "",
    "Levels: Atrium and Coolant Yard.",
    "",
    "Weapons: flechette carbine and ARC-4 Scattergun.",
    "",
    "Controls: WASD to move, mouse to look, Space to jump, left mouse to fire, right mouse for a charged burst, 1 / 2 / Q / Scroll to swap weapons, R to reload, Esc to pause, M to mute.",
    "",
    "Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses. Standard layout, such as Xbox or PlayStation controllers.",
    "",
    "Challenge links use ?level=&seed=&beat=&wave= and can add &daily=YYYY-MM-DD and &mutator=<id>.",
    "",
    "Weekly Gauntlet links use ?weekly=YYYY-Www and can add &beat=<total>.",
    "",
    "Daily mutators: Low Grav, Glass Cannon (player takes 1.5x, enemies take 2x), Rusher Rush, Overcharge, Blackout.",
    "",
    "Medals: Bronze, Silver, Gold. Atrium 15/35/60. Coolant Yard 12/30/50.",
    "",
    CONTENT_WARNING,
    "",
    "FRAG is made by Nexus6Studio.",
    "",
    `Play: ${GAME_URL}`,
    `Press: ${PRESS_URL}`,
    `Guide: ${GUIDE_URL}`,
    `Arenas: ${ARENAS_URL}`,
    `Mutators: ${MUTATORS_URL}`,
    ...MUTATORS.map((row) => `${row.name}: ${mutatorPageUrl(row.id)}`),
    `Daily: ${DAILY_PAGE_URL}`,
    `Changelog: ${CHANGELOG_URL}`,
    `Feed: ${FEED_URL}`,
    "",
  ].join("\n");
}

function pressJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "VideoGame",
    name: "FRAG",
    description: PRESS_PITCH,
    url: PRESS_URL,
    genre: "First-person shooter",
    gamePlatform: "Desktop browser",
    applicationCategory: "Game",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    author: { "@type": "Organization", name: "Nexus6Studio" },
    image: KEY_ART,
  });
}

const SHOTS: ReadonlyArray<readonly [string, string]> = [
  ["/press/atrium.webp", "In-engine view of the Atrium from the south concourse"],
  ["/press/atrium-well.webp", "In-engine view from the Atrium well toward a drone"],
  ["/press/yard.webp", "In-engine view of the Coolant Yard toward the booth"],
  ["/press/yard-trench.webp", "In-engine view of a Coolant Yard trench"],
];

export function pressPage(portal = false): string {
  const facts: ReadonlyArray<readonly [string, string]> = [
    ["Title", "FRAG"],
    ["Genre", "First-person shooter"],
    ["Platform", "Desktop browser"],
    ["Price", "Free"],
    ["Levels", "the Atrium and the Coolant Yard"],
    [
      "Controls",
      "WASD moves. The mouse looks. Space jumps. Left mouse fires, right mouse charges a burst, and R reloads. Esc pauses. M mutes. Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses. Standard layout, such as Xbox or PlayStation controllers.",
    ],
    ["Developer", "Nexus6Studio"],
    ["License", '<a href="https://github.com/Nexus6studio/frag">MIT</a>'],
    ["Source", '<a href="https://github.com/Nexus6studio/frag">https://github.com/Nexus6studio/frag</a>'],
  ];
  const factRows = facts
    .map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`)
    .join("");
  const shotSrc = (src: string): string => {
    if (!portal) return src;
    const name = src.slice(src.lastIndexOf("/") + 1);
    return src.startsWith("/og/") ? `../og/${name}` : `./${name}`;
  };
  const shots = SHOTS.map(
    ([src, alt]) =>
      `<figure><img src="${shotSrc(src)}" width="1280" height="720" alt="${alt}"><figcaption>${alt}</figcaption></figure>`,
  ).join("");
  const privacy = portal ? "This copy does not load analytics." : PRIVACY_ASKED;
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>FRAG — press</title>
    <meta name="description" content="${PRESS_DESCRIPTION}" />
    <link rel="canonical" href="${PRESS_URL}" />
    <meta property="og:title" content="${PRESS_TITLE}" />
    <meta property="og:description" content="${PRESS_DESCRIPTION}" />
    <meta property="og:url" content="${PRESS_URL}" />
    <meta property="og:image" content="${KEY_ART}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${PRESS_TITLE}" />
    <meta name="twitter:description" content="${PRESS_DESCRIPTION}" />
    <meta name="twitter:image" content="${KEY_ART}" />
    <script type="application/ld+json">${pressJsonLd()}</script>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%23111118'/%3E%3C/svg%3E" />
    <style>
      * { box-sizing: border-box; }
      html { font-size: 18px; }
      body {
        margin: 0;
        background: #0a0b10;
        color: #f4f6fb;
        font-family: ui-sans-serif, system-ui, sans-serif;
        line-height: 1.5;
        overflow-wrap: break-word;
      }
      main { width: 100%; max-width: 880px; margin: 0 auto; padding: 32px 16px 64px; }
      h1 { margin: 0; font-size: 40px; line-height: 1.1; letter-spacing: 0.06em; }
      h2 { margin: 28px 0 12px; font-size: 22px; line-height: 1.2; }
      p { margin: 0 0 12px; }
      a { color: #8ef6ff; }
      .eyebrow {
        margin: 0 0 8px;
        color: #f5a623;
        font-size: 16px;
        letter-spacing: 0.14em;
        text-transform: uppercase;
      }
      .by { margin: 8px 0 16px; color: #d5d8e2; }
      .play {
        display: inline-block;
        margin: 4px 0 8px;
        padding: 12px 18px;
        background: #f5a623;
        color: #111118;
        font-weight: 700;
        text-decoration: none;
      }
      a:focus-visible { outline: 2px solid #00e5ff; outline-offset: 3px; }
      .facts { margin: 0; }
      .facts div {
        display: grid;
        grid-template-columns: minmax(7rem, 9rem) minmax(0, 1fr);
        gap: 8px 16px;
        padding: 10px 0;
        border-top: 1px solid #2a3142;
      }
      dt { margin: 0; color: #f5a623; }
      dd { margin: 0; min-width: 0; }
      img { display: block; width: 100%; height: auto; }
      figure { margin: 0 0 18px; }
      figcaption { margin-top: 6px; color: #d5d8e2; font-size: 16px; }
    </style>
  </head>
  <body>
    <main>
      <p class="eyebrow">Press</p>
      <h1>FRAG</h1>
      <p class="by">by Nexus6Studio</p>
      <p>${PRESS_PITCH}</p>
      <p><a class="play" href="${GAME_URL}">Play now</a></p>
      <p><a href="${GUIDE_URL}">Guide</a> <a href="${PROD_ORIGIN}/arenas/">Arenas</a> <a href="${PROD_ORIGIN}/mutators/">Mutators</a> <a href="${PROD_ORIGIN}/daily/">Daily</a> <a href="${CHANGELOG_URL}">Changelog</a></p>
      <p>${CONTENT_WARNING}</p>
      <h2>Fact sheet</h2>
      <dl class="facts">${factRows}</dl>
      <h2>Key art</h2>
      <img src="${shotSrc("/og/atrium.png")}" width="1200" height="630" alt="FRAG key art of the Atrium">
      <h2>Screenshots</h2>
      ${shots}
      <h2>Privacy</h2>
      <p>${privacy}</p>
      <p>${PRIVACY_LOCAL}</p>
    </main>
  </body>
</html>
`;
}
