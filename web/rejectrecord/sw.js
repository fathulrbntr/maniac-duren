// Cache only the public files used by this page, never requests for POS data.
const home = "/rejectrecord";
const prefix = "md-rejectrecord-";
const release = prefix + "v2";
const assets = [
  home + "/index.html",
  home + "/reject.css",
  home + "/reject-ui.mjs",
  home + "/records.mjs",
  home + "/storage.mjs",
  "/assets/logo.png",
  "/shared/rupiah.mjs",
  "/pos/assets/fonts/dm-sans/dm-sans-latin-wght-normal.woff2",
  "/pos/assets/fonts/manrope/manrope-latin-wght-normal.woff2",
  ...[
    "product-stock",
    "production",
    "report-export",
    "report-values",
    "photo-compression",
    "scale-label",
    "barcode-scanner",
    "pos-categories",
    "device-settings",
    "order-stock",
    "catalog",
    "product-details",
    "waste-products",
    "waste",
    "core",
    "ui-icons",
    "vendor/apps-sdk-icons",
  ].map((name) => "/pos/" + name + ".mjs"),
];
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(release)
      .then((cache) =>
        cache.addAll(assets.map((asset) => new Request(asset, { cache: "reload" }))),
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
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  const asset = [home, home + "/"].includes(url.pathname)
    ? home + "/index.html"
    : url.pathname;
  if (!assets.includes(asset)) return;
  event.respondWith(
    caches
      .open(release)
      .then(async (cache) => (await cache.match(asset)) || fetch(event.request)),
  );
});
