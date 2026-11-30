// One-shot capture of the 1200×630 share images. Runs the client, composites
// the FRAG wordmark, and writes an indexed PNG small enough for the card.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const host = "127.0.0.1";
const port = Number(process.env.FRAG_OG_PORT ?? 5199);
const origin = `http://${host}:${port}`;
const WIDTH = 1200;
const HEIGHT = 630;

function waitForPort(timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ port, host });
      const finish = (ok) => {
        socket.removeAllListeners();
        socket.destroy();
        if (ok) {
          resolve();
          return;
        }
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`og server did not listen on ${origin}`));
          return;
        }
        setTimeout(attempt, 200);
      };
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    };
    attempt();
  });
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

function channelSpan(colors, from, to) {
  let minR = 255;
  let maxR = 0;
  let minG = 255;
  let maxG = 0;
  let minB = 255;
  let maxB = 0;
  for (let i = from; i < to; i += 1) {
    const r = colors[i * 3];
    const g = colors[i * 3 + 1];
    const b = colors[i * 3 + 2];
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    if (g < minG) minG = g;
    if (g > maxG) maxG = g;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
  }
  const spanR = maxR - minR;
  const spanG = maxG - minG;
  const spanB = maxB - minB;
  if (spanR >= spanG && spanR >= spanB) return { channel: 0, range: spanR };
  if (spanG >= spanB) return { channel: 1, range: spanG };
  return { channel: 2, range: spanB };
}

