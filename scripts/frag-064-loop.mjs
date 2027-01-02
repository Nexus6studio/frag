// Run the FRAG-064 polish check 10 times beside a second live page.
// Usage: node scripts/frag-064-loop.mjs

import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const port = 4178;
const loops = 10;
const script = path.join(root, "scripts/frag-064-headless.mjs");

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForPreview(timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await portOpen()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`preview did not listen on ${port}`);
}

let fails = 0;
for (let i = 1; i <= loops; i += 1) {
  const child = spawn(process.execPath, ["--experimental-strip-types", script], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
    process.stderr.write(chunk);
  });

  let otherBrowser = null;
  let other = null;
  try {
    await waitForPreview(20_000);
    otherBrowser = await chromium.launch();
    other = await otherBrowser.newPage({ viewport: { width: 640, height: 360 } });
    await other.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await other.locator("#title-play").click().catch(() => {});
    const code = await new Promise((resolve) => child.on("exit", resolve));
    if (code !== 0) {
      fails += 1;
      console.error(`frag-064 loop ${i} failed: exit ${code}`);
      if (output.trim()) console.error(output.trim());
    } else {
      console.log(`frag-064 loop ${i} passed`);
    }
  } catch (error) {
    fails += 1;
    child.kill("SIGTERM");
    const message = error instanceof Error ? error.message : String(error);
    console.error(`frag-064 loop ${i} failed: ${message}`);
  } finally {
    await other?.close().catch(() => {});
    await otherBrowser?.close().catch(() => {});
  }

  const closed = Date.now();
  while ((await portOpen()) && Date.now() - closed < 10_000) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

if (fails) {
  console.error(`frag-064 loop failed ${fails}/${loops}`);
  process.exit(1);
}
console.log(`frag-064 loop passed ${loops}/${loops}`);
