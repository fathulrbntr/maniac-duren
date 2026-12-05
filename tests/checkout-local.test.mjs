import test from "node:test";
import assert from "node:assert/strict";
import {
  localCheckoutReceipt,
  prepareLocalCheckout,
  projectCheckoutState,
} from "../pos/cashier/checkout-local.mjs";
import { availableStock, checkOrder } from "../pos/cashier/order-stock.mjs";
import { cashierQuote } from "../pos/cashier/cashier.mjs";
import { memberReceipt } from "../pos/crm/crm-ui.mjs";
import { saleReceiptTable } from "../pos/perangkat/receipt-layout.mjs";
import { dailySettlement } from "../pos/cashier/settlement.mjs";
import { today } from "../pos/sistem/core.mjs";

const terminal = "terminal-one";
const barcode = "92010312260000010013002500";
const fixture = () => ({
  checkoutVersion: 149,
  dataEpoch: "epoch-one",
  orderStockVersion: 12,
  branchPricingVersion: 123,
  lineDiscountVersion: 148,
  cashierShiftVersion: 83,
  paymentMethodsVersion: 143,
  fruitTrackingVersion: 101,
  warehouseVersion: 132,
  me: { id: "employee-one", userId: "user-one", name: "Kasir Satu" },
  access: { sell: true },
  stores: [{ id: "a" }, { id: "b" }],
  checkoutTerminals: [{ storeId: "a", terminalId: terminal }],
  cashierShifts: [
    { id: "shift-one", cashierId: "employee-one", storeId: "a", closedAt: null },
  ],
  cashierShiftEntries: [],
  products: [
    {
      id: "water",
      name: "Air Mineral",
      itemType: "direct",
      stockUnit: "pcs",
      salePrice: 10000,
    },
    {
      id: "durpas",
      name: "Durpas",
      itemType: "direct",
      stockUnit: "pcs",
      salePrice: 100000,
    },
    {
      id: "fruit",
      name: "Monthong",
      itemType: "direct",
      stockUnit: "kg_butir",
      priceKg: 69500,
      pricePiece: 150000,
    },
    {
      id: "dessert",
      name: "Es Durian",
      itemType: "recipe",
      stockUnit: "porsi",
      salePrice: 20000,
    },
    { id: "prep", name: "Daging durian", itemType: "prep", stockUnit: "g" },
  ],
  branchPrices: [
    { storeId: "a", productId: "water", stockUnit: "pcs", salePrice: 12000 },
  ],
  recipes: [
    {
      id: "recipe-one",
      outputId: "dessert",
      version: 3,
      yieldQty: 1,
      ingredients: [{ productId: "prep", qty: 50 }],
    },
  ],
  orders: [],
  lots: [
    {
      id: "fruit-lot",
      productId: "fruit",
      storeId: "a",
      date: today(),
      quality: "ready",
      kg: 10,
      pieces: 4,
      unitCost: 40000,
    },
  ],
  unitLots: [
    {
      id: "water-older",
      productId: "water",
      storeId: "a",
      date: "2026-01-01",
      qty: 2,
      unitCost: 4000,
    },
    {
      id: "water-newer",
      productId: "water",
      storeId: "a",
      date: today(),
      qty: 3,
      unitCost: 6000,
    },
    {
      id: "durpas-lot",
      productId: "durpas",
      storeId: "a",
      date: today(),
      qty: 5,
      unitCost: 60000,
    },
    {
      id: "prep-lot",
      productId: "prep",
      storeId: "a",
      date: today(),
      qty: 200,
      unitCost: 100,
    },
    {
      id: "expired-prep",
      productId: "prep",
      storeId: "a",
      date: "2020-01-01",
      expiry: "2020-01-02",
      qty: 1000,
      unitCost: 50,
    },
    { id: "other-store", productId: "water", storeId: "b", date: today(), qty: 99 },
  ],
  fruitUnits: [
    {
      barcode,
      productId: "fruit",
      lotId: "fruit-lot",
      storeId: "a",
      grams: 2500,
      status: "available",
    },
  ],
  discounts: [
    {
      id: "wrap",
      version: 2,
      active: true,
      name: "Monthong wrap",
      kind: "per_kg",
      value: 10000,
    },
  ],
  cashierApprovals: [],
});
const payload = (
  id = "sale-one",
  lines = [{ productId: "water", qty: 1, price: 12000 }],
  paid = 12000,
) => ({
  id,
  storeId: "a",
  date: today(),
  lines,
  paid,
  payment: "Tunai",
  tableNo: null,
  note: "",
});
const make = (state, input = payload(), action = "order_create") => ({
  ...prepareLocalCheckout(state, action, input, terminal),
  status: "pending",
});
const stock = (state, key) => availableStock(state, "a", today()).get(key)?.qty || 0;
const fruitLine = () => ({
  productId: "fruit",
  lotId: "fruit-lot",
  barcode,
  kg: 2.5,
  pieces: 1,
  qty: 2.5,
  unit: "KG",
  price: 69500,
});
function serverOrder(record) {
  const copy = structuredClone(record.order);
  delete copy.localRequirements;
  delete copy.localOperationId;
  delete copy.localSync;
  delete copy.localPaidAt;
  return copy;
}

