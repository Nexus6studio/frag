import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  PROD_HOST,
  PROD_ORIGIN,
  PROD_WORKFLOW,
  buildPayload,
  findKeyFile,
  prodUrls,
  readKey,
  redactedPayload,
  runIndexNow,
  sendBlockers,
  sitemapLocs,
} from "./indexnow.mjs";

const root = path.resolve(import.meta.dirname, "..");
const FAKE_KEY = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const SITEMAP_URLS = [
  `${PROD_ORIGIN}/`,
  `${PROD_ORIGIN}/press/`,
  `${PROD_ORIGIN}/guide/`,
  `${PROD_ORIGIN}/arenas/`,
  `${PROD_ORIGIN}/mutators/`,
  `${PROD_ORIGIN}/mutators/low-grav/`,
  `${PROD_ORIGIN}/mutators/glass/`,
  `${PROD_ORIGIN}/mutators/rushers/`,
  `${PROD_ORIGIN}/mutators/overcharge/`,
  `${PROD_ORIGIN}/mutators/blackout/`,
  `${PROD_ORIGIN}/daily/`,
  `${PROD_ORIGIN}/changelog/`,
];

function sitemapXml(urls) {
  const body = urls.map((loc) => `  <url><loc>${loc}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset>\n${body}\n</urlset>\n`;
}

function writeFakeKey(dir, key = FAKE_KEY) {
  fs.writeFileSync(path.join(dir, `${key}.txt`), key);
}

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address == null || typeof address === "string") {
        server.close();
        throw new Error("test server did not bind a TCP port");
      }
      resolve({ server, origin: `http://127.0.0.1:${address.port}` });
    });
  });
}

test("payload keeps only frag.n6s.ai sitemap URLs and sets host and keyLocation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-indexnow-"));
  writeFakeKey(dir);
  const sitemapFile = path.join(dir, "sitemap.xml");
  fs.writeFileSync(
    sitemapFile,
    sitemapXml([...SITEMAP_URLS, "https://example.com/not-frag", "http://frag.n6s.ai/insecure"]),
  );

  let posted = 0;
  const fetchImpl = async () => {
    posted += 1;
    throw new Error("dry-run must not fetch");
  };

  const result = await runIndexNow(
    ["--dry-run", "--key-dir", dir, "--sitemap-file", sitemapFile],
    {},
    fetchImpl,
  );
  assert.equal(result.dryRun, true);
  assert.equal(result.sent, false);
  assert.equal(posted, 0);
  assert.equal(result.urlCount, 12);
  assert.equal(result.payload.host, PROD_HOST);
  assert.equal(result.payload.key, "<redacted>");
  assert.equal(result.payload.keyLocation, `${PROD_ORIGIN}/<key>.txt`);
  assert.deepEqual(result.payload.urlList, SITEMAP_URLS);
  assert.equal(result.payload.urlList.every((url) => url.startsWith(`${PROD_ORIGIN}/`)), true);

  const live = buildPayload(readKey(dir), prodUrls(sitemapLocs(fs.readFileSync(sitemapFile, "utf8"))));
  assert.equal(live.host, "frag.n6s.ai");
  assert.equal(live.keyLocation, `${PROD_ORIGIN}/${FAKE_KEY}.txt`);
  assert.deepEqual(live.urlList, SITEMAP_URLS);
  assert.deepEqual(redactedPayload(live).urlList, SITEMAP_URLS);
});

test("the send guard refuses staging, preview, a non-main ref, and other workflows", async () => {
  assert.deepEqual(sendBlockers({ host: PROD_HOST, ref: "refs/heads/main", workflow: PROD_WORKFLOW }), []);
  assert.ok(sendBlockers({ host: "white-sky-0d176bd0f-staging.eastus2.5.azurestaticapps.net", ref: "refs/heads/main", workflow: PROD_WORKFLOW }).length);
  assert.ok(sendBlockers({ host: "white-sky-0d176bd0f-109.eastus2.5.azurestaticapps.net", ref: "refs/heads/main", workflow: PROD_WORKFLOW }).length);
  assert.ok(sendBlockers({ host: PROD_HOST, ref: "refs/heads/cursor/frag-060", workflow: PROD_WORKFLOW }).length);
  assert.ok(sendBlockers({ host: PROD_HOST, ref: "refs/heads/main", workflow: "CI" }).length);
  assert.ok(sendBlockers({ host: PROD_HOST, ref: "refs/heads/main", workflow: "Preview" }).length);
  assert.ok(sendBlockers({ host: PROD_HOST, ref: "refs/heads/main", workflow: "Deploy staging" }).length);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-indexnow-guard-"));
  writeFakeKey(dir);
  const sitemapFile = path.join(dir, "sitemap.xml");
  fs.writeFileSync(sitemapFile, sitemapXml(SITEMAP_URLS));

  const cases = [
    { host: "white-sky-0d176bd0f-staging.eastus2.5.azurestaticapps.net", ref: "refs/heads/main", workflow: PROD_WORKFLOW },
    { host: "white-sky-0d176bd0f-109.eastus2.5.azurestaticapps.net", ref: "refs/heads/main", workflow: PROD_WORKFLOW },
    { host: PROD_HOST, ref: "refs/pull/109/merge", workflow: PROD_WORKFLOW },
    { host: PROD_HOST, ref: "refs/heads/main", workflow: "Deploy staging" },
  ];

  for (const row of cases) {
    let posted = 0;
    await assert.rejects(
      () =>
        runIndexNow(
          ["--host", row.host, "--key-dir", dir, "--sitemap-file", sitemapFile, "--endpoint", "http://127.0.0.1:9/indexnow"],
          { GITHUB_REF: row.ref, GITHUB_WORKFLOW: row.workflow },
          async () => {
            posted += 1;
            throw new Error("guard must refuse before POST");
          },
        ),
      /IndexNow refused/,
    );
    assert.equal(posted, 0, JSON.stringify(row));
  }
});

