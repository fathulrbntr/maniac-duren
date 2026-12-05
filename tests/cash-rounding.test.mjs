import test from "node:test";
import assert from "node:assert/strict";
import {
  cashPaymentTotals,
  cashRoundingFields,
  storedCashRounding,
} from "../pos/cashier/cash-rounding.mjs";
import { cashierQuote, checkoutTotals, validPayment } from "../pos/cashier/cashier.mjs";
import { id, today } from "../pos/sistem/core.mjs";
import { createStockDemo, applyStockDemoAction } from "../pos/demo/stock-demo.mjs";
import { fixture, qty } from "./stock-demo-fixture.mjs";

const enabled = { cashRoundingVersion: 153 };
const cash = { payment: "Tunai", cashDown500: true };

test("cash rounds down to the Rp500 boundary, including exact and small totals", () => {
  for (const [before, total, adjustment] of [
    [512321, 512000, -321],
    [512499.75, 512000, -499.75],
    [512500, 512500, 0],
    [512999, 512500, -499],
    [499, 0, -499],
    [0, 0, 0],
  ]) {
    const totals = cashPaymentTotals(enabled, cash, before);
    assert.equal(totals.total, total);
    assert.equal(totals.cashRounding, adjustment);
    assert.equal(totals.cashRoundingRule, "down500");
    assert.deepEqual(cashRoundingFields(totals), {
      cash_rounding: adjustment,
      cash_rounding_rule: "down500",
    });
    assert.equal(validPayment({ ...cash, paid: total }, total), total);
  }
  assert.equal(600000 - cashPaymentTotals(enabled, cash, 512321).total, 88000);
});

test("legacy and noncash amounts stay exact; explicit rounding requires capability and cash", () => {
  for (const payment of ["Tunai", "QRIS", "Transfer", "Debit"])
    assert.deepEqual(cashPaymentTotals(enabled, { payment }, 512321), {
      total: 512321,
    });
  assert.throws(() => cashPaymentTotals({}, cash, 512321), /belum tersedia/);
  for (const marker of [false, "true", null])
    assert.throws(
      () => cashPaymentTotals(enabled, { ...cash, cashDown500: marker }, 512321),
      /hanya untuk pembayaran tunai/,
    );
  assert.throws(
    () => cashPaymentTotals(enabled, { ...cash, payment: "QRIS" }, 512321),
    /hanya untuk pembayaran tunai/,
  );
  assert.throws(() => cashPaymentTotals(enabled, cash, -1), /Total tidak valid/);
  assert.deepEqual(cashRoundingFields({ total: 512321 }), {});
  assert.equal(storedCashRounding({ total: 512321 }), 0);
  assert.equal(storedCashRounding({ cash_rounding: "-321" }), -321);
  assert.equal(storedCashRounding({ cash_rounding: Number.NaN }), 0);
});

test("weighted decimal totals are calculated exactly before testing the Rp500 boundary", () => {
  const state = {
    ...enabled,
    products: [
      { id: "weighted", stockUnit: "kg", itemType: "direct", salePrice: 100000 },
    ],
    recipes: [],
  };
  for (const [weight, total, adjustment] of [
    [2.405, 240500, 0],
    [2.414, 241000, -400],
  ]) {
    const totals = checkoutTotals(state, {
      ...cash,
      storeId: "store",
      lines: [{ productId: "weighted", qty: weight, price: 100000 }],
    });
    assert.equal(totals.total, total);
    assert.equal(totals.cashRounding, adjustment);
  }
});

