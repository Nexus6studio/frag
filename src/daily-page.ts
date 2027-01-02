// Static /daily/ page. Same build path as the guide and press pages: a string
// emitted into dist, no game bundle. Mutator names and medal counts come from
// the live tables.

import { PROD_ORIGIN } from "./challenge.ts";
import { MEDAL_TABLE } from "./medals.ts";
import { MUTATORS } from "./mutator.ts";
import { WEEKLY_LEVELS, weeklyLevelName } from "./weekly.ts";

export const DAILY_PAGE_URL = `${PROD_ORIGIN}/daily/`;
export const DAILY_PAGE_TITLE = "FRAG — daily challenge and mutators";
export const DAILY_PAGE_DESCRIPTION =
  "FRAG daily challenge. One UTC-seeded run per day. Daily mutators, medals, and a local streak. Keyboard and mouse, or a controller.";

const GAME_URL = `${PROD_ORIGIN}/`;
const GUIDE_URL = `${PROD_ORIGIN}/guide/`;
const PRESS_URL = `${PROD_ORIGIN}/press/`;
const ARENAS_URL = `${PROD_ORIGIN}/arenas/`;
const MUTATORS_URL = `${PROD_ORIGIN}/mutators/`;
const CHANGELOG_URL = `${PROD_ORIGIN}/changelog/`;
const KEY_ART = `${PROD_ORIGIN}/og-daily.png`;
const KEY_ART_ALT = "FRAG Daily Challenge and five Daily Mutators";
const CONTENT_WARNING = "Contains blood and gibs on fictional enemies, plus flashing lights.";
const COPY_LABEL = "Copy daily link";
const WEEKLY_COPY_LABEL = "Copy weekly link";

const MUTATOR_NAMES = MUTATORS.map((row) => JSON.stringify(row.name)).join(",");

/** Sets the play link to today's UTC daily and copies that day's share text. */
export const DAILY_PLAY_SCRIPT =
  `(function(){` +
  `function utcDay(n){var m=n.getUTCMonth()+1;var d=n.getUTCDate();return n.getUTCFullYear()+"-"+(m<10?"0":"")+m+"-"+(d<10?"0":"")+d;}` +
  `function fnv(text){var h=0x811c9dc5;for(var i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,0x01000193);}return h>>>0;}` +
  `function mulberry32(seed){var state=seed>>>0;return function(){state=(state+0x6d2b79f5)|0;var t=Math.imul(state^(state>>>15),1|state);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}` +
  `var names=[${MUTATOR_NAMES}];` +
  `function mutatorName(day){var hashed=fnv(day);var unit=mulberry32((hashed^0x6a09e667)>>>0)();var index=Math.min(names.length-1,Math.floor(unit*names.length));return names[index];}` +
  `var day=utcDay(new Date());` +
  `var a=document.getElementById("daily-play");if(a)a.setAttribute("href","${PROD_ORIGIN}/?daily="+day);` +
  `var btn=document.getElementById("daily-copy");if(!btn)return;` +
  `var idle=${JSON.stringify(COPY_LABEL)};` +
  `var payload="${PROD_ORIGIN}/?daily="+day+"\\nFRAG — Daily "+day+" · "+mutatorName(day);` +
  `function fallback(){var ta=document.createElement("textarea");ta.value=payload;ta.setAttribute("readonly","");ta.style.position="fixed";ta.style.left="-9999px";document.body.appendChild(ta);ta.select();var ok=false;try{ok=document.execCommand("copy");}catch(e){}document.body.removeChild(ta);return ok;}` +
  `function done(ok){if(!ok)return;btn.textContent="Copied";setTimeout(function(){btn.textContent=idle;},1200);}` +
  `btn.addEventListener("click",function(){var clip=navigator.clipboard;if(clip&&typeof clip.writeText==="function"){clip.writeText(payload).then(function(){done(true);},function(){done(fallback());});}else{done(fallback());}});` +
  `})();`;

