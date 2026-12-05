import { test } from "node:test";
import assert from "node:assert/strict";
import { batchReports } from "../pos/inventory/batch-report.mjs";
import { batchProfit, batchProfitTotals } from "../pos/inventory/batch-profit.mjs";
import { costCatalog } from "../pos/produk/cost-prices.mjs";
import { costPriceSummary } from "../pos/produk/cost-prices-ui.mjs";
import { dashboardReport, inventoryAssets } from "../pos/laporan/dashboard-report.mjs";
import { sources } from "../pos/transaksi/finance.mjs";
import { openFruitHistory } from "../pos/perangkat/fruit-history-ui.mjs";
import { historyRows } from "../pos/transaksi/history-ui.mjs";
import { inventorySnapshot } from "../pos/inventory/office-inventory.mjs";
import { checkOrder } from "../pos/cashier/order-stock.mjs";
import {
  batchReportSheets,
  expenseReport,
  marginReport,
  salesReport,
  stockReport,
} from "../pos/laporan/reports.mjs";

const day = "2026-12-03",
  nextDay = "2026-12-04";
const filter = { from: day, to: nextDay, store: "" };
const codes = ["92010312260000010013002000", "92010312260000020013003000"];
function state() {
  const fruit = {
    id: "opening-fruit",
    productId: "fruit",
    storeId: "a",
    supplierId: null,
    date: day,
    kind: "opening",
    openingStockId: "opening-fruit",
    openingStatus: "posted",
    quality: "ready",
    receivedKg: 5,
    receivedPieces: 2,
    kg: 5,
    pieces: 2,
    unitCost: 50000,
    supplierUnitCost: 50000,
    totalCost: 250000,
    purchaseCost: 250000,
    shippingCost: 0,
  };
  const unit = {
    id: "opening-unit",
    productId: "unit",
    storeId: "a",
    supplierId: null,
    date: day,
    kind: "opening",
    openingStockId: "opening-unit",
    openingStatus: "posted",
    receivedQty: 10,
    qty: 10,
    unit: "pcs",
    unitCost: 2000,
    supplierUnitCost: 2000,
    totalCost: 20000,
  };
  return {
    access: { backoffice: true, finance: true, reports: true, trace: true },
    stores: [
      { id: "a", name: "Cabang A" },
      { id: "b", name: "Cabang B" },
    ],
    suppliers: [],
    products: [
      {
        id: "fruit",
        name: "Durian",
        sku: "D13",
        barcode: "0013",
        itemType: "fruit",
        stockUnit: "kg_butir",
        priceKg: 100000,
      },
      {
        id: "unit",
        name: "Es krim",
        sku: "ES",
        itemType: "direct",
        stockUnit: "pcs",
        salePrice: 5000,
      },
    ],
    lots: [fruit],
    unitLots: [unit],
    warehouseVersion: 107,
    fruitTrackingVersion: 101,
    orderStockVersion: 11,
    fruitUnits: codes.map((barcode, i) => ({
      barcode,
      grams: (i + 2) * 1000,
      lotId: fruit.id,
      receiptLotId: fruit.id,
      productId: "fruit",
      storeId: "a",
      status: "available",
    })),
    orders: [],
    sales: [],
    expenses: [],
    money: [],
    origins: [],
    events: [fruit, unit].map((l) => ({
      id: l.id,
      action: "opening_stock_create",
      business_date: day,
    })),
    journal: [fruit, unit].map((l) => ({
      event_id: l.id,
      lot_id: l.id,
      product_id: l.productId,
      store_id: "a",
      supplier_id: null,
      qty: l.kg ?? l.qty,
      pieces: l.pieces ?? 0,
      unit: l.unit || "kg",
    })),
  };
}
function lines() {
  return [
    {
      lineId: "fruit-line",
      productId: "fruit",
      itemType: "fruit",
      lotId: "opening-fruit",
      barcode: codes[0],
      kg: 2,
      pieces: 1,
      qty: 2,
      unit: "KG",
      price: 100000,
    },
    {
      lineId: "unit-line",
      productId: "unit",
      itemType: "direct",
      qty: 3,
      unit: "pcs",
      price: 5000,
    },
  ];
}
const physical = (s, productId, f = filter) =>
  stockReport(s, f).rows.find((r) => r.productId === productId);

