// Vyuham Chess Service Worker (Offline-First Tournament Hall PWA):
// - Explicit install precaching of Stockfish 19 WASM binary + worker script + PWA icons.
// - Cache-first for immutable static bundles, icons, and Stockfish WASM assets.
// - Network-first with 2500ms timeout fallback for offline training shells
//   (/prep, /openings, /studio, /dashboard, /studies, /games, /mistakes).
// - Background shell warming via postMessage({ type: "WARM_OFFLINE_SHELLS" }).
// - Dark executive offline fallback page so tournament halls never see a blank screen.
const STATIC_CACHE = "static-v6";
const PAGES_CACHE = "pages-v3";
const VALID_CACHES = new Set([STATIC_CACHE, PAGES_CACHE]);
const NETWORK_TIMEOUT_MS = 2500;

const PRECACHE_STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/stockfish/stockfish-19-lite-single.js",
  "/stockfish/stockfish-19-lite-single.wasm",
];

const OFFLINE_SHELL_PATHS = new Set([
  "/",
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
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>Vyuham Chess — Offline Tournament Mode</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0F172A;color:#F8FAFC;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1.5rem}
    .card{max-width:440px;background:#1E293B;border:1px solid #334155;border-radius:1.25rem;padding:1.5rem;box-shadow:0 12px 32px rgba(0,0,0,.45)}
    .pill{display:inline-block;padding:.25rem .65rem;border-radius:999px;background:rgba(245,158,11,.15);color:#FBBF24;border:1px solid rgba(245,158,11,.4);font-size:.7rem;font-weight:700;margin-bottom:.75rem}
    h1{font-size:1.15rem;margin:0 0 .5rem;color:#F8FAFC}
    p{font-size:.84rem;color:#94A3B8;line-height:1.55;margin:0 0 1rem}
    .links{display:flex;flex-wrap:wrap;gap:.5rem}
    a{display:inline-block;padding:.6rem 1rem;border-radius:.75rem;background:#F59E0B;color:#0F172A;text-decoration:none;font-size:.78rem;font-weight:700}
    a.sec{background:#0F172A;color:#F8FAFC;border:1px solid #334155}
  </style>
</head>
<body>
  <div class="card">
    <span class="pill">Offline Ready · Tournament Mode</span>
    <h1>You&apos;re in a zero-signal zone</h1>
    <p>This screen wasn&apos;t cached yet, but your cached Opening Drills, Opponent Watchlist, and built-in Stockfish 19 WASM Analysis Studio work fully offline.</p>
    <div class="links">
      <a href="/openings">Opening Drills</a>
      <a href="/prep" class="sec">Opponent Prep</a>
      <a href="/studio" class="sec">Analysis Studio</a>
      <a href="/dashboard" class="sec">Dashboard</a>
    </div>
  </div>
</body>
</html>`;

async function fetchWithTimeout(request, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_STATIC_ASSETS.map(async (assetUrl) => {
            const existing = await cache.match(assetUrl);
            if (existing) return;
            const res = await fetch(assetUrl, { cache: "no-cache" });
            if (res.ok) await cache.put(assetUrl, res);
          }),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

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
      : ["/dashboard", "/openings", "/prep", "/studio", "/mistakes"];
    event.waitUntil(
      Promise.all([
        caches.open(STATIC_CACHE).then(async (cache) => {
          for (const assetUrl of PRECACHE_STATIC_ASSETS) {
            try {
              const hit = await cache.match(assetUrl);
              if (hit) continue;
              const res = await fetch(assetUrl);
              if (res.ok) await cache.put(assetUrl, res);
            } catch {
              // best effort
            }
          }
        }),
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
              // best effort
            }
          }
        }),
      ]),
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

  // 1. Static bundles, PWA icons, manifest, and Stockfish 19 WASM worker files (cache-first)
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/stockfish/") ||
    url.pathname === "/manifest.webmanifest"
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

  // 2. Navigation requests to offline-capable training shells (network-first with 2500ms timeout fallback)
  if (req.mode === "navigate" && OFFLINE_SHELL_PATHS.has(url.pathname)) {
    const shellKey = new Request(url.pathname);
    event.respondWith(
      caches.open(PAGES_CACHE).then(async (cache) => {
        try {
          const res = await fetchWithTimeout(req, NETWORK_TIMEOUT_MS);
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