/** Fills this week's Gauntlet rounds, the Play link, and Copy weekly link. */
export const WEEKLY_PLAY_SCRIPT =
  `(function(){` +
  `function isoWeekId(n){var u=new Date(Date.UTC(n.getUTCFullYear(),n.getUTCMonth(),n.getUTCDate()));var day=u.getUTCDay()||7;u.setUTCDate(u.getUTCDate()+4-day);var year=u.getUTCFullYear();var yearStart=new Date(Date.UTC(year,0,1));var week=Math.ceil(((u.getTime()-yearStart.getTime())/86400000+1)/7);return year+"-W"+(week<10?"0":"")+week;}` +
  `function fnv(text){var h=0x811c9dc5;for(var i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,0x01000193);}return h>>>0;}` +
  `function mulberry32(seed){var state=seed>>>0;return function(){state=(state+0x6d2b79f5)|0;var t=Math.imul(state^(state>>>15),1|state);t=(t+Math.imul(t^(t>>>7),61|t))^t;return ((t^(t>>>14))>>>0)/4294967296;};}` +
  `var names=[${MUTATOR_NAMES}];` +
  `var ids=["low-grav","glass","rushers","overcharge","blackout"];` +
  `function mutatorName(week){var hashed=fnv(week);var unit=mulberry32((hashed^0x6a09e667)>>>0)();var index=Math.min(ids.length-1,Math.floor(unit*ids.length));return names[index];}` +
  `var levels=${JSON.stringify(WEEKLY_LEVELS.map((row) => [row.id, weeklyLevelName(row.id), row.since]))};` +
  `function levelsForWeek(week){var out=[];for(var i=0;i<levels.length;i++){if(week>=levels[i][2])out.push(levels[i]);}return out;}` +
  `function levelName(week,slot){var list=levelsForWeek(week);var row=list[slot]||list[0]||levels[0];return row?row[1]:"the Atrium";}` +
  `function thirdLevel(week){var list=levelsForWeek(week);var hashed=fnv(week);var unit=mulberry32((hashed^0x51ed270b)>>>0)();var index=Math.min(Math.max(list.length,1)-1,Math.floor(unit*Math.max(list.length,1)));return (list[index]||list[0]||levels[0]||["atrium","the Atrium"])[1];}` +
  `var week=isoWeekId(new Date());` +
  `var rounds=document.getElementById("weekly-rounds");` +
  `if(rounds)rounds.textContent="Round 1 · "+levelName(week,0)+". Round 2 · "+levelName(week,1)+". Round 3 · "+thirdLevel(week)+" · "+mutatorName(week)+".";` +
  `var a=document.getElementById("weekly-play");if(a)a.setAttribute("href","${PROD_ORIGIN}/?weekly="+week);` +
  `var btn=document.getElementById("weekly-copy");if(!btn)return;` +
  `var idle=${JSON.stringify(WEEKLY_COPY_LABEL)};` +
  `var payload="${PROD_ORIGIN}/?weekly="+week+"\\nFRAG — Weekly "+week;` +
  `function fallback(){var ta=document.createElement("textarea");ta.value=payload;ta.setAttribute("readonly","");ta.style.position="fixed";ta.style.left="-9999px";document.body.appendChild(ta);ta.select();var ok=false;try{ok=document.execCommand("copy");}catch(e){}document.body.removeChild(ta);return ok;}` +
  `function done(ok){if(!ok)return;btn.textContent="Copied";setTimeout(function(){btn.textContent=idle;},1200);}` +
  `btn.addEventListener("click",function(){var clip=navigator.clipboard;if(clip&&typeof clip.writeText==="function"){clip.writeText(payload).then(function(){done(true);},function(){done(fallback());});}else{done(fallback());}});` +
  `})();`;

export const MUTATOR_EFFECT: Record<(typeof MUTATORS)[number]["id"], string> = {
  "low-grav": "Jump is 1.5x and gravity is 0.6x.",
  glass: "The player takes 1.5x damage. Enemies take 2x damage.",
  rushers: "Wave 1 adds a Cyber-Ganger Rusher. Rushers move at 1.2x speed.",
  overcharge: "The charged pierce burst takes half as long.",
  blackout: "Lights drop to 0.35. Outlines rise to 1.5x.",
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function dailyPageJsonLd(): string {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: DAILY_PAGE_TITLE,
        url: DAILY_PAGE_URL,
        description: DAILY_PAGE_DESCRIPTION,
        isPartOf: { "@type": "WebSite", name: "FRAG", url: GAME_URL },
      },
      {
        "@type": "HowTo",
        name: "Play the FRAG daily challenge",
        step: [
          {
            "@type": "HowToStep",
            position: 1,
            text: "Open today's Daily. The UTC date picks the level, the seed, and one mutator.",
          },
          {
            "@type": "HowToStep",
            position: 2,
            text: "Every browser plays the same run that day.",
          },
          {
            "@type": "HowToStep",
            position: 3,
            text: "The daily best, the streak, and the Service Record stay on this device.",
          },
        ],
      },
    ],
  });
}

