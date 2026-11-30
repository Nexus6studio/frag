// 1200 s headless soak of the Coolant Yard nav. Not part of `npm test`.
// CI runs the shorter patrol in scripts/yard.test.mjs.
//
//   node --experimental-strip-types scripts/yard-soak.mjs
//   YARD_SOAK_SECONDS=1200 node --experimental-strip-types scripts/yard-soak.mjs

import { patrolYard } from "../src/yard-patrol.ts";

const seconds = Number(process.env.YARD_SOAK_SECONDS ?? 1200);
const started = Date.now();
const result = patrolYard(seconds);
const wall = ((Date.now() - started) / 1000).toFixed(1);
if (result.stuck) {
  console.error(`yard soak failed after ${wall}s wall: ${result.stuck}`);
  process.exitCode = 1;
} else {
  console.log(`yard soak passed: ${result.seconds}s sim, ${result.loops} loops, ${wall}s wall`);
}
