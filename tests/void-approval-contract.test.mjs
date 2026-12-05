import test from "node:test";
import assert from "node:assert/strict";
import { voidDecisionAcknowledged } from "../pos/cashier/cashier.mjs";
import { commitMutation } from "../pos/data/mutations.mjs";
import {
  prepareRetry,
  pendingRetry,
  setRetryScope,
  settleRetry,
  reconcileRetry,
} from "../pos/sistem/retry.mjs";
import { homePage } from "../pos/ui/home-ui.mjs";
import { historyRows } from "../pos/transaksi/history-ui.mjs";
import { resetDashboard } from "../pos/laporan/dashboard-ui.mjs";
import { emptyState } from "../pos/sistem/core.mjs";
import { Node } from "./variant-dom.mjs";

const payload = () => ({
  id: "owner-decision",
  approvalId: "request",
  decision: "approved",
  note: "Permintaan sesuai",
  refundConfirmed: true,
  dataEpoch: "epoch",
});
function state(completed = true) {
  return {
    ...emptyState(),
    me: { id: "owner", userId: "owner-account", role: "owner" },
    voidApprovalVersion: 150,
    dataEpoch: "epoch",
    stores: [{ id: "branch", name: "Cabang" }],
    events: [],
    cashierApprovals: [
      {
        id: "request",
        kind: "void",
        store_id: "branch",
        requested_by: "cashier",
        status: completed ? "used" : "pending",
        decided_by: completed ? "owner" : null,
        used_by: completed ? "void-event" : null,
        details: {
          orderId: "order",
          ...(completed ? { decisionEventId: "owner-decision" } : {}),
        },
      },
    ],
    orders: [
      {
        id: "order",
        status: completed ? "cancelled" : "completed",
        payment_status: completed ? "refunded" : "paid",
        void_meta: completed
          ? {
              eventId: "void-event",
              approvalId: "request",
              decisionEventId: "owner-decision",
              by: "owner",
            }
          : null,
      },
    ],
  };
}

test("void approval requires the matching owner decision, consumed request and finalized order", async () => {
  const before = state(false);
  const done = state();
  const p = payload();
  assert(voidDecisionAcknowledged(done, p));
  assert.equal(
    await commitMutation(before, "cashier_approval_decide", p, async () => done),
    done,
  );
  const changes = [
    (s) => (s.cashierApprovals = []),
    (s) => (s.cashierApprovals[0].status = "approved"),
    (s) => (s.cashierApprovals[0].decided_by = "other-owner"),
    (s) => (s.cashierApprovals[0].details.decisionEventId = "other-decision"),
    (s) => (s.cashierApprovals[0].used_by = "other-void"),
    (s) => (s.orders = []),
    (s) => (s.orders[0].status = "completed"),
    (s) => (s.orders[0].payment_status = "paid"),
    (s) => (s.orders[0].void_meta = null),
    (s) => (s.orders[0].void_meta.approvalId = "other-request"),
    (s) => (s.orders[0].void_meta.decisionEventId = "other-decision"),
    (s) => (s.orders[0].void_meta.by = "cashier"),
  ];
  for (const change of changes) {
    const incomplete = structuredClone(done);
    change(incomplete);
    assert.equal(voidDecisionAcknowledged(incomplete, p), false);
    await assert.rejects(
      commitMutation(before, "cashier_approval_decide", p, async () => incomplete),
      /Status transaksi belum pasti/,
    );
  }
  assert.equal(
    voidDecisionAcknowledged({ ...done, me: { ...done.me, role: "cashier" } }, p),
    false,
  );
});

test("rejection acknowledgement is tied to its exact decision without requiring a void", async () => {
  const p = { ...payload(), decision: "rejected", refundConfirmed: false };
  const rejected = state(false);
  Object.assign(rejected.cashierApprovals[0], {
    status: "rejected",
    decided_by: "owner",
    details: { orderId: "order", decisionEventId: p.id },
  });
  assert(voidDecisionAcknowledged(rejected, p));
  assert.equal(
    await commitMutation(
      state(false),
      "cashier_approval_decide",
      p,
      async () => rejected,
    ),
    rejected,
  );
  assert.equal(rejected.orders[0].payment_status, "paid");
  assert.equal(voidDecisionAcknowledged(rejected, payload()), false);
});

