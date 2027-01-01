// Static /arenas/ page. Same build path as the guide and press pages: a string
// emitted into dist, no game bundle. Copy is limited to behavior in this tree.

import { PROD_ORIGIN } from "./challenge.ts";
import { MEDAL_TABLE } from "./medals.ts";

export const ARENAS_URL = `${PROD_ORIGIN}/arenas/`;
export const ARENAS_TITLE = "FRAG — arenas and enemies";
export const ARENAS_DESCRIPTION =
  "FRAG levels, enemies, and medal thresholds. The Atrium and the Coolant Yard. Keyboard and mouse, or a controller.";

const GAME_URL = `${PROD_ORIGIN}/`;
const GUIDE_URL = `${PROD_ORIGIN}/guide/`;
const PRESS_URL = `${PROD_ORIGIN}/press/`;
const DAILY_URL = `${PROD_ORIGIN}/daily/`;
const MUTATORS_URL = `${PROD_ORIGIN}/mutators/`;
const CHANGELOG_URL = `${PROD_ORIGIN}/changelog/`;
const KEY_ART = `${PROD_ORIGIN}/og-arenas.png`;
const KEY_ART_ALT = "FRAG arenas: the Atrium, the Coolant Yard, and Bronze, Silver, and Gold medals";
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

const SHOTS: ReadonlyArray<readonly [string, string]> = [
  ["/press/atrium.webp", "In-engine view of the Atrium from the south concourse"],
  ["/press/atrium-well.webp", "In-engine view from the Atrium well toward a drone"],
  ["/press/yard.webp", "In-engine view of the Coolant Yard toward the booth"],
  ["/press/yard-trench.webp", "In-engine view of a Coolant Yard trench"],
];

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function arenasJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: ARENAS_TITLE,
        url: ARENAS_URL,
        description: ARENAS_DESCRIPTION,
        isPartOf: { "@type": "WebSite", name: "FRAG", url: GAME_URL },
      },
      {
        "@type": "ItemList",
        name: "FRAG levels and enemies",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "the Atrium", url: `${GAME_URL}?level=atrium` },
          { "@type": "ListItem", position: 2, name: "the Coolant Yard", url: `${GAME_URL}?level=yard` },
          { "@type": "ListItem", position: 3, name: "WISP-4 drone" },
          { "@type": "ListItem", position: 4, name: "UNIT-7 Hound" },
          { "@type": "ListItem", position: 5, name: "Cyber-Ganger Rusher" },
        ],
      },
    ],
  });
}

export function arenasPage(portal = false): string {
  const shotSrc = (src: string): string => {
    if (!portal) return src;
    return `../press/${src.slice(src.lastIndexOf("/") + 1)}`;
  };
  const shots = SHOTS.map(
    ([src, alt]) =>
      `<figure><img src="${shotSrc(src)}" width="1280" height="720" alt="${alt}"><figcaption>${alt}</figcaption></figure>`,
  ).join("");
  const medals = (
    [
      ["the Atrium", MEDAL_TABLE.atrium],
      ["the Coolant Yard", MEDAL_TABLE.yard],
    ] as const
  )
    .map(
      ([name, row]) =>
        `<tr><th>${escapeHtml(name)}</th><td>${row.bronze}</td><td>${row.silver}</td><td>${row.gold}</td></tr>`,
    )
    .join("");
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${ARENAS_TITLE}</title>
    <meta name="description" content="${ARENAS_DESCRIPTION}" />
    <link rel="canonical" href="${ARENAS_URL}" />
    <meta property="og:title" content="${ARENAS_TITLE}" />
    <meta property="og:description" content="${ARENAS_DESCRIPTION}" />
    <meta property="og:url" content="${ARENAS_URL}" />
    <meta property="og:image" content="${KEY_ART}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${KEY_ART_ALT}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${ARENAS_TITLE}" />
    <meta name="twitter:description" content="${ARENAS_DESCRIPTION}" />
    <meta name="twitter:image" content="${KEY_ART}" />
    <script type="application/ld+json">${arenasJsonLd()}</script>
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
      p, li { margin: 0 0 12px; }
      ul { margin: 0 0 12px; padding-left: 1.2rem; }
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
        margin: 4px 12px 8px 0;
        padding: 12px 18px;
        background: #f5a623;
        color: #111118;
        font-weight: 700;
        text-decoration: none;
      }
      a:focus-visible { outline: 2px solid #00e5ff; outline-offset: 3px; }
      img { display: block; width: 100%; max-width: 100%; height: auto; }
      figure { margin: 0 0 18px; }
      figcaption { margin-top: 6px; color: #d5d8e2; font-size: 16px; }
      table { width: 100%; border-collapse: collapse; margin: 0 0 16px; background: #14151c; }
      th, td { text-align: left; padding: 10px 12px; border-top: 1px solid #2a3142; }
      th { color: #f5a623; font-weight: 700; }
    </style>
  </head>
  <body>
    <main>
      <p class="eyebrow">Arenas</p>
      <h1>FRAG</h1>
      <p class="by">by Nexus6Studio</p>
      <p>${CONTENT_WARNING}</p>
      <p><a class="play" href="${GAME_URL}">Play now</a></p>
      <p><a href="${GUIDE_URL}">Guide</a> <a href="${PRESS_URL}">Press</a> <a href="${MUTATORS_URL}">Mutators</a> <a href="${DAILY_URL}">Daily</a> <a href="${CHANGELOG_URL}">Changelog</a></p>
      <p>FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.</p>
      <h2>Levels</h2>
      <p>The Atrium. An enclosed arena with a central well, a concourse, catwalks, ramps, and stairs. Falling through the floor respawns you on the south concourse. <a href="${GAME_URL}?level=atrium">Play the Atrium</a>.</p>
      <p>The Coolant Yard. An open rooftop with coolant trenches, tanks, a raised control booth, and one jump pad. <a href="${GAME_URL}?level=yard">Play the Coolant Yard</a>.</p>
      <h2>Medal thresholds</h2>
      <p>A medal is the frag count on that level. Bronze, Silver, and Gold stay on this device.</p>
      <table>
        <thead><tr><th>Level</th><th>Bronze</th><th>Silver</th><th>Gold</th></tr></thead>
        <tbody>${medals}</tbody>
      </table>
      <h2>Enemies and weapon</h2>
      <ul>
        <li>WISP-4 drone. It hovers and fires a plasma burst, and a glow announces the burst.</li>
        <li>UNIT-7 Hound. It walks in armor, and a wall stops its stun-blaster.</li>
        <li>Cyber-Ganger Rusher. It lunges after a windup, and strafing out of reach during that windup makes the lunge miss.</li>
        <li>flechette carbine with a charged pierce burst. Left mouse fires. Right mouse charges the burst.</li>
        <li>ARC-4 Scattergun. Left mouse fires a close blast. Right mouse does nothing on this weapon. 1 / 2 / Q / Scroll swap weapons.</li>
      </ul>
      <h2>Screenshots</h2>
      ${shots}
    </main>
  </body>
</html>
`;
}
