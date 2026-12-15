# FRAG design tokens reference

> **Approved by Mike Dec 15 2026.** Final version for PO use. Going to the site repo as docs/brand via a staging PR.

Decisions applied (Mike, Dec 15 2026): the in-product wordmark is canonical, with the bar on headline uses only (D-6); no new one-off spacing values and no CSS transitions until a motion spec exists (D-12); WCAG AA for new work (D-12); studio name "Nexus6Studio".

**Status:** working draft. Written only from the files in `./source` (exported 15 Dec 2026). Reviewed 15 Dec 2026; see `critique.md`.
**Companion file:** `brand-book.md` (usage rules, voice, open questions).

## Conventions

- **FRAG has no design tokens in code.** There are no CSS custom properties and no CSS framework, and every color is a literal [tokens-raw.md]. Styles live in **four** places:
  1. the inline `<style>` in `index.html` (bundle copy: `css/index-inline.css`)
  2. `src/hud/hud.css` (bundle copy: `css/hud.css`)
  3. the CSS string in `src/guide.ts` (bundle copy: `css/guide-page.ts`)
  4. `coming-soon/index.html` (bundle copy: `css/coming-soon.html`)

  The 3D world takes its colors from TypeScript constants (§1.5).
- **Token names here are proposals** (inferred). The repo has none. Every **value** is copied from the source.
- **References:** `index.html:N`, `hud.css:N`, `guide.ts:N` and `coming-soon:N` are repo line numbers as given in tokens-raw.md or components-raw.md (shallow clone, 15 Dec 2026). `css/…:N` are line numbers in the bundle copies, which differ from the repo's.
- **(inferred)** marks anything that isn't written down. The reason follows the marker.
- Spelling follows the product (US): "color", "armor".

---

## 0. Quick reference: which token for which job

Start here. Every value in this table is defined below.

| Job | Token | Value |
|---|---|---|
| Page or canvas background | `color.bg.void` | #0A0B10 |
| Card, panel, chip or HUD plate | `color.bg.panel` | #14151C |
| Heading, warning or value text | `color.text.primary` | #F4F6FB |
| Body text inside a panel | `color.text.secondary` | #D5D8E2 |
| Text inside the in-game HUD | `color.text.hud` | #F7F8FF |
| Primary action button (one per screen) | `color.accent.amber` fill + `color.bg.ink` text | #F5A623 / #111118 |
| Secondary button | transparent + `border.control` + `color.text.primary` | rgba(0, 229, 255, 0.85) / #F4F6FB |
| Selected state | `border.selected` + `shadow.selected-bar` | #FF2E9F |
| Focus | `focus.ring` | 2px solid #00E5FF, offset 3px |
| Card border and glow | `border.panel` + `shadow.panel-glow` | rgba(0, 229, 255, 0.75) / 0 0 32px rgba(0, 229, 255, 0.16) |
| Card top rule | `gradient.panel-rule` (smooth) | #00E5FF → #FF2E9F |
| Wordmark bar | `gradient.wordmark-bar` (hard stop at 68%) | #00E5FF / #FF2E9F |
| Dim the scene behind a dialog | `color.scrim.55` | rgba(10, 11, 16, 0.55) |
| Corner radius | `radius.none` | 0 |
| Font | `font.family.sans` | ui-sans-serif, system-ui, sans-serif |
| Default gap | `space.2` | 8px |

**Never:** magenta as a text color; a second amber fill on the same screen; rounded corners; #FFFFFF or #000000 in UI CSS (brand-book.md §8.2).

---

## 1. Color

### 1.1 GDD palette (the stated intent)

From GDD.md, Art direction [tokens-raw.md]:

| GDD name | Hex | In UI CSS? | In TS / world? |
|---|---|---|---|
| Void | #0A0B10 | Yes (background) | Yes (VOID, PWA colors) |
| Concrete | #1A1D24 | **No** | **No** (floors use #151820) |
| Cyan neon | #00E5FF | Yes | Yes |
| Magenta neon | #FF2E9F | Yes | Yes (also AMMO_COLOR) |
| Acid pickup | #C8FF3D | Yes (FPS readout only) | Yes (HEALTH_COLOR) |
| Alert / blood | #FF3B3B | **No** | **No** |
| Amber | #F5A623 | Yes | Yes |

The "In…" columns come from checking each hex against the full color tables in tokens-raw.md (inferred).

### 1.2 UI color tokens (as used)

