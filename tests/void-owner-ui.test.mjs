import assert from "node:assert/strict";
import test from "node:test";
import { id, today } from "../pos/sistem/core.mjs";
import {
  voidDialog,
  voidActionLabel,
  voidStockCorrectionDialog,
  discountsPage,
  bindDiscounts,
} from "../pos/cashier/cashier-ui.mjs";
import {
  createStockDemo,
  applyStockDemoAction as apply,
} from "../pos/demo/stock-demo.mjs";
import { fixture, qty } from "./stock-demo-fixture.mjs";
import { Node, makeModal } from "./variant-dom.mjs";

const field = (d, name) => d.querySelector(`[name="${name}"]`);
const submit = (d) => d.querySelector("form").fire("submit");
const future = () => new Date(Date.now() + 20 * 60000).toISOString();
function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function ui(t, { role = "cashier", status, mutate = async () => true } = {}) {
  const dialogs = makeModal(),
    root = new Node(),
    posted = [],
    toasts = [];
  const originalDocument = globalThis.document;
  const descriptor = Object.getOwnPropertyDescriptor(Node.prototype, "elements");
  Object.defineProperty(Node.prototype, "elements", {
    configurable: true,
    get() {
      return { namedItem: (name) => this.querySelector(`[name="${name}"]`) };
    },
  });
  globalThis.document = {
    querySelector: (q) => root.querySelector(q),
    querySelectorAll: (q) => root.querySelectorAll(q),
  };
  t.after(() => {
    globalThis.document = originalDocument;
    Object.defineProperty(Node.prototype, "elements", descriptor);
  });
  let state = {
      me: { id: role === "owner" ? "owner" : "cashier", userId: role, role, name: role },
      cashierVersion: 54,
      voidApprovalVersion: 150,
      stores: [{ id: "store", name: "Cabang" }],
      orders: [
        {
          id: "order",
          store_id: "store",
          total: 10000,
          payment: "Tunai",
          payment_status: "paid",
          status: "paid",
        },
      ],
      cashierApprovals: status
        ? [
            {
              id: "request",
              kind: "void",
              requested_by: "cashier",
              requested_name: "Kasir",
              store_id: "store",
              created_at: new Date().toISOString(),
              expires_at: future(),
              status,
              details: {
                orderId: "order",
                total: 10000,
                reason: "Salah input",
                returnStock: true,
                paymentStatus: "paid",
                payment: "Tunai",
              },
            },
          ]
        : [],
      discounts: [],
    },
    renders = 0;
  const ctx = {
    getState: () => state,
    modal: dialogs.modal,
    toast: (message) => toasts.push(message),
    render: () => {
      renders++;
    },
    mutate: (action, payload) => {
      posted.push({ action, payload: structuredClone(payload) });
      return mutate(action, payload);
    },
  };
  return {
    ctx,
    posted,
    dialogs,
    toasts,
    root,
    get state() {
      return state;
    },
    set state(next) {
      state = next;
    },
    get renders() {
      return renders;
    },
    review() {
      root.innerHTML = discountsPage(state);
      bindDiscounts(ctx);
      root.querySelector('[data-review-approval="request"]').onclick();
      return dialogs.latest;
    },
  };
}

test("void request requires an explicit goods choice instead of silently defaulting to waste", async (t) => {
  const f = ui(t);
  const d = voidDialog(f.ctx, "store", "order");
  field(d, "reason").value = "Salah input produk";
  assert.equal(field(d, "returnStock").value, "");
  await submit(d);
  assert.equal(f.posted.length, 0);
  assert.match(d.querySelector("#form-error").textContent, /Pilih kondisi barang/);
  field(d, "returnStock").value = "false";
  await submit(d);
  assert.equal(f.posted[0].payload.returnStock, false);
});

