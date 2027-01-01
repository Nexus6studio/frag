// Headless Weekly Gauntlet checks. Serves the same preview as smoke.

import { ATRIUM_SPAWN } from "../src/atrium.ts";
import { YARD_SPAWN } from "../src/yard.ts";
import { isoWeekId, weeklyPlan } from "../src/weekly.ts";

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

async function skipRound(page) {
  await page.evaluate(() => {
    window.__fragWeeklySkip = true;
  });
  await sleep(80);
}

async function waitRound(page, round, timeout = 8_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const state = await readWeekly(page);
    if (state && state.round === round && state.bannerLeft <= 0) return state;
    await sleep(50);
  }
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
    });
    await page.goto(`${origin}/?weekly=${week}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.bringToFront();
    await page.waitForSelector("#title-play", { timeout: 15_000 });
    const seeded = await readStorage(page);
    await play(page);
    let state = await waitRound(page, 1);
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
    state = await waitRound(page, 2);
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

    await skipRound(page);
    state = await waitRound(page, 3);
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

    await page.evaluate(() => {
      window.__fragWeeklyDt = 90;
    });
    await page.waitForFunction(() => {
      const canvas = document.querySelector("canvas");
      return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true;
    }, null, { timeout: 8_000 }).catch(() => {});
    state = await readWeekly(page);
    if (!state?.ended) errors.push(`weekly run did not end after round 3: ${JSON.stringify(state)}`);
    const stored = await readStorage(page);
    if (stored["frag:scores:v1"] !== seeded["frag:scores:v1"]) errors.push("weekly run wrote frag:scores:v1");
    if (stored["frag:record:v1"] !== seeded["frag:record:v1"]) errors.push("weekly run wrote frag:record:v1");
    if (stored["frag:daily:v1"] !== seeded["frag:daily:v1"]) errors.push("weekly run wrote frag:daily:v1");
    if (!stored["frag:weekly:v1"]) errors.push("current weekly run did not write frag:weekly:v1");
    await page.close();

    const heapPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await heapPage.goto(`${origin}/?weekly=${week}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await heapPage.waitForSelector("#title-play", { timeout: 15_000 });
    await play(heapPage);
    const heapCdp = await heapPage.context().newCDPSession(heapPage);
    const heaps = [];
    for (let n = 0; n < 5; n += 1) {
      for (let round = 0; round < 3; round += 1) {
        await heapPage.evaluate(() => {
          window.__fragWeeklySkip = true;
        });
        await sleep(250);
      }
      await heapPage.waitForFunction(() => {
        const canvas = document.querySelector("canvas");
        return canvas && canvas.fragWeekly && canvas.fragWeekly.ended === true;
      }, null, { timeout: 8_000 });
      // usedJSHeapSize includes garbage. Collect first so the 10% cap measures retained heap.
      await heapCdp.send("HeapProfiler.collectGarbage");
      const heap = await heapPage.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
      heaps.push(heap);
      if (n < 4) {
        await heapPage.evaluate(() => {
          const recap = document.querySelector("#death-recap");
          if (recap instanceof HTMLElement) recap.click();
        });
        await sleep(1_100);
        await heapPage.evaluate(() => {
          const recap = document.querySelector("#death-recap");
          if (recap instanceof HTMLElement) recap.click();
        });
        await sleep(200);
      }
    }
    await heapPage.close();
    if (!(heaps[0] > 0)) errors.push("weekly heap sample was empty");
    else if (heaps[4] > heaps[0] * 1.1) {
      errors.push(`weekly heap grew from ${heaps[0]} to ${heaps[4]}`);
    }
    console.log(`weekly heap ${heaps.join(" -> ")}`);

    const past = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const pastErrors = [];
    past.on("pageerror", (error) => pastErrors.push(error.message));
    await past.goto(`${origin}/?weekly=2026-W50`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await past.waitForSelector("#title-play", { timeout: 15_000 });
    const pastBefore = await readStorage(past);
    await play(past);
    for (let round = 0; round < 3; round += 1) {
      await past.evaluate(() => {
        window.__fragWeeklySkip = true;
      });
      await sleep(250);
    }
    await sleep(200);
    const pastAfter = await readStorage(past);
    if (JSON.stringify(pastAfter) !== JSON.stringify(pastBefore)) {
      errors.push(`past weekly link wrote storage ${JSON.stringify(pastAfter)}`);
    }
    if (pastErrors.length) errors.push(`past weekly console ${pastErrors.join(" | ")}`);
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

    if (consoleErrors.length) errors.push(`weekly console ${consoleErrors.join(" | ")}`);
    console.log(`weekly smoke week ${week} round3 ${plan.rounds[2].level} draws ${weeklyDraw?.calls}/${freshDraw?.calls}`);
  } finally {
    await page.close().catch(() => {});
  }
}