test("local receipt freezes branch price and cashier fields without claiming FIFO cost", () => {
  const state = fixture(),
    original = structuredClone(state),
    input = payload();
  const row = make(state, input);
  assert.equal(row.order.total, 12000);
  assert.equal(row.order.lines[0].price, 12000);
  assert.equal(row.order.cashierName, "Kasir Satu");
  assert.equal(row.order.cost, null);
  assert.deepEqual(row.order.consumption, []);
  assert.equal(row.payload.checkoutShiftId, "shift-one");
  assert.equal(row.payload.checkoutTerminalId, terminal);
  assert.equal(row.payload.dataEpoch, "epoch-one");
  assert.deepEqual(state, original);
  input.lines[0].qty = 99;
  state.products[0].name = "New name";
  assert.equal(row.payload.lines[0].qty, 1);
  assert.equal(row.order.lines[0].name, "Air Mineral");
  assert.throws(
    () =>
      make(
        fixture(),
        payload("wrong-price", [{ productId: "water", qty: 1, price: 10000 }], 10000),
      ),
    /Harga jual cabang berubah/,
  );
});

test("new cash checkout freezes rounding separately from discounts and reserves stock once", () => {
  const state = fixture();
  state.cashRoundingVersion = 153;
  state.branchPrices[0].salePrice = 512321;
  const input = {
    ...payload("rounded", [{ productId: "water", qty: 1, price: 512321 }], 600000),
    cashDown500: true,
  };
  const row = make(state, input);
  assert.equal(row.payload.cashDown500, true);
  assert.equal(row.order.subtotal, 512321);
  assert.equal(row.order.total, 512000);
  assert.equal(row.order.cash_rounding, -321);
  assert.equal(row.order.cash_rounding_rule, "down500");
  assert.equal(row.order.discount, null);
  assert.equal(row.order.paid - row.order.total, 88000);
  const projected = projectCheckoutState(state, [row]);
  assert.equal(stock(projected, "product:water"), stock(state, "product:water") - 1);
  assert.equal(projected.cashierShiftEntries[0].amount, 512000);
  input.cashDown500 = false;
  input.paid = 999999;
  state.branchPrices[0].salePrice = 900000;
  assert.equal(row.payload.cashDown500, true);
  assert.equal(row.order.total, 512000);
  assert.equal(row.order.paid, 600000);
});

