// Confirm production is serving the build that was just deployed.
// Usage: GITHUB_SHA=<sha> node scripts/verify-prod.mjs
// Optional: node scripts/verify-prod.mjs https://frag.n6s.ai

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
    const home = await fetch(`${origin}/`, { cache: "no-store", redirect: "follow" });
    const html = await home.text();
    const sitemap = await fetch(`${origin}/sitemap.xml`, { cache: "no-store", redirect: "follow" });
    if (home.ok && sitemap.ok && html.includes(`build ${buildId}`)) {
      console.log(`prod serves build ${buildId}`);
      process.exit(0);
    }
    last = `home ${home.status} sitemap ${sitemap.status} buildMatch=${html.includes(`build ${buildId}`)}`;
  } catch (error) {
    last = error instanceof Error ? error.message : "fetch failed";
  }
  console.log(`waiting for ${origin} to serve build ${buildId}: ${last}`);
  await new Promise((resolve) => setTimeout(resolve, 5_000));
}

console.error(`prod did not serve build ${buildId}: ${last}`);
process.exit(1);
