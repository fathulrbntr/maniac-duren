import assert from "node:assert/strict";
import test from "node:test";
import { commitMutation } from "../pos/data/mutations.mjs";
import {
  pendingRetry,
  prepareRetry,
  reconcileRetry,
  setRetryScope,
  settleRetry,
} from "../pos/sistem/retry.mjs";

const epoch = "current-dataset";
const create = (id = "opening-1") => ({
  id,
  storeId: "store-1",
  productId: "product-1",
  date: "2026-12-03",
  qty: 8,
  costUnit: "pcs",
  unitCost: 12500,
  note: "Persediaan saat mulai memakai POS",
  dataEpoch: epoch,
});
const cancel = (id = "void-1") => ({
  id,
  openingId: "opening-1",
  expectedRevision: 1,
  reason: "Jumlah awal salah",
  dataEpoch: epoch,
});
const snapshot = (voided = false) => ({
  me: { id: "employee-1", userId: "owner-1" },
  stores: [{ id: "store-1" }],
  products: [{ id: "product-1" }],
  lots: [],
  unitLots: [],
  orders: [],
  dataEpoch: epoch,
  openingStockVersion: 144,
  openingStocks: [
    {
      ...create(),
      lotId: "opening-1",
      status: voided ? "voided" : "posted",
      revision: voided ? 2 : 1,
      voidEventId: voided ? "void-1" : null,
    },
  ],
});

const many = () => {
  const { id, storeId, date, dataEpoch, ...first } = create();
  return {
    id,
    storeId,
    date,
    dataEpoch,
    lines: [first, { ...first, productId: "product-2" }],
  };
};
const manySnapshot = () => {
  const saved = snapshot();
  const [first] = saved.openingStocks;
  return {
    ...saved,
    openingStockBatchVersion: 147,
    openingStocks: [
      { ...first, batchIds: [first.id, "opening-2"] },
      { ...first, id: "opening-2", productId: "product-2" },
    ],
  };
};

test("opening stock uses one mutation route and requires its saved record to acknowledge", async () => {
  for (const [action, payload, saved] of [
    ["opening_stock_create", create(), snapshot()],
    ["opening_stock_void", cancel(), snapshot(true)],
    ["opening_stock_create_many", many(), manySnapshot()],
  ]) {
    const calls = [];
    const result = await commitMutation(
      snapshot(),
      action,
      payload,
      async (url, body) => {
        calls.push({ url, body });
        return saved;
      },
    );
    assert.equal(result, saved);
    assert.deepEqual(calls, [
      { url: "/rest/v1/rpc/pos_opening_stock_mutate", body: { action, payload } },
    ]);
    const alternatives = [
      { ...saved, openingStocks: [] },
      { ...saved, openingStocks: undefined },
      { ...saved, openingStockVersion: 143 },
      { ...saved, dataEpoch: "old-dataset" },
      {
        ...saved,
        openingStocks: saved.openingStocks.map((row) => ({ ...row, id: "other-record" })),
      },
    ];
    if (action === "opening_stock_void") {
      alternatives.push(snapshot(), {
        ...saved,
        openingStocks: saved.openingStocks.map((row) => ({
          ...row,
          voidEventId: "another-void",
        })),
      });
    } else {
      alternatives.push({
        ...saved,
        openingStocks: saved.openingStocks.map((row) => ({
          ...row,
          storeId: "other-store",
        })),
      });
    }
    for (const response of alternatives) {
      await assert.rejects(
        commitMutation(snapshot(), action, payload, async () => response),
        (error) => {
          assert.match(error.message, /Respons penyimpanan belum lengkap/);
          assert.notEqual(error.definitive, true);
          return true;
        },
      );
    }
  }
});

function storage() {
  const rows = new Map();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => rows.set(key, String(value)),
    removeItem: (key) => rows.delete(key),
  };
}

test("uncertain opening stock and void survive reload and reconcile only the matching operation", () => {
  for (const [action, payload, saved] of [
    ["opening_stock_create", create(), snapshot()],
    ["opening_stock_void", cancel(), snapshot(true)],
    ["opening_stock_create_many", many(), manySnapshot()],
  ]) {
    globalThis.localStorage = storage();
    globalThis.sessionStorage = storage();
    const scope = "opening-owner:" + action;
    setRetryScope(scope);
    const original = structuredClone(payload);
    assert.deepEqual(prepareRetry(action, payload, { dataEpoch: epoch }), original);
    payload.note = "Changed after dispatch";
    assert.deepEqual(pendingRetry().payload, original);
    settleRetry(action, true, original.id, scope);
    setRetryScope(scope);
    assert.equal(pendingRetry().uncertain, true);
    assert.deepEqual(
      prepareRetry(action, { ...original, id: "replacement-id" }),
      original,
    );
    assert.throws(
      () => prepareRetry(action, { ...original, unitCost: 99999 }),
      /belum pasti/,
    );
    assert.throws(
      () => prepareRetry(action, original, { dataEpoch: "next-dataset" }),
      /direset/,
    );
    assert.equal(
      reconcileRetry({ ...saved, openingStocks: [], events: [{ id: original.id }] }),
      false,
      "An unrelated generic event cannot confirm a missing opening-stock record",
    );
    assert.equal(reconcileRetry({ ...saved, dataEpoch: "next-dataset" }), false);
    if (action === "opening_stock_void") assert.equal(reconcileRetry(snapshot()), false);
    assert.equal(reconcileRetry(saved), true);
    assert.equal(pendingRetry(), null);
  }
});
