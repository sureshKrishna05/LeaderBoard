// DIT Leaderboard — static-only Service Worker (F-11).
// Never caches HTML, APIs, admin, judge, invite, leaderboard, or score routes.

const STATIC_CACHE = "steam-score-static-v1";
const IMMUTABLE_PREFIXES = ["/_next/static/", "/icons/"];
const IMMUTABLE_EXACT = new Set(["/logo.jpeg", "/logo1.jpeg", "/manifest.json"]);

function isImmutableAsset(url) {
  if (url.origin !== self.location.origin) return false;
  if (IMMUTABLE_EXACT.has(url.pathname)) return true;
  return IMMUTABLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(STATIC_CACHE));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_PRIVATE_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => !key.startsWith("steam-score-static-"))
            .map((key) => caches.delete(key)),
        ),
      ),
    );
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (!isImmutableAsset(url)) return;

  event.respondWith(
    caches.open(STATIC_CACHE).then((cache) =>
      cache.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok && res.status === 200) {
            cache.put(req, res.clone());
          }
          return res;
        });
      }),
    ),
  );
});
