// A durable journal must be readable after writing, just like browser storage.
const retryStorageData = new Map();
globalThis.localStorage = {
  getItem: (key) => retryStorageData.get(key) ?? null,
  setItem: (key, value) => retryStorageData.set(key, String(value)),
  removeItem: (key) => retryStorageData.delete(key),
};
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import {
  shipmentTotals,
  validateShipment,
} from "../pos/barang-keluar/receipt-shipment.mjs";
import { createStockDemo, applyStockDemoAction } from "../pos/demo/stock-demo.mjs";
import { emptyState, today } from "../pos/sistem/core.mjs";
import {
  prepareRetry,
  reconcileRetry,
  pendingRetry,
  setRetryScope,
} from "../pos/sistem/retry.mjs";
const state = {
  ...emptyState(),
  stores: [{ id: "store", name: "Depok" }],
  suppliers: [{ id: "supplier", name: "Supplier" }],
  products: [
    {
      id: "a",
      name: "Bawor",
      itemType: "direct",
      category: "Buah",
      stockUnit: "kg_butir",
    },
    {
      id: "b",
      name: "Monthong",
      itemType: "direct",
      category: "Buah",
      stockUnit: "kg_butir",
    },
  ],
  access: { stock: true },
};
const line = (productId, kg, purchaseCost) => ({
  id: id(),
  productId,
  purchaseCost,
  weighings: [{ id: id(), kg, pieces: 5, createdAt: new Date().toISOString() }],
});
const p = {
  id: id(),
  date: today(),
  storeId: "store",
  supplierId: "supplier",
  invoiceNo: "NOTA-001",
  shippingCost: 300000,
  unloadingComplete: true,
  lines: [line("a", 20, 1000000), line("b", 10, 600000)],
};
const totals = validateShipment(p, state);
assert.equal(totals.total, 1900000);
assert.deepEqual(
  totals.items.map((t) => t.shipping),
  [200000, 100000],
);
assert.equal(
  shipmentTotals([line("a", 1, 100), line("b", 2, 100)], 100).items.reduce(
    (n, t) => n + t.shipping,
    0,
  ),
  100,
);
for (const patch of [
  { invoiceNo: "  " },
  { lines: [p.lines[0], { ...p.lines[1], productId: "a" }] },
  { lines: [{ ...p.lines[0], purchaseCost: "" }] },
  { lines: [{ ...p.lines[0], weighings: [] }] },
  { shippingCost: -1 },
  { date: "2026-02-31" },
])
  assert.throws(() => validateShipment({ ...p, ...patch }, state));
let demo = createStockDemo(state),
  result = applyStockDemoAction(demo, "receipt_batch", p);
assert.equal(demo.lots.length, 2, "source is not mutated");
assert.equal(result.lots.length, 4);
const received = result.lots.filter((l) => l.shipmentId === p.id);
assert.equal(received.length, 2);
assert(received.every((l) => l.invoiceNo === p.invoiceNo));
assert.equal(
  applyStockDemoAction(result, "receipt_batch", p),
  result,
  "retry does not add stock",
);
assert.throws(() =>
  applyStockDemoAction(result, "receipt_batch", { ...p, invoiceNo: "DIFFERENT" }),
);
assert.throws(() =>
  applyStockDemoAction(demo, "receipt_batch", {
    ...p,
    lines: [p.lines[0], { ...p.lines[1], productId: "missing" }],
  }),
);
assert.equal(demo.lots.length, 2);
setRetryScope("receipt-082");
prepareRetry("receipt_batch", p);
assert.equal(
  reconcileRetry({ lots: [received[0]] }),
  false,
  "partial history cannot settle a shipment",
);
assert(pendingRetry());
assert.equal(reconcileRetry({ lots: received }), true);
assert.equal(pendingRetry(), null);
console.log(
  "PASS receipt totals, validation, demo isolation, duplicate prevention, and network reconciliation",
);
