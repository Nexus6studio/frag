# FRAG brand book (PO edition)

> **Approved by Mike Dec 15 2026.** Final version for PO use. Going to the site repo as docs/brand via a staging PR.

**Approved by Mike Dec 15 2026.** Drafted by Claude Code from the Frag source bundle, reviewed by 42. All 12 decisions from decisions-for-mike.md are applied as rules here; "(D-n)" names the decision. Exact values live in design-tokens.md.

Labels: **Live** = published on https://frag.n6s.ai or the GitHub repo page. **Draft** = the unpublished itch.io listing ("Not approved to create or publish"). **(inferred)** = not written down. **(D-n)** = rule set by Mike's Dec 15 2026 decision n.

---

## 1. Before you ship anything

1. Product name: **FRAG** in capitals, everywhere including running text (D-5). Studio: **Nexus6Studio**, one word.
2. Anything that leads to play shows the content warning word for word: "Contains blood and gibs on fictional enemies, plus flashing lights." (D-3)
3. No exclamation marks (there are none in any live or draft copy), no hype adjectives, no claims the game doesn't back up.
4. Quake is mentioned only in the approved FAQ wording (section 3).
5. Nothing suggests phone or tablet play, accounts, cloud saves, leaderboards or ads.
6. Level and enemy names match section 4 exactly.
7. Text uses #F4F6FB, backgrounds #0A0B10. No UI CSS uses pure white or pure black.
8. Amber (#F5A623) fills only the single primary action; text on it is #111118.
9. Square corners. The only exception is the damage arc.
10. Images are in-engine captures. AI-generated art is disclosed wherever it is used and logged in ASSETS.md (D-12).
11. Wordmark is the in-product version: system sans, weight 800, wide tracking, cyan-to-magenta bar on headline uses, no bar on page H1s (D-6).
12. Nothing is posted to social or itch.io without Mike's approval.

## 2. Written rules

| Rule | What it means for your work |
|---|---|
| **Content warning before play** (D-3): "Contains blood and gibs on fictional enemies, plus flashing lights." | Use it word for word on the title screen, guide, press and store listings. The store note may add "No real people." The live title still shows the old line until the staging PR ships. |
| **Violence:** blood and gibs on fictional enemies only; no civilian or real-world atrocity framing. | Applies to copy and key art. |
| **Originality:** original code and design only. No id Software or Quake code, maps, art or sounds. No GPL, AGPL or LGPL code. Every non-code asset needs a provenance row in ASSETS.md. Audio is procedural or CC0. | New images, icons or sounds need an ASSETS.md row before they ship. |
| **Fiction only:** fictional corporations and enemies; no real people, brands, likenesses or politics. | Applies to backgrounds, signage and screenshots. |
| **Client-side only:** scores stay on the device; no accounts. | Never promise sync, profiles or leaderboards. |
| **Analytics:** Google Analytics; players in the EU, UK and Switzerland are asked first. The consent strip "does not block Play, the menus, or the pointer lock". | New tracking needs Mike's approval and new privacy wording. |
| **AI disclosure:** Mike decided on 4 Dec 2026 that the itch page banner gets one. The itch banner and Option A cover are AI-generated and not in ASSETS.md. | Rule (D-12): disclose AI art wherever it is used and log it in ASSETS.md. |
| **Publishing:** nothing posted to social or itch.io; no social accounts, no Buffer channel. | Don't open accounts or post without Mike. |

## 3. Voice

**In one line:** plain, factual, compact. Short declarative sentences that say what happens.

| Principle | Write (live) | Not (made up) |
|---|---|---|
| Say what happens, not how it feels | "Waves keep coming. There is no last wave." | "Survive an insane, never-ending onslaught!" |
| State limits plainly, no apology | "FRAG needs a keyboard and mouse. Touch alone can't play." | "Sorry! Mobile isn't supported yet :(" |
| Warning first, same flat tone | "Contains blood and gibs on fictional enemies." | "WARNING: EXTREME GORE AHEAD" |
| Privacy in a few words | "No ads, no accounts." | "We take your privacy extremely seriously and…" |
| Say what it isn't, honestly | "No. It's an original game inspired by classic arena shooters, with no id code or assets." | "The spiritual successor to Quake" |
| Terse in-world labels | "WAVE CLEAR", "DOUBLE FRAG", "UNIT-7" | "Wave Cleared, Great Job" |
| Claim only what the game does | "Copy is limited to behavior in this tree. Numbers that are not read from code are left out." (guide-page.ts) | "Dozens of weapons", "60 fps on any machine" |

**Quake:** the GDD's "an original game in the spirit of classic Quake … It is not a Quake port, remake, or asset remix" is internal. In public, use the FAQ: "Is it Quake?" / "No. It's an original game inspired by classic arena shooters, with no id code or assets." — or say nothing.

**Two registers:** interface and reference (title, guide, press, overlays): calm, instructional, second person, contractions fine. In-game callouts: all caps, a code or number plus one or two words, only the spaced em dash: "WAVE 1", "WAVE 3 — REINFORCEMENTS", "DOUBLE FRAG", "TRIPLE FRAG", "WAVE CLEAR".

The draft itch line "Bunny-hop, watch the speedometer, ride the pads, and chain wave banners." is the furthest the voice has gone; it is unapproved, so don't copy its energy into live copy.

**Do and don't**

| Do | Don't |
|---|---|
| Open with what it is and what it costs: "FRAG is a free browser FPS." | Open with mood: "Step into a neon nightmare." |
| Show the warning word for word | Soften it: "Some violence." |
| Use section 4 names: "the Atrium", "UNIT-7 Hound" | Use draft names: "the Neon Atrium", "megacorp enforcers" |
| Describe the in-engine look: neon strip lights, hard edges, low-poly | Describe "rain-slick reflective streets" (that's the AI art, not the game) |
| Say "keyboard and mouse" | Suggest phone, tablet or controller play |
| Say scores stay "on this device" | Suggest accounts, cloud saves or global leaderboards |
| Say "original" and "inspired by classic arena shooters" | Suggest Quake lineage, a port, or id code or assets |

Rule (D-12): no profanity and no gore language beyond "blood and gibs" in marketing.

## 4. Names

**Product:** **FRAG** is used in the title-screen wordmark, page titles ("FRAG — guide", "FRAG — press"), meta, analytics strip, touch notice, Schema.org name and share text. **Frag** is used in the README, GDD, itch draft, GitHub description, coming-soon title, and three live strings: the FAQ "Is Frag free?", the overlay "Frag will restore the scene when it can.", and the /press/ privacy text. Rule (D-5): FRAG everywhere, including running text; these strings are being fixed.

**Studio name:** "Nexus6Studio", one word, no space (Mike, Dec 15 2026). Never write "Nexus6 Studio" or "Nexus 6 Studio". The GitHub org handle "Nexus6studio" appears only in URLs.

| Kind | Use | Live description | Don't use |
|---|---|---|---|
| Level | the Atrium (button: "Atrium") | "An enclosed arena with a central well, a concourse, catwalks, ramps, and stairs." | "the Neon Atrium" (draft) |
| Level | the Coolant Yard (button: "Yard") | "An open rooftop with coolant trenches, tanks, a raised control booth, and one jump pad." | "industrial pit" (draft), "rooftop pit" (context.md) |
| Weapon | flechette carbine | "a flechette carbine with a charged pierce burst (right mouse)" | "VEC-9 Quill Driver" is not on any live page |
| Enemy | WISP-4 drone | "It hovers and fires a plasma burst, and a glow announces the burst." | |
| Enemy | UNIT-7 Hound | "It walks in armor, and a wall stops its stun-blaster." | "megacorp enforcers" (draft; mapping unknown) |
| Enemy | Cyber-Ganger Rusher | "It lunges after a windup, and strafing out of reach during that windup makes the lunge miss." | lower-case "cyber-ganger rushers" |

World labels are uppercase codes with hyphenated numbers (WISP-4, UNIT-7, VEC-9); HUD stats are HP, ARMOR, AMMO. Don't invent new codes for marketing.

**Level or arena:** rule (D-12): "level" when naming, counting or selecting ("Two levels"); "arena" only to describe the space ("a cyberpunk arena").

**Glossary:** frags (the kill count on the recap and Bests; "kill" is inferred); wave ("There is no last wave."); daily (a run seeded from the UTC date: "every browser plays the same arena that day"); streak (kept on the device; from a streak of two the title prompts you to play today); challenge link (sets level, seed, beat and wave); beat ("the frag count to reach"); Bests (local best Wave, Frags, Time); pointer lock ("Click Play to start. That click asks the browser to lock the mouse pointer.").

## 5. Mechanics

| Item | Rule |
|---|---|
| Headings | Sentence case: "How to play", "Daily challenge and streaks" |
| Buttons | Typed in sentence case ("Play", "Allow analytics", "No thanks", "Play anyway", "Copy score"); most render uppercase via CSS; consent, touch notice and Copy score render as typed (inferred from the cascade) |
| Separators | Spaced em dash in titles and callouts; middle dot in the challenge banner; pipe in share text |
| Serial comma | Rule (D-12): use it. "the EU, UK and Switzerland" on /press/ becomes "the EU, UK, and Switzerland" |
| Numbers | Words in prose ("Two levels", "one jump pad"); numerals in the HUD ("WAVE 3") |
| Dates | UTC; YYYY-MM-DD in links |
| Keys | "WASD move", "Esc pause" in lists; sentences on /press/ ("WASD moves. The mouse looks.") |
| Spelling | US: "armor", "license", "behavior" |
| Screenshot captions | "In-engine view of <place> from <spot>" or "In-engine view from <spot> toward <subject>" |

## 6. Messaging library (word for word)

| Use | Copy | Status |
|---|---|---|
| Meta description | "FRAG is a free browser FPS. Fight in a cyberpunk arena with no install. Two levels come with it: the Atrium and the Coolant Yard." | Live |
| Guide description | "FRAG is a free browser FPS. Nothing to install, and no account. It needs a keyboard and mouse." | Live |
| Press / llms.txt pitch | "FRAG is a free first-person shooter that runs in a desktop browser, with nothing to install. You take a flechette carbine into the Atrium or the Coolant Yard and fight until you drop." | Live |
| Descriptor | "free cyberpunk browser FPS" (browser title "FRAG — free cyberpunk browser FPS") | Live; approved descriptor (D-12) |
| GitHub | "FRAG: a Nexus6Studio browser FPS (three.js, TypeScript, Vite). MIT licensed." | Approved; the repo description is still "Frag: a Nexus6Studio…" until Ops updates it |
| Analytics consent | "FRAG uses Google Analytics to count visits, plays, and installs. No ads, no accounts." / "Allow analytics" / "No thanks" | Live |
| Privacy | "FRAG uses Google Analytics on frag.n6s.ai to count visits, plays, and installs, and players in the EU, UK, and Switzerland are asked first. There are no ads and no accounts, and scores stay on your device." | Approved (/press/ is being updated) |
| Device limit | "Keyboard and mouse" / "FRAG needs a keyboard and mouse. Touch alone can't play." / "Play anyway" | Live |
| Display lost | "Graphics interrupted" / "The display device stopped responding. FRAG will restore the scene when it can. Reload the page if it stays blank." | Approved (overlay is being updated) |
| Share text | URL, then "FRAG — Wave <n> \| <frags> \| <clock>"; with no frags: "Try FRAG — <level name>" | Live |
| Challenge banner | "Beat <frags> · wave <n> · <level name>"; results "Challenge beaten" / "Challenge missed" | Live |
| Itch tagline | "Fast cyberpunk arena FPS. Plays in your browser." | Draft |
| Daily hook | "A new daily challenge every day: one seeded run, with your daily best and streak kept in your browser." | Draft |

No mission statement. The approved descriptor is "free cyberpunk browser FPS" (D-12); the itch tagline stays a draft until Mike approves it.

## 7. Visual quick reference

| Role | GDD name | Hex | Use for | Never for |
|---|---|---|---|---|
| Background | Void | #0A0B10 | Page, canvas, layout base | — |
| Panel | — | #14151C | Panels, chips, HUD plates | Full-page background |
| Ink | — | #111118 | Text on amber; favicon | Body text on dark |
| Primary text | — | #F4F6FB | Headings, wordmark, values | (use instead of #FFFFFF) |
| HUD text | — | #F7F8FF | In-game HUD only | Site or marketing text |
| Secondary text | — | #D5D8E2 | Panel body, labels, captions | — |
| Primary neon | Cyan neon | #00E5FF | Borders, focus rings, first 68% of the wordmark bar | Large body text |
| Secondary neon | Magenta neon | #FF2E9F | Selection, last 32% of the bar | Text |
| Action | Amber | #F5A623 | One primary action per screen, eyebrows, HUD cues | Secondary buttons |
| Pickup | Acid pickup | #C8FF3D | Health pickup; FPS readout | Any other UI |

GDD colors not used anywhere: #FF3B3B (alert/blood) and #1A1D24 (concrete). Don't introduce them until Mike decides. The Coolant Yard's teal #1EC8B4 isn't in the GDD palette.

**Contrast:** #F4F6FB on #0A0B10 18.18:1; #111118 on #F5A623 9.27:1 (both from tokens-raw.md); #F4F6FB on #14151C 16.8:1 (computed, checked by 42). The portal-lock prompt (amber on the 0.55 scrim) can fall to about 2.2:1 over a bright scene (computed worst case, checked by 42). Rule for new UI: body text at least 4.5:1.

**Wordmark:** no logo file; FRAG is styled text. Title screen: ui-sans-serif, system-ui, sans-serif; 52px; weight 800; letter-spacing 0.12em; uppercase; color #f4f6fb; a 3px bar below with a hard split, #00e5ff 0–68% then #ff2e9f 68–100% (index-inline.css:214-232). No web font is loaded, so letterforms vary by operating system. Bar is on the title screen and both OG cards; not on the chosen itch cover, the guide H1 or the coming-soon H1. The angular lettering in the AI itch art is retired (D-6). New work uses the in-product wordmark, with the bar on headline uses (OG cards, covers, banners) and no bar on page H1s.

**Icons:** app icon (icon-192/512): blocky white "F" in a thick cyan square frame on near-black, magenta triangle lower right, amber square top right. Favicon: plain #111118 square, no glyph. Coming-soon inline SVG mark: pre-launch only.

**Type:** system sans only, no web fonts ("no third-party CDN calls"). Weights 400 body, 700 headings, buttons, labels, HUD; 800 wordmark only. Uppercase with positive tracking (0.04–0.22em) on panel H1s, buttons, eyebrows, HUD labels. tabular-nums on HUD values.

**Shape and layout:** square corners everywhere ("Hard edges match the low-poly look."). Panel recipe: #14151C fill, 1px cyan border at 75%, cyan glow, 3px cyan-to-magenta top rule, width min(440px, 100%). Scrims: void at 0.55, death recap 0.72. Full-viewport 3D canvas, no breakpoints. No CSS transitions; a slow camera drift behind the title.

**Imagery:** "Low-poly, hard edges, vertex color or small paletted textures, emissive neon. No photoreal PBR." (GDD). Use in-engine captures; Mike chose the in-engine Option B itch cover. Screenshots 1280 × 720, alt text equals caption. OG cards 1200 × 630, one per level. Captures show flat, non-reflective surfaces, so never call it "wet" (D-3). AI art (Option A, itch banner) is "more cinematic and reflective than the game's flat look": never show it as gameplay, never present Option A as the cover.

**UI patterns:** primary button amber fill, #111118 text, uppercase, 700; menu button transparent with 1px cyan border; selected toggle adds a magenta border and 3px inset bar; consent button #14151C with cyan border, sentence case; focus 2px solid #00E5FF, 3px offset (inputs use the browser default); eyebrow amber uppercase; HUD plate #14151C behind #F7F8FF text with a 1px #07080D outline.

## 8. Product and positioning

- A free, single-player cyberpunk first-person shooter in a desktop browser, by Nexus6Studio. MIT licensed; public repo Nexus6studio/frag. three.js, TypeScript, Vite. Pages: game, /guide/, /press/, /llms.txt (/about and /privacy return the game page).
- **Pillars (GDD v0.1, 19 Nov 2026, as amended Dec 15):** Move first. Readable violence. One screen, no account: "No account; analytics only with consent" (replaces "Nothing phones home", D-3). Original cyberpunk, not a costume (drop "wet", D-3).
- **Audience (inferred, no data):** players who like fast arena shooters and want to play instantly in a browser without installing or signing in. Not for touch-only devices.
- **Channels:** website and GitHub live; itch.io draft only; no social; in-game share text is the only "post" copy. Rule (D-12): social copy reuses live strings only.

## 9. Decisions applied (Mike, Dec 15 2026)

- **D-3** Content warning adds flashing lights; pillar 3 becomes "No account; analytics only with consent"; never call the Atrium "wet".
- **D-5** FRAG everywhere, including running text.
- **D-6** The in-product wordmark is canonical; bar on headline uses only; the angular AI lettering is retired.
- **D-11** No emoji.
- **D-12** "level" vs "arena", serial comma, the "free cyberpunk browser FPS" descriptor, AI-art disclosure everywhere, no profanity, social reuses live strings, WCAG AA for new work.
- **Studio name** "Nexus6Studio", one word.

Still open, lower priority: Coolant Yard's canonical description; what "megacorp enforcers" maps to, and whether "VEC-9 Quill Driver" appears in public copy; analytics wording; "Wave" vs "wave"; scripts/og.mjs settings; minimum sizes and clear space; a /privacy page; audience data; roadmap.
