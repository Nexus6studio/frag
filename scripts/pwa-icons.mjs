// Original Frag install icons. Drawn in this file. No external artwork.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const BG = [0x0a, 0x0b, 0x10, 255];
const CYAN = [0x00, 0xe5, 0xff, 255];
const MAGENTA = [0xff, 0x2e, 0x9f, 255];
const AMBER = [0xf5, 0xa6, 0x23, 255];
const PAPER = [0xf4, 0xf6, 0xfb, 255];

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([length, name, data, crc]);
}

function png(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (stride + 1);
    raw[row] = 0;
    rgba.copy(raw, row + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function paint(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const set = (x, y, color) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    rgba[i] = color[0];
    rgba[i + 1] = color[1];
    rgba[i + 2] = color[2];
    rgba[i + 3] = color[3];
  };
  const fill = (x0, y0, x1, y1, color) => {
    const left = Math.max(0, x0);
    const top = Math.max(0, y0);
    const right = Math.min(size, x1);
    const bottom = Math.min(size, y1);
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) set(x, y, color);
    }
  };

  fill(0, 0, size, size, BG);
  const margin = Math.round(size * 0.1);
  const stroke = Math.max(2, Math.round(size * 0.035));
  fill(margin, margin, size - margin, margin + stroke, CYAN);
  fill(margin, size - margin - stroke, size - margin, size - margin, CYAN);
  fill(margin, margin, margin + stroke, size - margin, CYAN);
  fill(size - margin - stroke, margin, size - margin, size - margin, CYAN);

  const x0 = Math.round(size * 0.28);
  const y0 = Math.round(size * 0.26);
  const x1 = Math.round(size * 0.74);
  const y1 = Math.round(size * 0.78);
  const stem = Math.max(2, Math.round(size * 0.11));
  fill(x0, y0, x0 + stem, y1, PAPER);
  fill(x0, y0, x1, y0 + stem, PAPER);
  const mid = y0 + Math.round((y1 - y0) * 0.38);
  fill(x0, mid, x0 + Math.round((x1 - x0) * 0.68), mid + stem, PAPER);

  const mark = Math.max(2, Math.round(size * 0.07));
  fill(size - margin - stroke - mark * 2, margin + stroke + Math.round(size * 0.03), size - margin - stroke - mark, margin + stroke + mark + Math.round(size * 0.03), AMBER);

  const wedgeTop = Math.round(size * 0.58);
  for (let y = wedgeTop; y < y1; y += 1) {
    const width = Math.round(((y - wedgeTop) / (y1 - wedgeTop)) * Math.round(size * 0.22));
    fill(x1 - width, y, x1, y + 1, MAGENTA);
  }
  return png(size, size, rgba);
}

function ico(size, pngBytes) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(pngBytes.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, pngBytes]);
}

const explicit = process.argv[2];
const outDir = path.resolve(explicit ?? path.join(import.meta.dirname, "..", "public", "icons"));
const faviconDir = explicit ? outDir : path.resolve(import.meta.dirname, "..", "public");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(faviconDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "icon-192.png"), paint(192));
fs.writeFileSync(path.join(outDir, "icon-512.png"), paint(512));
const png48 = paint(48);
fs.writeFileSync(path.join(faviconDir, "favicon-48.png"), png48);
fs.writeFileSync(path.join(faviconDir, "favicon.ico"), ico(48, png48));
