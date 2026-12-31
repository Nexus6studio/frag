import { defineConfig } from "vite";
import { shortBuildId } from "./src/build.ts";
import { PROD_ORIGIN } from "./src/challenge.ts";
import { arenasPage } from "./src/arenas.ts";
import { changelogFeed, changelogPage } from "./src/changelog.ts";
import { llmsTxt, pressPage, robotsTxt, sitemapXml } from "./src/crawl.ts";
import { dailyPage } from "./src/daily-page.ts";
import { guidePage } from "./src/guide.ts";
import { MUTATORS } from "./src/mutator.ts";
import { mutatorPage, mutatorsIndexPage } from "./src/mutators-page.ts";
import { PORTAL_LAYOUT_CSS } from "./src/portal-layout.ts";
import { manifestBody, precacheUrls, serviceWorkerKillSource, serviceWorkerSource } from "./src/sw-doc.ts";

// tsconfig sets `types` to [], so this file cannot import node:child_process.
// The loader stays inside a string so the client bundle never sees it.
function readGitShort(): Promise<string | null> {
  const read = new Function(
    "return import('node:child_process').then((child) => child.execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()).catch(() => null)",
  ) as () => Promise<string | null>;
  return read();
}

function githubSha(): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.GITHUB_SHA;
}

function stagingNoindex(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.VITE_FRAG_NOINDEX === "1";
}

function portalMode(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.VITE_FRAG_PORTAL === "1";
}

function swDisabled(): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.VITE_FRAG_DISABLE_SW === "1";
}

function pageAnalyticsSrc(
  bundle: Record<string, { type?: string; facadeModuleId?: string | null; fileName?: string }>,
): string {
  for (const item of Object.values(bundle)) {
    const id = item.facadeModuleId ?? "";
    if (item.type === "chunk" && id.endsWith("/page-analytics.ts") && item.fileName) return `/${item.fileName}`;
  }
  return "";
}

function withPageAnalytics(html: string, src: string): string {
  if (!src) return html;
  if (!/^\/assets\/[A-Za-z0-9._-]+\.js$/.test(src)) throw new Error(`page analytics src ${src}`);
  if (!html.includes("</body>")) throw new Error("page analytics mount");
  return html.replace(
    /\n([ \t]*)<\/body>/,
    `\n$1  <script type="module" src="${src}"></script>\n$1</body>`,
  );
}

function portalDocument(html: string): string {
  const guideAttr = `id="title-guide" href="${PROD_ORIGIN}/guide/" target="_blank" rel="noopener"`;
  let linked = html;
  if (linked.includes('id="title-guide" href="/guide/"')) {
    linked = linked.replace('id="title-guide" href="/guide/"', guideAttr);
  } else if (!linked.includes(guideAttr)) {
    throw new Error("portal guide link missing");
  }
  const pressAttr = `href="${PROD_ORIGIN}/press/" target="_blank" rel="noopener"`;
  if (linked.includes('href="/press/"')) linked = linked.replace('href="/press/"', pressAttr);
  else if (!linked.includes(pressAttr)) throw new Error("portal press link missing");
  for (const path of ["/arenas/", "/mutators/", "/daily/", "/changelog/"]) {
    const attr = `href="${PROD_ORIGIN}${path}" target="_blank" rel="noopener"`;
    if (linked.includes(`href="${path}"`)) linked = linked.replace(`href="${path}"`, attr);
    else if (!linked.includes(attr)) throw new Error(`portal ${path} link missing`);
  }
  if (!linked.includes('href="/favicon-48.png"') && !linked.includes('href="./favicon-48.png"')) {
    throw new Error("portal favicon missing");
  }
  linked = linked.replace('href="/favicon-48.png"', 'href="./favicon-48.png"');
  const marked = linked.includes("data-frag-portal")
    ? linked
    : linked.replace('<html lang="en">', '<html lang="en" data-frag-portal>');
  const hidden = marked.replace(
    /<label class="setting-check">(\s*)<input data-setting="analytics"/g,
    '<label class="setting-check" hidden>$1<input data-setting="analytics"',
  );
  const played = hidden.replace(
    '<button id="title-play" type="button" data-title-focus autofocus>',
    '<button id="title-play" type="button" data-title-focus>',
  );
  const unmarked = played.replace(/\n\s*<link rel="manifest" href="\/manifest\.webmanifest"\s*\/?>/, "");
  if (unmarked.includes('id="portal-layout"')) return unmarked;
  return unmarked.replace(
    "</head>",
    `    <style id="portal-layout">\n${PORTAL_LAYOUT_CSS}\n    </style>\n  </head>`,
  );
}

function dropPortalHostingConfig(outDir: string): Promise<void> {
  // tsconfig sets `types` to [], so this file cannot import node:fs.
  // new Function cannot see the closure, so the directory is passed in.
  const remove = new Function(
    "outDir",
    "return import('node:fs').then((fs) => Promise.all([" +
      "fs.promises.rm(outDir + '/staticwebapp.config.json', { force: true })," +
      "fs.promises.rm(outDir + '/sw.js', { force: true })," +
      "fs.promises.rm(outDir + '/manifest.webmanifest', { force: true })," +
      "fs.promises.rm(outDir + '/icons', { recursive: true, force: true })," +
      "fs.promises.rm(outDir + '/404.html', { force: true })," +
      "]))",
  ) as (outDir: string) => Promise<void>;
  return remove(outDir);
}

