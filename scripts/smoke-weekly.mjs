// Headless Weekly Gauntlet checks. Serves the same preview as smoke.

import fs from "node:fs";
import { ATRIUM_SPAWN } from "../src/atrium.ts";
import { YARD_SPAWN } from "../src/yard.ts";
import { isoWeekId, weeklyPlan } from "../src/weekly.ts";
import { ensurePlaying, formatPlayState, readPlayState } from "./ensure-playing.mjs";

const PAGE_CSP = JSON.parse(fs.readFileSync(new URL("../public/staticwebapp.config.json", import.meta.url), "utf8"))
  .globalHeaders["Content-Security-Policy"];

async function applyPageCsp(page) {
  await page.route("**/*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": PAGE_CSP },
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readWeekly(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    return canvas && "fragWeekly" in canvas ? canvas.fragWeekly : null;
  });
}

async function faceSpawn(page, level) {
  const spawn = level === "yard" ? YARD_SPAWN : ATRIUM_SPAWN;
  await page.evaluate((pose) => {
    window.__fragViewProbe = pose;
  }, { ...spawn, yaw: 0 });
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
      }),
  );
}

async function readStats(page) {
  const start = Date.now();
  let previous = null;
  while (Date.now() - start < 8_000) {
    const stats = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      return canvas && canvas.fragStats ? canvas.fragStats : null;
    });
    if (stats && stats.calls >= 30 && previous && previous.calls === stats.calls && previous.triangles === stats.triangles) {
      return stats;
    }
    previous = stats;
    await sleep(150);
  }
  return previous;
}

async function readStorage(page) {
  return page.evaluate(() => {
    const keys = ["frag:scores:v1", "frag:record:v1", "frag:daily:v1", "frag:weekly:v1"];
    const out = {};
    for (const key of keys) out[key] = localStorage.getItem(key);
    return out;
  });
}

async function play(page) {
  await page.locator("#title-play").click();
  await page.waitForFunction(() => document.querySelector("#app-shell")?.getAttribute("data-phase") === "playing", null, {
    timeout: 10_000,
  });
}

async function readWeeklyClock(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    const weekly = canvas && "fragWeekly" in canvas ? canvas.fragWeekly : null;
    const sim = canvas && canvas.fragSim ? canvas.fragSim : null;
    return {
      phase: document.querySelector("#app-shell")?.getAttribute("data-phase") ?? "",
      round: weekly?.round ?? null,
      bannerLeft: weekly?.bannerLeft ?? null,
      elapsed: weekly?.elapsed ?? null,
      ended: weekly?.ended === true,
      hp: weekly?.hp ?? null,
      simFrames: typeof sim?.frames === "number" ? sim.frames : null,
    };
  });
}

function formatWeeklyClock(clock) {
  return `round ${clock.round} bannerLeft ${clock.bannerLeft} elapsed ${clock.elapsed} hp ${clock.hp} simFrames ${clock.simFrames} phase ${clock.phase}`;
}

async function waitWeeklyClock(page, errors, label, ready) {
  const start = Date.now();
  let clock = await readWeeklyClock(page);
  let lastFrames = clock.simFrames;
  let lastMove = start;
  // The round banner is 2s of sim. On a slow runner that is longer than 8s of
  // wall time, so this wait follows simFrames and fails if those frames stop.
  while (Date.now() - start < 90_000) {
    if (clock.phase === "paused") await ensurePlaying(page);
    clock = await readWeeklyClock(page);
    if (typeof clock.simFrames === "number" && clock.simFrames !== lastFrames) {
      lastFrames = clock.simFrames;
      lastMove = Date.now();
    }
    if (ready(clock)) return clock;
    if (Date.now() - lastMove >= 15_000) break;
    await sleep(50);
  }
  const line = `${label} timed out ${formatWeeklyClock(clock)}`;
  console.log(line);
  errors.push(line);
  return clock;
}

async function skipRound(page, errors) {
  await waitWeeklyClock(
    page,
    errors,
    "weekly skip banner",
    (clock) => clock.ended || (clock.bannerLeft <= 0 && clock.phase === "playing"),
  );
  const before = await readWeeklyClock(page);
  await page.evaluate(() => {
    window.__fragWeeklySkip = true;
  });
  const after = await waitWeeklyClock(
    page,
    errors,
    "weekly skip",
    (clock) => clock.ended || clock.elapsed !== before.elapsed || (before.round != null && clock.round !== before.round),
  );
  return after;
}

