// Each release is installed atomically. API responses and transaction records
// never enter this cache. They belong to the authenticated checkout journal.
self.importScripts("/pos/shell-assets.js");
const cacheName = "maniac-pos-shell-" + self.POS_SHELL_VERSION;
const assets = new Set(self.POS_SHELL_ASSETS);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) =>
        cache.addAll(
          self.POS_SHELL_ASSETS.map((url) => new Request(url, { cache: "reload" })),
        ),
      ),
  );
  // Do not skip waiting: an update must not swap modules under a live checkout.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("maniac-pos-shell-") && key !== cacheName)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const pathname = url.pathname === "/pos/" ? "/pos/index.html" : url.pathname;
  if (!assets.has(pathname)) return;
  event.respondWith(
    caches.open(cacheName).then(async (cache) => {
      const cached = await cache.match(pathname);
      // A failed/evicted cache may still recover online, without caching private
      // data or switching only part of a release to another version.
      return cached || fetch(request);
    }),
  );
});
