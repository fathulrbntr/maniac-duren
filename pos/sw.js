// Only static files enter release caches. Checkout journals live in IndexedDB.
self.importScripts("/pos/shell-assets.js");
const prefix = "maniac-pos-shell-";
const cacheName = prefix + self.POS_SHELL_VERSION;
const stateCache = prefix + "state";
const activeKey = "/pos/.active-shell";
const manifestKey = "/pos/.shell-integrity";
const clientPrefix = "/pos/.shell-window/";
const assets = new Set(self.POS_SHELL_ASSETS);
const knownWindows = new Map();

async function installRelease() {
  const state = await caches.open(stateCache);
  const previous = await (await state.match(activeKey))?.text();
  const source = previous && (await caches.open(previous));
  const hashes = source && (await (await source.match(manifestKey))?.json());
  const target = await caches.open(cacheName);
  const downloads = [];
  await Promise.all(
    self.POS_SHELL_ASSETS.map(async (path) => {
      const integrity = self.POS_SHELL_INTEGRITY[path];
      if (hashes?.[path] === integrity) {
        const saved = await source.match(path);
        if (saved) {
          await target.put(path, saved);
          return;
        }
      }
      downloads.push(new Request(path, { cache: "reload", integrity }));
    }),
  );
  await target.addAll(downloads);
  await target.put(manifestKey, Response.json(self.POS_SHELL_INTEGRITY));
  // A legacy worker cannot pin open windows. Let that first transition use
  // the browser's normal close-and-reopen lifecycle.
  if (previous) await self.skipWaiting();
}

async function pin(state, id, release) {
  if (!id) return;
  await state.put(
    clientPrefix + id,
    new Response(release, {
      headers: { Date: new Date().toUTCString() },
    }),
  );
}

async function activateRelease() {
  const state = await caches.open(stateCache);
  const previous = await (await state.match(activeKey))?.text();
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const live = new Set(
    windows.filter((w) => w.url.startsWith(self.registration.scope)).map((w) => w.id),
  );
  const keep = new Set([stateCache, cacheName, previous]);
  for (const id of live) {
    const release = await (await state.match(clientPrefix + id))?.text();
    if (!release) await pin(state, id, previous || cacheName);
    keep.add(release || previous || cacheName);
  }
  // A navigation may have received its HTML without appearing in matchAll yet.
  for (const key of await state.keys()) {
    const path = new URL(key.url).pathname;
    if (!path.startsWith(clientPrefix) || live.has(path.slice(clientPrefix.length)))
      continue;
    const row = await state.match(key);
    if (Date.now() - Date.parse(row.headers.get("Date")) < 60_000)
      keep.add(await row.text());
    else await state.delete(key);
  }
  await state.put(activeKey, new Response(cacheName));
  await self.clients.claim();
  await Promise.all(
    (await caches.keys())
      .filter((key) => key.startsWith(prefix) && !keep.has(key))
      .map((key) => caches.delete(key)),
  );
}

async function windowRelease(id) {
  if (!id) return cacheName;
  if (!knownWindows.has(id)) {
    if (knownWindows.size >= 64) knownWindows.clear();
    knownWindows.set(
      id,
      caches
        .open(stateCache)
        .then(
          async (state) =>
            (await (await state.match(clientPrefix + id))?.text()) || cacheName,
        ),
    );
  }
  return knownWindows.get(id);
}

self.addEventListener("install", (event) => event.waitUntil(installRelease()));
self.addEventListener("activate", (event) => event.waitUntil(activateRelease()));
self.addEventListener("message", (event) => {
  if (event.data !== "pos-check-window-release" || !event.source?.id) return;
  event.waitUntil(
    windowRelease(event.source.id).then((release) => {
      if (release !== cacheName) event.source.postMessage("pos-release-ready");
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const pathname = url.pathname === "/pos/" ? "/pos/index.html" : url.pathname;
  const navigation = request.mode === "navigate";
  if (navigation && url.href.startsWith(self.registration.scope)) {
    event.waitUntil(
      caches
        .open(stateCache)
        .then((state) => pin(state, event.resultingClientId, cacheName)),
    );
  }
  // Include assets removed in the new release while their old window is open.
  if (
    !assets.has(pathname) &&
    !/^\/(pos|shared)\/[\w./-]+\.(?:m?js|css|woff2?|png|svg|webmanifest)$/.test(pathname)
  )
    return;
  event.respondWith(
    (async () => {
      const release = navigation ? cacheName : await windowRelease(event.clientId);
      const cache = await caches.open(release);
      const saved = await cache.match(pathname);
      if (saved) return saved;
      const hashes =
        release === cacheName
          ? self.POS_SHELL_INTEGRITY
          : await (await cache.match(manifestKey))?.json();
      const integrity = hashes?.[pathname];
      if (integrity) {
        // An evicted old file must never be replaced with different release bytes.
        return fetch(new Request(request, { integrity }));
      }
      return fetch(request);
    })(),
  );
});
