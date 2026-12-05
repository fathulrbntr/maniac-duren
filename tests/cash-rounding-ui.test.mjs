import assert from "node:assert/strict";
import test from "node:test";
import { id, money } from "../pos/sistem/core.mjs";
import { payExistingOrder } from "../pos/cashier/cashier-ui.mjs";
import { createStockDemo, applyStockDemoAction } from "../pos/demo/stock-demo.mjs";
import {
  observeCustomerDisplay,
  resetCustomerDisplay,
} from "../pos/perangkat/customer-display-channel.mjs";
import { Node, makeModal, eventTarget } from "./variant-dom.mjs";
import { fixture } from "./stock-demo-fixture.mjs";

const field = (dialog, name) => dialog.querySelector(`[name="${name}"]`);
const submit = (dialog) => dialog.querySelector("form").fire("submit");

function checkout(t, { version = 153, mutate = async () => true } = {}) {
  const f = fixture(),
    modal = makeModal(),
    dialogs = [],
    posted = [],
    displays = [],
    original = {
      document: globalThis.document,
      localStorage: globalThis.localStorage,
      window: globalThis.window,
    },
    close = Node.prototype.close;
  let state = createStockDemo(f.state),
    refreshes = 0;
  state.me = { ...state.me, userId: id() };
  state = applyStockDemoAction(state, "cashier_shift_open", {
    id: id(),
    storeId: f.store,
    openingCash: 0,
  });
  delete state.stockDemo;
  state.cashRoundingVersion = version;
  const order = {
    id: id(),
    store_id: f.store,
    status: "queued",
    payment_status: "unpaid",
    subtotal: 520321,
    total: 512321,
    discount: { amount: 8000 },
    lines: [{ productId: f.water.id, qty: 1, price: 520321 }],
  };
  state.orders.push(order);
  Node.prototype.close = function () {
    if (this.closed) return;
    this.closed = true;
    this.removeAttribute("open");
    queueMicrotask(() => {
      for (const fn of this.listeners.close || []) fn();
    });
  };
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ printer: { autoPrint: false } }),
  };
  globalThis.document = eventTarget();
  const stop = observeCustomerDisplay((snapshot) => displays.push(snapshot));
  const ctx = {
    getState: () => state,
    modal: (...args) => {
      const dialog = modal.modal(...args);
      dialogs.push(dialog);
      return dialog;
    },
    mutate: (action, payload) => {
      posted.push({ action, payload: structuredClone(payload) });
      return mutate(action, payload);
    },
    refresh: async () => {
      refreshes++;
    },
    render() {},
    toast: (message) => {
      throw Error(message);
    },
  };
  t.after(async () => {
    resetCustomerDisplay();
    for (const dialog of dialogs) dialog.close();
    await Promise.resolve();
    stop();
    Node.prototype.close = close;
    Object.assign(globalThis, original);
  });
  return {
    state,
    order,
    posted,
    displays,
    get latest() {
      return modal.latest;
    },
    get refreshes() {
      return refreshes;
    },
    open() {
      payExistingOrder(ctx, f.store, order.id);
      return modal.latest;
    },
  };
}

test("cash payment shows downward rounding and change; method switches restore exact noncash due", async (t) => {
  const ui = checkout(t),
    payment = ui.open();
  assert.equal(payment.querySelector("[data-payment-total]").textContent, money(512000));
  assert.equal(field(payment, "paid").value, "512000");
  assert.equal(Number(field(payment, "paid").min), 512000);
  assert.match(payment.querySelector("[data-cash-rounding]").textContent, /321/);
  field(payment, "paid").value = "600000";
  await field(payment, "paid").fire("input");
  assert.equal(
    payment.querySelector("#payment-change").textContent,
    "Kembalian: " + money(88000),
  );
  field(payment, "payment").value = "QRIS";
  await field(payment, "payment").fire("change");
  assert.equal(payment.querySelector("[data-payment-total]").textContent, money(512321));
  assert.equal(field(payment, "paid").value, "512321");
  assert.equal(field(payment, "paid").readOnly, true);
  assert.equal(payment.querySelector("[data-cash-rounding]").hidden, true);
  field(payment, "payment").value = "Tunai";
  await field(payment, "payment").fire("change");
  assert.equal(field(payment, "paid").value, "512000");
  assert.equal(field(payment, "paid").readOnly, false);
  field(payment, "paid").value = "600000";
  await submit(payment);
  assert.match(ui.latest.textContent, /Pembulatan tunai ke bawah/);
  assert.match(ui.latest.textContent, /Diskon.*8\.000/);
  assert.equal(ui.displays.at(-1).total, 512000);
  await submit(ui.latest);
  assert.equal(ui.posted.length, 1);
  assert.equal(ui.posted[0].action, "order_pay");
  assert.equal(ui.posted[0].payload.cashDown500, true);
  assert.equal(ui.posted[0].payload.paid, "600000");
});

test("noncash confirmation carries no cash marker and retains the exact amount", async (t) => {
  const ui = checkout(t),
    payment = ui.open();
  field(payment, "payment").value = "QRIS";
  await field(payment, "payment").fire("change");
  field(payment, "paymentConfirmed").checked = true;
  await submit(payment);
  assert.doesNotMatch(ui.latest.textContent, /Pembulatan tunai/);
  assert.equal(ui.displays.at(-1).total, 512321);
  await submit(ui.latest);
  assert.equal(ui.posted.length, 1);
  assert.equal(ui.posted[0].payload.paid, "512321");
  assert.equal(Object.hasOwn(ui.posted[0].payload, "cashDown500"), false);
});

test("an open pre-upgrade payment keeps its exact amount when capability arrives", async (t) => {
  const ui = checkout(t, { version: 152 }),
    payment = ui.open();
  assert.equal(field(payment, "paid").value, "512321");
  assert.equal(payment.querySelector("[data-cash-rounding]").hidden, true);
  ui.state.cashRoundingVersion = 153;
  await submit(payment);
  await submit(ui.latest);
  assert.equal(ui.posted[0].payload.paid, "512321");
  assert.equal(Object.hasOwn(ui.posted[0].payload, "cashDown500"), false);
});

test("a changed pre-rounding amount is rejected even when its Rp500 final total is unchanged", async (t) => {
  const ui = checkout(t),
    payment = ui.open();
  await submit(payment);
  const confirmation = ui.latest;
  ui.order.total = 512322;
  await submit(confirmation);
  assert.equal(ui.posted.length, 0);
  assert.match(confirmation.querySelector("#form-error").textContent, /Total berubah/);
});

test("uncertain rounded confirmation retries the original ID, marker and paid amount", async (t) => {
  let attempts = 0;
  const ui = checkout(t, {
    mutate: async () => {
      if (++attempts === 1) throw Error("response lost");
      return true;
    },
  });
  const payment = ui.open();
  field(payment, "paid").value = "600000";
  await submit(payment);
  const confirmation = ui.latest;
  await submit(confirmation);
  assert.match(
    confirmation.querySelector("#confirmation-status").textContent,
    /belum pasti/,
  );
  ui.order.total = 800000;
  ui.state.cashRoundingVersion = 0;
  await submit(confirmation);
  assert.equal(ui.refreshes, 1);
  assert.equal(ui.posted.length, 2);
  assert.deepEqual(ui.posted[0], ui.posted[1]);
  assert.equal(ui.posted[1].payload.cashDown500, true);
  assert.equal(ui.posted[1].payload.paid, "600000");
});
