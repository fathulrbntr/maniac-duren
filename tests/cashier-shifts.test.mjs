// A durable journal must be readable after writing, just like browser storage.
const retryStorageData = new Map();
globalThis.localStorage = {
  getItem: (key) => retryStorageData.get(key) ?? null,
  setItem: (key, value) => retryStorageData.set(key, String(value)),
  removeItem: (key) => retryStorageData.delete(key),
};
import assert from "node:assert/strict";
import { id, today } from "../pos/sistem/core.mjs";
import {
  createStockDemo,
  applyStockDemoAction as apply,
} from "../pos/demo/stock-demo.mjs";
import {
  activeShift,
  readShiftsDemo as read,
  shiftSummary,
  cashierName,
} from "../pos/cashier/cashier-shifts.mjs";
import { fixture } from "./stock-demo-fixture.mjs";
import {
  setRetryScope,
  prepareRetry,
  settleRetry,
  reconcileRetry,
  pendingRetry,
} from "../pos/sistem/retry.mjs";
const f = fixture(),
  before = structuredClone(f.state),
  owner = f.state.me;
let s = createStockDemo(f.state);
assert.equal(activeShift(s), undefined);
const cart = {
  id: id(),
  storeId: f.store,
  date: today(),
  payment: "Tunai",
  paid: 200000,
  lines: [{ productId: f.water.id, qty: 1, price: 150000 }],
};
assert.throws(() => apply(s, "order_create", cart), /Buka kasir/);
assert.equal(s.orders.length, 0);
const open = { id: id(), storeId: f.store, openingCash: 100000, note: "Pagi" };
s = apply(s, "cashier_shift_open", open);
assert.equal(apply(s, "cashier_shift_open", open), s);
assert.throws(
  () => apply(s, "cashier_shift_open", { ...open, id: id() }),
  /Masih ada shift/,
);
s = apply(s, "order_create", cart);
assert.equal(s.orders[0].cashierName, owner.name);
assert.equal(read(s).entries.length, 1);
assert.equal(read(s).active[0].summary.expectedCash, 250000);
assert.equal(apply(s, "order_create", cart), s);
const close = {
  id: id(),
  shiftId: open.id,
  expectedRevision: activeShift(s).revision,
  closingCash: 250000,
  note: "",
};
s = apply(s, "order_create", { ...cart, id: id(), payment: "QRIS", paid: 150000 });
assert.throws(() => apply(s, "cashier_shift_close", close), /Transaksi berubah/);
close.expectedRevision = activeShift(s).revision;
s = apply(s, "cashier_shift_close", close);
assert.equal(activeShift(s), undefined);
assert.equal(read(s).history[0].summary.difference, 0);
assert.equal(apply(s, "cashier_shift_close", close), s);
assert.throws(() => apply(s, "order_create", { ...cart, id: id() }), /Buka kasir/);
s.me = { id: id(), name: "Kasir lain", role: "cashier" };
s.access = { sell: true };
assert.equal(read(s).history.length, 0);
assert.throws(() => read(s, { shiftId: open.id }), /diakses/);
s = apply(s, "cashier_shift_open", { id: id(), storeId: f.store, openingCash: 500000 });
assert.equal(read(s).active.length, 1);
s.me = owner;
s.access = f.state.access;
assert.equal(read(s).active.length, 1);
s = apply(s, "cashier_shift_open", { id: id(), storeId: f.store, openingCash: 500000 });
const req = {
  id: id(),
  storeId: f.store,
  date: today(),
  kind: "void",
  orderId: cart.id,
  reason: "Produk kembali",
  returnStock: true,
};
s = apply(s, "cashier_approval_request", req);
s = apply(s, "cashier_approval_decide", {
  decision: "approved",
  id: id(),
  storeId: f.store,
  date: today(),
  orderId: cart.id,
  approvalId: req.id,
  refundConfirmed: true,
});
assert.equal(read(s).entries.filter((x) => x.kind === "refund").length, 1);
assert.equal(activeShift(s).summary.expectedCash, 350000);
assert.equal(read(s, { shiftId: open.id }).shift.summary.expectedCash, 250000);
assert.equal(s.orders[0].cashierName, owner.name);
assert.equal(cashierName({}), "Tidak tercatat");
assert.deepEqual(f.state, before);
assert.equal(createStockDemo(s).cashierShifts.length, 0);
assert.equal(
  shiftSummary(
    {
      cashierShiftEntries: [
        { shiftId: "x", kind: "sale", payment: "Tunai", amount: 0.1 },
        { shiftId: "x", kind: "sale", payment: "Tunai", amount: 0.2 },
      ],
    },
    { id: "x", openingCash: 0 },
  ).expectedCash,
  0.3,
);
setRetryScope("shift-test");
prepareRetry("cashier_shift_open", open);
settleRetry("cashier_shift_open", true);
assert(pendingRetry());
assert.equal(prepareRetry("cashier_shift_open", { ...open, id: id() }).id, open.id);
assert(reconcileRetry(s));
assert(!pendingRetry());
prepareRetry("cashier_shift_close", close);
assert(reconcileRetry(s));
console.log(
  "PASS shift demo: closed/open gate, immutable cashier, cash/change, QRIS, refunds, snapshots, access, reset, decimal totals, retry reconciliation",
);
