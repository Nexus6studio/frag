import { defineConfig } from "vite";
import { shortBuildId } from "./src/build.ts";
import { llmsTxt, pressPage, robotsTxt, sitemapXml } from "./src/crawl.ts";
import { PORTAL_LAYOUT_CSS } from "./src/portal-layout.ts";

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

function portalDocument(html: string): string {
  const marked = html.includes("data-frag-portal")
    ? html
    : html.replace('<html lang="en">', '<html lang="en" data-frag-portal>');
  const hidden = marked.replace(
    /<label class="setting-check">(\s*)<input data-setting="analytics"/g,
    '<label class="setting-check" hidden>$1<input data-setting="analytics"',
  );
  const played = hidden.replace(
    '<button id="title-play" type="button" data-title-focus autofocus>',
    '<button id="title-play" type="button" data-title-focus>',
  );
  if (played.includes('id="portal-layout"')) return played;
  return played.replace(
    "</head>",
    `    <style id="portal-layout">\n${PORTAL_LAYOUT_CSS}\n    </style>\n  </head>`,
  );
}

function dropPortalHostingConfig(): Promise<void> {
  // tsconfig sets `types` to [], so this file cannot import node:fs.
  // new Function cannot see import.meta, so the path is passed in.
  const file = new URL("./dist-portal/staticwebapp.config.json", import.meta.url).pathname;
  const remove = new Function(
    "file",
    "return import('node:fs').then((fs) => fs.rmSync(file, { force: true }))",
  ) as (file: string) => Promise<void>;
  return remove(file);
}

// GITHUB_SHA on a pull-request workflow is the merge commit into the base,
// not the branch head. Local builds use `git rev-parse --short HEAD`.
export default defineConfig(async () => {
  const id = shortBuildId(githubSha(), await readGitShort());
  const portal = portalMode();
  const analyticsStub = new URL("./src/analytics-stub.ts", import.meta.url).pathname;
  return {
    // A zip opened from a subpath, or from itch's iframe, has no host rewrite.
    base: portal ? "./" : "/",
    define: {
      __FRAG_BUILD__: JSON.stringify(id),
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
        generateBundle() {
          this.emitFile({ type: "asset", fileName: "robots.txt", source: robotsTxt(stagingNoindex()) });
          this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemapXml() });
          this.emitFile({ type: "asset", fileName: "llms.txt", source: llmsTxt() });
          this.emitFile({ type: "asset", fileName: "press/index.html", source: pressPage(portal) });
        },
      },
      {
        name: "frag-portal-hosting",
        apply: "build" as const,
        async closeBundle() {
          // The SWA file is a host rewrite plus a frame-ancestors deny. A zip has neither.
          if (portal) await dropPortalHostingConfig();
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
    },
  };
});