test("posted opening stock is sellable inventory and capital without purchase, cash or unknown expense", () => {
  const s = state(),
    before = structuredClone(s);
  assert.equal(checkOrder(s, "a", lines(), day).ok, true);
  assert.equal(
    inventorySnapshot(s).find((r) => r.product.id === "fruit").balance.onHand,
    5,
  );
  assert.equal(inventoryAssets(s).total, 270000);
  const expenses = expenseReport(s, filter);
  assert.deepEqual(
    [expenses.total, expenses.purchases, expenses.operating, expenses.unknown],
    [0, 0, 0, 0],
  );
  assert.equal(marginReport(s, filter).result, 0);
  assert.equal(dashboardReport(s, filter).financial.result, 0);
  const stock = physical(s, "fruit");
  assert.deepEqual(
    [stock.opening, stock.incoming, stock.other, stock.closing],
    [0, 5, 0, 5],
  );
  const batch = batchReports(s)[0];
  assert.equal(batch.remainingCost, 250000);
  assert.equal(batch.untraced, 0);
  const costs = costCatalog(s, "a").find((r) => r.product.id === "fruit").batches;
  assert.deepEqual(
    [costs[0].source, costs[0].price, costs[0].perPiece],
    ["Stok awal", 50000, 125000],
  );
  const history = historyRows(s, "a", "backoffice");
  assert.equal(history.length, 2);
  assert(
    history.every(
      (r) => r.type === "Stok" && r.title === "Stok awal" && r.amount == null,
    ),
  );
  assert(history[0].details.some(([key]) => key === "Dokumen stok awal"));
  assert.deepEqual(s, before);

  // A missing opening cost is not an unknown purchase; actual receipts retain their warning.
  s.lots[0].unitCost = null;
  s.lots[0].totalCost = null;
  s.lots.push({
    ...before.lots[0],
    id: "purchase",
    kind: "purchase",
    openingStockId: undefined,
    openingStatus: undefined,
    unitCost: null,
    totalCost: null,
  });
  assert.equal(expenseReport(s, filter).unknown, 1);
  assert.deepEqual(
    expenseReport(s, filter).rows.map((r) => r.id),
    ["purchase"],
  );
});

test("opening costs and source survive transfer, sale, recipe ancestry and full return", () => {
  const s = state();
  const root = s.lots[0];
  const child = {
    ...root,
    id: "transfer-fruit",
    sourceLotId: root.id,
    storeId: "b",
    receivedKg: 3,
    receivedPieces: 1,
    kg: 3,
    pieces: 1,
  };
  delete child.kind;
  delete child.openingStockId;
  delete child.openingStatus;
  root.kg = 0;
  root.pieces = 0;
  s.lots.push(child);
  s.unitLots[0].qty = 7;
  s.orders.push({
    id: "sale",
    store_id: "a",
    status: "paid",
    payment_status: "paid",
    paid_date: day,
    payment: "Tunai",
    total: 215000,
    subtotal: 215000,
    lines: lines(),
    consumption: [
      { lineId: "fruit-line", lotId: root.id, qty: 2, unitCost: 50000 },
      { lineId: "unit-line", lotId: "opening-unit", qty: 3, unitCost: 2000 },
    ],
  });
  assert.deepEqual(sources(s, child.id, 3), [
    { supplierId: null, cost: 150000, recovered: false, openingStockId: root.id },
  ]);
  assert.equal(
    costCatalog(s, "b").find((r) => r.product.id === "fruit").batches[0].source,
    "Stok awal",
  );
  assert.equal(salesReport(s, filter).suppliers[0].name, "Stok awal");
  assert.equal(salesReport(s, filter).suppliers[0].revenue, 215000);
  const margin = marginReport(s, filter);
  assert.deepEqual(
    [margin.revenue, margin.cogs, margin.result, margin.unknown],
    [215000, 106000, 109000, 0],
  );
  const batch = batchReports(s)[0];
  assert.deepEqual(
    [batch.untraced, batch.cogs, batch.remainingCost],
    [0, 100000, 150000],
  );
  assert.equal(inventoryAssets(s).total, 164000);
  assert.equal(expenseReport(s, filter).total, 0);

  const derived = {
    ...s,
    unitLots: [...s.unitLots, { id: "processed", kind: "production", receivedQty: 2 }],
    origins: [{ lot_id: "processed", inputs: [{ lotId: child.id, qty: 1 }] }],
  };
  assert.deepEqual(sources(derived, "processed", 1), [
    { supplierId: null, cost: 25000, recovered: false, openingStockId: root.id },
  ]);

  const sale = s.orders[0];
  sale.status = "cancelled";
  sale.payment_status = "refunded";
  sale.void_meta = { returned: sale.consumption.map((c) => ({ ...c })), date: nextDay };
  root.kg = 2;
  root.pieces = 1;
  s.unitLots[0].qty = 10;
  assert.equal(marginReport(s, filter).result, 0);
  assert.equal(inventoryAssets(s).total, 270000);
  const returned = batchReports(s)[0];
  assert.deepEqual(
    [returned.untraced, returned.cogs, returned.lossCost, returned.remainingCost],
    [0, 0, 0, 250000],
  );
});

