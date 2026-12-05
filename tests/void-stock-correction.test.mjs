import test from "node:test";
import assert from "node:assert/strict";
import {
  voidStockCorrectionAcknowledged,
  voidDecisionAcknowledged,
} from "../pos/cashier/cashier.mjs";
import { commitMutation } from "../pos/data/mutations.mjs";
import {
  prepareRetry,
  pendingRetry,
  setRetryScope,
  settleRetry,
  reconcileRetry,
} from "../pos/sistem/retry.mjs";
import { historyRows } from "../pos/transaksi/history-ui.mjs";
import { emptyState } from "../pos/sistem/core.mjs";

const payload = {
  id: "correction",
  orderId: "order",
  storeId: "branch",
  voidEventId: "void",
  expectedRevision: 2,
  returnStock: true,
  reason: "Salah pilihan waste",
  physicalConfirmed: true,
  dataEpoch: "epoch",
};
function snapshot() {
  const correction = {
    eventId: payload.id,
    orderId: payload.orderId,
    voidEventId: payload.voidEventId,
    revision: 3,
    returnStock: true,
    previousReturnStock: false,
    by: "owner",
    byName: "Owner",
    date: "2026-12-05",
    reason: payload.reason,
  };
  return {
    ...emptyState(),
    me: { id: "owner", userId: "owner-account", role: "owner" },
    access: { reports: true, backoffice: true },
    dataEpoch: "epoch",
    voidStockVersion: 152,
    stores: [{ id: "branch", name: "Cabang" }],
    orders: [
      {
        id: "order",
        store_id: "branch",
        status: "cancelled",
        payment_status: "refunded",
        void_meta: {
          eventId: "void",
          date: "2026-12-04",
          returnStock: true,
          stockCorrections: [correction],
        },
      },
    ],
    voidStockCorrection: correction,
  };
}
test("stock correction response and recovery bind exact operation, actor, revision and original void", async () => {
  assert.equal(voidStockCorrectionAcknowledged(snapshot(), payload), true);
  for (const change of [
    (s) => {
      s.me.role = "cashier";
    },
    (s) => {
      s.me.id = "different-owner";
    },
    (s) => {
      s.voidStockCorrection.eventId = "other-operation";
    },
    (s) => {
      s.voidStockCorrection.voidEventId = "other-void";
    },
    (s) => {
      s.voidStockCorrection.revision = 2;
    },
    (s) => {
      s.voidStockCorrection.returnStock = false;
    },
  ]) {
    const s = snapshot();
    change(s);
    assert.equal(voidStockCorrectionAcknowledged(s, payload), false);
  }
  const before = snapshot();
  before.voidStockCorrection = null;
  before.orders[0].void_meta.stockCorrections = [];
  const calls = [];
  await commitMutation(before, "order_void_stock_correct", payload, async (url, body) => {
    calls.push({ url, body });
    return snapshot();
  });
  assert.equal(calls[0].url, "/rest/v1/rpc/pos_void_stock_mutate");
  assert.deepEqual(calls[0].body, { action: "order_void_stock_correct", payload });
  await assert.rejects(
    commitMutation(before, "order_void_stock_correct", payload, async () => before),
    /belum lengkap/,
  );

  const original = globalThis.localStorage;
  const data = new Map();
  globalThis.localStorage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
  try {
    setRetryScope("void-stock-correction-test");
    prepareRetry("order_void_stock_correct", payload);
    settleRetry("order_void_stock_correct", true);
    assert.equal(reconcileRetry(before), false);
    assert(pendingRetry());
    const read = snapshot();
    delete read.voidStockCorrection;
    assert.equal(
      reconcileRetry(read),
      true,
      "ordinary refresh can acknowledge persisted correction history",
    );
    assert.equal(pendingRetry(), null);
  } finally {
    globalThis.localStorage = original;
  }
});
test("owner approval cannot acknowledge a server that ignored the changed goods condition", () => {
  const s = snapshot();
  s.cashierApprovals = [
    {
      id: "approval",
      kind: "void",
      status: "used",
      decided_by: "owner",
      used_by: "void",
      details: { orderId: "order", decisionEventId: "decision", returnStock: false },
    },
  ];
  Object.assign(s.orders[0].void_meta, {
    approvalId: "approval",
    decisionEventId: "decision",
    by: "owner",
    returnStock: false,
  });
  assert.equal(
    voidDecisionAcknowledged(s, {
      id: "decision",
      approvalId: "approval",
      decision: "approved",
      returnStock: true,
    }),
    false,
  );
});
test("history keeps the correction reason and before/after goods condition separate from the original void", () => {
  const rows = historyRows(snapshot(), "branch", "backoffice");
  const row = rows.find((r) => r.title === "Koreksi stok void");
  assert.equal(row.date, "2026-12-05");
  assert.equal(row.sub, "Salah pilihan waste");
  assert(row.details.some(([name, value]) => name === "Sebelum" && value === "Waste"));
  assert(
    row.details.some(
      ([name, value]) => name === "Sesudah" && value === "Kembali ke stok",
    ),
  );
  assert.equal(rows.find((r) => r.title === "Pembatalan transaksi").date, "2026-12-04");
});