test("cash capability never annotates legacy or noncash local payloads", () => {
  const state = fixture();
  state.cashRoundingVersion = 153;
  state.branchPrices[0].salePrice = 512321;
  for (const payment of ["Tunai", "QRIS"]) {
    const input = {
      ...payload(payment, [{ productId: "water", qty: 1, price: 512321 }], 512321),
      payment,
      paymentConfirmed: true,
    };
    const row = make(state, input);
    assert.equal(row.order.total, 512321);
    assert.equal(Object.hasOwn(row.payload, "cashDown500"), false);
    assert.equal(Object.hasOwn(row.order, "cash_rounding"), false);
  }
  assert.throws(
    () =>
      make(state, {
        ...payload("invalid", [{ productId: "water", qty: 1, price: 512321 }], 512321),
        payment: "QRIS",
        paymentConfirmed: true,
        cashDown500: true,
      }),
    /hanya untuk pembayaran tunai/,
  );
  state.branchPrices[0].salePrice = 321;
  const free = make(state, {
    ...payload("small", [{ productId: "water", qty: 1, price: 321 }], 0),
    cashDown500: true,
  });
  assert.equal(free.order.total, 0);
  assert.equal(free.order.cash_rounding, -321);
  assert.equal(free.order.payment_status, "paid");
});

test("local checkout validates account, branch, terminal, shift, date, and payment", () => {
  for (const transform of [
    (s) => {
      s.access.sell = false;
    },
    (s) => {
      s.me.userId = null;
    },
    (s) => {
      s.stores = [{ id: "b" }];
    },
    (s) => {
      s.checkoutTerminals[0].terminalId = "other-terminal";
    },
    (s) => {
      s.cashierShifts[0].closedAt = new Date().toISOString();
    },
    (s) => {
      s.checkoutVersion = 148;
    },
  ]) {
    const state = fixture();
    transform(state);
    assert.throws(() => make(state));
  }
  assert.throws(() => make(fixture(), { ...payload(), date: "2020-01-01" }), /Tanggal/);
  assert.throws(() => make(fixture(), { ...payload(), paid: 1 }), /Pembayaran/);
  assert.throws(
    () => make(fixture(), { ...payload(), payment: "QRIS" }),
    /konfirmasi pembayaran/,
  );
  assert.equal(
    make(fixture(), { ...payload(), payment: "QRIS", paymentConfirmed: true }).order
      .payment,
    "QRIS",
  );
  assert.throws(
    () =>
      make(fixture(), {
        ...payload(),
        payment: "QRIS",
        paymentConfirmed: true,
        paid: 13000,
      }),
    /sesuai total/,
  );
});

test("per-kilogram discount follows actual weight and persisted receipt totals", () => {
  const line = {
    ...fruitLine(),
    lineDiscount: { id: "wrap", version: 2, basis: "kg", value: 1 },
  };
  const row = make(fixture(), payload("fruit-sale", [line], 148750));
  assert.equal(row.order.subtotal, 173750);
  assert.equal(row.order.total, 148750);
  assert.equal(row.order.lines[0].lineDiscount.value, 10000);
  assert.equal(row.order.lines[0].lineDiscount.amount, 25000);
  assert.equal(row.order.lines[0].barcode, barcode);
  assert.match(saleReceiptTable(row.order), /148\.750/);
  assert.match(saleReceiptTable(row.order), /25\.000/);
  const changed = fixture();
  changed.discounts[0].version++;
  assert.throws(
    () => make(changed, payload("stale", [line], 148750)),
    /berubah atau tidak aktif/,
  );
  assert.throws(
    () =>
      make(
        fixture(),
        payload("pieces", [{ ...line, unit: "BUTIR", qty: 1, price: 150000 }], 150000),
      ),
    /hanya berlaku.*per kg/,
  );
});

