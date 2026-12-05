import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCheckoutSync } from "../pos/cashier/checkout-sync.mjs";

const app = readFileSync(new URL("../pos/app.js", import.meta.url), "utf8");
const source = app.slice(
  app.indexOf("async function acceptServerState("),
  app.indexOf("\nasync function activateCheckoutTerminal("),
);
const build = new Function(
  "env",
  `const {loadStoreLogo}=env;
   let checkoutSync=null,activeSessionId='old-session',mode='live',state={};
   const storeContext=()=>({sessionId:activeSessionId});
   ${source}
   return {acceptServerState,
     current:()=>({controller:checkoutSync,sessionId:activeSessionId,mode,state}),
     activate:(controller,sessionId,nextMode,nextState)=>{
       checkoutSync=controller;activeSessionId=sessionId;mode=nextMode;state=nextState;
     },
     publish:(fresh)=>{state=fresh;}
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
const fresh = () => ({
  checkoutVersion: 149,
  dataEpoch: "epoch",
  me: { id: "old-employee", userId: "old-user" },
  stores: [{ id: "old-store", name: "Cabang lama" }],
  orders: [],
});

function harness() {
  const saving = deferred(),
    saved = deferred(),
    warmed = [],
    h = build({
      loadStoreLogo: async (store, context) => warmed.push({ store, context }),
    });
  const controller = createCheckoutSync({
    scope: "backend:old-user",
    userId: "old-user",
    send: async () => {
      throw Error("A snapshot acceptance must not send a transaction");
    },
    isCurrent: () =>
      h.current().sessionId === "old-session" && h.current().mode === "live",
    canSend: () => false,
    onChange: h.publish,
    channelFactory: () => null,
    setTimer: () => 0,
    clearTimer: () => {},
    outbox: {
      withLock: async (_name, callback) => callback(),
      readSnapshot: async () => null,
      list: async () => [],
      saveSnapshot: async () => {
        saving.resolve();
        await saved.promise;
        return { savedAt: 1 };
      },
      requestPersistence: async () => false,
      close: () => {},
    },
  });
  h.activate(controller, "old-session", "live", fresh());
  return { ...h, controller, saving, saved, warmed };
}

for (const transition of ["new-account", "logout", "demo", "replacement-controller"])
  test(`late snapshot acceptance cannot publish or warm receipt cache after ${transition}`, async () => {
    const h = harness();
    try {
      const token = await h.controller.captureServerRead();
      const accepting = h.acceptServerState(fresh(), {
        controller: h.controller,
        token,
      });
      await h.saving.promise;
      const replacement = { enabled: () => false };
      const nextState = {
        me: { id: "current-employee", userId: "current-user" },
        ...(transition === "demo" ? { stockDemo: { sessionId: "demo" } } : {}),
      };
      h.activate(
        transition === "logout"
          ? null
          : transition === "demo"
            ? h.controller
            : replacement,
        transition === "new-account"
          ? "new-session"
          : transition === "logout"
            ? ""
            : "old-session",
        transition === "demo" ? "stock-demo" : transition === "logout" ? "" : "live",
        nextState,
      );
      if (transition !== "demo") h.controller.close();
      h.saved.resolve();
      assert.equal(await accepting, false);
      assert.equal(h.current().state, nextState);
      assert.deepEqual(h.warmed, []);
    } finally {
      h.controller.close();
    }
  });

test("the active controller publishes an accepted snapshot once and warms its own stores", async () => {
  const h = harness();
  try {
    const token = await h.controller.captureServerRead();
    const accepting = h.acceptServerState(fresh(), { controller: h.controller, token });
    await h.saving.promise;
    h.saved.resolve();
    assert.equal(await accepting, true);
    assert.equal(h.current().state.me.id, "old-employee");
    assert.deepEqual(h.warmed, [
      {
        store: fresh().stores[0],
        context: { sessionId: "old-session" },
      },
    ]);
  } finally {
    h.controller.close();
  }
});

test("a disabled controller in the current session still allows online administration", async () => {
  const h = build({ loadStoreLogo: async () => {} });
  const controller = { acceptServer: async () => false, enabled: () => false };
  h.activate(controller, "current-session", "live", {});
  const snapshot = fresh();
  assert.equal(await h.acceptServerState(snapshot, { controller, token: null }), false);
  assert.equal(h.current().state, snapshot);
});