test("a lost owner reply remains pending until complete atomic state is read after reload", () => {
  const originalStorage = globalThis.localStorage;
  const originalSession = globalThis.sessionStorage;
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  try {
    globalThis.localStorage = storage;
    globalThis.sessionStorage = storage;
    const scope = "void-approval-contract:owner";
    setRetryScope(scope);
    const p = payload();
    prepareRetry("cashier_approval_decide", p);
    settleRetry("cashier_approval_decide", true, p.id, scope);
    setRetryScope(scope);
    assert.equal(pendingRetry().id, p.id);
    const partial = state(false);
    partial.events = [{ id: p.id, action: "cashier_approval_decide" }];
    partial.cashierApprovals[0].status = "approved";
    assert.equal(reconcileRetry(partial), false, "An approval flag is not a void");
    assert.equal(pendingRetry().id, p.id);
    const wrongEpoch = { ...state(), dataEpoch: "new-generation" };
    assert.equal(reconcileRetry(wrongEpoch), false);
    assert(
      reconcileRetry(state()),
      "Matching metadata works even without the event list",
    );
    assert.equal(pendingRetry(), null);
  } finally {
    globalThis.localStorage = originalStorage;
    globalThis.sessionStorage = originalSession;
    setRetryScope("");
  }
});

test("owner home lists actionable void requests in the selected branch only", () => {
  resetDashboard();
  const s = state(false);
  s.stores.push({ id: "branch-two", name: "Cabang kedua" });
  const future = new Date(Date.now() + 600000).toISOString();
  const row = s.cashierApprovals[0];
  row.expires_at = future;
  s.cashierApprovals.push(
    { ...row, id: "legacy", status: "approved" },
    { ...row, id: "second-branch", store_id: "branch-two" },
    { ...row, id: "used", status: "used" },
    { ...row, id: "rejected", status: "rejected" },
    { ...row, id: "expired", expires_at: "2000-01-01T00:00:00Z" },
    { ...row, id: "discount", kind: "discount" },
  );
  const access = { workspace: "backoffice", backoffice: true, cashierOwner: true };
  s.access = access;
  const root = new Node();
  const render = (store) => {
    root.innerHTML = homePage(s, store, access, {}, s.stores, false);
    return root.querySelector('.home-work-card[data-view="discounts"]');
  };
  assert.match(render("branch").textContent, /2Permintaan void/);
  assert.match(render("branch-two").textContent, /1Permintaan void/);
  assert.match(render(null).textContent, /3Permintaan void/);
  s.me.role = "cashier";
  assert.equal(render("branch"), null, "The approval queue belongs to the owner");
});

test("void history records its decision date, cashier requester and owner finisher", () => {
  const s = state();
  s.access = { reports: true, backoffice: true };
  Object.assign(s.orders[0], {
    store_id: "branch",
    business_date: "2026-12-03",
    total: 10000,
    lines: [],
  });
  Object.assign(s.orders[0].void_meta, {
    date: "2026-12-04",
    reason: "Pelanggan membatalkan",
    requestedName: "Kasir Cabang",
    approvedName: "Owner",
    byName: "Owner",
    returnStock: true,
  });
  const row = historyRows(s, "branch", "backoffice").find(
    (entry) => entry.title === "Pembatalan transaksi",
  );
  assert.equal(row.date, "2026-12-04");
  assert.equal(row.sub, "Pelanggan membatalkan");
  assert.deepEqual(row.details, [
    ["Diajukan oleh", "Kasir Cabang"],
    ["Disetujui oleh", "Owner"],
    ["Diselesaikan oleh", "Owner"],
    ["Pengembalian stok", "Barang layak jual dikembalikan"],
  ]);
});
