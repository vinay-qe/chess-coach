// Vyuham Chess Service Worker (Task 4.1A):
// - Cache-first for immutable static assets, icons, and Stockfish WASM worker files.
// - Network-first with pathname-normalized cache fallback for offline training shells
//   (/openings, /studio, /dashboard) so `/openings?eco=...&moves=...` works offline in tournament halls.
// - API and Supabase requests are never cached.
const STATIC_CACHE = "static-v4";
const PAGES_CACHE = "pages-v1";
const VALID_CACHES = new Set([STATIC_CACHE, PAGES_CACHE]);
const OFFLINE_SHELL_PATHS = new Set(["/openings", "/studio", "/dashboard"]);

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => !VALID_CACHES.has(k)).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;

  // Never cache API calls or auth endpoints
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
    return;
  }

  // 1. Static assets, PWA icons, and Stockfish 19 WASM files (cache-first)
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/stockfish/")
  ) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  // 2. Navigation requests to offline-capable training shells (network-first, query-stripped fallback)
  if (req.mode === "navigate" && OFFLINE_SHELL_PATHS.has(url.pathname)) {
    const shellKey = new Request(url.pathname);
    event.respondWith(
      caches.open(PAGES_CACHE).then(async (cache) => {
        try {
          const res = await fetch(req);
          if (res.ok && res.status === 200 && !res.redirected) {
            cache.put(shellKey, res.clone());
          }
          return res;
        } catch {
          const cached = await cache.match(shellKey);
          if (cached) return cached;
          throw new Error("Offline and no cached page shell available");
        }
      }),
    );
  }
});
