import assert from "node:assert/strict";
import test from "node:test";
import { bundleSrcFromHtml, originServesBuild } from "./verify-prod.mjs";

test("bundle src parsing reads the homepage index script", () => {
  const html = `<!doctype html><script type="module" src="/assets/index-AbCdEf12.js"></script>`;
  assert.equal(bundleSrcFromHtml(html), "/assets/index-AbCdEf12.js");
  assert.equal(bundleSrcFromHtml("<html><body>no bundle</body></html>"), "");
  assert.equal(bundleSrcFromHtml(`<script src="/assets/pageAnalytics-D7WSLsL9.js"></script>`), "");
});

test("originServesBuild fetches the bundle and matches build id", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url) === "https://example.test/") {
      return {
        ok: true,
        status: 200,
        text: async () => `<script type="module" src="/assets/index-FakeHash.js"></script>`,
      };
    }
    if (String(url) === "https://example.test/assets/index-FakeHash.js") {
      return { ok: true, status: 200, text: async () => `hash.textContent = "build abc1234"` };
    }
    if (String(url) === "https://example.test/sitemap.xml") {
      return { ok: true, status: 200, text: async () => "<urlset></urlset>" };
    }
    throw new Error(`unexpected fetch ${url}`);
  };

  const hit = await originServesBuild("https://example.test", "abc1234", fetchImpl);
  assert.equal(hit.ok, true);
  assert.deepEqual(calls, [
    "https://example.test/",
    "https://example.test/assets/index-FakeHash.js",
    "https://example.test/sitemap.xml",
  ]);

  const miss = await originServesBuild("https://example.test", "fffffff", fetchImpl);
  assert.equal(miss.ok, false);
});
