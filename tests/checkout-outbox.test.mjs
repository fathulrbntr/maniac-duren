import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import {
  CHECKOUT_DATABASE,
  createCheckoutOutbox,
} from "../pos/cashier/checkout-outbox.mjs";

const scope = "https://backend.test:cashier-one";
function record(id = "sale-one", overrides = {}) {
  return {
    id,
    action: "order_create",
    payload: {
      id,
      storeId: "outlet-one",
      dataEpoch: "epoch-one",
      payment: "Tunai",
      paid: 100000,
      lines: [{ productId: "durpas", qty: 1, price: 100000 }],
    },
    order: {
      id,
      store_id: "outlet-one",
      payment_status: "paid",
      total: 100000,
      lines: [{ productId: "durpas", name: "Durpas", qty: 1, price: 100000 }],
    },
    ...overrides,
  };
}
function setup(options = {}) {
  const indexedDB = new IDBFactory();
  const box = createCheckoutOutbox({ scope, indexedDB, ...options });
  return {
    indexedDB,
    box,
    open: (extra = {}) =>
      createCheckoutOutbox({ scope, indexedDB, ...options, ...extra }),
  };
}
async function database(idb) {
  return new Promise((resolve, reject) => {
    const request = idb.open(CHECKOUT_DATABASE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function rawOperation(idb, id, transform) {
  const db = await database(idb);
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("operations", transform ? "readwrite" : "readonly");
      const store = tx.objectStore("operations");
      const request = store.get([scope, id]);
      let result;
      request.onsuccess = () => {
        result = request.result;
        if (transform) store.put(transform(result));
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

test("committed checkout and recovery snapshot survive reopening without caller mutation", async () => {
  const { box, open } = setup();
  const original = record();
  const state = {
    state: { products: [{ id: "durpas" }] },
    verifiedAt: 1234,
    userId: "one",
  };
  const first = await box.enqueue(original, { snapshot: state });
  original.payload.lines[0].qty = 99;
  original.order.lines[0].name = "changed";
  state.state.products.length = 0;
  first.payload.lines[0].qty = 12;
  await box.enqueue(record("sale-two"));
  box.close();
  const restored = open();
  const rows = await restored.list();
  assert.deepEqual(
    rows.map((row) => row.id),
    ["sale-one", "sale-two"],
  );
  assert.deepEqual(
    rows.map((row) => row.sequence),
    [1, 2],
  );
  assert.equal(rows[0].payload.lines[0].qty, 1);
  assert.equal(rows[0].order.lines[0].name, "Durpas");
  assert.equal(rows[0].status, "pending");
  const saved = await restored.readSnapshot();
  assert.deepEqual(saved.state, {
    state: { products: [{ id: "durpas" }] },
    verifiedAt: 1234,
    userId: "one",
  });
  restored.close();
});

test("same immutable operation is idempotent while changed payload or receipt is rejected", async () => {
  const { box } = setup();
  const first = await box.enqueue(record(), { snapshot: { version: 1 } });
  const equivalent = record();
  equivalent.payload = Object.fromEntries(Object.entries(equivalent.payload).reverse());
  const same = await box.enqueue(equivalent, { snapshot: { version: 99 } });
  assert.deepEqual(same, first);
  const changed = record();
  changed.payload.paid++;
  await assert.rejects(box.enqueue(changed), /isi berbeda/);
  const receiptChanged = record();
  receiptChanged.order.total++;
  await assert.rejects(box.enqueue(receiptChanged), /isi berbeda/);
  assert.equal((await box.list()).length, 1);
  assert.equal(
    (await box.readSnapshot()).state.version,
    1,
    "an idempotent retry cannot overwrite snapshot with unrelated state",
  );
  box.close();
});

test("two tabs racing the same ID produce one record with one immutable payload", async () => {
  const { box, open } = setup();
  const other = open();
  await Promise.all([box.ready(), other.ready()]);
  const different = record();
  different.payload.paid = 120000;
  const results = await Promise.allSettled([
    box.enqueue(record()),
    other.enqueue(different),
  ]);
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.equal((await other.list()).length, 1);
  assert.equal((await other.list())[0].payload.paid, 100000);
  box.close();
  other.close();
});

test("different transactions enqueued concurrently receive a stable nonoverlapping order", async () => {
  const { box, open } = setup();
  const other = open();
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      (i % 2 ? box : other).enqueue(record("sale-" + i)),
    ),
  );
  const rows = await box.list();
  assert.equal(rows.length, 8);
  assert.deepEqual(
    rows.map((row) => row.sequence),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  box.close();
  other.close();
});

test("a second payment ID for the same order is blocked, including after synchronization", async () => {
  const { box } = setup();
  const payment = (id) => {
    const item = record(id);
    item.action = "order_pay";
    item.payload.orderId = "existing-order";
    item.order.id = "existing-order";
    return item;
  };
  await box.enqueue(payment("payment-one"));
  await assert.rejects(box.enqueue(payment("payment-two")), /sudah tersimpan/);
  await box.markSynced("payment-one", {
    id: "payment-one",
    action: "order_pay",
    order: { id: "existing-order" },
  });
  await assert.rejects(box.enqueue(payment("payment-three")), /sudah tersimpan/);
  assert.equal((await box.list()).length, 1);
  box.close();
});

test("snapshot write failure atomically rolls back sale, receipt, and sequence", async (t) => {
  const { box } = setup();
  await box.ready();
  const put = IDBObjectStore.prototype.put;
  const mocked = t.mock.method(IDBObjectStore.prototype, "put", function (...args) {
    if (this.name === "snapshots")
      throw new DOMException("No space", "QuotaExceededError");
    return put.apply(this, args);
  });
  await assert.rejects(
    box.enqueue(record(), { snapshot: { state: "new" } }),
    (error) => error.outboxStorage && error.notSent,
  );
  mocked.mock.restore();
  assert.deepEqual(await box.list(), []);
  assert.equal(await box.readSnapshot(), null);
  const next = await box.enqueue(record("after-failure"));
  assert.equal(next.sequence, 1);
  box.close();
});

test("request success is not reported as a saved checkout when transaction subsequently aborts", async (t) => {
  const { indexedDB, box } = setup();
  await box.ready();
  const add = IDBObjectStore.prototype.add;
  const mocked = t.mock.method(IDBObjectStore.prototype, "add", function (...args) {
    const req = add.apply(this, args);
    if (this.name === "operations")
      req.addEventListener("success", () => this.transaction.abort());
    return req;
  });
  await assert.rejects(box.enqueue(record()), (error) => error.outboxStorage);
  mocked.mock.restore();
  assert.equal(await rawOperation(indexedDB, "sale-one"), undefined);
  assert.deepEqual(await box.list(), []);
  box.close();
});

test("server acknowledgment must identify this operation and preserves the original receipt", async () => {
  const { box, open } = setup();
  await box.enqueue(record());
  for (const ack of [
    { id: "other" },
    { id: "sale-one", action: "order_pay" },
    { id: "sale-one", order: { id: "other-order" } },
    null,
  ])
    await assert.rejects(box.markSynced("sale-one", ack), /Konfirmasi server/);
  assert.equal((await box.list())[0].status, "pending");
  const ack = {
    id: "sale-one",
    action: "order_create",
    order: { id: "sale-one", total: 100000, status: "ready" },
  };
  const saved = await box.markSynced("sale-one", ack);
  ack.order.total = 1;
  assert.equal(saved.ack.order.total, 100000);
  assert.deepEqual(saved.order, record().order);
  assert.deepEqual(await box.list({ includeSynced: false }), []);
  await box.markError("sale-one", Error("late timeout"), { review: true });
  await box.retry("sale-one");
  box.close();
  const restored = open();
  assert.equal((await restored.list())[0].status, "synced");
  assert.equal((await restored.list())[0].ack.order.total, 100000);
  restored.close();
});

test("failed and review records survive reopening and retry never changes ID or contents", async () => {
  const { box, open } = setup();
  const first = await box.enqueue(record());
  await box.markError(first.id, Error("network timeout"));
  const review = await box.markError(first.id, Error("stock conflict"), { review: true });
  assert.equal(review.status, "review");
  assert.equal(review.attempts, 2);
  box.close();
  const restored = open();
  const waiting = (await restored.list())[0];
  assert.equal(waiting.lastError, "stock conflict");
  assert.equal(waiting.status, "review");
  const retried = await restored.retry(first.id);
  assert.equal(retried.status, "pending");
  assert.equal(retried.lastError, null);
  assert.deepEqual(retried.payload, first.payload);
  assert.deepEqual(retried.order, first.order);
  restored.close();
});

test("incorporation requires acknowledgment and retains the immutable local receipt", async () => {
  const { box, open } = setup();
  const original = await box.enqueue(record());
  await assert.rejects(box.markIncorporated(original.id), /Konfirmasi transaksi/);
  await box.markSynced(original.id, {
    id: original.id,
    order: { id: original.order.id },
  });
  const incorporated = await box.markIncorporated(original.id);
  assert(Number.isFinite(incorporated.incorporatedAt));
  assert.deepEqual(incorporated.order, original.order);
  assert.deepEqual(incorporated.payload, original.payload);
  assert.equal(
    (await box.markIncorporated(original.id)).incorporatedAt,
    incorporated.incorporatedAt,
  );
  box.close();
  const restored = open();
  assert.equal((await restored.list())[0].incorporatedAt, incorporated.incorporatedAt);
  restored.close();
});

test("snapshot publication order remains monotonic within one clock tick", async () => {
  const { box } = setup({ now: () => 1000 });
  const first = await box.saveSnapshot({ terminal: "before" });
  await box.enqueue(record(), { snapshot: { terminal: "during" } });
  const second = await box.readSnapshot();
  const third = await box.saveSnapshot({ terminal: "after" });
  assert(second.savedAt > first.savedAt);
  assert(third.savedAt > second.savedAt);
  assert.equal(first.revision, 1);
  assert.equal(second.revision, 2);
  assert.equal(third.revision, 3);
  assert.equal((await box.readSnapshot()).state.terminal, "after");
  box.close();
});

test("acknowledgment storage failure keeps the committed local sale retryable", async (t) => {
  const { box } = setup();
  const original = await box.enqueue(record());
  const put = IDBObjectStore.prototype.put;
  const mocked = t.mock.method(IDBObjectStore.prototype, "put", function (...args) {
    if (this.name === "operations")
      throw new DOMException("No space", "QuotaExceededError");
    return put.apply(this, args);
  });
  await assert.rejects(
    box.markSynced(original.id, { id: original.id, order: { id: original.id } }),
    (error) => error.outboxStorage && !error.notSent && !error.definitive,
  );
  mocked.mock.restore();
  const row = (await box.list())[0];
  assert.equal(row.status, "pending");
  assert.deepEqual(row.payload, original.payload);
  assert.deepEqual(row.order, original.order);
  assert.equal(row.id, original.id, "a server replay must keep the same operation");
  box.close();
});

test("account and backend scopes isolate sales and snapshots while device ID stays stable", async () => {
  const { box, open } = setup();
  const otherAccount = open({ scope: "https://backend.test:cashier-two" });
  const otherBackend = open({ scope: "https://other-backend.test:cashier-one" });
  const ids = await Promise.all([
    box.deviceId(),
    otherAccount.deviceId(),
    otherBackend.deviceId(),
  ]);
  assert.equal(new Set(ids).size, 1);
  await box.enqueue(record(), { snapshot: { userId: "cashier-one" } });
  assert.deepEqual(await otherAccount.list(), []);
  assert.deepEqual(await otherBackend.list(), []);
  assert.equal(await otherAccount.readSnapshot(), null);
  await assert.rejects(
    otherAccount.markSynced("sale-one", { id: "sale-one" }),
    /belum ditemukan/,
  );
  box.close();
  await assert.rejects(box.markError("sale-one", Error("late response")), /ditutup/);
  const restored = open();
  assert.equal(await restored.deviceId(), ids[0]);
  assert.equal((await restored.list())[0].status, "pending");
  restored.close();
  otherAccount.close();
  otherBackend.close();
});

test("terminal drainage checks other accounts without exposing records or mixing backends and epochs", async () => {
  const { box, open } = setup();
  const next = open({ scope: "https://backend.test:cashier-two" });
  const unrelated = open({ scope: "https://other-backend.test:cashier-one" });
  try {
    const terminalId = await box.deviceId();
    const input = record();
    input.payload.checkoutTerminalId = terminalId;
    await box.enqueue(input);
    const terminal = { storeId: "outlet-one", terminalId, dataEpoch: "epoch-one" };
    assert.equal(await next.hasUnresolvedForTerminal(terminal), true);
    assert.deepEqual(await next.list(), []);
    assert.equal(await next.readSnapshot(), null);
    assert.equal(await unrelated.hasUnresolvedForTerminal(terminal), false);
    assert.equal(
      await next.hasUnresolvedForTerminal({ ...terminal, storeId: "other" }),
      false,
    );
    assert.equal(
      await next.hasUnresolvedForTerminal({ ...terminal, terminalId: "other" }),
      false,
    );
    assert.equal(
      await next.hasUnresolvedForTerminal({ ...terminal, dataEpoch: "reset-epoch" }),
      false,
    );
    await box.markError(input.id, "Perlu diperiksa", { review: true });
    assert.equal(await next.hasUnresolvedForTerminal(terminal), true);
    await box.markSynced(input.id, { id: input.id });
    assert.equal(await next.hasUnresolvedForTerminal(terminal), false);
  } finally {
    box.close();
    next.close();
    unrelated.close();
  }
});

test("unreadable operation is preserved and blocks listing rather than disappearing", async () => {
  const { indexedDB, box } = setup();
  await box.enqueue(record());
  await rawOperation(indexedDB, "sale-one", (row) => ({
    ...row,
    payload: { ...row.payload, paid: 1 },
  }));
  await assert.rejects(
    box.list(),
    (error) => error.outboxStorage && /tidak dapat dibaca/.test(error.message),
  );
  await assert.rejects(box.enqueue(record()), /tidak dapat dibaca/);
  assert.equal(
    (await rawOperation(indexedDB, "sale-one")).payload.paid,
    1,
    "do not replace corrupt evidence with a fresh sale",
  );
  box.close();
});

test("persistence denial is reported without blocking durable writes", async () => {
  let requested = 0;
  const { box } = setup({
    storage: {
      persisted: async () => false,
      persist: async () => {
        requested++;
        return false;
      },
    },
  });
  assert.deepEqual(await box.ready(), { persistent: null });
  assert.equal(
    requested,
    0,
    "opening the checkout store cannot await a persistence prompt",
  );
  assert.equal(await box.requestPersistence(), false);
  assert.deepEqual(await box.ready(), { persistent: false });
  assert.equal((await box.enqueue(record())).status, "pending");
  box.close();
});

test("missing storage and invalid sale prevent success before any dispatch", async () => {
  const unavailable = createCheckoutOutbox({ scope, indexedDB: null });
  await assert.rejects(
    unavailable.enqueue(record()),
    (error) => error.outboxStorage && error.notSent,
  );
  const { box } = setup();
  await assert.rejects(box.enqueue({ ...record(), id: "mismatched" }), /belum lengkap/);
  await assert.rejects(box.enqueue({ ...record(), action: "master" }), /belum lengkap/);
  await assert.rejects(
    box.enqueue({ ...record(), action: "order_pay" }),
    /belum lengkap/,
  );
  const mismatchedCreate = record();
  mismatchedCreate.payload.orderId = "unrelated-order";
  mismatchedCreate.order.id = "unrelated-order";
  await assert.rejects(box.enqueue(mismatchedCreate), /belum lengkap/);
  await assert.rejects(box.enqueue(record(), { snapshot: null }), /pemulihan/);
  assert.deepEqual(await box.list(), []);
  box.close();
});

test("enqueue and sync use separate scope locks and unavailable Web Locks fail closed", async () => {
  const names = [];
  const { box } = setup({
    locks: {
      request: async (name, options, callback) => {
        names.push(name);
        assert.equal(options.mode, "exclusive");
        return callback();
      },
    },
  });
  assert.equal(await box.withLock("enqueue", () => "saved"), "saved");
  assert.equal(await box.withLock("sync", () => "sent"), "sent");
  assert.notEqual(names[0], names[1]);
  assert(names.every((name) => name.includes(scope)));
  const missing = createCheckoutOutbox({ scope, locks: null });
  await assert.rejects(
    missing.withLock("enqueue", () => {}),
    /penguncian transaksi/,
  );
  box.close();
});

test("device transition locks span accounts on one backend while ordinary locks stay private", async () => {
  const names = [];
  const { box, open } = setup({
    locks: {
      request: async (name, _options, callback) => {
        names.push(name);
        return callback();
      },
    },
  });
  const next = open({ scope: "https://backend.test:cashier-two" });
  const unrelated = open({ scope: "https://other-backend.test:cashier-one" });
  try {
    await box.withLock("device", () => {});
    await next.withLock("device", () => {});
    await unrelated.withLock("device", () => {});
    assert.equal(names[0], names[1]);
    assert.notEqual(names[0], names[2]);
    await box.withLock("snapshot", () => {});
    await next.withLock("snapshot", () => {});
    assert.notEqual(names[3], names[4]);
  } finally {
    box.close();
    next.close();
    unrelated.close();
  }
});

test("schema v1 upgrade preserves pending operations, snapshots and legacy device identity", async () => {
  const original = setup();
  const saved = await original.box.enqueue(record(), {
    snapshot: { userId: "cashier-one" },
  });
  const snapshot = await original.box.readSnapshot();
  const legacyId = await original.box.deviceId();
  original.box.close();
  const indexedDB = new IDBFactory();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open(CHECKOUT_DATABASE, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const operations = db.createObjectStore("operations", { keyPath: ["scope", "id"] });
      operations.createIndex("scope", "scope");
      operations.createIndex("order", ["scope", "order.id"], { unique: true });
      operations.put(saved);
      db.createObjectStore("snapshots", { keyPath: "scope" }).put(snapshot);
      const meta = db.createObjectStore("meta", { keyPath: "key" });
      meta.put({ key: "device", value: legacyId });
      meta.put({ key: "sequence:" + scope, value: saved.sequence });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  const upgraded = createCheckoutOutbox({ scope, indexedDB });
  try {
    await upgraded.ready();
    assert.deepEqual(await upgraded.list(), [saved]);
    assert.deepEqual(await upgraded.readSnapshot(), snapshot);
    assert.equal(await upgraded.deviceId(), legacyId);
    assert.notEqual((await upgraded.deviceCredentials()).id, legacyId);
    assert.equal((await upgraded.enqueue(record("next"))).sequence, saved.sequence + 1);
  } finally {
    upgraded.close();
  }
});

test("confirmed rejection frees only that order reservation and keeps its immutable evidence", async () => {
  const { box } = setup();
  try {
    const first = record("payment-one", { action: "order_pay" });
    first.payload.orderId = "old-unpaid-order";
    first.payload.checkoutOnline = true;
    first.order.id = first.payload.orderId;
    const saved = await box.enqueue(first);
    const ack = {
      checkoutRejected: true,
      operationId: first.id,
      action: first.action,
      dataEpoch: first.payload.dataEpoch,
      reason: "Metode pembayaran berubah",
    };
    await box.markRejected(first.id, ack);
    const next = structuredClone(first);
    next.id = next.payload.id = "payment-two";
    await box.enqueue(next);
    const rows = await box.list();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status, "rejected");
    assert.deepEqual(rows[0].payload, saved.payload);
    assert.deepEqual(rows[0].order, saved.order);
    const duplicate = structuredClone(next);
    duplicate.id = duplicate.payload.id = "payment-three";
    await assert.rejects(box.enqueue(duplicate), /sudah tersimpan/);
  } finally {
    box.close();
  }
});
