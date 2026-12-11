// Installable PWA manifest and the build-versioned service worker.
// The portal zip does not emit either file.

export const PWA_BACKGROUND = "#0a0b10";
export const PWA_THEME = "#0a0b10";

const ICON_192 = "/icons/icon-192.png";
const ICON_512 = "/icons/icon-512.png";

export function manifestBody(): string {
  return `${JSON.stringify(
    {
      name: "Frag",
      short_name: "Frag",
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

/** App shell plus hashed build assets. Press, robots, sitemap, and llms stay out. */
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
const BYPASS_EXACT = ["/robots.txt", "/sitemap.xml", "/llms.txt", "/press"];
const BYPASS_PREFIXES = ["/press/"];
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
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (bypass(url)) return;
  if (event.request.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html") {
    event.respondWith(networkFirst(event.request));
    return;
  }
  if (url.pathname.startsWith("/assets/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(cacheFirst(event.request));
  }
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok && fresh.type === "basic") await cache.put("/", fresh.clone());
    return fresh;
  } catch (error) {
    const cached = (await cache.match("/")) || (await cache.match("/index.html"));
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  if (fresh && fresh.ok && fresh.type === "basic") await cache.put(request, fresh.clone());
  return fresh;
}
`;
}

/** A disable build still answers /sw.js, then drops every frag cache and unregisters. */
export function serviceWorkerKillSource(): string {
  return `self.addEventListener("install", (event) => {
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
