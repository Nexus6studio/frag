// Title and settings rules for the portal zip only. Vite injects this sheet
// into that build's index.html. The main and staging documents never receive
// it, so their 1280x720 and 390x844 titles stay as they are.
//
// The full title card clears a 960x600 iframe and clips a 640x360 one: the
// wordmark starts above the viewport and the full-game link ends below it.
// 540px is the short side of that gap. Below it, the card tightens and body
// copy stays at 14px.
//
// `.setting-check { display: flex }` beats the user-agent `[hidden]` rule.
// The author override is what actually removes the Analytics row.

export const PORTAL_LAYOUT_CSS = `
html[data-frag-portal] .setting-check[hidden] {
  display: none;
}

html[data-frag-portal] #title-mutator-choices {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

/* Settings makes the card taller than a 960x600 or 640x360 iframe. Cap the
   card and scroll it. The closed title does not match this, so that screen
   stays put. The wordmark stays at the top of the scrollport instead of
   being centered out of the frame. */
html[data-frag-portal] .title-screen:has(#title-settings-panel:not([hidden])) {
  align-items: flex-start;
}

html[data-frag-portal] .title-card:has(#title-settings-panel:not([hidden])) {
  min-height: 0;
  max-height: 100%;
  overflow-x: hidden;
  overflow-y: auto;
}

@media (max-height: 540px) {
  html[data-frag-portal] .title-screen {
    padding: 4px 12px;
  }

  html[data-frag-portal] .title-card {
    padding: 4px 12px 4px;
  }

  html[data-frag-portal] .wordmark {
    margin: 0 0 2px;
    font-size: 28px;
    letter-spacing: 0.1em;
    line-height: 0.9;
    text-indent: 0.1em;
  }

  html[data-frag-portal] .wordmark::after {
    height: 3px;
    margin-top: 2px;
  }

  html[data-frag-portal] .title-warning,
  html[data-frag-portal] .title-about,
  html[data-frag-portal] .title-credits,
  html[data-frag-portal] .title-menu button,
  html[data-frag-portal] .title-choice button,
  html[data-frag-portal] .controls-card h2,
  html[data-frag-portal] .controls-card li,
  html[data-frag-portal] #portal-home {
    font-size: 14px;
    line-height: 1.25;
  }

  html[data-frag-portal] .controls-card {
    margin-top: 4px;
  }

  html[data-frag-portal] .controls-card h2 {
    margin: 0 0 2px;
  }

  html[data-frag-portal] .title-about {
    margin-top: 4px;
  }

  html[data-frag-portal] #daily-line,
  html[data-frag-portal] #challenge-line {
    margin-top: 2px;
  }

  html[data-frag-portal] .title-menu {
    gap: 3px;
    margin-top: 6px;
  }

  html[data-frag-portal] .title-menu button,
  html[data-frag-portal] .title-choice button {
    padding: 2px 10px;
  }

  html[data-frag-portal] .title-credits {
    margin-top: 4px;
  }

  html[data-frag-portal] #portal-home {
    margin-top: 2px;
  }
}
`.trim();