| Proposed token | Value | Role (observed) | Count | First uses |
|---|---|---|---|---|
| `color.bg.void` | **#0A0B10** | Page and canvas background; PWA `background_color` and `theme_color`; footer chips | 5 CSS + 6 TS | index.html:39 body; :532 #title-guide; :552 #build-hash; sw-doc.ts:4-5 |
| `color.bg.panel` | **#14151C** | Panels, consent strip, consent buttons, every HUD plate | 9 | index.html:99 .panel; :477 #consent-strip; hud.css:163 .hud-stat |
| `color.bg.ink` | **#111118** | Text on amber; HUD cue and recap badge text; copy-score field background; favicon fill | 6 | index.html:143 button; :333 #title-play; hud.css:385, :456, :488 |
| `color.text.primary` | **#F4F6FB** | Document text, wordmark, setting values, title warning, menu-button text | 12 | index.html:44 :root; :249 .wordmark; :194 .setting-value |
| `color.text.hud` | **#F7F8FF** | HUD text, crosshair, recap text and borders | 12 | hud.css:6 #hud; :45 #crosshair span; :172 .hud-label |
| `color.text.secondary` | **#D5D8E2** | Panel body copy, settings labels, about line, credits, guide byline and captions, footer links and build-hash chip | 14 | index.html:133 .copy; :173 .settings; :188 .setting-value |
| `color.text.muted` | **#B7BDC9** | Portal "home" link | 1 | index.html:424 #portal-home |
| `color.text.tertiary` | **#8B909E** | `.build-hash` class text (the `#build-hash` footer chip uses #D5D8E2) | 1 | index.html:159 .build-hash |
| `color.accent.cyan` | **#00E5FF** | Focus outlines, range and checkbox `accent-color`, panel rule start, wordmark bar (first 68%), coming-soon status text | 11 | index.html:111, :153, :203, :219 |
| `color.accent.magenta` | **#FF2E9F** | Panel rule end, wordmark bar (last 32%), selected-toggle border and inset bar | 5 | index.html:111, :264, :351, :352 |
| `color.accent.amber` | **#F5A623** | Primary/default button fill, eyebrows, portal-lock text, HUD cue and recap badge fill, guide "Play now" | 8 | index.html:116 .eyebrow; :142 button; :332 #title-play; :448 #portal-lock |
| `color.accent.acid` | **#C8FF3D** | FPS readout text (dev overlay) | 1 | index.html:566 |
| `color.link.guide` | **#8EF6FF** | Links on /guide/; the same rule appears in crawl.ts | 2 (guide.ts, crawl.ts) | guide.ts:108 `a`; crawl.ts:134 |
| `color.hud.speed-high` | **#9AF7FF** | Speedometer above 8.2 m/s horizontal speed | 1 | hud.css:244 |
| `color.hud.hit` | **#E7FFFF** | Normal hitmarker | 1 | hud.css:102 |
| `color.hud.kill` | **#FF8AD4** | Kill hitmarker | 1 | hud.css:120 |
| `color.hud.kill-glow` | **#FF3AA8** | Kill hitmarker glow (`0 0 8px`) | 1 | hud.css:122 |
| `color.hud.damage` | **#FF5A6A** | Damage-arc stroke | 1 | hud.css:138 |
| `color.hud.outline` | **#07080D** | 1px outline on crosshair, hitmarker and HUD text | 2 box-shadow + 3 text-shadow rules | hud.css:46, :103; text-shadow at :177-181, :194-198, :338-342 |
| `color.border.crawl-rule` | **#2A3142** | 1px top border in crawl.ts (same hex as the weapon's BARREL) | 1 | crawl.ts:159 |

Notes:
- **Two near-whites:** #F4F6FB is shell and page text; #F7F8FF is HUD text. Nothing says whether the difference is intentional. Don't add a third.
- tokens-raw.md's generated table gives some guide.ts entries the wrong selector. For example, `#8ef6ff` is listed as "body {color}", but css/guide-page.ts:108 shows it on `a`. The roles above come from the CSS copies.
- `0xc0ffee` (seed.ts:31) is listed among the TS colors but is a random-number seed, not a color (inferred from `mulberry32(mix(seed, wave, 0xc0ffee))`). Leave it out of any palette.

### 1.3 Alpha and overlay tokens

| Proposed token | Value | Role | Where |
|---|---|---|---|
| `color.border.cyan-75` | rgba(0, 229, 255, 0.75) | Panel, consent strip and coming-soon card border | index.html:100, :478; coming-soon:46 |
| `color.border.cyan-85` | rgba(0, 229, 255, 0.85) | Title-menu, level-toggle and consent-button border | index.html:322, :505 |
| `color.glow.cyan-16` | rgba(0, 229, 255, 0.16) | Panel glow | index.html:101; coming-soon:47 |
| `color.fx.speed-line` | rgba(0, 229, 255, 0.45) | Speed-line gradient center | hud.css:266 |
| `color.scrim.55` | rgba(10, 11, 16, 0.55) | Overlay and portal-lock backdrop | index.html:71, :447 |
| `color.scrim.72` | rgba(10, 11, 16, 0.72) | Death-recap backdrop | hud.css:411 |
| `color.scrim.80` | rgba(10, 11, 16, 0.8) | FPS-readout chip (not a full-screen scrim) | index.html:565 |
| (coming-soon only) | rgba(0, 229, 255, 0.08) | Radial glow | coming-soon:23 |
| (coming-soon only) | rgba(0, 229, 255, 0.05) | Horizontal 32px grid lines | coming-soon:28 |
| (coming-soon only) | rgba(255, 46, 159, 0.045) | Vertical 32px grid lines | coming-soon:34 |

