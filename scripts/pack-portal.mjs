// Zip and unzip the portal build. index.html stays at the archive root.
// Python's zipfile is the stdlib. This script adds no package.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACK = `
import os, sys, zipfile
src, dest = sys.argv[1], sys.argv[2]
os.makedirs(os.path.dirname(dest) or ".", exist_ok=True)
with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for dirpath, _, names in os.walk(src):
        for name in names:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, src).replace(os.sep, "/")
            archive.write(full, rel)
`;

const UNPACK = `
import os, sys, zipfile
archive, dest = sys.argv[1], sys.argv[2]
os.makedirs(dest, exist_ok=True)
with zipfile.ZipFile(archive) as opened:
    for info in opened.infolist():
        name = info.filename.replace("\\\\", "/")
        if name.startswith("/") or ".." in name.split("/"):
            raise SystemExit(f"unsafe zip entry {name}")
    opened.extractall(dest)
`;

export function packDir(src, dest) {
  fs.rmSync(dest, { force: true });
  execFileSync("python3", ["-c", PACK, src, dest], { stdio: "pipe" });
  return fs.statSync(dest).size;
}

export function unpackZip(archive, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  execFileSync("python3", ["-c", UNPACK, archive, dest], { stdio: "pipe" });
}

function main() {
  const dest = process.argv[2];
  if (!dest) {
    console.error("usage: node scripts/pack-portal.mjs <zip>");
    process.exit(1);
  }
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist-portal");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    console.error("dist-portal/index.html is missing. Run npm run build:portal.");
    process.exit(1);
  }
  const bytes = packDir(dist, path.resolve(dest));
  console.log(`portal zip ${path.basename(dest)} ${bytes} bytes`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
