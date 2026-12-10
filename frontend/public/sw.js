// Vyuham Chess Service Worker (Task 5.2 Tournament Hall Offline PWA):
// - Cache-first for immutable static assets, icons, and Stockfish 19 WASM worker files.
// - Network-first with pathname-normalized cache fallback for offline training shells
//   (/prep, /openings, /studio, /dashboard, /studies, /games, /mistakes).
// - Supports background shell warming via postMessage({ type: "WARM_OFFLINE_SHELLS" }).
// - Branded offline fallback response so tournament halls never see a blank error screen.
const STATIC_CACHE = "static-v5";
const PAGES_CACHE = "pages-v2";
const VALID_CACHES = new Set([STATIC_CACHE, PAGES_CACHE]);
const OFFLINE_SHELL_PATHS = new Set([
  "/prep",
  "/openings",
  "/studio",
  "/dashboard",
  "/studies",
  "/games",
  "/mistakes",
]);

const OFFLINE_FALLBACK_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Vyuham Chess — Offline Tournament Mode</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#F4F5F8;color:#0B0F1A;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1.5rem}
    .card{max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:1rem;padding:1.5rem;box-shadow:0 8px 24px rgba(11,15,26,.06)}
    h1{font-size:1.125rem;margin:0 0 .5rem}
    p{font-size:.875rem;color:#475569;line-height:1.5;margin:0 0 1rem}
    .links{display:flex;flex-wrap:wrap;gap:.5rem}
    a{display:inline-block;padding:.5rem .9rem;border-radius:.75rem;background:#4338CA;color:#fff;text-decoration:none;font-size:.75rem;font-weight:600}
    a.sec{background:#f1f5f9;color:#0B0F1A}
  </style>
</head>
<body>
  <div class="card">
    <h1>Offline Tournament Mode</h1>
    <p>You appear to be offline and this page wasn&apos;t cached yet. Open one of your cached tournament shells below:</p>
    <div class="links">
      <a href="/openings">Opening Drills</a>
      <a href="/prep" class="sec">Opponent Prep</a>
      <a href="/studio" class="sec">Analysis Studio</a>
    </div>
  </div>
</body>
</html>`;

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

self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "WARM_OFFLINE_SHELLS") {
    const targets = Array.isArray(data.paths)
      ? data.paths.filter((p) => typeof p === "string" && OFFLINE_SHELL_PATHS.has(p))
      : ["/openings", "/prep"];
    event.waitUntil(
      caches.open(PAGES_CACHE).then(async (cache) => {
        for (const path of targets) {
          try {
            const existing = await cache.match(new Request(path));
            if (existing) continue;
            const res = await fetch(path, { credentials: "same-origin" });
            if (res.ok && res.status === 200 && !res.redirected) {
              await cache.put(new Request(path), res.clone());
            }
          } catch {
            // Best-effort warming only
          }
        }
      }),
    );
  }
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
          return new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
      }),
    );
  }
});