test("dry-run sends no network request", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "frag-indexnow-dry-"));
  writeFakeKey(dir);
  const sitemapFile = path.join(dir, "sitemap.xml");
  fs.writeFileSync(sitemapFile, sitemapXml(SITEMAP_URLS));

  let hits = 0;
  const { server, origin } = await listen((req, res) => {
    hits += 1;
    res.writeHead(500);
    res.end("unexpected");
  });
  try {
    const ran = spawnSync(
      process.execPath,
      [
        path.join(root, "scripts/indexnow.mjs"),
        "--dry-run",
        "--key-dir",
        dir,
        "--sitemap-file",
        sitemapFile,
        "--sitemap",
        `${origin}/sitemap.xml`,
        "--endpoint",
        `${origin}/indexnow`,
      ],
      { encoding: "utf8" },
    );
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
    assert.equal(hits, 0);
    assert.match(ran.stdout, /"host": "frag.n6s.ai"/);
    assert.match(ran.stdout, /"key": "<redacted>"/);
    assert.match(ran.stdout, /"keyLocation": "https:\/\/frag.n6s.ai\/<key>.txt"/);
    assert.match(ran.stdout, /dry-run urls=12/);
    assert.doesNotMatch(ran.stdout, new RegExp(FAKE_KEY));
    assert.doesNotMatch(ran.stderr, new RegExp(FAKE_KEY));
  } finally {
    server.close();
  }
});

test("the committed key file is the only git grep hit, and crawl files omit it", () => {
  const keyDir = path.join(root, "public");
  const name = findKeyFile(keyDir);
  const key = readKey(keyDir);
  assert.equal(name, `${key}.txt`);
  assert.match(key, /^[0-9a-f]{32}$/);

  const grep = spawnSync("git", ["grep", "--untracked", "-l", "-F", key], { cwd: root, encoding: "utf8" });
  assert.equal(grep.status, 0, grep.stderr);
  const hits = grep.stdout.trim().split("\n").filter(Boolean);
  assert.deepEqual(hits, [`public/${name}`]);

  const crawl = fs.readFileSync(path.join(root, "src/crawl.ts"), "utf8");
  assert.equal(crawl.includes(key), false);
  for (const rel of [
    "scripts/indexnow.mjs",
    "scripts/indexnow.test.mjs",
    "scripts/preview-indexnow.mjs",
    "scripts/verify-prod.mjs",
    "scripts/verify-prod.test.mjs",
    ".github/workflows/deploy-prod.yml",
    ".github/workflows/ci.yml",
    ".github/workflows/deploy-preview.yml",
    ".github/workflows/deploy-staging.yml",
  ]) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(text.includes(key), false, rel);
  }
});

test("the IndexNow ping lives only in Deploy prod, after verify, and cannot fail the deploy", () => {
  const prod = fs.readFileSync(path.join(root, ".github/workflows/deploy-prod.yml"), "utf8");
  const others = [
    ".github/workflows/ci.yml",
    ".github/workflows/deploy-preview.yml",
    ".github/workflows/deploy-staging.yml",
    ".github/workflows/gitleaks.yml",
  ].map((rel) => fs.readFileSync(path.join(root, rel), "utf8"));

  assert.match(prod, /permissions:\n {2}contents: read\n/);
  const deployAt = prod.indexOf("- name: Deploy production");
  const verifyAt = prod.indexOf("- name: Verify production build");
  const pingAt = prod.indexOf("- name: IndexNow ping");
  assert.ok(deployAt >= 0 && verifyAt > deployAt && pingAt > verifyAt);
  const pingStep = prod.slice(pingAt);
  assert.match(pingStep, /continue-on-error:\s*true/);
  assert.match(pingStep, /node scripts\/indexnow\.mjs/);
  assert.doesNotMatch(pingStep, /--dry-run/);
  assert.equal(prod.includes("scripts/indexnow.mjs"), true);
  assert.equal((prod.match(/scripts\/indexnow\.mjs/g) ?? []).length, 1);

  for (const yaml of others) {
    assert.doesNotMatch(yaml, /indexnow/i);
    assert.doesNotMatch(yaml, /api\.indexnow\.org/);
  }
});