Every scrim is the void color (10, 11, 16) at partial opacity. Every border and glow alpha is the cyan accent, except the coming-soon vertical grid, which is magenta (inferred by matching rgb values to #0A0B10, #00E5FF and #FF2E9F).

### 1.4 Gradients

| Proposed token | Value | Where |
|---|---|---|
| `gradient.panel-rule` | `linear-gradient(90deg, #00e5ff, #ff2e9f)`, smooth, 3px tall | .panel::before index.html:104-111; coming-soon main::before |
| `gradient.wordmark-bar` | `linear-gradient(90deg, #00e5ff 0 68%, #ff2e9f 68% 100%)`, **hard stop**, 3px tall | .wordmark::after index.html:259-264 |
| `gradient.speed-line` | `linear-gradient(90deg, transparent, rgba(0, 229, 255, 0.45), transparent)` | hud.css:266 |
| (coming-soon background) | Radial cyan glow plus 0deg/90deg `repeating-linear-gradient` grid at 32px | css/coming-soon.html:22-36 |

The two cyan-to-magenta bars are different on purpose (inferred): the **panel rule blends smoothly**, and the **wordmark bar splits hard at 68%**. Don't swap them.

### 1.5 World colors (three.js, not CSS)

These color the 3D scenes, effects and pickups. They're listed so marketing art and new UI can match the game [tokens-raw.md, "Colors in TypeScript"]. Pure #FFFFFF (14 uses) and #000000 (5 uses) also appear in materials and are left out below.

**Shared / Atrium environment**

| Constant | Hex | File |
|---|---|---|
| VOID | #0A0B10 | floor.ts:71 |
| FLOOR | #151820 | floor.ts:72, yard-view.ts:41 |
| TRIM | #546378 | floor.ts:73 |
| CYAN | #00E5FF | floor.ts:74 |
| MAGENTA | #FF2E9F | floor.ts:75 |
| AMBER | #F5A623 | floor.ts:76, yard-view.ts:39 |
| ATRIUM_FOG | #0C1016 | floor.ts:1228 |
| MOTE_COLOR | #9FD8FF | atrium-air.ts:23 |
| Specular (various) | #1C242C, #9AA8B8, #121820 | floor.ts:211, :199, :223; yard-view.ts:160, :171 |

**Coolant Yard environment**

| Constant | Hex | File |
|---|---|---|
| TEAL | #1EC8B4 | yard-view.ts:37 |
| TEAL_DIM | #0C3E3A | yard-view.ts:38 |
| AMBER_DIM | #4A320C | yard-view.ts:40 |
| TRENCH_SHOWN | #146E64 | yard-view.ts:43 |
| TANK_BAND_SHOWN | #115E56 | yard-view.ts:44 |
| LIP_SHOWN | #123E3A | yard-view.ts:45 |
| SKYLINE_SHOWN | #102E2C | yard-view.ts:46 |
| HORIZON_GLOW | #1A524C | yard-view.ts:48 |
| HORIZON_MID | #102826 | yard-view.ts:49 |

**Pickups**

| Constant | Hex | File |
|---|---|---|
| HEALTH_COLOR | #C8FF3D | pickups.ts:33 |
| AMMO_COLOR | #FF2E9F | pickups.ts:34 |
| HEALTH_DORMANT | #384711 | pickups.ts:37 |
| AMMO_DORMANT | #470D2C | pickups.ts:38 |
| ARMOR_DORMANT | #06343D | pickups.ts:39 |

The active armor pickup color isn't in the source (Open questions).

**Weapon (VEC-9 Quill Driver)**

| Constant | Hex | File |
|---|---|---|
| STEEL | #3C4558 | quill-view.ts:36 |
| STEEL_DARK | #232833 | quill-view.ts:37 |
| BARREL | #2A3142 | quill-view.ts:38 |
| CYAN | **#3DE1FF** (not the brand #00E5FF) | quill-view.ts:39 |
| MAGENTA | **#FF3AA8** (not the brand #FF2E9F) | quill-view.ts:40 |
| Flechette bodies | #D7FBFF | quill-view.ts:96 |
| Tracers | #FF5AD6 | quill-view.ts:97 |
| Muzzle flash | #FF7A3C | quill-view.ts:149 |

**Enemies, gore and effects**

| Constant | Hex | File |
|---|---|---|
| WISP_VISOR_IDLE | #35E4FF | wisp.ts:76 |
| WISP_VISOR_AGGRO | #FF2A2A | wisp.ts:75 |
| WISP_FLUID_COLOR | #14110E | wisp.ts:72 |
| WISP_GIB_METAL | #8D97A3 | wisp.ts:73 |
| WISP_GIB_PLASTIC | #2C3544 | wisp.ts:74 |
| Wisp view parts | #7AF6FF, #8AF7FF, #D7FBFF | wisp-view.ts:97, :110, :127 |
| Rusher | #FF4AD0 | rusher-view.ts:116 |
| "Enforcer" view (enemy not named in source) | #FF4A1A, #FFE2A8, #F0C36A; gib #4E1014 | enforcer-view.ts:80, :88, :105, :51 |
| GORE_BLOOD | #9A1C24 | gore.ts:30 |
| Canister sparks / blast | #FFB15A / #FFF2D4 | canister-view.ts:45, :135 |

**Lighting**

| Light | Hex | File |
|---|---|---|
| Hemisphere sky / ground | #8EA4BC / #1A120C (intensity 0.55) | main.ts:217 |
| Directional "sheen" | #D5E4F2 (0.85) | main.ts:218 |

---

## 2. Contrast

All ratios are WCAG 2.x. **AA** means at least 4.5:1 for body text.

| Foreground | Background | Ratio | Source | Where |
|---|---|---|---|---|
| #F4F6FB | #0A0B10 | 18.18:1 | tokens-raw.md (computed) | Title and body text on void |
| #F7F8FF | #111118 | 17.7:1 | computed for this review | Copy-score field |
| #F7F8FF | #14151C | "about 17:1" | hud.css:170-171 (code comment) | HUD text |
| #F4F6FB | #14151C | 16.8:1 | computed for this review | Warnings, menu text and values in panels |
| #C8FF3D | #0A0B10 | 16.7:1 | computed for this review | FPS readout. Its 0.8 scrim keeps it above 9:1 even over a white scene (computed) |
| #8EF6FF | #0A0B10 | 15.70:1 | tokens-raw.md | Guide link on void |
| #9AF7FF | #14151C | "About 15:1 on the chip" | hud.css:243 (code comment) | Speedometer, high pace |
| #D5D8E2 | #0A0B10 | 13.8:1 | computed for this review | Footer chips, guide byline and captions |
| #D5D8E2 | #14151C | 12.78:1 | tokens-raw.md; hud.css:230 says "stays above 4.5:1" | Body copy on panel |
| #00E5FF | #0A0B10 | 12.78:1 | tokens-raw.md | Cyan on void |
| #00E5FF | #14151C | 11.8:1 | computed for this review | Coming-soon status text |
| #B7BDC9 | #0A0B10 / #14151C | 10.4:1 / 9.6:1 | computed for this review | Portal home link (its background isn't stated) |
| #F5A623 | #0A0B10 | 9.70:1 | tokens-raw.md | Amber eyebrow on void |
| #111118 | #F5A623 | 9.27:1 | tokens-raw.md | Text on amber |
| #8B909E | #0A0B10 | 6.16:1 | tokens-raw.md | Build hash on void |
| #8B909E | #14151C | 5.7:1 | computed for this review | Build hash inside a panel |
| #FF2E9F | #0A0B10 | 5.75:1 | tokens-raw.md | Magenta on void. Graphics only, never text |

Every text pair on a **solid** background passes AA. Text over a **scrim** depends on the scene behind it. Worst cases computed for this review against a pure-white scene:
- Recap text #F7F8FF on the 0.72 scrim: about 7.8:1. Passes.
- Portal-lock prompt #F5A623 on the 0.55 scrim: about 2.2:1. **Fails** over a bright scene. Real Atrium and Yard scenes are dark (observed), so it probably passes in practice, but this needs checking in play (Open questions).

The damage arc (#FF5A6A) and kill hitmarker (#FF8AD4) are graphics drawn over the live 3D scene and also need checking in play.

---

## 3. Typography

### 3.1 Families

| Proposed token | Value | Use | Count |
|---|---|---|---|
| `font.family.sans` | `ui-sans-serif, system-ui, sans-serif` | Everything | 5 |
| `font.family.mono` | `ui-monospace, monospace` | Build hash, FPS readout | 2 |

No web fonts are loaded, and no fonts are requested over the network [tokens-raw.md].

### 3.2 Weights

| Proposed token | Value | Use | Count |
|---|---|---|---|
| `font.weight.regular` | 400 | Warning, about line, credits, build hash, controls list, consent copy | 8 |
| `font.weight.bold` | 700 | h1, buttons, labels, HUD, recap | 19 (the tokens-raw summary says 18; its table says 19) |
| `font.weight.black` | 800 | Wordmark only | 1 |

### 3.3 Type scale by role

| Role (proposed token) | Size | Weight | Line-height | Tracking | Case | Source |
|---|---|---|---|---|---|---|
| `type.wordmark` | 52px | 800 | 0.9 | 0.12em (+0.12em indent) | upper | index.html:247 |
| `type.coming-soon.h1` | 56px | 700 | 1 | 0.16em | as typed ("FRAG") | coming-soon:67 |
| `type.h1` (panels) | 48px | 700 | 1 | 0.08em | upper | index.html:124 |
| `type.hud.banner` | 44px | 700 | 1.2 | 0.12em | as typed (callout strings are uppercase) | hud.css:348 |
| `type.hud.value` | 40px | 700 | 1 | 0.02em | — (tabular-nums) | hud.css:189 |
| `type.guide.h1` | 40px | browser default for h1 | 1.1 | 0.06em | as typed | guide.ts:103 |
| `type.hud.clear` | 36px | 700 (inherited) | 1.2 | 0.12em | as typed | hud.css:365 |
| `type.dialog.h1` (touch warning) | 28px | 700 | 1.35 | 0.04em | none | index.html:591 |
| `type.portal-lock` | 28px | 700 | 1.2 | 0.04em | none | index.html:450 |
| `type.recap` | clamp(18px, 3vh, 28px) | 700 | 1.35 | 0.08em | as typed | hud.css:414 |
| `type.copy` | clamp(16px, 2.35vh, 28px) | inherited | 1.45 | — | none | index.html:134 |
| `type.button` | clamp(16px, 2.1vh, 24px) | 700 | — | 0.06em | upper | index.html:145 |
| `type.hud.label` | 24px | 700 | 1 | 0.08em | upper | hud.css:173 |
| `type.hud.streak` | 22px | 700 | 1.2 | 0.12em | as typed | hud.css:354 |
| `type.guide.h2` | 22px | browser default | 1.2 | — | as typed | guide.ts:104 |
| `type.hud.wave` | 18px | 700 | 1 | 0.12em | as typed | hud.css:306 |
| `type.guide.base` / `type.guide.h3` | 18px (html root) / 18px | 400 / browser default | 1.5 / 1.3 | — | as typed | guide.ts:93, :105 |
| `type.eyebrow` | clamp(12px, 1.7vh, 18px) | inherited | — | 0.16em | upper | index.html:117 |
| `type.guide.eyebrow` | 16px | inherited | — | 0.14em | upper | guide.ts:109-115 |
| `type.body` (title warning, about line, credits) | 16px | 400 | 1.4 | 0 | none | index.html:270, :280, :371 |
| `type.menu-button` (title menu, level toggles) | 16px | 700 (inherited from `button`) | inherited | 0.04em | upper (inherited from `button`) | index.html:325 |
| `type.hud.small` (mute, speed, cue, copy-score) | 16px | 700 | 1–1.2 | 0.08–0.12em | as typed | hud.css:213, :232, :387, :475 |
| `type.small` (settings, controls list, consent, footer) | 14px | 400 (consent buttons 700) | 1.2–1.3 | 0–0.04em | none | index.html:174, :189, :211 |
| `type.status` (coming-soon) | 14px | 700 | — | 0.22em | upper | coming-soon:75-81 |
| `type.badge` | 14px | 700 | 1.4 | 0.08em | as typed | hud.css:457 |
| `type.mono.hash` | 12px mono | 400 | 1.2 | 0.04em | none | index.html:157-164 |

Raw size set: 12, 14, 16 (most common, 16 uses), 18, 22, 24, 28, 36, 40, 44, 48, 52 and 56px, plus the clamp values above [tokens-raw.md].

**Scaling:** only panel copy, buttons, eyebrows, the FPS readout and the death recap scale with viewport height. HUD stats, labels, banners and callouts are fixed pixel sizes [css/hud.css:173, 189, 348; css/index-inline.css:84, 101, 112, 535]. tokens-raw.md's summary calls `clamp(16px, 2.35vh, 28px)` a HUD size, but that value is `.copy`.

**Menu buttons are uppercase and bold by inheritance.** `.title-menu button` sets size and tracking but doesn't override the base `button` rule's `text-transform: uppercase` or `font-weight: 700` (inferred from the cascade in css/index-inline.css:105-117 and :284-295; not seen rendered).

### 3.4 Letter-spacing scale

| Proposed token | Value | Count | Typical use |
|---|---|---|---|
| `tracking.none` | 0 | 6 | Body lines |
| `tracking.xs` | 0.02em | 1 | HUD values |
| `tracking.sm` | 0.04em | 10 | Menu buttons, small UI, build hash |
| `tracking.md` | 0.06em | 3 | Buttons, guide h1, recap note |
| `tracking.lg` | 0.08em | 7 | h1, HUD labels, speedometer, recap |
| `tracking.xl` | 0.12em | 4 | Wordmark, HUD wave, mute flag, banners |
| (guide eyebrow only) | 0.14em | 1 | /guide/ eyebrow |
| `tracking.2xl` | 0.16em | 2 | Eyebrow, coming-soon h1 |
| `tracking.3xl` | 0.22em | 1 | Coming-soon status |

Rule (observed): uppercase text always gets at least 0.04em; sentence-case body text gets 0.

### 3.5 Line-heights

| Value | Count |
|---|---|
| 0.9 | 1 (wordmark) |
| 1 | 6 |
| 1.1 | 1 |
| 1.2 | 8 |
| 1.25 | 1 |
| 1.3 | 7 |
| 1.35 | 3 |
| 1.4 | 4 |
| 1.45 | 2 |
| 1.5 | 1 (guide body) |

---

## 4. Spacing

No spacing scale is declared. These are the values in use [tokens-raw.md]:

| Proposed token | Value | Notes |
|---|---|---|
| `space.0` | 0 | 28 uses (resets) |
| `space.0-5` | 2px | Chip padding (2px 6px, 2px 8px) |
| (one-off) | 3px | .title-menu gap |
| `space.1` | 4px | 5 uses: small margins, HUD chip padding |
| `space.1-5` | 6px | 4 uses: row gaps, chip padding |
| `space.2` | 8px | **Most-used gap** (8 uses) |
| (one-off) | 10px | Checkbox gap, badge margin |
| `space.3` | 12px | Settings gap, column gap |
| `space.4` | 16px | Bests gap, credits link spacing, page edge insets |
| (one-off) | 18px | Settings top margin, build-hash margin |
| `space.6` | 24px | Overlay padding, button top margin, HUD bar inset |
| `space.8` | 32px | Panel and title-screen side padding |
| `space.9` | 36px | Panel top padding, HUD bar gap |

The scale is roughly 4px-based, with 2, 6, 10 and 18 as in-between steps (inferred from the frequency table). No source calls it a 4px grid. **For new UI**, pick from the named tokens and avoid new one-off values (rule, D-12).

**Component padding as used**

| Component | Padding |
|---|---|
| Panel | 36px 32px 28px |
| Title card (overrides panel) | 12px 20px 8px |
| Coming-soon card | 40px 32px 36px |
| Default button | 12px 22px |
| Title-menu / toggle button | 4px 12px |
| Consent strip / consent button | 8px 12px / 6px 12px |
| Guide "Play now" | 12px 18px |
| HUD stat | 6px 8px 4px |
| HUD wave / mute / speed | 4px 10px / 4px 8px / 4px 8px |
| Wave banner / streak callout | 12px 24px / 6px 12px |
| Recap badge | 2px 8px |
| Copy-score button / field | 8px 16px / 8px 10px |
| Guide `main` | 32px 16px 64px |

---

## 5. Size and layout

| Proposed token | Value | Where |
|---|---|---|
| `size.panel` | `min(440px, 100%)` | .panel index.html:97 |
| `size.panel-wide` | `min(520px, 100%)` | .title-card index.html:239 |
| `size.coming-soon-card` | `min(440px, calc(100% - 48px))` | coming-soon:42 |
| `size.guide-max` | `max-width: 880px` | guide.ts:102 |
| `size.consent-copy-min` | `min(320px, 100%)` | index.html:484 |
| `size.copy-score-line` | `min(100%, 28rem)` | hud.css:484 |
| `size.rule` | 3px (panel rule and wordmark bar) | index.html:110, :262 |
| `size.control` | 16px (checkbox; range height) | index.html:201, :216-217 |
| `size.crosshair` | 28px box; ticks 2×8px | hud.css:38-39, :52-53, :68-69 |
| `size.hitmarker` | 16px (normal) / 27px (kill); 2px strokes | hud.css:85-86, :115-116, :100 |
| `size.damage-arc` | 18vmin × 9vmin, 24px stroke | hud.css:135-138 |
| `size.speed-line` | 64px × 2px | hud.css:264-265 |
| `size.mark` (coming-soon) | 56px | coming-soon:62-63 |
| Screenshot | 1280×720 | guide.ts img width/height (css/guide-page.ts:60) |
| OG card | 1200×630 | logos/logos.md |
| PWA icons | 192px, 512px | logos/logos.md |
| itch cover / banner | 630×500 / 1920×400 | logos/logos.md |

**HUD positions** (hud.css):
- HUD bar: 24px from the sides, 22px from the bottom.
- Mute flag and wave counter: 16px from the top.
- Speedometer: 108px from the bottom.
- Wave banner: centered at 22% of screen height.
- Streak callout: grows upward from 100px above center.

**Breakpoints:** none. There are no `@media` queries. Sizing uses `min()`, `clamp()` and `vh`, and there's no mobile layout [tokens-raw.md].

---

## 6. Radius, borders, elevation

### Radius

| Proposed token | Value |
|---|---|
| `radius.none` | 0. Panels, buttons, chips and the crosshair are square |
| (damage arc only) | `18vmin 18vmin 0 0` (hud.css:140) |

### Borders

| Proposed token | Value | Use |
|---|---|---|
| `border.panel` | 1px solid rgba(0, 229, 255, 0.75) | Panel, consent strip, coming-soon card |
| `border.control` | 1px solid rgba(0, 229, 255, 0.85) | Menu buttons, level toggles, consent buttons |
| `border.selected` | border-color #FF2E9F | Pressed level toggle |
| `border.hud-ghost` | 1px solid #F7F8FF | Copy-score button and field |
| `border.damage` | 24px solid #FF5A6A (no bottom) | Damage arc |

### Shadows, glows, outlines

| Proposed token | Value | Use | Where |
|---|---|---|---|
| `shadow.panel-glow` | `0 0 32px rgba(0, 229, 255, 0.16)` | Panel and coming-soon card | index.html:101; coming-soon:47 |
| `shadow.selected-bar` | `inset 3px 0 0 #ff2e9f` | Pressed level toggle | index.html:352 |
| `shadow.hud-outline` | `0 0 0 1px #07080d` | Crosshair, hitmarker | hud.css:46, :103 |
| `shadow.kill-glow` | `0 0 8px #ff3aa8, 0 0 0 1px #07080d` | Kill hitmarker | hud.css:121-123 |
| `text-shadow.hud-outline` | `1px 0 0 #07080d, -1px 0 0 #07080d, 0 1px 0 #07080d, 0 -1px 0 #07080d` | HUD labels, values, wave banner, streak callout | hud.css:177-181, :194-198, :338-342 |
| `focus.ring` | `outline: 2px solid #00e5ff; outline-offset: 3px` | Every button and link. Range and checkbox inputs use the browser default | index.html:153, :386, :432, :543; guide.ts:126 |

### Z-index (stacking order)

| Layer | z-index | Element |
|---|---|---|
| 3D canvas | 0 | `canvas` index.html:52 |
| HUD | 1 | `#hud` hud.css:4 |
| App shell / consent strip | 2 | `#app-shell` :58; `#consent-strip` :468 |
| FPS readout | 3 | `#fps-readout` :562 |
| Portal lock / touch warning | 4 | `#portal-lock` :440; `#touch-warning` :578 |

---

## 7. Motion

- There are no CSS `transition` or `animation` declarations [tokens-raw.md].
- The only motion described is the title screen's slow camera drift inside the 3D scene (README) [tokens-raw.md].
- The HUD has a `dim` mode at opacity 0.35 [hud.css:15-17]. The hitmarker starts at `opacity: 0` [hud.css:87] and is probably animated from script (inferred; hud.ts animation code isn't in the bundle).
- **For new UI:** add no CSS transitions until a motion spec exists (rule, D-12; it matches what ships today).

---

## 8. Component recipes

Each recipe is built from the tokens above. Values come from components-raw.md and the CSS copies.

**Panel**
- bg `color.bg.panel` · border `border.panel` · shadow `shadow.panel-glow` · padding 36/32/28 · width `size.panel`
- `::before`: a 3px `gradient.panel-rule` across the top.
- The title card is a panel with its own padding (12/20/8) and width (`size.panel-wide`).

**Wordmark**
- `type.wordmark` in `color.text.primary`.
- `::after`: a 3px `gradient.wordmark-bar` with a 4px top margin. Full CSS is in brand-book.md §8.3.

**Primary button** (base `button`, `#title-play`)
- bg `color.accent.amber` · text `color.bg.ink` · no border · `type.button` (uppercase, 700, 0.06em) · padding 12px 22px · margin-top 24px · focus `focus.ring`
- `#title-play` keeps the amber fill inside the outlined title menu.
- Use one per screen.

**Menu button** (`.title-menu button`)
- transparent · `border.control` · text `color.text.primary` · `type.menu-button` · left-aligned · padding 4px 12px

**Toggle, selected** (`.title-choice button[aria-pressed="true"]`)
- Menu-button style plus `border.selected` and `shadow.selected-bar`.

**Consent button**
- bg `color.bg.panel` · `border.control` · 14px · 700 · 0.04em · no text-transform · centered · padding 6px 12px.

**Ghost button** (`#copy-score`)
- transparent · `border.hud-ghost` · `color.text.hud` · 16px · 700 · 0.08em · no text-transform · padding 8px 16px.

**Guide CTA** (`.play`)
- `color.accent.amber` fill · `color.bg.ink` text · 700 · padding 12px 18px · no underline.

**Eyebrow**
- `color.accent.amber` · uppercase · 0.16em (0.14em on the guide) · margin-bottom 8px.

**HUD plate** (stat, wave, mute, speed, banner, callout)
- bg `color.bg.panel` · text `color.text.hud` (the speedometer uses `color.text.secondary`) · 700. Add `text-shadow.hud-outline` on labels, values, banners and callouts.

**HUD cue / recap badge**
- bg `color.accent.amber` · text `color.bg.ink` · 700 · 0.08em.

**Overlay**
- Full-bleed `color.scrim.55` · padding 24px · centered.

**Death recap**
- `color.scrim.72` · `type.recap` · centered column · gap 8px.

**Form controls**
- Range and checkbox use `accent-color: #00e5ff`. Checkboxes are 16px.
- Setting values use `color.text.primary` and tabular-nums.

---

## 9. Proposed CSS custom properties

**Proposal only.** The repo declares none. Every value is copied from the source; the names are suggestions (inferred). It covers the UI layer only, not the world palette.

```css
:root {
  /* Color: surfaces */
  --frag-bg-void: #0a0b10;
  --frag-bg-panel: #14151c;
  --frag-bg-ink: #111118;

  /* Color: text */
  --frag-text-primary: #f4f6fb;
  --frag-text-hud: #f7f8ff;
  --frag-text-secondary: #d5d8e2;
  --frag-text-muted: #b7bdc9;
  --frag-text-tertiary: #8b909e;
  --frag-link-guide: #8ef6ff;

  /* Color: accents */
  --frag-cyan: #00e5ff;
  --frag-magenta: #ff2e9f;   /* never a text color */
  --frag-amber: #f5a623;     /* one fill per screen */
  --frag-acid: #c8ff3d;

  /* Color: HUD */
  --frag-hud-outline: #07080d;
  --frag-hud-hit: #e7ffff;
  --frag-hud-kill: #ff8ad4;
  --frag-hud-kill-glow: #ff3aa8;
  --frag-hud-damage: #ff5a6a;
  --frag-hud-speed-high: #9af7ff;

  /* Color: alpha */
  --frag-border-panel: rgba(0, 229, 255, 0.75);
  --frag-border-control: rgba(0, 229, 255, 0.85);
  --frag-glow-panel: rgba(0, 229, 255, 0.16);
  --frag-speed-line: rgba(0, 229, 255, 0.45);
  --frag-scrim: rgba(10, 11, 16, 0.55);
  --frag-scrim-recap: rgba(10, 11, 16, 0.72);
  --frag-scrim-chip: rgba(10, 11, 16, 0.8);

  /* Gradients */
  --frag-gradient-panel-rule: linear-gradient(90deg, #00e5ff, #ff2e9f);
  --frag-gradient-wordmark-bar: linear-gradient(90deg, #00e5ff 0 68%, #ff2e9f 68% 100%);

  /* Type */
  --frag-font-sans: ui-sans-serif, system-ui, sans-serif;
  --frag-font-mono: ui-monospace, monospace;
  --frag-weight-regular: 400;
  --frag-weight-bold: 700;
  --frag-weight-black: 800;  /* wordmark only */
  --frag-tracking-xs: 0.02em;
  --frag-tracking-sm: 0.04em;
  --frag-tracking-md: 0.06em;
  --frag-tracking-lg: 0.08em;
  --frag-tracking-xl: 0.12em;
  --frag-tracking-2xl: 0.16em;
  --frag-tracking-3xl: 0.22em;

  /* Space */
  --frag-space-0-5: 2px;
  --frag-space-1: 4px;
  --frag-space-1-5: 6px;
  --frag-space-2: 8px;
  --frag-space-3: 12px;
  --frag-space-4: 16px;
  --frag-space-6: 24px;
  --frag-space-8: 32px;
  --frag-space-9: 36px;

  /* Shape and elevation */
  --frag-radius: 0;
  --frag-rule: 3px;
  --frag-shadow-panel: 0 0 32px rgba(0, 229, 255, 0.16);
  --frag-shadow-selected: inset 3px 0 0 #ff2e9f;
  --frag-focus-ring: 2px solid #00e5ff;
  --frag-focus-offset: 3px;

  /* Layout */
  --frag-panel-width: min(440px, 100%);
  --frag-panel-wide-width: min(520px, 100%);
}
```

---

## Open questions

1. **Adopt tokens in code?** Should the names in §9 go into the repo, or should values stay as literals? The source doesn't say.
2. **Unused GDD colors:** Concrete #1A1D24 and Alert/blood #FF3B3B appear nowhere in the CSS or TS. Should the UI use them (for example, #FF3B3B for the damage arc in place of #FF5A6A), or should the GDD palette be updated to match the code?
3. **Near-duplicates:** two near-whites (#F4F6FB shell, #F7F8FF HUD) and several light cyans (#8EF6FF guide link, #9AF7FF speed, world #7AF6FF and #8AF7FF). Are these intentional or drift?
4. **Weapon cyan and magenta** (#3DE1FF, #FF3AA8) differ from the brand values (#00E5FF, #FF2E9F). Intentional?
5. **Active armor pickup color** isn't in the source; only ARMOR_DORMANT #06343D is. Probably a cyan, inferred from the dormant color's hue but unconfirmed.
6. **Contrast against the live scene:** the portal-lock prompt (#F5A623 on the 0.55 scrim) drops to about 2.2:1 over a bright scene. Raise the scrim opacity or keep it as is? #FF5A6A (damage arc) and #FF8AD4 (kill hitmarker) sit over the 3D render, so a fixed ratio can't be computed. All of these need checking in play. The portal home link's background (#B7BDC9 text) isn't stated; both candidates pass (§2).
7. **Weight count:** the tokens-raw.md summary gives 700 "18 uses", but its table says 19.
8. **tokens-raw.md selector labels** for guide.ts entries are wrong (for example "body {color}" for the `a` rule), and its summary calls a `.copy` clamp a HUD size. Fix the generator before reusing its output.
9. **OG and itch wordmark settings** (size, tracking, weight, bar proportions, the og-atrium plate) come from scripts/og.mjs, which isn't in the bundle.
10. **crawl.ts styles** aren't in the bundle beyond a few color lines. Which page it styles isn't stated (probably /press/, inferred from the matching `.by` and `figcaption` rules).
11. **Motion timings** for the hitmarker, wave banner and streak callout come from script (hud.ts, callouts.ts), which isn't in the bundle.
12. **Minimum sizes and clear space** for the wordmark and app icon aren't defined.