async function waitRound(page, round, errors) {
  await waitWeeklyClock(
    page,
    errors,
    `weekly round ${round} wait`,
    (clock) => clock.round === round && clock.bannerLeft <= 0 && clock.phase === "playing",
  );
  return readWeekly(page);
}

export async function assertWeekly(browser, origin, errors) {
  const now = new Date();
  const week = isoWeekId(now);
  const plan = weeklyPlan(week);
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  try {
    const fresh = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await fresh.addInitScript(() => {
      localStorage.removeItem("frag:settings:v1");
    });
    const levelQuery = plan.rounds[2].level === "yard" ? "?level=yard" : "";
    await fresh.goto(`${origin}/${levelQuery}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await fresh.bringToFront();
    await fresh.waitForSelector("#title-play", { timeout: 15_000 });
    await play(fresh);
    await faceSpawn(fresh, plan.rounds[2].level);
    const freshDraw = await readStats(fresh);
    await fresh.close();

    await page.addInitScript(() => {
      localStorage.removeItem("frag:settings:v1");
      window.__fakePad = {
        connected: true,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
      };
      navigator.getGamepads = () => [
        {
          id: "FRAG fake standard pad",
          index: 0,
          connected: true,
          mapping: "standard",
          axes: window.__fakePad.axes,
          buttons: window.__fakePad.buttons,
          timestamp: performance.now(),
          hapticActuators: [],
          vibrationActuator: null,
        },
      ];
    });
    await page.goto(`${origin}/?weekly=${week}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.bringToFront();
    await page.waitForSelector("#title-play", { timeout: 15_000 });
    const seeded = await readStorage(page);
    await play(page);
    let state = await waitRound(page, 1, errors);
    if (!state || state.round !== 1 || state.level !== "atrium") {
      errors.push(`weekly round 1 is ${JSON.stringify(state)}`);
    }
    if (state && (state.hp !== 100 || state.armor !== 0 || state.mag !== 40 || state.reserve !== 40)) {
      errors.push(`weekly round 1 stats ${state.hp}/${state.armor}/${state.mag}+${state.reserve}`);
    }

    await page.evaluate(() => {
      window.__fragWeeklyKill = true;
    });
    await sleep(120);
    state = await waitRound(page, 2, errors);
    if (!state || state.round !== 2 || state.level !== "yard") {
      errors.push(`weekly death did not move to round 2: ${JSON.stringify(state)}`);
    }
    if (state && (state.hp !== 100 || state.armor !== 0 || state.mag !== 40 || state.reserve !== 40)) {
      errors.push(`weekly round 2 stats did not reset: ${state.hp}/${state.armor}/${state.mag}+${state.reserve}`);
    }
    const recapHidden = await page.evaluate(() => {
      const death = document.querySelector("#death-recap");
      return !(death instanceof HTMLElement) || death.hidden === true;
    });
    if (!recapHidden) errors.push("weekly mid-run death showed the recap");

    await skipRound(page, errors);
    state = await waitRound(page, 3, errors);
    if (!state || state.round !== 3 || state.level !== plan.rounds[2].level) {
      errors.push(`weekly round 3 is ${JSON.stringify(state)}, expected ${plan.rounds[2].level}`);
    }
    await faceSpawn(page, plan.rounds[2].level);
    const weeklyDraw = await readStats(page);
    if (!weeklyDraw || !freshDraw) {
      errors.push("weekly draw sample missing");
    } else {
      if (Math.abs(weeklyDraw.calls - freshDraw.calls) > 1) {
        errors.push(`weekly round 3 draw calls ${weeklyDraw.calls} vs fresh ${freshDraw.calls}`);
      }
      if (weeklyDraw.triangles !== freshDraw.triangles) {
        const drift = Math.abs(weeklyDraw.triangles - freshDraw.triangles);
        if (drift > Math.max(2, freshDraw.triangles * 0.001)) {
          errors.push(`weekly round 3 triangles ${weeklyDraw.triangles} vs fresh ${freshDraw.triangles}`);
        }
      }
    }

    const beforeEnd = await waitWeeklyClock(
      page,
      errors,
      "weekly round 3 banner",
      (clock) => clock.round === 3 && clock.bannerLeft <= 0 && clock.phase === "playing",
    );
    await page.evaluate(() => {
      window.__fragWeeklyDt = 90;
    });
    const afterEnd = await waitWeeklyClock(
      page,
      errors,
      "weekly round 3 end",
      (clock) => clock.ended || (typeof clock.elapsed === "number" && clock.elapsed !== beforeEnd.elapsed),
    );
    state = await readWeekly(page);
    if (!state?.ended) {
      console.log(`weekly round 3 end wait ${formatWeeklyClock(afterEnd)}`);
      errors.push(`weekly run did not end after round 3: ${JSON.stringify(state)}`);
    }
    const stored = await readStorage(page);
    if (stored["frag:scores:v1"] !== seeded["frag:scores:v1"]) errors.push("weekly run wrote frag:scores:v1");
    if (stored["frag:record:v1"] !== seeded["frag:record:v1"]) errors.push("weekly run wrote frag:record:v1");
    if (stored["frag:daily:v1"] !== seeded["frag:daily:v1"]) errors.push("weekly run wrote frag:daily:v1");
    if (!stored["frag:weekly:v1"]) errors.push("current weekly run did not write frag:weekly:v1");

    try {
      await page.waitForFunction(() => {
        const death = document.querySelector("#death-recap");
        return death instanceof HTMLElement && death.hidden === false;
      }, null, { timeout: 8_000 });
    } catch (error) {
      const weekly = await readWeekly(page);
      const playState = await readPlayState(page);
      console.log(`weekly recap wait ${JSON.stringify(weekly)} ${formatPlayState(playState)}`);
      errors.push(`weekly recap did not appear: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return;
    }
    await sleep(1_100);
    await page.locator("#play-again").click();
    state = await waitRound(page, 1, errors);
    if (!state || state.round !== 1 || state.level !== "atrium" || state.ended || state.total !== 0) {
      errors.push(`weekly Play again started at ${JSON.stringify(state)}`);
    }

    for (let round = 0; round < 3; round += 1) {
      await skipRound(page, errors);
    }
    await page.waitForFunction(() => {
      const canvas = document.querySelector("canvas");
      const death = document.querySelector("#death-recap");
      return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true && death instanceof HTMLElement && death.hidden === false;
    }, null, { timeout: 8_000 });
    await sleep(1_100);
    await page.keyboard.press("Enter");
    state = await waitRound(page, 1, errors);
    if (!state || state.round !== 1 || state.level !== "atrium" || state.ended || state.total !== 0) {
      errors.push(`weekly Enter restart started at ${JSON.stringify(state)}`);
    }

    for (let round = 0; round < 3; round += 1) {
      await skipRound(page, errors);
    }
    await page.waitForFunction(() => {
      const canvas = document.querySelector("canvas");
      const death = document.querySelector("#death-recap");
      return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true && death instanceof HTMLElement && death.hidden === false;
    }, null, { timeout: 8_000 });
    await sleep(1_100);
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
      const pad = window.__fakePad;
      if (!pad) return;
      pad.buttons[0] = { pressed: true, touched: true, value: 1 };
    });
    await sleep(100);
    await page.evaluate(() => {
      const pad = window.__fakePad;
      if (!pad) return;
      pad.buttons[0] = { pressed: false, touched: false, value: 0 };
    });
    state = await waitRound(page, 1, errors);
    console.log(`weekly pad A restart started at ${JSON.stringify(state)}`);
    if (!state || state.round !== 1 || state.level !== "atrium" || state.ended || state.total !== 0) {
      errors.push(`weekly pad A restart started at ${JSON.stringify(state)}`);
    }
    await page.close();

    const heapPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await heapPage.goto(`${origin}/?weekly=${week}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await heapPage.waitForSelector("#title-play", { timeout: 15_000 });
    await play(heapPage);
    const heapCdp = await heapPage.context().newCDPSession(heapPage);
    await heapCdp.send("Runtime.enable");
    await heapCdp.send("Performance.enable");
    const heaps = [];
    const textures = [];
    for (let n = 0; n < 5; n += 1) {
      for (let round = 0; round < 3; round += 1) {
        await skipRound(heapPage, errors);
      }
      await heapPage.waitForFunction(() => {
        const canvas = document.querySelector("canvas");
        return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true;
      }, null, { timeout: 8_000 });
      // Forced CDP GC, then Runtime.getHeapUsage. usedJSHeapSize still feeds the 10% cap.
      await heapCdp.send("HeapProfiler.collectGarbage");
      const usage = await heapCdp.send("Runtime.getHeapUsage");
      const sample = await heapPage.evaluate(() => ({
        heap: performance.memory?.usedJSHeapSize ?? 0,
        textures: document.querySelector("canvas")?.fragStats?.textures ?? null,
        ended: document.querySelector("canvas")?.fragWeekly?.ended === true,
        round: document.querySelector("canvas")?.fragWeekly?.round ?? null,
      }));
      heaps.push(usage.usedSize || sample.heap);
      textures.push(sample.textures);
      if (!sample.ended || sample.round !== 3) {
        errors.push(`weekly heap run ${n + 1} was not a finished Gauntlet ${JSON.stringify(sample)}`);
      }
      if (n < 4) {
        await heapPage.waitForFunction(() => {
          const death = document.querySelector("#death-recap");
          return death instanceof HTMLElement && death.hidden === false;
        }, null, { timeout: 8_000 });
        await sleep(1_100);
        await heapPage.locator("#play-again").click();
        const restarted = await waitRound(heapPage, 1, errors);
        if (!restarted || restarted.round !== 1 || restarted.ended || restarted.total !== 0) {
          errors.push(`weekly heap restart ${n + 1} started at ${JSON.stringify(restarted)}`);
        }
      }
    }
    await heapPage.close();
    if (!(heaps[0] > 0) || !(heaps[1] > 0)) errors.push("weekly heap sample was empty");
    else if (heaps[4] > heaps[0] * 1.1) {
      errors.push(`weekly heap grew from ${heaps[0]} to ${heaps[4]}`);
    } else if (heaps[4] > heaps[1] * 1.05) {
      errors.push(`weekly heap run 5 ${heaps[4]} is more than 5% over run 2 ${heaps[1]}`);
    }
    console.log(`weekly heap ${heaps.join(" -> ")}`);
    console.log(`weekly heap run2 ${heaps[1]} run5 ${heaps[4]}`);
    if (textures[0] == null) errors.push("weekly texture sample was empty");
    else if (textures.some((count) => count !== textures[0])) {
      errors.push(`weekly textures grew ${textures.join(" -> ")}`);
    }
    console.log(`weekly textures ${textures.join(" -> ")}`);

    const past = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const pastErrors = [];
    past.on("pageerror", (error) => pastErrors.push(error.message));
    await past.goto(`${origin}/?weekly=2026-W50`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await past.waitForSelector("#title-play", { timeout: 15_000 });
    const pastBefore = await readStorage(past);
    await play(past);
    await past.evaluate(() => {
      window.__fragWeeklyFrag = true;
    });
    await sleep(80);
    for (let round = 0; round < 3; round += 1) {
      await skipRound(past, errors);
    }
    await past.waitForFunction(() => {
      const canvas = document.querySelector("canvas");
      return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true;
    }, null, { timeout: 8_000 }).catch(() => {});
    await sleep(200);
    const pastAfter = await readStorage(past);
    if (JSON.stringify(pastAfter) !== JSON.stringify(pastBefore)) {
      errors.push(`past weekly link wrote storage ${JSON.stringify(pastAfter)}`);
    }
    const pastContracts = await past.evaluate(() => localStorage.getItem("frag:contracts:v1"));
    if (pastContracts) errors.push(`past weekly link wrote frag:contracts:v1 ${pastContracts}`);
    if (pastErrors.length) errors.push(`past weekly console ${pastErrors.join(" | ")}`);
    await past.goto(`${origin}/?weekly=2099-W01`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await past.waitForSelector("#title-play", { timeout: 15_000 });
    const futureBefore = await past.evaluate(() => localStorage.getItem("frag:contracts:v1"));
    await play(past);
    await past.evaluate(() => {
      window.__fragWeeklyFrag = true;
    });
    await sleep(80);
    for (let round = 0; round < 3; round += 1) {
      await skipRound(past, errors);
    }
    await past.waitForFunction(() => {
      const canvas = document.querySelector("canvas");
      return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true;
    }, null, { timeout: 8_000 }).catch(() => {});
    const futureContracts = await past.evaluate(() => localStorage.getItem("frag:contracts:v1"));
    if (futureContracts !== futureBefore) {
      errors.push(`future weekly link wrote frag:contracts:v1 ${futureContracts}`);
    }
    await past.close();

    const bad = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const badErrors = [];
    bad.on("pageerror", (error) => badErrors.push(error.message));
    bad.on("console", (msg) => {
      if (msg.type() === "error") badErrors.push(msg.text());
    });
    await bad.goto(`${origin}/?weekly=nope`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await bad.waitForSelector("#title-play", { timeout: 15_000 });
    const titleVisible = await bad.locator("#title-play").isVisible();
    if (!titleVisible) errors.push("malformed weekly did not stay on the title");
    if (badErrors.length) errors.push(`malformed weekly console ${badErrors.join(" | ")}`);
    await bad.close();

    await assertWeeklyUi(browser, origin, errors, week, plan);

    if (consoleErrors.length) errors.push(`weekly console ${consoleErrors.join(" | ")}`);
    console.log(`weekly smoke week ${week} round3 ${plan.rounds[2].level} draws ${weeklyDraw?.calls}/${freshDraw?.calls}`);
  } finally {
    await page.close().catch(() => {});
  }
}

async function assertWeeklyUi(browser, origin, errors, week, plan) {
  void plan;
  const viewports = [
    { width: 1280, height: 720 },
    { width: 960, height: 600 },
    { width: 640, height: 360 },
    { width: 390, height: 844 },
  ];
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") pageErrors.push(msg.text());
    });
    try {
      await page.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForSelector("#title-weekly", { timeout: 15_000 });
      const title = await page.evaluate(() => {
        const card = document.querySelector("#title-card");
        const button = document.querySelector("#title-weekly");
        const daily = document.querySelector("#title-daily");
        const line = document.querySelector("#weekly-line");
        const style = button instanceof HTMLElement ? getComputedStyle(button) : null;
        const dailyStyle = daily instanceof HTMLElement ? getComputedStyle(daily) : null;
        return {
          label: button?.textContent ?? "",
          line: line?.textContent ?? "",
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || (card instanceof HTMLElement && card.scrollWidth > card.clientWidth + 1),
          sameStyle: style && dailyStyle ? style.borderTopColor === dailyStyle.borderTopColor && style.color === dailyStyle.color : false,
          ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
        };
      });
      if (title.label !== "Weekly") errors.push(`weekly button ${viewport.width} is ${JSON.stringify(title.label)}`);
      if (!title.line.startsWith(`Weekly · ${week} · `)) errors.push(`weekly line ${viewport.width} ${JSON.stringify(title.line)}`);
      if (title.overflow) errors.push(`weekly title overflow at ${viewport.width}x${viewport.height}`);
      if (!title.sameStyle) errors.push(`weekly button style differs from Daily at ${viewport.width}`);
      if (title.ga) errors.push(`weekly title GA at ${viewport.width}`);
      if (viewport.width === 640 && viewport.height === 360) {
        await page.locator("#title-bests").click();
        const contractsFit = await page.evaluate(() => {
          const card = document.querySelector("#title-card");
          const button = document.querySelector("#title-contracts");
          if (!(card instanceof HTMLElement) || !(button instanceof HTMLElement)) return { missing: true };
          card.scrollTop = 0;
          const cardBox = card.getBoundingClientRect();
          const box = button.getBoundingClientRect();
          const clip = Math.round(
            Math.max(0, cardBox.top - box.top) +
              Math.max(0, box.bottom - cardBox.bottom) +
              Math.max(0, -box.top) +
              Math.max(0, box.bottom - window.innerHeight) +
              Math.max(0, -box.left) +
              Math.max(0, box.right - window.innerWidth),
          );
          return {
            hidden: button.hidden || box.height < 32,
            clip,
            scroll: card.scrollHeight > card.clientHeight + 1,
          };
        });
        if (contractsFit.missing || contractsFit.hidden || contractsFit.clip !== 0) {
          errors.push(`contracts button clipped at 640x360 ${JSON.stringify(contractsFit)}`);
        }
      }

      await page.goto(`${origin}/?weekly=${week}&beat=12`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForSelector("#challenge-line", { timeout: 15_000 });
      const banner = await page.locator("#challenge-line").textContent();
      if ((banner ?? "").trim() !== `Beat 12 · Weekly ${week}`) {
        errors.push(`weekly challenge banner ${viewport.width} ${JSON.stringify(banner)}`);
      }

      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
      await applyPageCsp(page);
      await page.goto(`${origin}/daily/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const daily = await page.evaluate(() => {
        const root = document.documentElement;
        const play = document.querySelector("#weekly-play");
        return {
          overflow: root.scrollWidth > root.clientWidth + 1,
          href: play?.getAttribute("href") ?? "",
          rounds: document.querySelector("#weekly-rounds")?.textContent ?? "",
          ga: document.documentElement.innerHTML.includes("googletagmanager") || document.documentElement.innerHTML.includes("gtag("),
        };
      });
      if (daily.overflow) errors.push(`weekly daily overflow at ${viewport.width}x${viewport.height}`);
      if (daily.href !== `https://frag.n6s.ai/?weekly=${week}`) errors.push(`weekly daily href ${daily.href}`);
      if (!daily.rounds.includes("Round 1 · the Atrium")) errors.push(`weekly daily rounds ${daily.rounds}`);
      if (daily.ga) errors.push(`weekly daily GA at ${viewport.width}`);
      const ambers = await page.evaluate(() =>
        [...document.querySelectorAll("a, button")].filter((el) => getComputedStyle(el).backgroundColor === "rgb(245, 166, 35)").map((el) => el.id || el.textContent),
      );
      if (ambers.length !== 1) errors.push(`weekly daily amber count ${viewport.width} ${JSON.stringify(ambers)}`);
      await page.locator("#weekly-copy").click();
      await page.waitForFunction(
        () => document.querySelector("#weekly-copy")?.textContent === "Copied",
        undefined,
        { timeout: 3000 },
      ).catch(() => {});
      const copied = await page.evaluate(async () => {
        let clip = "";
        try {
          clip = await navigator.clipboard.readText();
        } catch (error) {
          clip = error instanceof Error ? error.message : "clipboard";
        }
        return { label: document.querySelector("#weekly-copy")?.textContent ?? "", clip };
      });
      const weeklyWant = `https://frag.n6s.ai/?weekly=${week}\nFRAG — Weekly ${week}`;
      if (copied.label !== "Copied") errors.push(`weekly daily copy ${viewport.width} ${copied.label}`);
      if (copied.clip !== weeklyWant) errors.push(`weekly daily clipboard ${viewport.width} ${JSON.stringify(copied.clip)}`);
    } catch (error) {
      errors.push(`weekly ui ${viewport.width}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    } finally {
      await page.close().catch(() => {});
    }
    if (pageErrors.length) errors.push(`weekly ui console ${viewport.width}: ${pageErrors.join(" | ")}`);
  }

  const recap = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await recap.goto(`${origin}/?weekly=${week}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await recap.waitForSelector("#title-play", { timeout: 15_000 });
    await play(recap);
    for (let round = 0; round < 3; round += 1) {
      await skipRound(recap, errors);
    }
    await recap.waitForFunction(() => {
      const death = document.querySelector("#death-recap");
      return death instanceof HTMLElement && death.hidden === false;
    }, null, { timeout: 8_000 });
    for (const viewport of viewports) {
      await recap.setViewportSize(viewport);
      const fit = await recap.evaluate(() => {
        const card = document.querySelector("#death-recap");
        return {
          text: card?.textContent ?? "",
          overflow: card instanceof HTMLElement ? card.scrollWidth > card.clientWidth + 1 : true,
        };
      });
      if (!fit.text.includes("Total ·")) errors.push(`weekly recap missing total at ${viewport.width}`);
      if (!fit.text.includes("Weekly best")) errors.push(`weekly recap missing best at ${viewport.width}`);
      if (fit.overflow) errors.push(`weekly recap overflow at ${viewport.width}x${viewport.height}`);
    }
    const headline = await recap.evaluate(() => ({
      frags: document.querySelector("#recap-frags")?.textContent ?? "",
      unrecordedHidden: document.querySelector("#recap-unrecorded") instanceof HTMLElement
        ? document.querySelector("#recap-unrecorded").hidden
        : false,
      weekly: document.querySelector("canvas")?.fragWeekly ?? null,
    }));
    const total = headline.weekly?.total ?? 0;
    const want = total === 1 ? "1 frag" : `${total} frags`;
    if (headline.frags !== want) errors.push(`weekly recap headline ${JSON.stringify(headline.frags)} expected ${JSON.stringify(want)}`);
    if (total >= 1 && headline.unrecordedHidden !== true) {
      errors.push("weekly recap showed no best recorded despite a saved total");
    }
  } catch (error) {
    errors.push(`weekly recap: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  } finally {
    await recap.close().catch(() => {});
  }
}