test("owner changes requested goods condition before final approval on the supporting server", async (t) => {
  const f = ui(t, { role: "owner", status: "pending" });
  f.state.voidStockVersion = 152;
  const d = f.review();
  assert.equal(field(d, "returnStock").value, "true");
  field(d, "returnStock").value = "false";
  field(d, "refundConfirmed").checked = true;
  await submit(d);
  assert.equal(f.posted[0].payload.returnStock, false);
  assert.equal(f.posted[0].payload.refundConfirmed, true);
});

test("stock correction requires owner, physical confirmation and exact retry after an uncertain response", async (t) => {
  let calls = 0;
  const f = ui(t, {
    role: "owner",
    mutate: async () => {
      if (!calls++) throw Error("Respons terputus");
      return true;
    },
  });
  f.state.voidStockVersion = 152;
  Object.assign(f.state.orders[0], {
    status: "cancelled",
    payment_status: "refunded",
    void_meta: { eventId: "void-event", returnStock: false, stockCorrectionRevision: 2 },
  });
  const d = voidStockCorrectionDialog(f.ctx, "order");
  field(d, "returnStock").value = "true";
  field(d, "reason").value = "Masih utuh dan layak jual";
  await submit(d);
  assert.equal(f.posted.length, 0);
  field(d, "physicalConfirmed").checked = true;
  await submit(d);
  assert.equal(f.posted.length, 1);
  assert.equal(f.posted[0].action, "order_void_stock_correct");
  assert.equal(f.posted[0].payload.expectedRevision, 2);
  assert.equal(field(d, "returnStock").disabled, true);
  field(d, "returnStock").value = "false";
  field(d, "reason").value = "Percobaan mengubah isi";
  await submit(d);
  assert.deepEqual(f.posted[1], f.posted[0]);
  assert.match(f.dialogs.latest.textContent, /Koreksi stok tersimpan/);
  f.state.me.role = "cashier";
  voidStockCorrectionDialog(f.ctx, "order");
  assert.match(f.toasts.at(-1), /hanya untuk owner/);
});

for (const boundary of ["account", "dialog"])
  test(`stock correction does not affect a new ${boundary} after its save completes`, async (t) => {
    const gate = deferred();
    const f = ui(t, { role: "owner", mutate: () => gate.promise });
    f.state.voidStockVersion = 152;
    Object.assign(f.state.orders[0], {
      status: "cancelled",
      payment_status: "refunded",
      void_meta: { eventId: "void-event", returnStock: false },
    });
    const d = voidStockCorrectionDialog(f.ctx, "order");
    field(d, "returnStock").value = "true";
    field(d, "reason").value = "Barang masih utuh";
    field(d, "physicalConfirmed").checked = true;
    const pending = submit(d);
    await submit(d);
    assert.equal(f.posted.length, 1);
    if (boundary === "account")
      f.state = { ...f.state, me: { id: "new", userId: "new", role: "owner" } };
    else d.close();
    gate.resolve(true);
    await pending;
    assert.equal(f.renders, 0);
    assert.equal(f.dialogs.latest, d);
  });

test("cashier can only inspect pending and legacy approved void requests", async (t) => {
  const f = ui(t, { status: "pending" });
  for (const status of ["pending", "approved"]) {
    f.state.cashierApprovals[0].status = status;
    const d = voidDialog(f.ctx, "store", "order");
    assert.match(d.textContent, /Hanya akun owner yang dapat menyelesaikan void/);
    assert.equal(field(d, "refundConfirmed"), null);
    assert.equal(field(d, "reason"), null);
    assert.equal(d.querySelector('[type="submit"]').textContent, "Tutup");
    assert.equal(d.querySelector(".modal-actions .close").hidden, true);
    assert.equal(voidActionLabel(f.state, "order"), "Menunggu owner");
    await submit(d);
  }
  assert.equal(f.posted.length, 0);
});

