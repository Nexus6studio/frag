// Headless contracts UI: complete one contract, read the recap line, reload,
// and open the title panel with mouse, keyboard, and a fake pad.

import { ensurePlaying, formatPlayState, readPlayState } from "./ensure-playing.mjs";

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 960, height: 600 },
  { width: 640, height: 360 },
  { width: 390, height: 844 },
];

function overflowX(page) {
  return page.evaluate(() => {
    const card = document.querySelector("#title-card");
    const recap = document.querySelector("#death-recap");
    return {
      page: document.documentElement.scrollWidth > window.innerWidth + 1,
      card: card instanceof HTMLElement && card.scrollWidth > card.clientWidth + 1,
      recap: recap instanceof HTMLElement && recap.hidden !== true && recap.scrollWidth > recap.clientWidth + 1,
    };
  });
}

async function waitForPadState(page, predicate, timeoutMessage) {
  try {
    await page.waitForFunction(predicate, undefined, { timeout: 5000 });
    return true;
  } catch {
    return timeoutMessage;
  }
}

async function waitDead(page) {
  await ensurePlaying(page);
  // This check needs the recap and the stored contracts, not a drone hit.
  await page.evaluate(() => {
    window.__fragBenchKill = true;
  });
  const start = Date.now();
  while (Date.now() - start < 90000) {
    const dead = await page.evaluate(() => document.querySelector("#hud")?.getAttribute("data-mode") === "dead");
    if (dead) return true;
    const phase = await page.evaluate(() => document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "");
    if (phase === "paused") await ensurePlaying(page);
    await page.waitForTimeout(300);
  }
  const playState = await readPlayState(page);
  console.log(`contracts waitDead timeout ${formatPlayState(playState)}`);
  return false;
}