function medianCut(colors, count) {
  const boxes = [{ from: 0, to: colors.length / 3 }];
  while (boxes.length < count) {
    let pick = -1;
    let range = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];
      if (box.to - box.from < 2) continue;
      const span = channelSpan(colors, box.from, box.to);
      if (span.range > range) {
        range = span.range;
        pick = i;
      }
    }
    if (pick < 0) break;
    const box = boxes.splice(pick, 1)[0];
    const span = channelSpan(colors, box.from, box.to);
    const slice = colors.slice(box.from * 3, box.to * 3);
    const indexes = Array.from({ length: box.to - box.from }, (_, i) => i);
    indexes.sort((a, b) => slice[a * 3 + span.channel] - slice[b * 3 + span.channel]);
    const next = new Uint8Array(slice.length);
    for (let i = 0; i < indexes.length; i += 1) {
      next[i * 3] = slice[indexes[i] * 3];
      next[i * 3 + 1] = slice[indexes[i] * 3 + 1];
      next[i * 3 + 2] = slice[indexes[i] * 3 + 2];
    }
    colors.set(next, box.from * 3);
    const mid = box.from + (indexes.length >> 1);
    boxes.push({ from: box.from, to: mid }, { from: mid, to: box.to });
  }
  return boxes.map((box) => {
    let r = 0;
    let g = 0;
    let b = 0;
    const n = box.to - box.from;
    for (let i = box.from; i < box.to; i += 1) {
      r += colors[i * 3];
      g += colors[i * 3 + 1];
      b += colors[i * 3 + 2];
    }
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

function nearestGrid(palette) {
  const grid = new Uint8Array(32 * 32 * 32);
  for (let r = 0; r < 32; r += 1) {
    for (let g = 0; g < 32; g += 1) {
      for (let b = 0; b < 32; b += 1) {
        let best = 0;
        let score = Infinity;
        const rr = r * 8 + 4;
        const gg = g * 8 + 4;
        const bb = b * 8 + 4;
        for (let i = 0; i < palette.length; i += 1) {
          const color = palette[i];
          const d = (color[0] - rr) ** 2 + (color[1] - gg) ** 2 + (color[2] - bb) ** 2;
          if (d < score) {
            score = d;
            best = i;
          }
        }
        grid[(r << 10) | (g << 5) | b] = best;
      }
    }
  }
  return grid;
}

function writeIndexed(rgba, file) {
  const pixels = WIDTH * HEIGHT;
  const stride = 8;
  const sampleCount = Math.ceil(pixels / stride);
  const sample = new Uint8Array(sampleCount * 3);
  for (let i = 0, n = 0; i < pixels; i += stride, n += 1) {
    sample[n * 3] = rgba[i * 4];
    sample[n * 3 + 1] = rgba[i * 4 + 1];
    sample[n * 3 + 2] = rgba[i * 4 + 2];
  }
  const reserved = [
    [244, 246, 251],
    [0, 229, 255],
    [255, 46, 159],
    [10, 11, 16],
  ];
  const palette = reserved.concat(medianCut(sample, 252));
  const grid = nearestGrid(palette);
  const raw = Buffer.alloc(HEIGHT * (WIDTH + 1));
  for (let y = 0; y < HEIGHT; y += 1) {
    const row = y * (WIDTH + 1);
    raw[row] = 0;
    for (let x = 0; x < WIDTH; x += 1) {
      const i = y * WIDTH + x;
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      let index = grid[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)];
      for (let k = 0; k < reserved.length; k += 1) {
        const color = reserved[k];
        if (Math.abs(color[0] - r) + Math.abs(color[1] - g) + Math.abs(color[2] - b) <= 8) index = k;
      }
      raw[row + 1 + x] = index;
    }
  }
  const plte = Buffer.alloc(palette.length * 3);
  for (let i = 0; i < palette.length; i += 1) {
    plte[i * 3] = palette[i][0];
    plte[i * 3 + 1] = palette[i][1];
    plte[i * 3 + 2] = palette[i][2];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(WIDTH, 0);
  ihdr.writeUInt32BE(HEIGHT, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("PLTE", plte),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
  return png.length;
}

async function grab(page, level) {
  const search = level === "yard" ? "?level=yard&seed=0" : "?seed=0";
  await page.goto(`${origin}/${search}`, { waitUntil: "load", timeout: 60_000 });
  await page.waitForFunction(
    () => {
      const canvas = document.querySelector("canvas");
      return canvas instanceof HTMLCanvasElement && canvas.fragStats && canvas.fragStats.calls > 0 && canvas.width > 0;
    },
    undefined,
    { timeout: 30_000 },
  );
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)));
      }),
  );
  const bytes = await page.evaluate(() => {
    const source = document.querySelector("canvas");
    const out = document.createElement("canvas");
    out.width = 1200;
    out.height = 630;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, 1200, 630);
    ctx.fillStyle = "rgba(10, 11, 16, 0.72)";
    ctx.fillRect(36, 36, 430, 150);
    ctx.fillStyle = "#f4f6fb";
    ctx.font = "800 92px sans-serif";
    if ("letterSpacing" in ctx) ctx.letterSpacing = "0.16em";
    ctx.fillText("FRAG", 56, 128);
    ctx.fillStyle = "#00e5ff";
    ctx.fillRect(56, 148, 220, 8);
    ctx.fillStyle = "#ff2e9f";
    ctx.fillRect(276, 148, 90, 8);
    return Array.from(ctx.getImageData(0, 0, 1200, 630).data);
  });
  return Uint8Array.from(bytes);
}

const dev = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "--host", host, "--port", String(port), "--strictPort"], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
});

let browser;
try {
  await waitForPort(40_000);
  browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"],
  });
  fs.mkdirSync(path.join(root, "public/og"), { recursive: true });
  for (const level of ["atrium", "yard"]) {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    await page.addInitScript(() => {
      window.__fragKeepDrawingBuffer = true;
      window.__fragSeed = 0;
    });
    const rgba = await grab(page, level);
    const file = path.join(root, "public/og", `${level}.png`);
    const bytes = writeIndexed(rgba, file);
    console.log(`${level} ${bytes} bytes`);
    await page.close();
  }
} finally {
  await browser?.close();
  if (dev.exitCode == null) dev.kill("SIGTERM");
}
