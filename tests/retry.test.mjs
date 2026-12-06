// A durable journal must be readable after writing, just like browser storage.
const retryStorageData = new Map();
globalThis.localStorage = {
  getItem: (key) => retryStorageData.get(key) ?? null,
  setItem: (key, value) => retryStorageData.set(key, String(value)),
  removeItem: (key) => retryStorageData.delete(key),
};
import assert from "node:assert/strict";
import {
  prepareRetry,
  settleRetry,
  reconcileRetry,
  pendingRetry,
  setRetryScope,
} from "../pos/sistem/retry.mjs";
import { demoState, applyAction } from "../pos/sistem/core.mjs";
const memory = new Map();
globalThis.sessionStorage = {
  getItem: (k) => memory.get(k) || null,
  setItem: (k, v) => memory.set(k, v),
  removeItem: (k) => memory.delete(k),
};
setRetryScope("staff-A");
const payload = {
  id: "one",
  storeId: "depok",
  paid: 100000,
  lines: [{ lotId: "l1", kg: 2, pieces: 1 }],
};
assert.equal(prepareRetry("sale", payload).id, "one");
payload.lines[0].kg = 3;
assert.equal(pendingRetry().payload.lines[0].kg, 2);
payload.lines[0].kg = 2;
settleRetry("sale", true);
assert.equal(prepareRetry("sale", { ...payload, id: "two" }).id, "one");
assert.throws(() => prepareRetry("sale", { ...payload, paid: 200000 }), /belum pasti/);
setRetryScope("staff-B");
assert.equal(pendingRetry(), null);
setRetryScope("staff-A");
assert.equal(pendingRetry().id, "one");
assert.equal(reconcileRetry({ sales: [] }), false);
assert.equal(reconcileRetry({ sales: [{ id: "one" }] }), true);
assert.equal(pendingRetry(), null);
for (const [action, table] of [
  ["order_create", "orders"],
  ["discount_save", "events"],
  ["cashier_approval_request", "cashierApprovals"],
  ["cashier_approval_decide", "events"],
  ["order_complete", "events"],
  ["receipt", "lots"],
  ["movement", "movements"],
  ["unit_receipt", "unitLots"],
  ["produce", "productions"],
  ["waste_process", "wasteRuns"],
  ...["reject_mark", "reject_process", "reject_coral", "reject_loss"].map((a) => [
    a,
    "rejectRecords",
  ]),
]) {
  prepareRetry(action, { id: "first", qty: 1 });
  settleRetry(action, true);
  assert.equal(prepareRetry(action, { id: "second", qty: 1 }).id, "first");
  assert.equal(reconcileRetry({ [table]: [{ id: "first" }] }), true);
  prepareRetry(action, { id: "failed", qty: 2 });
  settleRetry(action, false, "failed", "staff-A");
  assert.equal(pendingRetry(), null);
}
prepareRetry("order_void", { id: "void-retry", orderId: "order" });
settleRetry("order_void", true);
assert(
  reconcileRetry({
    events: [],
    orders: [{ id: "order", void_meta: { eventId: "void-retry" } }],
  }),
);
prepareRetry("reject_void", { id: "reject-undo", recordId: "mark" });
settleRetry("reject_void", true);
assert(
  reconcileRetry({
    events: [],
    rejectRecords: [{ id: "mark", voided: true, voidEventId: "reject-undo" }],
  }),
);
const state = demoState(),
  source = state.lots.find((l) => l.kg > 2 && l.pieces > 1),
  to = state.stores.find((s) => s.id !== source.storeId);
const date = "2027-01-01";
const moved = applyAction(state, "movement", {
  id: "transfer-regression",
  lotId: source.id,
  date,
  kind: "Transfer",
  toStoreId: to.id,
  kg: 2,
  pieces: 1,
  note: "Test",
});
assert.equal(moved.lots.find((x) => x.id === "transfer-regression").date, date);
assert.equal(state.lots.find((x) => x.id === source.id).kg, source.kg);
console.log(
  "PASS: uncertain retry, stable IDs, session/account isolation, reconciliation, definitive failure, transfer availability date.",
);

setRetryScope("store-profile");
prepareRetry("store_save", {
  id: "edit-store",
  storeId: "depok",
  name: "Outlet Depok",
  address: "Depok",
  phone: "0812",
});
assert(
  reconcileRetry({ stores: [{ id: "depok", profileVersion: "edit-store" }], events: [] }),
  "Reconcile profile save even without trace permission",
);
assert.equal(pendingRetry(), null);

// Recovery on another device can satisfy a fruit dispatch without the tablet's request ID.
for (const action of ["branch_note_pack", "branch_note_draft"]) {
  setRetryScope("manifest-" + action);
  const saved = {
    id: "retry-nt",
    noteId: "nt",
    revision: 0,
    dataEpoch: "epoch",
    barcodes: ["001", "002"],
    quantities: [],
  };
  prepareRetry(action, saved);
  settleRetry(action, true, saved.id);
  const note = {
    id: "nt",
    status: "ready",
    revision: 1,
    items: [{ barcode: "002" }, { barcode: "001" }],
    lines: [{ kind: "fruit" }],
  };
  const read = (changes = {}, dataEpoch = "epoch") =>
    reconcileRetry({ dataEpoch, branchNotes: [{ ...note, ...changes }] });
  assert.equal(read({}, "previous"), false);
  for (const changes of [
    { id: "wrong" },
    { revision: 0 },
    { status: "packing" },
    { status: "cancelled" },
    { items: [{ barcode: "001" }, { barcode: "003" }] },
    { items: [{ barcode: "001" }, { barcode: "001" }] },
    { lines: [{ kind: "unit" }] },
  ])
    assert.equal(read(changes), false);
  assert.deepEqual(pendingRetry().payload, saved);
  assert.equal(read(), true);
  assert.equal(pendingRetry(), null);
  prepareRetry(action, {
    ...saved,
    id: "mixed",
    quantities: [{ productId: "q", qty: 2 }],
  });
  assert.equal(read(), false);
  assert.equal(pendingRetry().id, "mixed");
}
