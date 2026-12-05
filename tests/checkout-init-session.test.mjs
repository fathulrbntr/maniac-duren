import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCheckoutSync } from "../pos/cashier/checkout-sync.mjs";

// Run the shipped app initializer and readiness guard with the real checkout
// controller. Only storage completion and the active session are controlled.
const app = readFileSync(new URL("../pos/app.js", import.meta.url), "utf8");
const initializer = app.slice(
  app.indexOf("async function initializeCheckout("),
  app.indexOf("\nasync function captureServerRead("),
);
const readiness = app.slice(
  app.indexOf("function assertCheckoutReady("),
  app.indexOf("\nfunction updateConnectionBanner("),
);
assert(initializer.startsWith("async function initializeCheckout("));
assert(readiness.startsWith("function assertCheckoutReady("));
const build = new Function(
  "env",
  `const {config,sessions,navigator,createCheckoutSync,refreshVisibleData,updateConnectionBanner,checkConnection}=env;
   let checkoutSync=null,checkoutInitError=null,checkoutAutoClaim='',activeSessionId='',mode='',state={checkoutVersion:149},stateRevision=0,busy=false,connectionFailed=false;
   const store='store',pendingRetry=()=>null,retryStatus=()=>({});
   ${initializer}
   ${readiness}
   return {
     initializeCheckout,assertCheckoutReady,
     activate:(sessionId,nextMode='live')=>{activeSessionId=sessionId;mode=nextMode;},
     autoClaim:(value)=>{checkoutAutoClaim=value;},
     current:()=>({controller:checkoutSync,error:checkoutInitError,autoClaim:checkoutAutoClaim,state,stateRevision})
   };`,
);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const first = { sessionId: "session-a", userId: "user-a" };
const second = { sessionId: "session-b", userId: "user-b" };

function harness(definitions) {
  let saved = null;
  const controllers = [];
  const api = build({
    config: { url: "https://checkout.fixture" },
    sessions: { read: () => saved },
    navigator: { onLine: true },
    refreshVisibleData() {},
    updateConnectionBanner() {},
    checkConnection() {},
    createCheckoutSync(options) {
      const definition = definitions[controllers.length];
      assert(definition, "A stale initialization must not create a controller");
      const device = "device-" + options.userId;
      const entry = { controller: null, closes: 0 };
      const controller = createCheckoutSync({
        ...options,
        channelFactory: () => null,
        outbox: {
          ready: () => definition.ready?.promise || Promise.resolve(),
          deviceId: async () => device,
          deviceCredentials: async () => ({
            id: "online-" + device,
            proof: "a".repeat(64),
          }),
          readSnapshot: async () => ({
            savedAt: 1,
            state: {
              userId: options.userId,
              verifiedAt: Date.now(),
              state: {
                checkoutVersion: 149,
                me: { userId: options.userId },
                checkoutTerminals: [{ storeId: "store", terminalId: device }],
                orders: [],
              },
            },
          }),
          list: async () => [],
          close: () => entry.closes++,
        },
      });
      entry.controller = controller;
      controllers.push(entry);
      return controller;
    },
  });
  return {
    ...api,
    controllers,
    activate(session, mode = "live") {
      saved = session;
      api.activate(session?.sessionId || "", mode);
    },
    persisted(session) {
      saved = session;
    },
  };
}

test("late checkout storage failure from the previous account cannot block the new account", async () => {
  const oldStorage = deferred();
  const h = harness([{ ready: oldStorage }, {}]);
  h.activate(first);
  const oldInitialization = h.initializeCheckout(first);
  h.activate(second);
  assert.equal(await h.initializeCheckout(second), true);
  const current = h.current().controller;
  assert.equal(current.enabled(), true);
  oldStorage.reject(Error("Old account storage failed"));
  assert.equal(await oldInitialization, false);
  assert.equal(h.current().controller, current);
  assert.equal(h.current().error, null);
  assert.equal(h.current().state.me.userId, second.userId);
  assert.equal(h.controllers[1].closes, 0);
  assert.doesNotThrow(() => h.assertCheckoutReady());
  current.close();
});

test("stale checkout initialization cannot close or reset the current account controller", async () => {
  const h = harness([{}]);
  h.activate(second);
  assert.equal(await h.initializeCheckout(second), true);
  const current = h.current().controller;
  h.autoClaim("session-b:store");
  assert.equal(await h.initializeCheckout(first), false);
  assert.equal(h.controllers.length, 1);
  assert.equal(h.controllers[0].closes, 0);
  assert.equal(h.current().controller, current);
  assert.equal(h.current().autoClaim, "session-b:store");
  assert.doesNotThrow(() => h.assertCheckoutReady());
  current.close();
});

test("an initializer replaced within the same session cannot poison its replacement", async () => {
  const oldStorage = deferred();
  const h = harness([{ ready: oldStorage }, {}]);
  h.activate(first);
  const oldInitialization = h.initializeCheckout(first);
  assert.equal(await h.initializeCheckout(first), true);
  const current = h.current().controller;
  // Real checkout ready() detects that the old controller was closed.
  oldStorage.resolve();
  assert.equal(await oldInitialization, false);
  assert.equal(h.current().controller, current);
  assert.equal(h.current().error, null);
  assert.equal(h.controllers[1].closes, 0);
  assert.doesNotThrow(() => h.assertCheckoutReady());
  current.close();
});

test("persisted account changes and demo mode reject initialization before touching checkout", async () => {
  for (const reason of ["persisted-session", "demo"])
    await test(reason, async () => {
      const h = harness([{}]);
      h.activate(first);
      assert.equal(await h.initializeCheckout(first), true);
      const current = h.current().controller;
      if (reason === "persisted-session") h.persisted(second);
      else h.activate(first, "stock-demo");
      assert.equal(await h.initializeCheckout(first), false);
      assert.equal(h.controllers.length, 1);
      assert.equal(h.controllers[0].closes, 0);
      assert.equal(h.current().controller, current);
      current.close();
    });
});

test("a genuine checkout storage failure in the current session remains visible and blocks checkout", async () => {
  const storage = deferred();
  const h = harness([{ ready: storage }]);
  const failure = Error("Current account storage is unavailable");
  h.activate(second);
  const initialization = h.initializeCheckout(second);
  storage.reject(failure);
  assert.equal(await initialization, false);
  assert.equal(h.current().error, failure);
  assert.equal(h.controllers[0].closes, 1);
  assert.throws(
    () => h.assertCheckoutReady(),
    (error) => error === failure,
  );
  assert.equal(await h.initializeCheckout(first), false);
  assert.equal(h.current().error, failure);
  assert.equal(h.controllers.length, 1);
});