export async function assertContractsUi(browser, errors, origin) {
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: VIEWPORTS[0] });
  const ga = [];
  const cons = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/googletagmanager|google-analytics|google.com\/g\/collect/i.test(url)) ga.push(url);
  });
  page.on("pageerror", (error) => cons.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") cons.push(msg.text());
  });

  try {
    await page.addInitScript(() => {
      window.__fragBenchFrags = 15;
      window.__fragBenchHp = 1;
    });
    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 20000 });
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.locator("#title-play").click();
    await page.waitForFunction(() => document.querySelector("#hud")?.getAttribute("data-mode") === "play", undefined, {
      timeout: 15000,
    });
    if (!(await waitDead(page))) errors.push("contracts run did not die");
    await page.waitForTimeout(1100);
    const recap = await page.evaluate(() => ({
      lines: [0, 1, 2].map((index) => {
        const node = document.querySelector(`#recap-contract-${index}`);
        return {
          text: node?.textContent ?? "",
          hidden: node instanceof HTMLElement ? node.hidden : true,
        };
      }),
      stored: localStorage.getItem("frag:contracts:v1"),
    }));
    if (recap.lines[0]?.hidden || recap.lines[0]?.text !== "Contract complete: Atrium Bronze") {
      errors.push(`contracts recap ${JSON.stringify(recap.lines)}`);
    }
    if (!recap.stored) errors.push("contracts run did not write frag:contracts:v1");

    for (const size of VIEWPORTS) {
      await page.setViewportSize(size);
      const fit = await overflowX(page);
      if (fit.page || fit.recap) errors.push(`contracts recap overflow at ${size.width}x${size.height}`);
    }

    await page.setViewportSize(VIEWPORTS[0]);
    await page.locator("#recap-title").click();
    await page.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "title", undefined, {
      timeout: 10000,
    });
    await page.reload({ waitUntil: "load", timeout: 30000 });
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.locator("#title-bests").click();
    const title = await page.evaluate(() => ({
      line: document.querySelector("#record-contracts")?.textContent ?? "",
      button: document.querySelector("#title-contracts")?.textContent ?? "",
    }));
    if (title.line !== "Contracts 1 of 24") errors.push(`title contracts count ${JSON.stringify(title.line)}`);
    if (title.button.trim() !== "Contracts") errors.push(`contracts button ${JSON.stringify(title.button)}`);

    await page.locator("#title-contracts").click();
    const opened = await page.evaluate(() => ({
      hidden: document.querySelector("#title-contracts-panel")?.hidden ?? true,
      bronze: document.querySelector('[data-contract="atrium-bronze"]')?.textContent ?? "",
      rows: document.querySelectorAll("#title-contracts-panel [data-contract]").length,
    }));
    if (opened.hidden) errors.push("contracts panel stayed closed after mouse");
    if (!opened.bronze.startsWith("Atrium Bronze · ")) errors.push(`panel bronze ${JSON.stringify(opened.bronze)}`);
    if (opened.rows !== 24) errors.push(`panel listed ${opened.rows} contracts`);

    await page.keyboard.press("Escape");
    const afterEsc = await page.evaluate(() => ({
      hidden: document.querySelector("#title-contracts-panel")?.hidden ?? false,
      focus: document.activeElement?.id ?? "",
    }));
    if (!afterEsc.hidden) errors.push("Escape did not close the contracts panel");
    if (afterEsc.focus !== "title-contracts") errors.push(`Escape focus ${JSON.stringify(afterEsc.focus)}`);

    await page.locator("#title-contracts").click();
    await page.evaluate(() => {
      window.__fakePad = {
        connected: true,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      };
      navigator.getGamepads = () => [
        {
          id: "FRAG fake standard pad",
          index: 0,
          connected: window.__fakePad.connected,
          mapping: "standard",
          axes: window.__fakePad.axes,
          buttons: window.__fakePad.buttons,
          timestamp: performance.now(),
          hapticActuators: [],
          vibrationActuator: null,
        },
      ];
    });
    await page.evaluate(() => {
      window.__fakePad.buttons[1] = { pressed: true, touched: true, value: 1 };
    });
    const padBWait = await waitForPadState(
      page,
      () => document.querySelector("#title-contracts-panel")?.hidden === true,
      "fake pad B did not close the contracts panel within 5000 ms",
    );
    await page.evaluate(() => {
      window.__fakePad.buttons[1] = { pressed: false, touched: false, value: 0 };
    });
    if (padBWait !== true) errors.push(padBWait);
    const afterPad = await page.evaluate(() => document.querySelector("#title-contracts-panel")?.hidden ?? false);
    if (!afterPad) errors.push("fake pad B did not close the contracts panel");

    await page.locator("#title-contracts").click();
    await page.locator("#title-contracts").focus();
    await page.evaluate(() => {
      window.__fakePad.axes[1] = 1;
    });
    const padDownWait = await waitForPadState(
      page,
      () => {
        const active = document.activeElement;
        const focus = active?.getAttribute("data-contract") ?? active?.id ?? "";
        return Boolean(focus) && focus !== "title-contracts";
      },
      "pad Down from contracts did not leave title-contracts within 5000 ms",
    );
    await page.evaluate(() => {
      window.__fakePad.axes[1] = 0;
    });
    if (padDownWait !== true) errors.push(padDownWait);
    const afterDown = await page.evaluate(() => ({
      focus: document.activeElement?.getAttribute("data-contract") ?? document.activeElement?.id ?? "",
      tag: document.activeElement?.tagName ?? "",
    }));
    if (!afterDown.focus || afterDown.focus === "title-contracts") {
      errors.push(`pad Down from contracts stayed on ${JSON.stringify(afterDown)}`);
    }
    const assetsFocused = await page.evaluate(() => document.activeElement?.textContent?.trim() === "Assets");
    if (assetsFocused) errors.push("pad Down from the contracts panel jumped to Assets");
    await page.keyboard.press("Escape");

    for (const size of VIEWPORTS) {
      await page.setViewportSize(size);
      await page.locator("#title-bests").click().catch(() => {});
      const bestsOpen = await page.evaluate(() => document.querySelector("#title-bests-panel")?.hidden === false);
      if (!bestsOpen) await page.locator("#title-bests").click();
      await page.locator("#title-contracts").click();
      const fit = await overflowX(page);
      if (fit.page || fit.card) errors.push(`contracts panel overflow at ${size.width}x${size.height}`);
      const visible = await page.evaluate(() => {
        const button = document.querySelector("#title-contracts");
        const line = document.querySelector("#record-contracts");
        return {
          button: button instanceof HTMLElement && button.getClientRects().length > 0,
          line: line instanceof HTMLElement && line.getClientRects().length > 0,
        };
      });
      if (!visible.button || !visible.line) errors.push(`contracts controls hidden at ${size.width}x${size.height}`);
      await page.keyboard.press("Escape");
    }

    if (ga.length) errors.push(`contracts GA ${ga.join(", ")}`);
    if (cons.length) errors.push(`contracts console ${cons.join(" | ")}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`contracts UI failed: ${message}`);
  } finally {
    await context.close();
  }

  await assertContractsShownOnProd(browser, errors, origin);
}

async function assertContractsShownOnProd(browser, errors, origin) {
  const context = await browser.newContext();
  const page = await context.newPage({ viewport: VIEWPORTS[0] });
  try {
    await context.route("https://frag.n6s.ai/**", async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({ url: `${origin}${url.pathname}${url.search}` });
      await route.fulfill({ response });
    });
    await page.addInitScript(() => {
      window.__fragBenchFrags = 15;
      window.__fragBenchHp = 1;
    });
    await page.goto("https://frag.n6s.ai/", { waitUntil: "load", timeout: 20_000 });
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.locator("#title-play").click();
    await page.waitForFunction(() => document.querySelector("#hud")?.getAttribute("data-mode") === "play", undefined, {
      timeout: 15000,
    });
    if (!(await waitDead(page))) errors.push("contracts prod run did not die");
    await page.waitForTimeout(1100);
    const recap = await page.evaluate(() => ({
      lines: [0, 1, 2].map((index) => {
        const node = document.querySelector(`#recap-contract-${index}`);
        return {
          text: node?.textContent ?? "",
          hidden: node instanceof HTMLElement ? node.hidden : true,
        };
      }),
      stored: localStorage.getItem("frag:contracts:v1"),
    }));
    if (recap.lines[0]?.hidden || recap.lines[0]?.text !== "Contract complete: Atrium Bronze") {
      errors.push(`prod host contracts recap ${JSON.stringify(recap.lines)}`);
    }
    if (!recap.stored) errors.push("prod host did not write frag:contracts:v1");

    await page.locator("#recap-title").click();
    await page.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "title", undefined, {
      timeout: 10000,
    });
    await page.locator("#title-bests").click();
    const shown = await page.evaluate(() => {
      const visible = (selector) => {
        const node = document.querySelector(selector);
        return node instanceof HTMLElement && node.hidden !== true && node.getClientRects().length > 0;
      };
      return {
        line: visible("#record-contracts"),
        button: visible("#title-contracts"),
        panel: visible("#title-contracts-panel"),
        text: document.body.innerText.includes("Contracts "),
        lineText: document.querySelector("#record-contracts")?.textContent ?? "",
        buttonText: document.querySelector("#title-contracts")?.textContent ?? "",
      };
    });
    if (!shown.line || !shown.button || shown.panel || !shown.text) {
      errors.push(`prod host hid contracts UI ${JSON.stringify(shown)}`);
    }
    if (shown.lineText !== "Contracts 1 of 24") {
      errors.push(`prod host title contracts count ${JSON.stringify(shown.lineText)}`);
    }
    if (shown.buttonText.trim() !== "Contracts") {
      errors.push(`prod host contracts button ${JSON.stringify(shown.buttonText)}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`contracts prod show failed: ${message}`);
  } finally {
    await context.close();
  }
}
