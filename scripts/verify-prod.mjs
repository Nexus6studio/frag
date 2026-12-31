// Confirm production is serving the build that was just deployed.
// The title footer writes `build <id>` from the JS bundle, not the HTML.
// Usage: GITHUB_SHA=<sha> node scripts/verify-prod.mjs
// Optional: node scripts/verify-prod.mjs https://frag.n6s.ai

import path from "node:path";

export function bundleSrcFromHtml(html) {
  const match = html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);
  return match ? match[0] : "";
}

export async function originServesBuild(origin, buildId, fetchImpl = fetch) {
  const home = await fetchImpl(`${origin}/`, { cache: "no-store", redirect: "follow" });
  const html = await home.text();
  const src = bundleSrcFromHtml(html);
  if (!home.ok || !src) {
    return { ok: false, detail: `home ${home.status} bundle=${src || "(missing)"}` };
  }
  const bundle = await fetchImpl(`${origin}${src}`, { cache: "no-store", redirect: "follow" });
  const js = await bundle.text();
  const sitemap = await fetchImpl(`${origin}/sitemap.xml`, { cache: "no-store", redirect: "follow" });
  const match = js.includes(`build ${buildId}`);
  return {
    ok: Boolean(home.ok && bundle.ok && sitemap.ok && match),
    detail: `home ${home.status} bundle ${bundle.status} sitemap ${sitemap.status} buildMatch=${match}`,
  };
}

async function main() {
  const origin = (process.argv[2] ?? "https://frag.n6s.ai").replace(/\/$/, "");
  const sha = (process.env.GITHUB_SHA ?? "").trim().toLowerCase();
  const buildId = /^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 7) : "";
  if (!buildId) {
    console.error("GITHUB_SHA is missing or not a git SHA");
    process.exit(1);
  }

  const deadline = Date.now() + 90_000;
  let last = "no response";

  while (Date.now() < deadline) {
    try {
      const result = await originServesBuild(origin, buildId);
      if (result.ok) {
        console.log(`prod serves build ${buildId}`);
        process.exit(0);
      }
      last = result.detail;
    } catch (error) {
      last = error instanceof Error ? error.message : "fetch failed";
    }
    console.log(`waiting for ${origin} to serve build ${buildId}: ${last}`);
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }

  console.error(`prod did not serve build ${buildId}: ${last}`);
  process.exit(1);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invoked) await main();
