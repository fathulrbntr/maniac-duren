import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareRetry,
  pendingRetry,
  retryStatus,
  setRetryScope,
  settleRetry,
  reconcileRetry,
  withRetryLock,
} from "../pos/sistem/retry.mjs";

const prefix = "maniac-pos-pending-operation-v1:";
function memoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}
function setup(scope = "backend:cashier") {
  globalThis.localStorage = memoryStorage();
  globalThis.sessionStorage = memoryStorage();
  navigatorLocks({ request: async (name, _options, callback) => callback({ name }) });
  setRetryScope(scope);
  return { durable: globalThis.localStorage, tab: globalThis.sessionStorage, scope };
}
const order = (id = "sale-1") => ({
  id,
  storeId: "store-1",
  payment: "Tunai",
  paid: 50000,
  lines: [{ barcode: "000013007", qty: 1, productId: "fruit" }],
});
function navigatorLocks(locks) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks },
  });
}

test("an interrupted payment survives tab loss with its original immutable payload", () => {
  const { scope } = setup();
  const original = order();
  const dispatched = prepareRetry("order_create", original);
  original.lines[0].barcode = "changed-input";
  dispatched.lines[0].qty = 9;
  pendingRetry().payload.lines[0].qty = 4;
  settleRetry("order_create", true, "sale-1", scope);

  // A new tab has no sessionStorage, but keeps the origin's durable storage.
  globalThis.sessionStorage = memoryStorage();
  setRetryScope(scope);
  assert.equal(pendingRetry().id, "sale-1");
  assert.equal(pendingRetry().uncertain, true);
  assert.deepEqual(prepareRetry("order_create", order("new-id")), order());
  assert.throws(
    () => prepareRetry("order_create", { ...order("other"), paid: 60000 }),
    /belum pasti/,
  );
  assert.throws(() => prepareRetry("master", { id: "untracked-setting" }), /belum pasti/);
});

test("a prepared record recovered after a crash is uncertain even without a saved error", () => {
  const { scope } = setup();
  prepareRetry("order_create", order());
  assert.equal(pendingRetry().uncertain, false);
  setRetryScope(scope);
  assert.equal(pendingRetry().uncertain, true);
  assert.equal(settleRetry("order_create", false, "sale-1", scope), false);
  assert.equal(pendingRetry().id, "sale-1");
  assert.equal(
    settleRetry("order_create", false, "sale-1", scope, { confirmed: true }),
    true,
  );
  assert.equal(pendingRetry(), null);
});

test("a definitive first rejection can clear only the exact operation and scope", () => {
  const { scope } = setup();
  prepareRetry("order_create", order());
  assert.equal(settleRetry("order_create", false), false);
  assert.equal(settleRetry("order_create", false, "wrong", scope), false);
  assert.equal(settleRetry("order_create", false, "sale-1", "another:cashier"), false);
  assert.equal(settleRetry("order_create", false, "sale-1", scope), true);
  assert.equal(pendingRetry(), null);
});

test("late replies cannot settle another account or a newer operation", () => {
  const { scope } = setup();
  prepareRetry("order_create", order());
  setRetryScope("backend:other-cashier");
  prepareRetry("order_create", order("sale-2"));
  assert.equal(
    settleRetry("order_create", false, "sale-1", scope, { confirmed: true }),
    false,
  );
  assert.equal(pendingRetry().id, "sale-2");
  setRetryScope(scope);
  assert.equal(pendingRetry().id, "sale-1");
  assert(reconcileRetry({ orders: [{ id: "sale-1" }] }, { scope }));
  prepareRetry("order_create", order("sale-3"));
  assert.equal(
    settleRetry("order_create", false, "sale-1", scope, { confirmed: true }),
    false,
  );
  assert.equal(pendingRetry().id, "sale-3");
});

test("quota failures and silent storage failures prevent dispatch", () => {
  for (const behavior of ["throw", "silent"]) {
    const { durable } = setup();
    durable.setItem = () => {
      if (behavior === "throw") throw Error("QuotaExceededError");
    };
    let sent = 0;
    assert.throws(() => {
      prepareRetry("order_create", order());
      sent++;
    }, /Catatan transaksi/);
    assert.equal(sent, 0);
    assert(retryStatus().error?.retryBlocked);
  }
});

test("unreadable journal is preserved and blocks both tracked and untracked writes", () => {
  const { durable, scope } = setup();
  durable.setItem(prefix + scope, "{unreadable");
  setRetryScope(scope);
  assert(retryStatus().error);
  assert.throws(() => prepareRetry("order_create", order()), /Catatan transaksi/);
  assert.throws(() => prepareRetry("master", { id: "settings" }), /Catatan transaksi/);
  assert.equal(durable.getItem(prefix + scope), "{unreadable");
});

