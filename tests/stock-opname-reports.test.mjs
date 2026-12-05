import { test } from "node:test";
import assert from "node:assert/strict";
import { financialSummary } from "../pos/transaksi/finance.mjs";
import { batchReports } from "../pos/inventory/batch-report.mjs";
import { batchProfit, batchProfitTotals } from "../pos/inventory/batch-profit.mjs";
import { stockReport, transactions } from "../pos/laporan/reports.mjs";
import { dashboardReport } from "../pos/laporan/dashboard-report.mjs";

const day = "2026-12-03";
const filter = { from: day, to: day, store: "s" };
const state = () => ({
  stores: [
    { id: "s", name: "Cabang" },
    { id: "other", name: "Lain" },
  ],
  products: [
    {
      id: "fruit",
      name: "Durian",
      stockUnit: "kg_butir",
      itemType: "fruit",
      priceKg: 200,
      pricePiece: 500,
    },
  ],
  suppliers: [{ id: "supplier", name: "Supplier" }],
  lots: [
    {
      id: "batch",
      storeId: "s",
      productId: "fruit",
      supplierId: "supplier",
      date: day,
      quality: "ready",
      receivedKg: 10,
      receivedPieces: 5,
      kg: 7,
      pieces: 4,
      unitCost: 100,
    },
  ],
  unitLots: [],
  orders: [],
  sales: [],
  expenses: [],
  events: [
    { id: "received", action: "receipt", business_date: day },
    { id: "opname", action: "stock_opname_approve", business_date: day },
  ],
  journal: [
    {
      event_id: "received",
      lot_id: "batch",
      product_id: "fruit",
      store_id: "s",
      qty: 10,
      pieces: 5,
      unit: "kg",
    },
    {
      event_id: "opname",
      lot_id: "batch",
      product_id: "fruit",
      store_id: "s",
      qty: -3,
      pieces: -1,
      unit: "kg",
    },
  ],
  money: [
    { event_id: "opname", store_id: "s", category: "adjustment", revenue: 0, cost: 300 },
  ],
});

test("stock opname shortage affects financial and dashboard result without sales, reject or waste", () => {
  const s = state(),
    original = structuredClone(s);
  const tx = transactions(s);
  const { totals } = financialSummary(s, filter, tx);
  assert.equal(tx.length, 0);
  assert.equal(totals.gross, 0);
  assert.equal(totals.loss, 0);
  assert.equal(totals.adjustment, 300);
  assert.equal(totals.result, -300);
  assert.equal(totals.unknownAdjustment, 0);
  const stock = stockReport(s, filter).rows[0];
  assert.equal(stock.sold, 0);
  assert.equal(stock.rejected, 0);
  assert.equal(stock.loss, 0);
  assert.equal(stock.other, -3);
  assert.equal(stock.closing, 7);
  const report = batchReports(s)[0],
    profit = batchProfit(s, report);
  assert.equal(report.adjustedEquivalent, -3);
  assert.equal(report.untraced, 0);
  assert.equal(report.lossCost, 0);
  assert.equal(report.adjustmentCost, 300);
  assert.equal(report.soldEquivalent, 0);
  assert.equal(profit.adjustment, 300);
  assert.equal(profit.realized, -300);
  assert.equal(batchProfitTotals(s, [report]).adjustment, 300);
  const dashboard = dashboardReport(s, filter);
  assert.equal(dashboard.financial.result, -300);
  assert.equal(dashboard.financial.adjustment, 300);
  assert.deepEqual(s, original);
});

test("finding stock reverses prior adjustment, retains costs, and supports signed period gains", () => {
  const s = state();
  s.lots[0].kg = 10;
  s.lots[0].pieces = 5;
  s.events.push({
    id: "found",
    action: "stock_opname_approve",
    business_date: "2026-12-04",
  });
  s.journal.push({ ...s.journal[1], event_id: "found", qty: 3, pieces: 1 });
  s.money.push({ ...s.money[0], event_id: "found", cost: -300 });
  const nextDay = { ...filter, from: "2026-12-04", to: "2026-12-04" };
  assert.equal(financialSummary(s, nextDay, []).totals.adjustment, -300);
  assert.equal(financialSummary(s, nextDay, []).totals.result, 300);
  assert.equal(financialSummary(s, { ...filter, to: "2026-12-04" }, []).totals.result, 0);
  const report = batchReports(s)[0];
  assert.equal(report.untraced, 0);
  assert.equal(report.adjustedEquivalent, 0);
  assert.equal(batchProfit(s, report).realized, 0);
  assert.equal(report.soldEquivalent, 0);
  assert.equal(report.lostEquivalent, 0);
});

test("unknown cost or event date keeps financial results incomplete, and store filters isolate adjustments", () => {
  const s = state();
  s.money.push({ ...s.money[0], store_id: "other", cost: 800 });
  assert.equal(financialSummary(s, filter, []).totals.result, -300);
  assert.equal(
    financialSummary(s, { ...filter, store: "other" }, []).totals.result,
    -800,
  );
  s.money[0].cost = null;
  let totals = financialSummary(s, filter, []).totals;
  assert.equal(totals.adjustment, null);
  assert.equal(totals.result, null);
  assert.equal(totals.unknownAdjustment, 1);
  s.money[0].cost = 300;
  s.events = s.events.filter((e) => e.id !== "opname");
  totals = financialSummary(s, filter, []).totals;
  assert.equal(totals.result, null);
  assert.equal(totals.unknownAdjustment, 1);
});

test("non-finance physical batch reconciliation includes opname without exposing sale data", () => {
  const s = state();
  s.access = { finance: false, trace: true };
  s.money = [];
  const report = batchReports(s)[0];
  assert.equal(report.untraced, 0);
  assert.equal(report.adjustedEquivalent, -3);
  assert.equal(report.soldEquivalent, 0);
  assert.equal(report.lostEquivalent, 0);
});
