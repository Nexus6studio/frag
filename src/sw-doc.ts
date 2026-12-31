// Installable PWA manifest and the build-versioned service worker.
// The portal zip does not emit either file.

export const PWA_BACKGROUND = "#0a0b10";
export const PWA_THEME = "#0a0b10";

const ICON_192 = "/icons/icon-192.png";
const ICON_512 = "/icons/icon-512.png";

export function manifestBody(): string {
  return `${JSON.stringify(
    {
      name: "FRAG",
      short_name: "FRAG",
      description: "Fast cyberpunk arena FPS. Plays in your browser.",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: PWA_BACKGROUND,
      theme_color: PWA_THEME,
      icons: [
        { src: ICON_192, sizes: "192x192", type: "image/png", purpose: "any" },
        { src: ICON_512, sizes: "512x512", type: "image/png", purpose: "any" },
      ],
    },
    null,
    2,
  )}\n`;
}

/** App shell plus hashed build assets. Press, guide, changelog, robots, sitemap, feed, and llms stay out. */
export function precacheUrls(emitted: readonly string[]): string[] {
  const urls = new Set<string>(["/", "/index.html", "/manifest.webmanifest", ICON_192, ICON_512]);
  for (const file of emitted) {
    if (file.startsWith("assets/") && /\.(?:js|css)$/.test(file)) urls.add(`/${file}`);
  }
  return [...urls];
}

export function serviceWorkerSource(version: string, precache: readonly string[]): string {
  const cache = `frag-v-${version}`;
  return `const CACHE = ${JSON.stringify(cache)};
const PRECACHE = ${JSON.stringify(precache)};
const BYPASS_EXACT = ["/robots.txt", "/sitemap.xml", "/llms.txt", "/feed.xml", "/press", "/guide", "/arenas", "/daily", "/changelog", "/mutators"];
const BYPASS_PREFIXES = ["/press/", "/guide/", "/arenas/", "/daily/", "/changelog/", "/mutators/"];
const CROSS_ORIGIN_HOSTS = ["googletagmanager.com", "google-analytics.com", "analytics.google.com"];

function bypass(url) {
  if (url.origin !== self.location.origin) return true;
  const host = url.hostname;
  for (const blocked of CROSS_ORIGIN_HOSTS) {
    if (host === blocked || host.endsWith("." + blocked)) return true;
  }
  if (BYPASS_EXACT.includes(url.pathname)) return true;
  if (BYPASS_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return true;
  return false;
}

let stopped = false;
const pending = new Set();

function dropFragCaches() {
  return caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("frag-v-")).map((key) => caches.delete(key))));
}

function track(work) {
  const job = work.finally(() => pending.delete(job));
  pending.add(job);
  return job;
}

self.addEventListener("message", (event) => {
  if (event.data !== "frag-nosw") return;
  stopped = true;
  const port = event.ports && event.ports[0];
  const inflight = [...pending];
  event.waitUntil(
    Promise.allSettled(inflight)
      .then(() => dropFragCaches())
      .then(() => {
        if (!port) return;
        port.postMessage("ok");
        port.close();
      }),
  );
});

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("frag-v-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (stopped || event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.searchParams.get("nosw") === "1") {
    stopped = true;
    return;
  }
  if (bypass(url)) return;
  // Only the app shell is served from the cache. Any other navigation,
  // including a real 404, is left to the browser so the host status is kept.
  if (event.request.mode === "navigate" && url.pathname !== "/" && url.pathname !== "/index.html") return;
  event.respondWith(handle(event, url));
});

async function handle(event, url) {
  if (stopped) return fetch(event.request);
  if (await pageOptedOut(event) || stopped) return fetch(event.request);
  if (event.request.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html") {
    return networkFirst(event.request);
  }
  if (url.pathname.startsWith("/assets/") || PRECACHE.includes(url.pathname)) {
    return cacheFirst(event.request);
  }
  return fetch(event.request);
}

async function pageOptedOut(event) {
  const id = event.clientId || event.resultingClientId;
  if (!id || !self.clients) return false;
  const client = await self.clients.get(id);
  if (!client) return false;
  let opted = false;
  try {
    opted = new URL(client.url).searchParams.get("nosw") === "1";
  } catch {
    opted = false;
  }
  if (opted) stopped = true;
  return opted;
}

function store(request, response) {
  if (stopped) return Promise.resolve();
  return track((async () => {
    const cache = await caches.open(CACHE);
    if (stopped) {
      await caches.delete(CACHE);
      return;
    }
    try {
      await cache.put(request, response);
    } catch {
      const keys = await cache.keys();
      if (keys.length === 0 || stopped) await caches.delete(CACHE);
    }
    if (stopped) await caches.delete(CACHE);
  })());
}

async function networkFirst(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok && fresh.type === "basic") await store("/", fresh.clone());
    return fresh;
  } catch (error) {
    const cached = (await caches.match("/")) || (await caches.match("/index.html"));
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  if (fresh && fresh.ok && fresh.type === "basic") await store(request, fresh.clone());
  return fresh;
}
`;
}

/** A disable build still answers /sw.js, then drops every frag cache and unregisters. */
export function serviceWorkerKillSource(): string {
  return `self.addEventListener("message", (event) => {
  if (event.data !== "frag-nosw") return;
  const port = event.ports && event.ports[0];
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("frag-v-")).map((key) => caches.delete(key))))
      .then(() => {
        if (!port) return;
        port.postMessage("ok");
        port.close();
      }),
  );
});
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("frag-v-")).map((key) => caches.delete(key))))
      .then(() => self.registration.unregister()),
  );
});
`;
}