test("voided opening reverses period input without waste, COGS, purchase or untraced batch", () => {
  const s = state();
  for (const lot of [...s.lots, ...s.unitLots]) {
    lot.openingStatus = "voided";
    if (lot.kg != null) {
      lot.kg = 0;
      lot.pieces = 0;
    } else lot.qty = 0;
    const id = "void-" + lot.id;
    s.events.push({ id, action: "opening_stock_void", business_date: nextDay });
    const initial = s.journal.find((j) => j.lot_id === lot.id);
    s.journal.push({
      ...initial,
      event_id: id,
      qty: -initial.qty,
      pieces: -initial.pieces,
    });
  }
  for (const unit of s.fruitUnits) unit.status = "void";
  assert.equal(physical(s, "fruit", { ...filter, to: day }).closing, 5);
  const onVoid = physical(s, "fruit", { ...filter, from: nextDay });
  assert.deepEqual(
    [
      onVoid.opening,
      onVoid.incoming,
      onVoid.sold,
      onVoid.loss,
      onVoid.other,
      onVoid.closing,
    ],
    [5, -5, 0, 0, 0, 0],
  );
  assert.equal(physical(s, "fruit").incoming, 0);
  assert.equal(inventoryAssets(s).total, 0);
  const batch = batchReports(s)[0],
    profit = batchProfit(s, batch);
  assert.equal(batch.root.receivedKg, 5);
  assert.equal(batch.root.totalCost, 250000);
  assert.equal(batch.journal.length, 2);
  assert.deepEqual(
    [batch.untraced, batch.totalCost, batch.cogs, batch.lossCost, batch.adjustmentCost],
    [0, 0, 0, 0, -0],
  );
  assert.deepEqual([profit.realized, profit.capital, profit.projected], [0, 0, 0]);
  assert.equal(batchProfitTotals(s, [batch]).incomplete, 0);
  assert.deepEqual(
    [
      expenseReport(s, filter).total,
      expenseReport(s, filter).unknown,
      marginReport(s, filter).result,
    ],
    [0, 0, 0],
  );
  const history = historyRows(s, "a", "backoffice");
  assert.equal(history.length, 4);
  assert.equal(history.filter((r) => r.title === "Pembatalan stok awal").length, 2);
  assert.equal(
    history.reduce((n, r) => n + (r.amount > 0 ? r.amount : 0), 0),
    0,
  );
  assert.equal(
    history.reduce((n, r) => n + (r.amount < 0 ? -r.amount : 0), 0),
    0,
  );
  const exported = batchReportSheets(s, filter)[0];
  assert.equal(
    exported.rows[0][exported.headers.indexOf("Status")],
    "Stok awal dibatalkan",
  );
  assert.equal(exported.rows[0][exported.headers.indexOf("Modal awal")], 0);
  const costs = costCatalog(s).find((r) => r.product.id === "fruit").batches;
  assert.equal(costs.length, 1);
  assert.equal(costs[0].price, 50000);
  assert.match(costs[0].source, /dibatalkan/);
  assert.deepEqual(costPriceSummary(costs), {
    price: "Belum tersedia",
    source: "Stok awal dibatalkan",
  });
  const ordinary = {
    ...costs[0],
    cancelled: false,
    source: "Pembelian",
    price: 30000,
    perPiece: 75000,
  };
  assert.match(costPriceSummary([...costs, ordinary]).price, /30.000/);
  assert.doesNotMatch(costPriceSummary([...costs, ordinary]).price, /50.000/);
  s.access.finance = false;
  assert.equal(batchReports(s)[0].untraced, 0);
});

test("known opening labels stay separate from unknown suppliers and fruit trace retains full barcode", async () => {
  const s = state();
  const original = s.lots[0];
  s.lots.push({ ...original, id: "unknown", kind: undefined, openingStockId: undefined });
  s.sales = [original.id, "unknown"].map((lotId, i) => ({
    id: "sale-" + i,
    date: day,
    storeId: "a",
    total: 100000,
    lines: [{ lotId, productId: "fruit", kg: 1, pieces: 1, total: 100000, unit: "KG" }],
  }));
  const supplierRows = salesReport(s, filter).suppliers;
  assert.equal(supplierRows.length, 2);
  assert.deepEqual(
    new Set(supplierRows.map((r) => r.name)),
    new Set(["Stok awal", "Belum terpetakan"]),
  );
  assert.deepEqual(sources(s, "unknown", 1), [
    { supplierId: null, cost: 50000, recovered: false },
  ]);
  let body;
  await openFruitHistory(s, codes[0], {
    rpc: async (rpc, payload) => {
      assert.equal(rpc, "pos_fruit_history");
      assert.deepEqual(payload, { code: codes[0] });
      return [
        {
          at: day + "T01:00:00Z",
          action: "opening_stock_create",
          toStatus: "available",
          storeId: "a",
        },
        {
          at: nextDay + "T01:00:00Z",
          action: "opening_stock_void",
          toStatus: "void",
          storeId: "a",
        },
      ];
    },
    modal: (_title, html) => {
      body = html;
      return {
        classList: { add() {} },
        querySelector: (selector) => (selector === "form" ? {} : null),
        close() {},
      };
    },
  });
  assert.match(body, /Stok awal/);
  assert.match(body, /Pembatalan stok awal/);
  assert.match(body, /Dibatalkan/);
  assert.doesNotMatch(body, /koreksi penerimaan/);
  assert(body.includes(codes[0]));
});