test("owner finalizes legacy approved request with refund confirmation and rejects without refund", async (t) => {
  const f = ui(t, { role: "owner", status: "approved" });
  const d = f.review();
  assert.match(d.textContent, /Pengaju: Kasir/);
  assert.match(d.textContent, /Salah input/);
  await submit(d);
  assert.equal(f.posted.length, 0);
  assert.match(d.querySelector("#form-error").textContent, /pengembalian pembayaran/);
  field(d, "refundConfirmed").checked = true;
  await submit(d);
  assert.equal(f.posted[0].action, "cashier_approval_decide");
  assert.equal(f.posted[0].payload.refundConfirmed, true);
  assert.equal(f.posted[0].payload.decision, "approved");
  assert.match(f.dialogs.latest.textContent, /Pesanan dibatalkan/);
  const rejected = f.review();
  field(rejected, "decision").value = "rejected";
  await field(rejected, "decision").fire("change");
  assert.equal(field(rejected, "refundConfirmed").required, false);
  assert.equal(field(rejected, "refundConfirmed").disabled, true);
  field(rejected, "note").value = "Transaksi sudah sesuai";
  await submit(rejected);
  assert.equal(f.posted[1].payload.refundConfirmed, false);
  assert.equal(f.posted[1].payload.decision, "rejected");
  assert.match(f.dialogs.latest.textContent, /Pesanan tetap aktif/);
});

test("new void UI fails closed until backend supports owner finalization", (t) => {
  const f = ui(t);
  delete f.state.voidApprovalVersion;
  voidDialog(f.ctx, "store", "order");
  assert.equal(f.posted.length, 0);
  assert.match(f.toasts[0], /Pembaruan persetujuan void belum tersedia/);
});

for (const role of ["cashier", "owner"]) {
  test(`${role} void form ignores account changes before submit`, async (t) => {
    const f = ui(t, { role, status: role === "owner" ? "pending" : undefined });
    const d = voidDialog(f.ctx, "store", "order");
    if (role === "cashier") {
      field(d, "reason").value = "Salah input";
      field(d, "returnStock").value = "true";
    } else field(d, "refundConfirmed").checked = true;
    f.state = { ...f.state, me: { id: "another", userId: "another", role: "owner" } };
    await submit(d);
    assert.equal(f.posted.length, 0);
  });
  for (const boundary of ["account", "dialog"]) {
    test(`${role} void completion does not render after ${boundary} changes`, async (t) => {
      const gate = deferred();
      const f = ui(t, {
        role,
        status: role === "owner" ? "pending" : undefined,
        mutate: () => gate.promise,
      });
      const d = voidDialog(f.ctx, "store", "order");
      if (role === "cashier") {
        field(d, "reason").value = "Salah input";
        field(d, "returnStock").value = "true";
      } else field(d, "refundConfirmed").checked = true;
      const saving = submit(d);
      await submit(d);
      assert.equal(f.posted.length, 1, "double submit shares the one pending operation");
      if (boundary === "account")
        f.state = { ...f.state, me: { id: "new", userId: "new", role: "cashier" } };
      else d.close();
      gate.resolve(true);
      await saving;
      assert.equal(f.renders, 0);
      assert.equal(f.dialogs.latest, d);
    });
  }
}

test("uncertain owner decision retries exact operation even if fields change", async (t) => {
  let attempts = 0;
  const f = ui(t, {
    role: "owner",
    status: "pending",
    mutate: async () => {
      if (++attempts === 1)
        throw Object.assign(Error("Koneksi terputus"), { definitive: false });
      return true;
    },
  });
  const d = f.review();
  field(d, "refundConfirmed").checked = true;
  await submit(d);
  field(d, "decision").value = "rejected";
  field(d, "note").value = "Changed after sending";
  await submit(d);
  assert.deepEqual(f.posted[1], f.posted[0]);
});

test("cashier can re-request after opening a new shift and owner rejection remains editable after a definitive retry", async (t) => {
  const f = ui(t, { status: "pending" });
  f.state.cashierApprovals[0].details.refundShiftId = "closed-shift";
  f.state.cashierShifts = [
    { id: "new-shift", cashierId: "cashier", storeId: "store", closedAt: null },
  ];
  assert.equal(voidActionLabel(f.state, "order"), "Ajukan void");
  const d = voidDialog(f.ctx, "store", "order");
  assert(field(d, "reason"));
});