test("storage disappearing during a request does not erase the in-memory recovery copy", () => {
  const { durable, scope } = setup();
  prepareRetry("order_create", order());
  durable.removeItem(prefix + scope);
  assert.equal(pendingRetry().id, "sale-1");
  assert(retryStatus().error);
  assert.equal(
    settleRetry("order_create", false, "sale-1", scope, { confirmed: true }),
    false,
  );
  assert.equal(pendingRetry().id, "sale-1");
});

test("legacy tab journal migrates only under lock after durable readback and keeps its ID", async () => {
  const { durable, tab, scope } = setup();
  const legacy = { action: "order_create", id: "sale-1", payload: order() };
  tab.setItem(prefix + scope, JSON.stringify(legacy));
  setRetryScope(scope);
  assert(tab.getItem(prefix + scope));
  assert.equal(durable.getItem(prefix + scope), null);
  assert.equal(retryStatus().migrationNeeded, true);
  pendingRetry();
  assert.equal(durable.getItem(prefix + scope), null, "status reads never write");
  await withRetryLock(() => {});
  assert.equal(tab.getItem(prefix + scope), null);
  assert.equal(JSON.parse(durable.getItem(prefix + scope)).id, "sale-1");
  assert.deepEqual(prepareRetry("order_create", order("new-id")), order());

  const other = setup("legacy-failure");
  other.tab.setItem(prefix + other.scope, JSON.stringify(legacy));
  const workingWrite = other.durable.setItem;
  other.durable.setItem = () => {
    throw Error("QuotaExceededError");
  };
  setRetryScope(other.scope);
  await assert.rejects(
    withRetryLock(() => {}),
    /Catatan transaksi/,
  );
  assert(other.tab.getItem(prefix + other.scope));
  assert(retryStatus().error);
  other.durable.setItem = workingWrite;
  await withRetryLock(() => {});
  assert.equal(retryStatus().error, null);
  assert.equal(pendingRetry().id, "sale-1");
  assert.equal(other.tab.getItem(prefix + other.scope), null);
});

test("legacy migration cannot write while another tab owns the journal lock", async () => {
  const { durable, tab, scope } = setup();
  const legacy = JSON.stringify({
    action: "order_create",
    id: "sale-1",
    payload: order(),
  });
  tab.setItem(prefix + scope, legacy);
  setRetryScope(scope);
  navigatorLocks({ request: async (_name, _options, callback) => callback(null) });
  await assert.rejects(
    withRetryLock(() => {}),
    /tab lain/,
  );
  assert.equal(tab.getItem(prefix + scope), legacy);
  assert.equal(durable.getItem(prefix + scope), null);
  assert.equal(pendingRetry().id, "sale-1");
  assert.equal(durable.getItem(prefix + scope), null);
});

test("conflicting legacy and durable records never overwrite each other", () => {
  const { durable, tab, scope } = setup();
  prepareRetry("order_create", order());
  const before = durable.getItem(prefix + scope);
  tab.setItem(
    prefix + scope,
    JSON.stringify({ action: "order_create", id: "sale-2", payload: order("sale-2") }),
  );
  setRetryScope(scope);
  assert(retryStatus().error);
  assert.throws(() => prepareRetry("order_create", order()), /sesi sebelumnya/);
  assert.equal(durable.getItem(prefix + scope), before);
  assert.equal(JSON.parse(tab.getItem(prefix + scope)).id, "sale-2");
});

test("sale, production and waste void retries retain operation IDs", () => {
  for (const action of ["void", "production_void", "waste_void"]) {
    const { scope } = setup();
    prepareRetry(action, { id: "void-1", targetId: "original" });
    settleRetry(action, true, "void-1", scope);
    assert.equal(
      prepareRetry(action, { id: "void-2", targetId: "original" }).id,
      "void-1",
    );
    assert(reconcileRetry({ events: [{ id: "void-1" }] }));
  }
});

test("cross-tab lock contention fails promptly instead of queuing a second checkout", async () => {
  setup();
  const held = new Set();
  navigatorLocks({
    async request(name, options, callback) {
      assert.equal(options.ifAvailable, true);
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        return await callback({ name });
      } finally {
        held.delete(name);
      }
    },
  });
  let release;
  let dispatched = 0;
  const first = withRetryLock(async () => {
    prepareRetry("order_create", order());
    dispatched++;
    await new Promise((resolve) => {
      release = resolve;
    });
  });
  await assert.rejects(
    withRetryLock(() => {
      dispatched++;
    }),
    /tab lain/,
  );
  assert.equal(dispatched, 1);
  release();
  await first;
});

test("unsupported locking never silently falls back to unsafe writes", async () => {
  setup();
  navigatorLocks(undefined);
  let dispatched = false;
  await assert.rejects(
    withRetryLock(() => {
      dispatched = true;
    }),
    (error) => error.retryBlocked && error.definitive,
  );
  assert.equal(dispatched, false);
});
