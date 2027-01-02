// Run the weekly smoke case 10 times beside a second live page.
// Usage: node --experimental-strip-types scripts/weekly-round3-loop.mjs [origin]

import { chromium } from "playwright";
import { assertWeekly } from "./smoke-weekly.mjs";

const origin = (process.argv[2] ?? "http://127.0.0.1:4173").replace(/\/$/, "");
const loops = 10;
const browser = await chromium.launch();
let fails = 0;

for (let i = 1; i <= loops; i += 1) {
  const other = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await other.goto(`${origin}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await other.locator("#title-play").click().catch(() => {});
  const errors = [];
  await assertWeekly(browser, origin, errors);
  await other.close().catch(() => {});
  if (errors.length) {
    fails += 1;
    console.error(`weekly loop ${i} failed: ${errors.join(" | ")}`);
  } else {
    console.log(`weekly loop ${i} passed`);
  }
}

await browser.close();
if (fails) {
  console.error(`weekly round 3 loop failed ${fails}/${loops}`);
  process.exit(1);
}
console.log(`weekly round 3 loop passed ${loops}/${loops}`);