export function dailyPage(portal = false): string {
  void portal;
  const mutators = MUTATORS.map(
    (row) =>
      `<tr><th><a href="${PROD_ORIGIN}/mutators/${row.id}/">${escapeHtml(row.name)}</a></th><td>${escapeHtml(MUTATOR_EFFECT[row.id])}</td></tr>`,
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
    <title>${DAILY_PAGE_TITLE}</title>
    <meta name="description" content="${DAILY_PAGE_DESCRIPTION}" />
    <link rel="canonical" href="${DAILY_PAGE_URL}" />
    <meta property="og:title" content="${DAILY_PAGE_TITLE}" />
    <meta property="og:description" content="${DAILY_PAGE_DESCRIPTION}" />
    <meta property="og:url" content="${DAILY_PAGE_URL}" />
    <meta property="og:image" content="${KEY_ART}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${KEY_ART_ALT}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${DAILY_PAGE_TITLE}" />
    <meta name="twitter:description" content="${DAILY_PAGE_DESCRIPTION}" />
    <meta name="twitter:image" content="${KEY_ART}" />
    <script type="application/ld+json">${dailyPageJsonLd()}</script>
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
      .copy {
        display: inline-block;
        margin: 4px 12px 8px 0;
        padding: 12px 18px;
        background: transparent;
        color: #f4f6fb;
        font: inherit;
        font-weight: 700;
        border: 1px solid #00e5ff;
        cursor: pointer;
      }
      a:focus-visible, button:focus-visible { outline: 2px solid #00e5ff; outline-offset: 3px; }
      table { width: 100%; border-collapse: collapse; margin: 0 0 16px; background: #14151c; }
      th, td { text-align: left; padding: 10px 12px; border-top: 1px solid #2a3142; }
      th { color: #f5a623; font-weight: 700; }
      th a { color: #8ef6ff; }
    </style>
  </head>
  <body>
    <main>
      <p class="eyebrow">Daily</p>
      <h1>FRAG</h1>
      <p class="by">by Nexus6Studio</p>
      <p>${CONTENT_WARNING}</p>
      <p><a class="play" id="daily-play" href="${GAME_URL}">Play today's Daily</a><button class="copy" id="daily-copy" type="button">${COPY_LABEL}</button></p>
      <p><a href="${GUIDE_URL}">Guide</a> <a href="${PRESS_URL}">Press</a> <a href="${ARENAS_URL}">Arenas</a> <a href="${MUTATORS_URL}">Mutators</a> <a href="${CHANGELOG_URL}">Changelog</a></p>
      <p>FRAG needs a keyboard and mouse, or a controller. Touch alone can't play.</p>
      <h2>How the Daily works</h2>
      <p>The Daily is one UTC-seeded run per day. Every browser plays the same level, seed, and mutator that day.</p>
      <p>The daily best and the streak stay on this device. There are no ads, no accounts, and scores stay on this device.</p>
      <h2>Daily Mutators</h2>
      <p>Each UTC day picks one mutator. A mutator does not change the medal thresholds.</p>
      <table>
        <thead><tr><th>Mutator</th><th>Effect</th></tr></thead>
        <tbody>${mutators}</tbody>
      </table>
      <h2>Medals and Service Record</h2>
      <p>Bronze, Silver, and Gold use the frag count on that level. The Service Record keeps those medals, the best wave, the longest streak, and the days played. It stays on this device.</p>
      <table>
        <thead><tr><th>Level</th><th>Bronze</th><th>Silver</th><th>Gold</th></tr></thead>
        <tbody>${medals}</tbody>
      </table>
      <h2>Weekly Gauntlet</h2>
      <p>The Weekly Gauntlet is three rounds in one ISO week. Round 1 is the Atrium, round 2 is the Coolant Yard, and round 3 is one level from this week's list, with that week's mutator.</p>
      <p id="weekly-rounds"></p>
      <p>${CONTENT_WARNING}</p>
      <p><a class="copy" id="weekly-play" href="${GAME_URL}">Play this week's Weekly</a><button class="copy" id="weekly-copy" type="button">${WEEKLY_COPY_LABEL}</button></p>
    </main>
    <script>${DAILY_PLAY_SCRIPT}</script>
    <script>${WEEKLY_PLAY_SCRIPT}</script>
  </body>
</html>
`;
}
