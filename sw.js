/* =========================================================================
   EN_NAJI SIG Terrain — Service Worker
   - App shell precached (works offline after first visit)
   - Map tiles cached for offline field work
   - Google Drive / OAuth requests always go to the network
   ========================================================================= */
const VERSION = "1.1.0";
const SHELL_CACHE = `en-naji-shell-${VERSION}`;
const RUNTIME_CACHE = `en-naji-runtime-${VERSION}`;
const TILE_CACHE = "en-naji-tiles-v1";

const APP_SHELL = [
  "./",
  "./index.html",
  "./app-core.js",
  "./app-pro.js",
  "./manifest.webmanifest",
  "./icons/favicon.svg",
  "./icons/icon.svg",
  "./icons/icon-maskable.svg"
];

const CDN_PRECACHE = [
  "https://cdn.tailwindcss.com",
  "https://unpkg.com/@phosphor-icons/web",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
];

const TILE_HOSTS = [
  "mt1.google.com",
  "mt2.google.com",
  "mt3.google.com",
  "a.tile.openstreetmap.org",
  "b.tile.openstreetmap.org",
  "c.tile.openstreetmap.org"
];
const MAX_TILES = 800;
const MAX_RUNTIME = 120;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.all(
      APP_SHELL.map((url) =>
        shell.add(url).catch((err) => console.warn("[SW] shell precache failed:", url, err))
      )
    );
    const runtime = await caches.open(RUNTIME_CACHE);
    await Promise.all(
      CDN_PRECACHE.map((url) =>
        runtime.add(url).catch((err) => console.warn("[SW] CDN precache failed:", url, err))
      )
    );
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => ![SHELL_CACHE, RUNTIME_CACHE, TILE_CACHE].includes(key))
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Google APIs and OAuth must never be served from the cache (Drive sync, auth).
  if (url.hostname.endsWith("googleapis.com") || url.hostname === "accounts.google.com") {
    return;
  }

  // App navigation: network first (fresh deploys), cache fallback (offline).
  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }

  // Map tiles: cache first (immutable), capped to limit disk usage.
  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith(cacheFirst(request, TILE_CACHE, MAX_TILES));
    return;
  }

  // Same-origin assets: stale-while-revalidate.
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE, 0));
    return;
  }

  // CDN assets (Tailwind, Phosphor, fonts): stale-while-revalidate.
  event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE, MAX_RUNTIME));
});

async function handleNavigation(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put("./index.html", fresh.clone());
    }
    return fresh;
  } catch (err) {
    const cache = await caches.open(SHELL_CACHE);
    return (
      (await cache.match("./index.html")) ||
      (await cache.match("./")) ||
      offlineResponse()
    );
  }
}

function offlineResponse() {
  const html =
    "<!DOCTYPE html><html lang='fr'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width, initial-scale=1'>" +
    "<title>EN_NAJI SIG — Hors-ligne</title></head>" +
    "<body style='font-family:sans-serif;padding:40px;text-align:center;background:#0f172a;color:#e2e8f0'>" +
    "<h1>Hors-ligne</h1>" +
    "<p>Ouvrez EN_NAJI SIG au moins une fois avec une connexion pour charger la carte.</p>" +
    "</body></html>";
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function staleWhileRevalidate(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === "opaque")) {
        cache.put(request, response.clone());
        if (maxEntries) trimCache(cacheName, maxEntries);
      }
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === "opaque")) {
      cache.put(request, response.clone());
      trimCache(cacheName, maxEntries);
    }
    return response;
  } catch (err) {
    return cached || Response.error();
  }
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await cache.delete(keys[0]);
    await trimCache(cacheName, maxEntries);
  }
}
