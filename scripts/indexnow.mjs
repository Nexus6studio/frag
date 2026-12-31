// IndexNow ping for production. The key is read from the single public/<key>.txt
// file. --dry-run prints a redacted payload and never POSTs.

import fs from "node:fs";
import path from "node:path";

export const PROD_HOST = "frag.n6s.ai";
export const PROD_ORIGIN = "https://frag.n6s.ai";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const PROD_WORKFLOW = "Deploy prod";
export const PROD_SITEMAP = `${PROD_ORIGIN}/sitemap.xml`;

const KEY_FILE = /^[0-9a-f]{32}\.txt$/;

export function parseArgs(argv) {
  const args = {
    dryRun: false,
    host: PROD_HOST,
    sitemapUrl: PROD_SITEMAP,
    sitemapFile: "",
    keyDir: "",
    endpoint: INDEXNOW_ENDPOINT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    const next = argv[i + 1];
    if (token === "--host" && next) {
      args.host = next;
      i += 1;
      continue;
    }
    if (token === "--sitemap" && next) {
      args.sitemapUrl = next;
      i += 1;
      continue;
    }
    if (token === "--sitemap-file" && next) {
      args.sitemapFile = next;
      i += 1;
      continue;
    }
    if (token === "--key-dir" && next) {
      args.keyDir = next;
      i += 1;
      continue;
    }
    if (token === "--endpoint" && next) {
      args.endpoint = next;
      i += 1;
    }
  }
  return args;
}

export function findKeyFile(keyDir) {
  const names = fs.readdirSync(keyDir).filter((name) => KEY_FILE.test(name));
  if (names.length !== 1) {
    throw new Error(`expected one IndexNow key file, found ${names.length}`);
  }
  return names[0];
}

export function readKey(keyDir) {
  const name = findKeyFile(keyDir);
  const key = fs.readFileSync(path.join(keyDir, name), "utf8");
  if (key !== name.slice(0, -4)) {
    throw new Error("IndexNow key file contents do not match the file name");
  }
  return key;
}

export function sitemapLocs(xml) {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((match) => match[1].trim());
}

export function prodUrls(locs) {
  const prefix = `${PROD_ORIGIN}/`;
  return [...new Set(locs.filter((url) => url.startsWith(prefix)))];
}

export function buildPayload(key, urlList) {
  return {
    host: PROD_HOST,
    key,
    keyLocation: `${PROD_ORIGIN}/${key}.txt`,
    urlList,
  };
}

export function redactedPayload(payload) {
  return {
    host: payload.host,
    key: "<redacted>",
    keyLocation: `${PROD_ORIGIN}/<key>.txt`,
    urlList: payload.urlList,
  };
}

export function sendBlockers({ host, ref, workflow }) {
  const reasons = [];
  if (host !== PROD_HOST) reasons.push(`host ${host || "(unset)"}`);
  if (ref !== "refs/heads/main") reasons.push(`ref ${ref || "(unset)"}`);
  if (workflow !== PROD_WORKFLOW) reasons.push(`workflow ${workflow || "(unset)"}`);
  return reasons;
}

export async function loadSitemap({ sitemapFile, sitemapUrl, fetchImpl = fetch }) {
  if (sitemapFile) return fs.readFileSync(sitemapFile, "utf8");
  const response = await fetchImpl(sitemapUrl);
  if (!response.ok) throw new Error(`sitemap HTTP ${response.status}`);
  return response.text();
}

function defaultKeyDir() {
  return path.join(path.resolve(import.meta.dirname, ".."), "public");
}

async function writeSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  fs.appendFileSync(file, `${text}\n`);
}

export async function runIndexNow(argv, env = process.env, fetchImpl = fetch) {
  const args = parseArgs(argv);
  const keyDir = args.keyDir || defaultKeyDir();
  const key = readKey(keyDir);
  const xml = await loadSitemap({
    sitemapFile: args.sitemapFile,
    sitemapUrl: args.sitemapUrl,
    fetchImpl,
  });
  const urlList = prodUrls(sitemapLocs(xml));
  if (urlList.length === 0) throw new Error("sitemap has no frag.n6s.ai URLs");
  const payload = buildPayload(key, urlList);

  if (args.dryRun) {
    return {
      dryRun: true,
      sent: false,
      status: 0,
      urlCount: urlList.length,
      payload: redactedPayload(payload),
    };
  }

  const blockers = sendBlockers({
    host: args.host,
    ref: env.GITHUB_REF ?? "",
    workflow: env.GITHUB_WORKFLOW ?? "",
  });
  if (blockers.length > 0) {
    const error = new Error(`IndexNow refused: ${blockers.join(", ")}`);
    error.code = "REFUSED";
    throw error;
  }

  const response = await fetchImpl(args.endpoint, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
  });
  return {
    dryRun: false,
    sent: true,
    status: response.status,
    urlCount: urlList.length,
    payload: redactedPayload(payload),
  };
}

async function main() {
  try {
    const result = await runIndexNow(process.argv.slice(2));
    if (result.dryRun) {
      console.log(JSON.stringify(result.payload, null, 2));
      console.log(`dry-run urls=${result.urlCount}`);
      return;
    }
    console.log(`IndexNow HTTP ${result.status} urls=${result.urlCount}`);
    if (result.status < 200 || result.status > 299) {
      await writeSummary(`IndexNow ping returned HTTP ${result.status} for ${result.urlCount} URLs`);
      process.exitCode = 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "IndexNow ping failed";
    console.error(message);
    if (error && typeof error === "object" && "code" in error && error.code === "REFUSED") {
      process.exitCode = 1;
      return;
    }
    await writeSummary(`IndexNow ping failed: ${message}`);
    process.exitCode = 1;
  }
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invoked) await main();