test("queued fruit immediately consumes local quantity and prevents scanning the same label again", () => {
  const base = fixture();
  const row = make(base, payload("fruit-sale", [fruitLine()], 173750));
  const projected = projectCheckoutState(base, [row]);
  assert.equal(projected.lots[0].kg, 7.5);
  assert.equal(projected.lots[0].pieces, 3);
  assert.equal(projected.fruitUnits[0].barcode, barcode);
  assert.equal(projected.fruitUnits[0].status, "sold");
  assert.equal(base.lots[0].kg, 10);
  assert.equal(base.fruitUnits[0].status, "available");
  assert.throws(
    () => make(projected, payload("fruit-again", [fruitLine()], 173750)),
    /Terjual/,
  );
  assert.throws(
    () => make(base, payload("wrong-weight", [{ ...fruitLine(), kg: 2.6 }], 180700)),
    /berbeda dari barcode/,
  );
  assert.throws(
    () => make(base, payload("duplicate", [fruitLine(), fruitLine()], 347500)),
    /sudah ada/,
  );
});

test("multiple unsynced sales reserve direct stock without mutating authoritative lots", () => {
  const base = fixture();
  const first = make(
    base,
    payload("one", [{ productId: "water", qty: 3, price: 12000 }], 36000),
  );
  const nextState = projectCheckoutState(base, [first]);
  assert.equal(stock(nextState, "product:water"), 2);
  const second = make(
    nextState,
    payload("two", [{ productId: "water", qty: 2, price: 12000 }], 24000),
  );
  const all = projectCheckoutState(base, [first, second]);
  assert.equal(stock(all, "product:water"), 0);
  assert.equal(all.unitLots.find((l) => l.id === "other-store").qty, 99);
  assert.equal(all.cashierShiftEntries.length, 2);
  assert.equal(
    all.cashierShiftEntries.reduce((total, e) => total + e.amount, 0),
    60000,
  );
  assert.throws(() => make(all, payload("three")), /Stok kurang/);
  assert.equal(stock(base, "product:water"), 5);
  assert.deepEqual(
    projectCheckoutState(base, [first, second]),
    all,
    "reprojection from base is deterministic",
  );
  assert.equal(
    stock(projectCheckoutState(all, [first, second]), "product:water"),
    0,
    "an accidentally projected base cannot consume twice",
  );
});

test("mixed recipe checkout reserves direct goods and ingredients exactly once", () => {
  const base = fixture();
  const row = make(
    base,
    payload(
      "mixed",
      [
        { productId: "water", qty: 1, price: 12000 },
        { productId: "dessert", qty: 2, price: 20000 },
      ],
      52000,
    ),
  );
  assert.equal(row.order.status, "queued");
  assert.deepEqual(row.order.reserved, {});
  assert.deepEqual(row.payload.checkoutRecipeVersions, {
    dessert: { recipeId: "recipe-one", version: 3 },
  });
  assert.equal(row.order.lines[1].recipeVersion, 3);
  const state = projectCheckoutState(base, [row]);
  assert.equal(stock(state, "product:water"), 4);
  assert.equal(stock(state, "product:prep"), 100);
  assert.equal(state.unitLots.find((l) => l.id === "expired-prep").qty, 1000);
  assert.equal(
    checkOrder(state, "a", [{ productId: "dessert", qty: 3 }], today()).ok,
    false,
  );
  assert.equal(
    checkOrder(state, "a", [{ productId: "dessert", qty: 2 }], today()).ok,
    true,
  );
  base.recipes[0].version = 4;
  base.recipes[0].ingredients[0].qty = 120;
  assert.equal(
    stock(projectCheckoutState(base, [row]), "product:prep"),
    100,
    "saved ingredient reservation does not change with the catalog",
  );
  assert.equal(row.payload.checkoutRecipeVersions.dessert.version, 3);
});