test("checkout rounds the final postdiscount amount and keeps promotion metadata intact", () => {
  const state = {
    ...enabled,
    lineDiscountVersion: 148,
    me: { id: "cashier" },
    products: [{ id: "water", stockUnit: "pcs", itemType: "direct", salePrice: 520321 }],
    recipes: [],
    discounts: [
      {
        id: "line",
        version: 1,
        active: true,
        name: "Produk",
        kind: "amount",
        value: 3000,
      },
      { id: "bill", version: 1, active: true, name: "Nota", kind: "amount", value: 5000 },
    ],
    cashierApprovals: [],
  };
  const input = {
    id: "sale",
    storeId: "store",
    date: today(),
    ...cash,
    lines: [
      {
        productId: "water",
        qty: 1,
        price: 520321,
        lineDiscount: { id: "line", version: 1 },
      },
    ],
  };
  const quote = cashierQuote(state, input);
  state.cashierApprovals.push({
    id: "approved",
    kind: "discount",
    status: "approved",
    requested_by: "cashier",
    expires_at: new Date(Date.now() + 60000).toISOString(),
    details: { quote, discountId: "bill", version: 1, amount: 5000 },
  });
  input.discountApprovalId = "approved";
  const rounded = checkoutTotals(state, input);
  assert.equal(rounded.subtotal, 520321);
  assert.equal(rounded.discountAmount, 8000);
  assert.equal(rounded.discount.amount, 5000);
  assert.equal(rounded.cashRounding, -321);
  assert.equal(rounded.total, 512000);
  const legacy = { ...input };
  delete legacy.cashDown500;
  const exact = checkoutTotals(state, legacy);
  assert.equal(exact.total, 512321);
  assert.equal(Object.hasOwn(exact, "cashRounding"), false);
  assert.deepEqual(rounded.quote, exact.quote);
  assert.deepEqual(rounded.discount, exact.discount);
});

test("demo saves a rounded receipt and shift cash without changing stock quantities", () => {
  const f = fixture();
  let state = createStockDemo(f.state);
  state.products.find((p) => p.id === f.water.id).salePrice = 512321;
  state = applyStockDemoAction(state, "cashier_shift_open", {
    id: id(),
    storeId: f.store,
    openingCash: 0,
  });
  const before = qty(state, f.water, f.store);
  state = applyStockDemoAction(state, "order_create", {
    id: id(),
    storeId: f.store,
    date: today(),
    ...cash,
    paid: 600000,
    lines: [{ productId: f.water.id, qty: 1, price: 512321 }],
  });
  const order = state.orders.at(-1);
  assert.equal(order.total, 512000);
  assert.equal(order.subtotal, 512321);
  assert.equal(order.cash_rounding, -321);
  assert.equal(order.cash_rounding_rule, "down500");
  assert.equal(qty(state, f.water, f.store), before - 1);
  assert.equal(state.cashierShiftEntries.at(-1).amount, 512000);
});

test("demo existing-order payment uses its saved total and preserves the stock reservation", () => {
  const f = fixture();
  let state = createStockDemo(f.state);
  state = applyStockDemoAction(state, "cashier_shift_open", {
    id: id(),
    storeId: f.store,
    openingCash: 0,
  });
  state.orders.push({
    id: "existing",
    store_id: f.store,
    business_date: today(),
    status: "queued",
    payment_status: "unpaid",
    subtotal: 515321,
    total: 512321,
    discount: { amount: 3000 },
    lines: [{ productId: f.water.id, itemType: "direct", qty: 1, price: 515321 }],
    reserved: { ["product:" + f.water.id]: { qty: 1, pieces: 0 } },
  });
  const old = structuredClone(state.orders[0]),
    before = qty(state, f.water, f.store);
  state = applyStockDemoAction(state, "order_pay", {
    id: id(),
    orderId: "existing",
    storeId: f.store,
    date: today(),
    ...cash,
    paid: 512000,
  });
  const order = state.orders[0];
  assert.equal(order.total, 512000);
  assert.equal(order.cash_rounding, -321);
  assert.deepEqual(order.discount, old.discount);
  assert.deepEqual(order.lines, old.lines);
  assert.deepEqual(order.reserved, old.reserved);
  assert.equal(qty(state, f.water, f.store), before);
  assert.equal(state.cashierShiftEntries.at(-1).amount, 512000);
});
