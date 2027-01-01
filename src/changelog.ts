// Static /changelog/ page and Atom /feed.xml. Same build path as the guide,
// press, arenas, and daily pages: strings emitted into dist, no game bundle.
// Entries name shipped prod releases only.

import { PROD_ORIGIN } from "./challenge.ts";

export const CHANGELOG_URL = `${PROD_ORIGIN}/changelog/`;
export const FEED_URL = `${PROD_ORIGIN}/feed.xml`;
export const CHANGELOG_TITLE = "FRAG — changelog";
export const CHANGELOG_DESCRIPTION =
  "FRAG changelog. Dated notes for shipped releases at frag.n6s.ai.";

const GAME_URL = `${PROD_ORIGIN}/`;
const GUIDE_URL = `${PROD_ORIGIN}/guide/`;
const PRESS_URL = `${PROD_ORIGIN}/press/`;
const ARENAS_URL = `${PROD_ORIGIN}/arenas/`;
const DAILY_URL = `${PROD_ORIGIN}/daily/`;
const MUTATORS_URL = `${PROD_ORIGIN}/mutators/`;
const KEY_ART = `${PROD_ORIGIN}/og/atrium.png`;
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";

export interface ChangelogEntry {
  date: string;
  title: string;
  summary: string;
}

/** Reverse-chronological shipped releases. The page and the Atom feed share this list. */
export const CHANGELOG_ENTRIES: ReadonlyArray<ChangelogEntry> = [
  {
    date: "2027-01-01",
    title: "Controller support",
    summary:
      "Controller support: play with a standard controller, with look sensitivity and invert Y in Settings.",
  },
  {
    date: "2026-12-25",
    title: "Free-Play Mutator Picker, mutator challenge links, and ARC-4 Scattergun",
    summary:
      "Free-Play Mutator Picker. Challenge links can add &mutator= with a mutator id. The PNG Save card stamps the mutator. The ARC-4 Scattergun is the second weapon. 1 / 2 / Q / Scroll swap weapons.",
  },
  {
    date: "2026-12-24",
    title: "Death-recap medal gap, Play Daily, OG cards, and Copy daily link",
    summary:
      "The death recap shows the next medal gap. Play Daily is one click on the recap. /daily/ and /arenas/ have dedicated 1200x630 OG cards. /daily/ has Copy daily link.",
  },
  {
    date: "2026-12-21",
    title: "Save card, static arenas and daily pages, and long-cache assets",
    summary:
      "The death recap can save a 1200x630 PNG card. Static /arenas/ and /daily/ pages shipped. Hashed assets use immutable long-cache headers.",
  },
  {
    date: "2026-12-17",
    title: "Daily Mutators and Level Medals",
    summary:
      "Daily Mutators rotate five UTC rules. Level Medals are Bronze, Silver, and Gold. The Service Record stays on this device.",
  },
  {
    date: "2026-12-14",
    title: "Static guide and installable offline PWA",
    summary: "The static /guide/ page shipped with FAQ. The site can be installed and still opens offline.",
  },
  {
    date: "2026-12-07",
    title: "Public launch at frag.n6s.ai",
    summary:
      "Public launch at frag.n6s.ai. The Atrium, the Coolant Yard, Daily Challenge and streaks, and Challenge Links.",
  },
];

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function rfc3339(date: string): string {
  return `${date}T00:00:00Z`;
}

export function changelogJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: CHANGELOG_TITLE,
        url: CHANGELOG_URL,
        description: CHANGELOG_DESCRIPTION,
        isPartOf: { "@type": "WebSite", name: "FRAG", url: GAME_URL },
      },
      {
        "@type": "ItemList",
        name: "FRAG changelog",
        itemListElement: CHANGELOG_ENTRIES.map((entry, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: `${entry.date} ${entry.title}`,
          url: `${CHANGELOG_URL}#${entry.date}`,
        })),
      },
    ],
  });
}

export function changelogFeed(): string {
  const latest = CHANGELOG_ENTRIES[0]?.date ?? "2026-12-07";
  const entries = CHANGELOG_ENTRIES.map((entry) => {
    const href = `${CHANGELOG_URL}#${entry.date}`;
    return [
      "  <entry>",
      `    <title>${escapeXml(entry.title)}</title>`,
      `    <link href="${escapeXml(href)}" rel="alternate" type="text/html" />`,
      `    <id>${escapeXml(href)}</id>`,
      `    <updated>${rfc3339(entry.date)}</updated>`,
      `    <summary>${escapeXml(entry.summary)}</summary>`,
      "  </entry>",
    ].join("\n");
  }).join("\n");
  return [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<feed xmlns="http://www.w3.org/2005/Atom">`,
    `  <title>FRAG changelog</title>`,
    `  <link href="${FEED_URL}" rel="self" type="application/atom+xml" />`,
    `  <link href="${CHANGELOG_URL}" rel="alternate" type="text/html" />`,
    `  <id>${CHANGELOG_URL}</id>`,
    `  <updated>${rfc3339(latest)}</updated>`,
    `  <author>`,
    `    <name>Nexus6Studio</name>`,
    `  </author>`,
    entries,
    `</feed>`,
    ``,
  ].join("\n");
}

export function changelogPage(portal = false): string {
  void portal;
  const entries = CHANGELOG_ENTRIES.map(
    (entry) =>
      `<article id="${entry.date}"><h2>${entry.date}</h2><p>${escapeHtml(entry.summary)}</p></article>`,
  ).join("");
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${CHANGELOG_TITLE}</title>
    <meta name="description" content="${CHANGELOG_DESCRIPTION}" />
    <link rel="canonical" href="${CHANGELOG_URL}" />
    <link rel="alternate" type="application/atom+xml" title="FRAG changelog" href="${FEED_URL}" />
    <meta property="og:title" content="${CHANGELOG_TITLE}" />
    <meta property="og:description" content="${CHANGELOG_DESCRIPTION}" />
    <meta property="og:url" content="${CHANGELOG_URL}" />
    <meta property="og:image" content="${KEY_ART}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${CHANGELOG_TITLE}" />
    <meta name="twitter:description" content="${CHANGELOG_DESCRIPTION}" />
    <meta name="twitter:image" content="${KEY_ART}" />
    <script type="application/ld+json">${changelogJsonLd()}</script>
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
      article { margin: 0 0 8px; padding: 12px 16px; background: #14151c; }
    </style>
  </head>
  <body>
    <main>
      <p class="eyebrow">Changelog</p>
      <h1>FRAG</h1>
      <p class="by">by Nexus6Studio</p>
      <p>${CONTENT_WARNING}</p>
      <p><a class="play" href="${GAME_URL}">Play now</a></p>
      <p><a href="${GUIDE_URL}">Guide</a> <a href="${PRESS_URL}">Press</a> <a href="${ARENAS_URL}">Arenas</a> <a href="${MUTATORS_URL}">Mutators</a> <a href="${DAILY_URL}">Daily</a></p>
      <p>FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.</p>
      ${entries}
    </main>
  </body>
</html>
`;
}