test("acknowledgment before a fresh server read keeps reservations until authoritative state includes the sale", () => {
  const base = fixture();
  const row = make(
    base,
    payload("one", [{ productId: "water", qty: 2, price: 12000 }], 24000),
  );
  const acknowledged = {
    ...row,
    status: "synced",
    ack: { id: row.id, order: serverOrder(row) },
  };
  assert.equal(stock(projectCheckoutState(base, [acknowledged]), "product:water"), 3);
  const server = fixture();
  server.unitLots.find((l) => l.id === "water-older").qty = 0;
  server.orders.push({ ...serverOrder(row), cost: 8000 });
  server.cashierShiftEntries.push({
    id: "server-entry",
    sourceId: row.id,
    kind: "sale",
    amount: 24000,
  });
  const state = projectCheckoutState(server, [acknowledged]);
  assert.equal(stock(state, "product:water"), 3);
  assert.equal(state.orders.length, 1);
  assert.equal(state.orders[0].cost, 8000, "authoritative FIFO value is retained");
  assert.equal(state.cashierShiftEntries.length, 1);
});

test("lost response followed by server state never double consumes recipe or barcode stock", () => {
  const base = fixture();
  const row = make(
    base,
    payload(
      "mixed",
      [fruitLine(), { productId: "dessert", qty: 1, price: 20000 }],
      193750,
    ),
  );
  const server = fixture();
  server.lots[0].kg -= 2.5;
  server.lots[0].pieces--;
  server.fruitUnits[0].status = "sold";
  server.orders.push({
    ...serverOrder(row),
    reserved: { "product:prep": { qty: 50, pieces: 0 } },
  });
  const projected = projectCheckoutState(server, [row]);
  assert.equal(projected.lots[0].kg, 7.5);
  assert.equal(stock(projected, "product:prep"), 150);
  assert.equal(
    projected.orders[0].localSync,
    "pending",
    "paid order is not treated as proof of this operation's acknowledgment",
  );
  assert.equal(projected.orders[0].localOperationId, row.id);
});

test("reset epoch excludes old local sales and preserves outbox evidence", () => {
  const base = fixture();
  const row = make(base);
  const copy = structuredClone(row);
  const reset = { ...fixture(), dataEpoch: "epoch-two" };
  const projected = projectCheckoutState(reset, [row]);
  assert.deepEqual(projected, reset);
  assert.deepEqual(row, copy);
});

test("an owner-approved discount is consumed locally and cannot be reused by the next sale", () => {
  const base = fixture(),
    input = payload();
  base.discounts.push({
    id: "order-discount",
    version: 1,
    active: true,
    name: "Owner",
    kind: "amount",
    value: 2000,
  });
  base.cashierApprovals.push({
    id: "approval-one",
    kind: "discount",
    status: "approved",
    requested_by: base.me.id,
    expires_at: new Date(Date.now() + 60000).toISOString(),
    decided_by: "owner",
    decided_name: "Owner",
    details: {
      discountId: "order-discount",
      version: 1,
      name: "Owner",
      amount: 2000,
      quote: cashierQuote(base, input),
    },
  });
  input.discountApprovalId = "approval-one";
  input.paid = 10000;
  const row = make(base, input);
  assert.equal(row.order.total, 10000);
  assert.equal(row.order.discount.amount, 2000);
  const state = projectCheckoutState(base, [row]);
  assert.equal(state.cashierApprovals[0].status, "used");
  assert.throws(() => make(state, { ...input, id: "reuse" }), /belum disetujui/);
});

