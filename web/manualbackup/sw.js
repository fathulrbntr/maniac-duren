// Keep each release together. Change this version when the manual app changes.
const prefix = "md-manualbackup-";
const release = prefix + "v1";
const home = "/manualbackup";
const assets = [
  home + "/index.html",
  home + "/manual.css",
  home + "/manual-ui.mjs",
  home + "/records.mjs",
  home + "/storage.mjs",
  home + "/documents-pdf.mjs",
  home + "/scale.svg",
  "/assets/logo.png",
  "/pos/assets/fonts/dm-sans/dm-sans-latin-wght-normal.woff2",
  "/pos/assets/fonts/manrope/manrope-latin-wght-normal.woff2",
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(release)
      .then((cache) =>
        cache.addAll(assets.map((path) => new Request(path, { cache: "reload" }))),
      ),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== release) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== "GET") return;
  const path = [home, home + "/"].includes(url.pathname) ? assets[0] : url.pathname;
  if (assets.includes(path))
    event.respondWith(
      caches
        .open(release)
        .then(async (cache) => (await cache.match(path)) || fetch(event.request)),
    );
});
