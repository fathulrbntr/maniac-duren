import test from "node:test";
import assert from "node:assert/strict";
import { batchReports } from "../pos/inventory/batch-report.mjs";
import { cashFlowSheets } from "../pos/transaksi/cash-flow.mjs";
import { depositTotals } from "../pos/transaksi/cash-deposits.mjs";
import { depositPanel } from "../pos/transaksi/cash-deposits-ui.mjs";
import { applySupplyResponse } from "../pos/sistem/warehouse-flow.mjs";
import { salesReport } from "../pos/laporan/reports.mjs";

test("wholesale units attribute recovered and mixed production revenue to their real suppliers", () => {
  const state = {
    stores: [{ id: "branch", name: "Cabang" }],
    suppliers: [
      { id: "a", name: "Supplier A" },
      { id: "b", name: "Supplier B" },
    ],
    products: [{ id: "pack", name: "Olahan durian" }],
    lots: [],
    unitLots: [
      { id: "input-a", supplierId: "a", qty: 0, receivedQty: 10, unitCost: 1000 },
      { id: "input-b", supplierId: "b", qty: 0, receivedQty: 10, unitCost: 2000 },
      { id: "output", qty: 1, receivedQty: 2, unitCost: 15000 },
    ],
    origins: [
      {
        lot_id: "output",
        inputs: [
          { lotId: "input-a", qty: 10 },
          { lotId: "input-b", qty: 10 },
        ],
      },
    ],
    sales: [
      {
        id: "invoice",
        date: "2026-12-05",
        storeId: "branch",
        total: 20000,
        sourceType: "wholesale",
        lines: [
          {
            kind: "unit",
            lotId: "output",
            productId: "pack",
            qty: 1,
            unit: "pcs",
            total: 20000,
            unitCost: 15000,
          },
        ],
      },
    ],
  };
  const filters = { from: "2026-12-05", to: "2026-12-05", store: "branch" };
  const mixed = salesReport(state, filters).suppliers;
  assert.equal(mixed.length, 2);
  assert.deepEqual(mixed.map((row) => [row.supplierId, row.revenue]).sort(), [
    ["a", 6666.67],
    ["b", 13333.33],
  ]);
  assert(mixed.every((row) => row.method === "Alokasi bahan"));
  state.origins[0].inputs = [{ lotId: "input-a", qty: 10 }];
  const single = salesReport(state, filters).suppliers;
  assert.equal(single.length, 1);
  assert.equal(single[0].supplierId, "a");
  assert.equal(single[0].revenue, 20000);
  assert.equal(single[0].method, "Langsung");
});

test("wholesale processed packs retain original fruit cost and do not create fruit kg sales", () => {
  const state = {
    stores: [{ id: "branch" }],
    lots: [
      {
        id: "fruit",
        storeId: "branch",
        date: "2026-12-05",
        kg: 0,
        pieces: 0,
        receivedKg: 10,
        unitCost: 50000,
      },
    ],
    unitLots: [
      {
        id: "packs",
        storeId: "branch",
        qty: 2,
        receivedQty: 4,
        unitCost: 125000,
        kind: "waste",
      },
    ],
    origins: [{ lot_id: "packs", inputs: [{ lotId: "fruit", qty: 10 }] }],
    sales: [
      {
        id: "sale",
        sourceType: "wholesale",
        lines: [
          {
            kind: "unit",
            lotId: "packs",
            qty: 2,
            unit: "pcs",
            total: 300000,
            unitCost: 125000,
          },
        ],
      },
    ],
    events: [{ id: "dispatch", action: "wholesale_sale" }],
    journal: [{ event_id: "dispatch", lot_id: "packs", store_id: "branch", qty: -2 }],
  };
  const [report] = batchReports(state);
  assert.equal(report.soldEquivalent, 5);
  assert.equal(report.remainingEquivalent, 5);
  assert.equal(report.cogs, 250000);
  assert.equal(report.allocatedRevenue, 300000);
  assert.equal(report.soldKg, 0);
  assert.equal(report.soldPieces, 0);
  assert.equal(report.untraced, 0);
  const [staff] = batchReports({ ...state, access: { finance: false }, sales: [] });
  assert.equal(staff.soldEquivalent, 5);
  assert.equal(staff.untraced, 0);
});

test("collection cash flow uses receipt dates and leaves invoice revenue out of deposits", () => {
  const report = {
    turnoverDepositVersion: 138,
    wholesaleDepositVersion: 162,
    branchStockVersion: 132,
    receivables: { branch_wholesale: 50000 },
    rows: [
      { kind: "sale", is_cash: true, opening: 0, amount: 10000 },
      {
        kind: "branch_wholesale_collection",
        is_cash: true,
        opening: 5000,
        amount: 20000,
      },
      { kind: "branch_wholesale_collection", is_cash: false, opening: 0, amount: 15000 },
      { kind: "branch_wholesale_invoice", is_cash: false, opening: 0, amount: 90000 },
      { kind: "deposit", is_cash: true, opening: 0, amount: 40000 },
    ],
  };
  const sheets = cashFlowSheets(report, "branch", "2026-12-05", "2026-12-05");
  const store = sheets.find((sheet) => sheet.name === "Transaksi Toko");
  assert.equal(
    store.rows.find(([label]) => label === "Penerimaan wajib setor pada periode ini")[1],
    45000,
  );
  assert.equal(store.rows.at(-1)[1], 10000);
  assert.equal(
    sheets.find((sheet) => sheet.name === "PT. Altara Rasa Nusantara").rows[0][1],
    40000,
  );
  assert.equal(
    sheets.find((sheet) => sheet.name === "Wholesale cabang").rows[1][1],
    35000,
  );
});

test("server payment delta replaces one branch deposit balance and UI explains collections", () => {
  const old = {
    storeId: "a",
    netCash: 10000,
    netSales: 10000,
    salesToday: 10000,
    deposited: 0,
    pending: 10000,
    count: 0,
  };
  const unrelated = { ...old, storeId: "b" };
  const next = {
    ...old,
    wholesaleCollected: 40000,
    wholesaleToday: 35000,
    receiptsTotal: 50000,
    receiptsToday: 45000,
    pending: 50000,
  };
  const state = {
    cashDepositVersion: 92,
    stores: [
      { id: "a", name: "Cabang A" },
      { id: "b", name: "Cabang B" },
    ],
    cashDepositSummary: [old, unrelated],
  };
  const merged = applySupplyResponse(state, {
    supplyDelta: true,
    cashDepositSummary: [next],
    event: { id: "payment" },
  });
  assert.equal(merged.cashDepositSummary.length, 2);
  assert.equal(
    merged.cashDepositSummary.find((row) => row.storeId === "b"),
    unrelated,
  );
  assert.equal(depositTotals(merged, "a").pending, 50000);
  assert.equal(depositTotals(merged, "a").receiptsToday, 45000);
  assert.equal(depositTotals(merged, "a").salesToday, 10000);
  assert.equal(depositTotals(state, "a").receiptsToday, 10000);
  const markup = depositPanel(merged, "a");
  assert.match(markup, /Penerimaan hari ini/);
  assert.match(markup, /pembayaran wholesale yang sudah diterima cabang/);
  assert.match(markup, /Piutang wholesale yang belum dibayar tidak dihitung/);
});