test("paying an existing order preserves its original price and stock reservation", () => {
  const base = fixture();
  base.orders.push({
    id: "existing",
    store_id: "a",
    business_date: today(),
    status: "queued",
    payment_status: "unpaid",
    total: 9000,
    lines: [
      { productId: "water", itemType: "direct", qty: 1, price: 9000, name: "Harga lama" },
    ],
    reserved: { "product:water": { qty: 1, pieces: 0 } },
    consumption: [],
    cost: null,
  });
  const row = make(
    base,
    { ...payload("payment"), orderId: "existing", paid: 9000, lines: [] },
    "order_pay",
  );
  assert.equal(row.order.total, 9000);
  assert.equal(row.order.lines[0].price, 9000);
  assert.equal(row.order.payment_status, "paid");
  assert.equal(stock(base, "product:water"), 4);
  const projected = projectCheckoutState(base, [row]);
  assert.equal(stock(projected, "product:water"), 4);
  assert.equal(projected.orders.length, 1);
  assert.throws(
    () => make(projected, { ...payload("again"), orderId: "existing" }, "order_pay"),
    /sudah dibayar/,
  );
  for (const status of ["cancelled", "paid", "invalid"]) {
    const changed = structuredClone(base);
    changed.orders[0].status = status;
    assert.throws(
      () => make(changed, { ...payload("bad"), orderId: "existing" }, "order_pay"),
      /sudah dibayar/,
    );
  }
});

test("local payment of yesterday's order appears in today's settlement before sync", () => {
  const base = fixture();
  base.orders.push({
    id: "existing-yesterday",
    store_id: "a",
    business_date: "2020-01-01",
    paid_date: null,
    status: "queued",
    payment_status: "unpaid",
    total: 9000,
    lines: [{ productId: "water", itemType: "direct", qty: 1, price: 9000, name: "Air" }],
    reserved: { "product:water": { qty: 1, pieces: 0 } },
  });
  const row = make(
    base,
    { ...payload("payment-today", [], 9000), orderId: "existing-yesterday" },
    "order_pay",
  );
  assert.equal(row.order.business_date, "2020-01-01");
  assert.equal(row.order.paid_date, today());
  const projected = projectCheckoutState(base, [row]);
  const report = dailySettlement(projected, "a", { refreshed: true });
  assert.equal(report.count, 1);
  assert.equal(report.total, 9000);
  assert.equal(report.pendingCount, 1);
  assert.equal(report.provisional, true);
  assert.equal(dailySettlement(projected, "a", { date: "2020-01-01" }).count, 0);
  assert.equal(stock(projected, "product:water"), stock(base, "product:water"));
});

test("local member receipts preserve the selected member without claiming final points", () => {
  const base = fixture();
  const input = {
    ...payload("member-sale"),
    memberId: "member-one",
    memberName: "Nadia <Test>",
  };
  const row = make(base, input);
  const text = memberReceipt(row.order);
  assert.match(text, /Member: Nadia &lt;Test&gt;/);
  assert.match(text, /Poin menunggu konfirmasi pusat/);
  assert.doesNotMatch(text, /Poin diperoleh/);
  input.memberName = "Berubah";
  assert.equal(memberReceipt(row.order), text);
  assert.equal(memberReceipt({ ...row.order, localSync: "synced" }), text);
  assert.equal(memberReceipt(make(base).order), "");

  const official = {
    ...row.order,
    customer: { id: "member-one", name: "Nadia resmi" },
    pointsEarned: 5,
    pointsReversed: false,
  };
  delete official.localOperationId;
  const officialText = memberReceipt(official);
  assert.match(officialText, /Nadia resmi/);
  assert.match(officialText, /Poin diperoleh: 5/);
  assert.doesNotMatch(officialText, /menunggu/);
  assert.match(
    memberReceipt({ ...official, pointsReversed: true }),
    /Poin dibatalkan: 5/,
  );

  // A server snapshot can carry a pending reconciliation marker while its
  // customer/points fields are already authoritative.
  delete official.member_id;
  delete official.member_name;
  assert.equal(
    memberReceipt({ ...official, localOperationId: row.id, localSync: "pending" }),
    officialText,
  );
});