// GITHUB_SHA on a pull-request workflow is the merge commit into the base,
// not the branch head. Local builds use `git rev-parse --short HEAD`.
export default defineConfig(async () => {
  const id = shortBuildId(githubSha(), await readGitShort());
  const portal = portalMode();
  const disableSw = swDisabled();
  const analyticsStub = new URL("./src/analytics-stub.ts", import.meta.url).pathname;
  let buildOutDir = "";
  return {
    // A zip opened from a subpath, or from itch's iframe, has no host rewrite.
    base: portal ? "./" : "/",
    define: {
      __FRAG_BUILD__: JSON.stringify(id),
      __FRAG_PWA__: JSON.stringify(portal ? "off" : disableSw ? "kill" : "on"),
    },
    plugins: [
      {
        name: "frag-portal-analytics",
        enforce: "pre" as const,
        resolveId(source: string, importer: string | undefined) {
          if (!portal) return null;
          if (importer && !importer.includes("/src/")) return null;
          if (source.endsWith("/analytics-stub.ts")) return null;
          if (source === "./analytics.ts" || source.endsWith("/analytics.ts")) return analyticsStub;
          return null;
        },
      },
      {
        name: "frag-portal-html",
        transformIndexHtml(html: string) {
          if (!portal) return html;
          // Autofocus in a cross-origin iframe is a console error. The layout
          // sheet and the hidden Analytics rows stay in this document only.
          return portalDocument(html);
        },
      },
      {
        name: "frag-robots",
        transformIndexHtml(html: string) {
          if (!stagingNoindex() || html.includes('name="robots"')) return html;
          return html.replace("</head>", `    <meta name="robots" content="noindex" />\n  </head>`);
        },
      },
      {
        name: "frag-crawl",
        generateBundle(
          _options: unknown,
          bundle: Record<string, { type?: string; facadeModuleId?: string | null; fileName?: string }>,
        ) {
          const src = portal ? "" : pageAnalyticsSrc(bundle);
          if (!portal && !src) throw new Error("page analytics chunk missing");
          this.emitFile({ type: "asset", fileName: "robots.txt", source: robotsTxt(stagingNoindex()) });
          this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemapXml() });
          this.emitFile({ type: "asset", fileName: "llms.txt", source: llmsTxt() });
          this.emitFile({ type: "asset", fileName: "feed.xml", source: changelogFeed() });
          this.emitFile({ type: "asset", fileName: "press/index.html", source: withPageAnalytics(pressPage(portal), src) });
          this.emitFile({ type: "asset", fileName: "guide/index.html", source: withPageAnalytics(guidePage(portal), src) });
          this.emitFile({ type: "asset", fileName: "arenas/index.html", source: withPageAnalytics(arenasPage(portal), src) });
          this.emitFile({ type: "asset", fileName: "daily/index.html", source: withPageAnalytics(dailyPage(portal), src) });
          this.emitFile({ type: "asset", fileName: "changelog/index.html", source: withPageAnalytics(changelogPage(portal), src) });
          this.emitFile({ type: "asset", fileName: "mutators/index.html", source: withPageAnalytics(mutatorsIndexPage(portal), src) });
          for (const row of MUTATORS) {
            this.emitFile({
              type: "asset",
              fileName: `mutators/${row.id}/index.html`,
              source: withPageAnalytics(mutatorPage(row.id, portal), src),
            });
          }
        },
      },
      {
        name: "frag-pwa",
        apply: "build" as const,
        generateBundle(_options: unknown, bundle: Record<string, unknown>) {
          void _options;
          if (portal) return;
          this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: manifestBody() });
          if (disableSw) {
            this.emitFile({ type: "asset", fileName: "sw.js", source: serviceWorkerKillSource() });
            return;
          }
          this.emitFile({
            type: "asset",
            fileName: "sw.js",
            source: serviceWorkerSource(id, precacheUrls(Object.keys(bundle))),
          });
        },
      },
      {
        name: "frag-portal-hosting",
        apply: "build" as const,
        configResolved(config: { build: { outDir: string } }) {
          buildOutDir = config.build.outDir;
        },
        async closeBundle() {
          // The SWA file is a host rewrite plus a frame-ancestors deny. A zip has neither.
          // Public icons are copied before this hook. The portal zip does not ship them.
          if (portal) await dropPortalHostingConfig(buildOutDir);
        },
      },
    ],
    server: {
      host: "127.0.0.1",
    },
    preview: {
      host: "127.0.0.1",
      strictPort: true,
    },
    build: {
      // three.js is one chunk. The drone and pickup code put it just over 600 kB.
      chunkSizeWarningLimit: 640,
      outDir: portal ? "dist-portal" : "dist",
      emptyOutDir: true,
      rollupOptions: portal
        ? undefined
        : {
            input: {
              index: new URL("./index.html", import.meta.url).pathname,
              pageAnalytics: new URL("./src/page-analytics.ts", import.meta.url).pathname,
            },
          },
    },
  };
});
