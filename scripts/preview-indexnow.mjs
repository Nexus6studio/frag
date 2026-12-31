// Live preview checks for the IndexNow key file and unchanged staging noindex.
// Usage: node scripts/preview-indexnow.mjs https://<pull-request-preview>
// Reads the key from public/<key>.txt and never prints it.

import fs from "node:fs";
import path from "node:path";
import { findKeyFile, readKey } from "./indexnow.mjs";

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!origin.startsWith("https://") && !origin.startsWith("http://")) {
  console.error("usage: node scripts/preview-indexnow.mjs https://<preview>");
  process.exit(2);
}

const root = path.resolve(import.meta.dirname, "..");
const keyDir = path.join(root, "public");
const keyName = findKeyFile(keyDir);
const key = readKey(keyDir);
const errors = [];

function note(message) {
  errors.push(message);
  console.error(message);
}

const keyResponse = await fetch(`${origin}/${keyName}`, { redirect: "manual" });
const keyType = keyResponse.headers.get("content-type") ?? "";
const keyBody = await keyResponse.text();
if (keyResponse.status !== 200) note(`key file status ${keyResponse.status}`);
if (!/^text\/plain\b/i.test(keyType)) note(`key file content-type ${JSON.stringify(keyType)}`);
if (keyBody !== key) note("key file body does not match the committed key file");

const home = await fetch(`${origin}/`, { redirect: "manual" });
const robotsTag = home.headers.get("x-robots-tag") ?? "";
if (robotsTag !== "none") note(`x-robots-tag ${JSON.stringify(robotsTag)}`);

const robots = await (await fetch(`${origin}/robots.txt`)).text();
if (!/^Disallow: \/$/m.test(robots)) note(`robots.txt ${JSON.stringify(robots)}`);

const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
if (sitemap.includes(key)) note("sitemap.xml contains the IndexNow key");
const llms = await (await fetch(`${origin}/llms.txt`)).text();
if (llms.includes(key)) note("llms.txt contains the IndexNow key");

if (errors.length > 0) {
  console.error(`${errors.length} preview IndexNow check(s) failed`);
  process.exit(1);
}

console.log("preview key file HTTP 200 text/plain; x-robots-tag none; Disallow: /");