test("paying an existing order freezes the newly selected member in its local receipt", () => {
  const base = fixture();
  base.orders.push({
    id: "existing-member",
    store_id: "a",
    business_date: today(),
    status: "queued",
    payment_status: "unpaid",
    total: 9000,
    customer: null,
    pointsEarned: 0,
    lines: [{ productId: "water", qty: 1, price: 9000, name: "Air" }],
    reserved: { "product:water": { qty: 1, pieces: 0 } },
  });
  const row = make(
    base,
    {
      ...payload("pay-member", [], 9000),
      orderId: "existing-member",
      memberId: "member-two",
      memberName: "Member pembayaran",
    },
    "order_pay",
  );
  assert.match(memberReceipt(row.order), /Member: Member pembayaran/);
  assert.match(memberReceipt(row.order), /Poin menunggu konfirmasi pusat/);
  assert.doesNotMatch(memberReceipt(row.order), /Poin diperoleh: 0/);
  assert.equal(base.orders[0].customer, null);
});

test("legacy queued receipts recover payment date and member without changing stored records", () => {
  const base = fixture();
  const row = make(base, {
    ...payload("legacy-member"),
    memberId: "member-one",
    memberName: "Member lama",
  });
  row.order.business_date = "2020-01-01";
  delete row.order.paid_date;
  delete row.order.member_id;
  delete row.order.member_name;
  const original = structuredClone(row);
  const receipt = localCheckoutReceipt(row);
  assert.equal(receipt.paid_date, row.payload.date);
  assert.match(memberReceipt(receipt), /Member lama/);
  assert.match(memberReceipt(receipt), /Poin menunggu konfirmasi pusat/);
  const projected = projectCheckoutState(base, [row]);
  assert.equal(projected.orders[0].paid_date, row.payload.date);
  assert.equal(dailySettlement(projected, "a").total, 12000);
  assert.deepEqual(row, original);
  receipt.member_name = "Berubah";
  assert.deepEqual(row, original);
});

test("rounded local payment of an existing order keeps its promotion and reservation", () => {
  const state = fixture();
  state.cashRoundingVersion = 153;
  const existing = {
    id: "existing-rounded",
    store_id: "a",
    business_date: today(),
    status: "queued",
    payment_status: "unpaid",
    subtotal: 520321,
    total: 512321,
    discount: { amount: 8000 },
    lines: [{ productId: "water", itemType: "direct", qty: 1, price: 520321 }],
    reserved: { "product:water": { qty: 1, pieces: 0 } },
  };
  state.orders.push(existing);
  const row = make(
    state,
    {
      ...payload("pay-rounded", [], 512000),
      orderId: existing.id,
      cashDown500: true,
    },
    "order_pay",
  );
  assert.equal(row.order.total, 512000);
  assert.equal(row.order.cash_rounding, -321);
  assert.equal(row.order.cash_rounding_rule, "down500");
  assert.deepEqual(row.order.discount, existing.discount);
  assert.deepEqual(row.order.lines, existing.lines);
  assert.deepEqual(row.order.reserved, existing.reserved);
  const projected = projectCheckoutState(state, [row]);
  assert.equal(stock(projected, "product:water"), stock(state, "product:water"));
  assert.equal(projected.cashierShiftEntries[0].amount, 512000);
  assert.equal(existing.total, 512321);
  delete existing.subtotal;
  delete existing.discount;
  const legacy = make(
    state,
    {
      ...payload("pay-legacy-base", [], 512000),
      orderId: existing.id,
      cashDown500: true,
    },
    "order_pay",
  );
  assert.equal(legacy.order.subtotal, 512321);
  assert.equal(legacy.order.total, 512000);
  assert.equal(legacy.order.cash_rounding, -321);
});

test("review transactions retain stock reservation and cannot silently disappear from local totals", () => {
  const base = fixture();
  const row = { ...make(base), status: "review", lastError: "Harga berubah di pusat" };
  const projected = projectCheckoutState(base, [row]);
  assert.equal(stock(projected, "product:water"), 4);
  assert.equal(projected.orders[0].localSync, "review");
  assert.equal(projected.cashierShiftEntries.length, 1);
  assert.equal(projected.cashierShiftEntries[0].amount, 12000);
});
