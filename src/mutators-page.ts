// Static /mutators/ pages. Same build path as /arenas/ and /daily/: strings
// emitted into dist, no game bundle. Names and effect text come from the
// mutator table and the Daily page effect lines.

import { PROD_ORIGIN } from "./challenge.ts";
import { MUTATOR_EFFECT } from "./daily-page.ts";
import type { LevelId } from "./level.ts";
import { MUTATORS, type MutatorId } from "./mutator.ts";

export const MUTATORS_URL = `${PROD_ORIGIN}/mutators/`;
export const MUTATORS_TITLE = "FRAG — mutators";
export const MUTATORS_DESCRIPTION =
  "FRAG mutators. Low Grav, Glass Cannon, Rusher Rush, Overcharge, and Blackout. Each page names the effect.";

const GAME_URL = `${PROD_ORIGIN}/`;
const DAILY_URL = `${PROD_ORIGIN}/daily/`;
const ARENAS_URL = `${PROD_ORIGIN}/arenas/`;
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const HOW_TO_PLAY =
  "Pick it in Free Play from the title mutator picker, or it comes up in the Daily on some days.";
const BOTH_LEVELS = "The Atrium and the Coolant Yard are both playable.";

const SUGGESTED_LEVEL: Record<MutatorId, LevelId> = {
  "low-grav": "atrium",
  glass: "atrium",
  rushers: "yard",
  overcharge: "yard",
  blackout: "atrium",
};

const LEVEL_NAME: Record<LevelId, string> = {
  atrium: "the Atrium",
  yard: "the Coolant Yard",
};

const PAGE_STYLE = `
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
      .card {
        display: block;
        margin: 0 0 12px;
        padding: 12px 16px;
        background: #14151c;
        color: #f4f6fb;
        text-decoration: none;
      }
      .card strong { color: #8ef6ff; }
`;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function mutatorById(id: string): (typeof MUTATORS)[number] | undefined {
  return MUTATORS.find((row) => row.id === id);
}

export function mutatorPageUrl(id: MutatorId): string {
  return `${PROD_ORIGIN}/mutators/${id}/`;
}

export function mutatorPageTitle(id: MutatorId): string {
  const row = mutatorById(id);
  if (!row) throw new Error(`mutator ${id}`);
  return `FRAG — ${row.name} mutator`;
}

export function mutatorPageDescription(id: MutatorId): string {
  const text = MUTATOR_EFFECT[id];
  if (text.length >= 160) throw new Error(`mutator description ${id}`);
  return text;
}

export function mutatorSuggestedLevel(id: MutatorId): LevelId {
  return SUGGESTED_LEVEL[id];
}

export function mutatorPlayUrl(id: MutatorId): string {
  return `${PROD_ORIGIN}/?level=${SUGGESTED_LEVEL[id]}&mutator=${id}`;
}

export function mutatorOgPath(id: MutatorId): string {
  return `/og/mutator-${id}.png`;
}

export function mutatorsIndexJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: MUTATORS_TITLE,
    url: MUTATORS_URL,
    description: MUTATORS_DESCRIPTION,
    isPartOf: { "@type": "WebSite", name: "FRAG", url: GAME_URL },
  });
}

export function mutatorPageJsonLd(id: MutatorId): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: mutatorPageTitle(id),
    url: mutatorPageUrl(id),
    description: mutatorPageDescription(id),
    isPartOf: { "@type": "WebSite", name: "FRAG", url: GAME_URL },
  });
}

function head(title: string, description: string, canonical: string, image: string, alt: string, jsonLd: string): string {
  return `    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${canonical}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${alt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${title}" />
    <meta name="twitter:description" content="${description}" />
    <meta name="twitter:image" content="${image}" />
    <script type="application/ld+json">${jsonLd}</script>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%23111118'/%3E%3C/svg%3E" />
    <style>${PAGE_STYLE}    </style>`;
}

export function mutatorsIndexPage(portal = false): string {
  void portal;
  const cards = MUTATORS.map((row) => {
    const href = mutatorPageUrl(row.id);
    return `<a class="card" href="${href}"><strong>${escapeHtml(row.name)}</strong> ${escapeHtml(MUTATOR_EFFECT[row.id])}</a>`;
  }).join("");
  const image = `${PROD_ORIGIN}/og/mutators.png`;
  const alt = "FRAG mutators: Low Grav, Glass Cannon, Rusher Rush, Overcharge, and Blackout";
  return `<!DOCTYPE html>
<html lang="en">
  <head>
${head(MUTATORS_TITLE, MUTATORS_DESCRIPTION, MUTATORS_URL, image, alt, mutatorsIndexJsonLd())}
  </head>
  <body>
    <main>
      <p class="eyebrow">Mutators</p>
      <h1>FRAG mutators</h1>
      <p class="by">by Nexus6Studio</p>
      <p>Each mutator changes one Free Play or Daily run.</p>
      <p><a href="${DAILY_URL}">Daily</a> <a href="${ARENAS_URL}">Arenas</a></p>
      ${cards}
    </main>
  </body>
</html>
`;
}

export function mutatorPage(id: MutatorId, portal = false): string {
  void portal;
  const row = mutatorById(id);
  if (!row) throw new Error(`mutator ${id}`);
  const others = MUTATORS.filter((item) => item.id !== id)
    .map((item) => `<a href="${mutatorPageUrl(item.id)}">${escapeHtml(item.name)}</a>`)
    .join(" ");
  const suggested = LEVEL_NAME[SUGGESTED_LEVEL[id]];
  const image = `${PROD_ORIGIN}${mutatorOgPath(id)}`;
  const alt = `FRAG ${row.name} mutator. ${MUTATOR_EFFECT[id]}`;
  return `<!DOCTYPE html>
<html lang="en">
  <head>
${head(mutatorPageTitle(id), mutatorPageDescription(id), mutatorPageUrl(id), image, alt, mutatorPageJsonLd(id))}
  </head>
  <body>
    <main>
      <p class="eyebrow">Mutators</p>
      <h1>${escapeHtml(row.name)}</h1>
      <p class="by">by Nexus6Studio</p>
      <h2>What it changes</h2>
      <p>${escapeHtml(MUTATOR_EFFECT[id])}</p>
      <h2>How to play it</h2>
      <p>${HOW_TO_PLAY}</p>
      <p>Suggested level: ${suggested}. ${BOTH_LEVELS}</p>
      <p>${CONTENT_WARNING}</p>
      <p><a class="play" href="${mutatorPlayUrl(id)}">Play now</a></p>
      <p>${others}</p>
      <p><a href="${MUTATORS_URL}">Mutators</a> <a href="${DAILY_URL}">Daily</a> <a href="${ARENAS_URL}">Arenas</a></p>
      <p>FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.</p>
    </main>
  </body>
</html>
`;
}
