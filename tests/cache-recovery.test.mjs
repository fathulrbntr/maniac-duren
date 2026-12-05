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
let claimed = false;
const stored = new Map([
  ["/pos/index.html", "offline HTML"],
  ["/pos/app.js", "offline application"],
]);
vm.runInNewContext(fs.readFileSync("pos/sw.js", "utf8"), {
  URL,
  Request: class extends Request {
    constructor(url, options) {
      super(new URL(url, "https://shop.test"), options);
    }
  },
  fetch: async (request) => {
    fetched.push(request.url);
    return "network fallback";
  },
  self: {
    importScripts: (url) => assert.equal(url, "/pos/shell-assets.js"),
    POS_SHELL_VERSION: "fixture",
    POS_SHELL_ASSETS: ["/pos/index.html", "/pos/app.js", "/pos/pwa.mjs"],
    location: { origin: "https://shop.test" },
    addEventListener: (name, fn) => (handlers[name] = fn),
    clients: {
      claim: async () => (claimed = true),
    },
  },
  caches: {
    open: async (name) => {
      assert.equal(name, "maniac-pos-shell-fixture");
      return {
        addAll: async (requests) => {
          for (const request of requests) {
            assert.equal(request.cache, "reload");
            cachedFiles.push(new URL(request.url).pathname);
          }
        },
        match: async (pathname) => stored.get(pathname),
      };
    },
    keys: async () => ["maniac-pos-shell-old", "maniac-pos-shell-fixture", "other-app"],
    delete: async (key) => {
      deleted.push(key);
      return true;
    },
  },
});
let installed, activated;
handlers.install({ waitUntil: (promise) => (installed = promise) });
await installed;
handlers.activate({ waitUntil: (promise) => (activated = promise) });
await activated;
assert(claimed);
assert.deepEqual(cachedFiles, ["/pos/index.html", "/pos/app.js", "/pos/pwa.mjs"]);
assert.deepEqual(deleted, ["maniac-pos-shell-old"]);
const fetchThroughWorker = (pathname, method = "GET") => {
  let response;
  handlers.fetch({
    request: { url: new URL(pathname, "https://shop.test").href, method },
    respondWith: (promise) => (response = promise),
  });
  return response;
};
assert.equal(await fetchThroughWorker("/pos/"), "offline HTML");
assert.equal(await fetchThroughWorker("/pos/app.js?v=149"), "offline application");
assert.equal(await fetchThroughWorker("/pos/pwa.mjs"), "network fallback");
assert.deepEqual(fetched, ["https://shop.test/pos/pwa.mjs"]);
for (const url of [
  "/api/pos-config",
  "/rest/v1/rpc/pos_read",
  "/pos/unknown-private.json",
  "https://other.test/pos/app.js",
])
  assert.equal(
    fetchThroughWorker(url),
    undefined,
    "private/non-shell requests pass through",
  );
assert.equal(fetchThroughWorker("/pos/app.js", "POST"), undefined);
assert(!fs.readFileSync("pos/sw.js", "utf8").includes("self.skipWaiting("));
console.log(
  "PASS recovery scope isolation and release shell: static-only cache, offline navigation, no API cache, no forced worker replacement",
);
