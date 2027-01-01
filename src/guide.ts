// Static /guide/ page. Same build path as the press page: a string emitted
// into dist, no game bundle. Copy is limited to behavior in this tree.
// Numbers that are not read from code are left out.

import { PROD_ORIGIN } from "./challenge.ts";
import { playerControlLines } from "./controls.ts";

export const GUIDE_URL = `${PROD_ORIGIN}/guide/`;

const GAME_URL = `${PROD_ORIGIN}/`;
const PRESS_URL = `${PROD_ORIGIN}/press/`;
const ARENAS_URL = `${PROD_ORIGIN}/arenas/`;
const DAILY_URL = `${PROD_ORIGIN}/daily/`;
const MUTATORS_URL = `${PROD_ORIGIN}/mutators/`;
const CHANGELOG_URL = `${PROD_ORIGIN}/changelog/`;
const KEY_ART = `${PROD_ORIGIN}/og/atrium.png`;

export const GUIDE_TITLE = "FRAG — free cyberpunk browser FPS guide, controls, and weapons";
export const GUIDE_DESCRIPTION =
  "Play FRAG, a free cyberpunk browser FPS with two levels, two weapons, and daily mutators. Nothing to install, no account. Keyboard and mouse, or a controller.";

const CONTROLLER_LINE =
  "Controller: left stick moves, right stick looks, A jumps, RT fires, LT charges the burst, LB and RB swap weapons, Start pauses. Standard layout, such as Xbox or PlayStation controllers.";

/** Visible Q&A. The JSON-LD is built from this same list. */
export const GUIDE_FAQ: ReadonlyArray<readonly [string, string]> = [
  ["Is FRAG free?", "Yes, it's free in the browser with no download or account."],
  ["Does it work on a phone or tablet?", "No. FRAG needs a keyboard and mouse, or a controller. Touch alone can't play."],
  [
    "Can I use a controller?",
    "Yes. Connect an Xbox, PlayStation, or other standard controller before or during play. Look sensitivity and invert Y are in Settings once a controller is connected. Keyboard and mouse work the same as before.",
  ],
  [
    "Is it Quake?",
    "No. It's an original game inspired by classic arena shooters, with no id code or assets.",
  ],
  ["Is there gore?", "Yes, blood and gibs on fictional enemies only, with a warning before play."],
  ["Does it save my scores?", "Yes, on this device only."],
];

const SHOTS: ReadonlyArray<readonly [string, string]> = [
  ["/press/atrium.webp", "In-engine view of the Atrium from the south concourse"],
  ["/press/atrium-well.webp", "In-engine view from the Atrium well toward a drone"],
  ["/press/yard.webp", "In-engine view of the Coolant Yard toward the booth"],
  ["/press/yard-trench.webp", "In-engine view of a Coolant Yard trench"],
];

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function guideJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: GUIDE_FAQ.map(([name, text]) => ({
      "@type": "Question",
      name,
      acceptedAnswer: { "@type": "Answer", text },
    })),
  });
}

export function guidePage(portal = false): string {
  const shotSrc = (src: string): string => {
    if (!portal) return src;
    return `../press/${src.slice(src.lastIndexOf("/") + 1)}`;
  };
  const shots = SHOTS.map(
    ([src, alt]) =>
      `<figure><img src="${shotSrc(src)}" width="1280" height="720" alt="${alt}"><figcaption>${alt}</figcaption></figure>`,
  ).join("");
  const controls = playerControlLines()
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");
  const faq = GUIDE_FAQ.map(
    ([question, answer]) => `<h3>${escapeHtml(question)}</h3><p>${escapeHtml(answer)}</p>`,
  ).join("");
  const install = portal
    ? `Play on ${PROD_ORIGIN} needs nothing to install. The browser can also install that site, and the installed copy still opens offline. This packaged copy does not install.`
    : "Play needs nothing to install. The browser can also install this site, and the installed copy still opens offline.";
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${GUIDE_TITLE}</title>
    <meta name="description" content="${GUIDE_DESCRIPTION}" />
    <link rel="canonical" href="${GUIDE_URL}" />
    <meta property="og:title" content="${GUIDE_TITLE}" />
    <meta property="og:description" content="${GUIDE_DESCRIPTION}" />
    <meta property="og:url" content="${GUIDE_URL}" />
    <meta property="og:image" content="${KEY_ART}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${GUIDE_TITLE}" />
    <meta name="twitter:description" content="${GUIDE_DESCRIPTION}" />
    <meta name="twitter:image" content="${KEY_ART}" />
    <script type="application/ld+json">${guideJsonLd()}</script>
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
      h3 { margin: 18px 0 4px; font-size: 18px; line-height: 1.3; }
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
    </style>
  </head>
  <body>
    <main>
      <p class="eyebrow">Guide</p>
      <h1>FRAG</h1>
      <p class="by">by Nexus6Studio</p>
      <p>${GUIDE_DESCRIPTION}</p>
      <p><a class="play" href="${GAME_URL}">Play now</a><a href="${PRESS_URL}">Press</a> <a href="${ARENAS_URL}">Arenas</a> <a href="${MUTATORS_URL}">Mutators</a> <a href="${DAILY_URL}">Daily</a> <a href="${CHANGELOG_URL}">Changelog</a></p>
      <h2>How to play</h2>
      <p>The title warns you before play: Contains blood and gibs on fictional enemies, plus flashing lights.</p>
      <p>Click Play to start. That click asks the browser to lock the mouse pointer.</p>
      <p>Waves keep coming. There is no last wave.</p>
      <p>When you die, the recap shows the wave, the frags, and the time. Click the recap to restart.</p>
      <h2>Controls</h2>
      <ul id="controls">${controls}</ul>
      <p>${CONTROLLER_LINE}</p>
      <h2>Weapons</h2>
      <p>flechette carbine with a charged pierce burst. Left mouse fires. Right mouse charges the burst. Key 1 selects it.</p>
      <p>ARC-4 Scattergun. Left mouse fires a close blast. Right mouse does nothing on this weapon. Key 2 selects it. Q and the mouse wheel swap weapons.</p>
      <h2>Enemies</h2>
      <ul>
        <li>WISP-4 drone. It hovers and fires a plasma burst, and a glow announces the burst.</li>
        <li>UNIT-7 Hound. It walks in armor, and a wall stops its stun-blaster.</li>
        <li>Cyber-Ganger Rusher. It lunges after a windup, and strafing out of reach during that windup makes the lunge miss.</li>
      </ul>
      <h2>Levels</h2>
      <p>The Atrium. An enclosed arena with a central well, a concourse, catwalks, ramps, and stairs. Falling through the floor respawns you on the south concourse.</p>
      <p>The Coolant Yard. An open rooftop with coolant trenches, tanks, a raised control booth, and one jump pad.</p>
      <h2>Daily challenge and streaks</h2>
      <p>Daily picks the level and the seed from the UTC date, so every browser plays the same arena that day. The streak is saved on this device when that run ends. From a streak of two, the title tells you to play today to keep it. After you do, it tells you to come back tomorrow.</p>
      <h2>Challenge links</h2>
      <p>A challenge link can set level, seed, beat, and wave. Beat is the frag count to reach, and wave is the wave to reach. The recap says Challenge beaten or Challenge missed. A link can also set daily to a UTC date.</p>
      <h2>Install and offline play</h2>
      <p>${install}</p>
      <h2>Screenshots</h2>
      ${shots}
      <h2>FAQ</h2>
      <section id="faq">${faq}</section>
    </main>
  </body>
</html>
`;
}
