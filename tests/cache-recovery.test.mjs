import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { recoverPos } from "../pos/pemeliharaan/pos-recovery.mjs";
let removed = [],
  unregistered = [];
const registration = (scope) => ({
  scope,
  unregister: async () => {
    unregistered.push(scope);
    return true;
  },
});
const result = await recoverPos({
  origin: "https://shop.test",
  serviceWorker: {
    getRegistrations: async () => [
      registration("https://shop.test/pos/"),
      registration("https://shop.test/menu/"),
    ],
  },
  cacheStorage: {
    keys: async () => ["maniac-pos-shell-old", "other-app-cache"],
    delete: async (key) => {
      removed.push(key);
      return true;
    },
  },
});
assert.deepEqual(unregistered, ["https://shop.test/pos/"]);
assert.deepEqual(removed, ["maniac-pos-shell-old"]);
assert.equal(result.workers, 1);
assert.equal(result.assets, 1);
assert.equal(result.pending, 0);
await recoverPos({ origin: "https://shop.test" });
await assert.rejects(
  recoverPos({
    origin: "https://shop.test",
    serviceWorker: {
      getRegistrations: async () => [
        { scope: "https://shop.test/pos/", unregister: async () => false },
      ],
    },
  }),
  /Tutup tab POS/,
);
const handlers = {},
  deleted = [],
  cachedFiles = [],
  fetched = [];
let claimed = false,
  skipped = false;
const scope = "https://shop.test/pos/";
const cacheName = "maniac-pos-shell-fixture";
const cachesByName = new Map();
const pathOf = (key) => new URL(key.url || key, scope).pathname;
function cacheFor(name) {
  if (cachesByName.has(name)) return cachesByName.get(name);
  const saved = new Map();
  const cache = {
    put: async (key, response) => saved.set(pathOf(key), response.clone()),
    match: async (key) => saved.get(pathOf(key))?.clone(),
    delete: async (key) => saved.delete(pathOf(key)),
    keys: async () => [...saved.keys()].map((path) => new Request(new URL(path, scope))),
    addAll: async (requests) => {
      for (const request of requests) {
        assert.equal(request.cache, "reload");
        assert(request.integrity);
        cachedFiles.push(pathOf(request));
        await cache.put(request, new Response(pathOf(request)));
      }
    },
  };
  cachesByName.set(name, cache);
  return cache;
}
const assets = ["/pos/index.html", "/pos/app.js", "/pos/pwa.mjs"];
const integrity = Object.fromEntries(assets.map((path) => [path, "sha256-fixture"]));
const clients = [];
vm.runInNewContext(fs.readFileSync("pos/sw.js", "utf8"), {
  URL,
  Response,
  Date,
  Request: class extends Request {
    constructor(url, options) {
      super(new URL(url.url || url, scope), options);
    }
  },
  fetch: async (request) => {
    fetched.push(request.url);
    return new Response("network fallback");
  },
  self: {
    importScripts: (url) => assert.equal(url, "/pos/shell-assets.js"),
    POS_SHELL_VERSION: "fixture",
    POS_SHELL_ASSETS: assets,
    POS_SHELL_INTEGRITY: integrity,
    location: { origin: new URL(scope).origin },
    registration: { scope },
    addEventListener: (name, fn) => (handlers[name] = fn),
    clients: { claim: async () => (claimed = true), matchAll: async () => clients },
    skipWaiting: async () => (skipped = true),
  },
  caches: {
    open: async (name) => cacheFor(name),
    keys: async () => [...cachesByName.keys()],
    delete: async (key) => {
      deleted.push(key);
      return cachesByName.delete(key);
    },
  },
});
cacheFor("maniac-pos-shell-old");
cacheFor("other-app");
const finish = (event) => {
  let done;
  handlers[event]({
    waitUntil: (promise) => {
      done = promise;
    },
  });
  return done;
};
await finish("install");
assert(!skipped, "legacy checkout keeps its worker until all legacy clients leave");
assert.deepEqual(cachedFiles.sort(), [...assets].sort());
await finish("activate");
assert(claimed);
assert.deepEqual(deleted, ["maniac-pos-shell-old"]);
const fetchThroughWorker = (pathname, method = "GET") => {
  let response;
  handlers.fetch({
    request: { url: new URL(pathname, scope).href, method },
    respondWith: (promise) => {
      response = promise;
    },
  });
  return response;
};
assert.equal(await (await fetchThroughWorker("/pos/")).text(), "/pos/index.html");
assert.equal(await (await fetchThroughWorker("/pos/app.js?v=149")).text(), "/pos/app.js");
await cacheFor(cacheName).delete("/pos/pwa.mjs");
assert.equal(await (await fetchThroughWorker("/pos/pwa.mjs")).text(), "network fallback");
assert.deepEqual(fetched, [new URL("pwa.mjs", scope).href]);
for (const url of [
  "/api/pos-config",
  "/rest/v1/rpc/pos_read",
  "/pos/unknown-private.json",
  "https://other.test/pos/app.js",
])
  assert.equal(fetchThroughWorker(url), undefined);
assert.equal(fetchThroughWorker("/pos/app.js", "POST"), undefined);
console.log("PASS recovery, first upgrade, scope isolation and offline shell");