test("cashier can replace an unpaid request after the order is paid", (t) => {
  const f = ui(t, { status: "pending" });
  f.state.cashierApprovals[0].details.paymentStatus = "unpaid";
  assert.equal(voidActionLabel(f.state, "order"), "Ajukan void");
  assert(field(voidDialog(f.ctx, "store", "order"), "reason"));
});

test("definitive retry rejection unlocks decision fields after an uncertain outcome", async (t) => {
  let attempts = 0;
  const f = ui(t, {
    role: "owner",
    status: "pending",
    mutate: async () => {
      attempts++;
      throw Object.assign(
        Error(attempts === 1 ? "Koneksi terputus" : "Shift sudah ditutup"),
        { definitive: attempts > 1 },
      );
    },
  });
  const d = f.review();
  field(d, "refundConfirmed").checked = true;
  await submit(d);
  assert.equal(field(d, "decision").disabled, true);
  await submit(d);
  assert.equal(field(d, "decision").disabled, false);
  assert.equal(field(d, "refundConfirmed").required, true);
  field(d, "decision").value = "rejected";
  await field(d, "decision").fire("change");
  assert.equal(field(d, "refundConfirmed").disabled, true);
});

test("demo keeps void atomic, refuses cashier completion and binds refund to original requesting shift", () => {
  const f = fixture(),
    owner = f.state.me;
  let s = createStockDemo(f.state);
  s.me = { id: id(), role: "cashier", name: "Pengaju" };
  s = apply(s, "cashier_shift_open", { id: id(), storeId: f.store, openingCash: 0 });
  const shift = s.cashierShifts[0];
  const orderId = id();
  s = apply(s, "order_create", {
    id: orderId,
    storeId: f.store,
    date: today(),
    payment: "Tunai",
    paid: 150000,
    lines: [{ productId: f.water.id, qty: 1, price: 150000 }],
  });
  const request = {
    id: id(),
    storeId: f.store,
    date: today(),
    kind: "void",
    orderId,
    reason: "Salah input",
    returnStock: true,
  };
  s = apply(s, "cashier_approval_request", request);
  assert.equal(s.cashierApprovals[0].status, "pending");
  const before = structuredClone(s);
  const decision = {
    id: id(),
    approvalId: request.id,
    decision: "approved",
    refundConfirmed: true,
  };
  assert.throws(() => apply(s, "cashier_approval_decide", decision), /owner/);
  for (const action of ["order_void", "order_cancel", "void"])
    assert.throws(
      () => apply(s, action, { id: id(), orderId, approvalId: request.id }),
      /owner/,
    );
  assert.deepEqual(s, before);
  s.me = owner;
  assert.throws(
    () => apply(s, "cashier_approval_decide", { ...decision, refundConfirmed: false }),
    /pengembalian pembayaran/,
  );
  assert.equal(s.cashierApprovals[0].status, "pending");
  const closed = structuredClone(s);
  closed.cashierShifts[0].closedAt = new Date().toISOString();
  assert.throws(
    () => apply(closed, "cashier_approval_decide", decision),
    /Shift pengaju void sudah ditutup/,
  );
  assert.equal(closed.cashierApprovals[0].status, "pending");
  s = apply(s, "cashier_approval_decide", decision);
  assert.equal(qty(s, f.water, f.store), 100);
  assert.equal(s.orders[0].payment_status, "refunded");
  assert.equal(s.orders[0].void_meta.by, owner.id);
  assert.equal(s.orders[0].void_meta.requestedBy, shift.cashierId);
  assert.equal(s.cashierShiftEntries.at(-1).shiftId, shift.id);
  assert.equal(s.cashierShiftEntries.at(-1).cashierId, shift.cashierId);
  assert.equal(s.cashierApprovals[0].details.decisionEventId, decision.id);
  assert.equal(apply(s, "cashier_approval_decide", decision), s);
});
