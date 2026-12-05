import assert from "node:assert/strict";
import { test } from "node:test";
import { today, money } from "../pos/sistem/core.mjs";
import { sumProducts } from "../pos/sistem/decimal-totals.mjs";
import { saleReceiptTable } from "../pos/perangkat/receipt-layout.mjs";
import { dailySettlement } from "../pos/cashier/settlement.mjs";
import { settlementReceiptHTML } from "../pos/cashier/settlement-ui.mjs";
import { salesReport, reportSheets, transactions } from "../pos/laporan/reports.mjs";
import { dashboardReport } from "../pos/laporan/dashboard-report.mjs";
import { dashboardPrintHTML } from "../pos/laporan/dashboard-print.mjs";
import { documentPrint } from "../pos/laporan/documents-ui.mjs";
import { applyDocumentDemo, readDemoDocument } from "../pos/laporan/documents-demo.mjs";
import { customerSnapshot } from "../pos/perangkat/customer-display-channel.mjs";
import { recordShiftDemo, shiftSummary } from "../pos/cashier/cashier-shifts.mjs";
import { Node } from "./variant-dom.mjs";

const day = today();
const plainOrder = (extra = {}) => ({
  id: "cash-sale",
  store_id: "branch",
  business_date: day,
  paid_date: day,
  cashierId: "cashier",
  status: "paid",
  payment_status: "paid",
  payment: "Tunai",
  subtotal: 512321,
  total: 512000,
  paid: 600000,
  cash_rounding: -321,
  cash_rounding_rule: "down500",
  lines: [{ productId: "p", name: "Produk A", unit: "pcs", qty: 1, price: 512321 }],
  ...extra,
});
const promotedOrder = () =>
  plainOrder({
    subtotal: 532642,
    discount: { name: "Promo kasir", amount: 10000, discountId: "promotion" },
    lines: [
      {
        productId: "p",
        name: "Produk A",
        unit: "pcs",
        qty: 1,
        price: 300321,
        lineDiscount: {
          id: "line-promo",
          name: "Promo produk",
          kind: "amount",
          value: 10321,
          amount: 10321,
        },
      },
      { productId: "q", name: "Produk B", unit: "pcs", qty: 1, price: 232321 },
    ],
  });
const stateFor = (...orders) => ({
  me: { id: "cashier", name: "Kasir A", role: "owner" },
  access: { reports: true, sell: true },
  stores: [{ id: "branch", name: "Cabang A" }],
  products: [
    { id: "p", name: "Produk A" },
    { id: "q", name: "Produk B" },
  ],
  lots: [],
  unitLots: [],
  sales: [],
  events: [],
  journal: [],
  expenses: [],
  orders,
});
const range = { from: day, to: day, store: "branch" };
const receiptRows = (markup) => {
  const root = new Node();
  root.innerHTML = markup;
  return new Map(
    root
      .querySelectorAll(".receipt-totals tr")
      .filter((row) => row.querySelector("th"))
      .map((row) => [
        row.querySelector("th").textContent,
        row.querySelector("td").textContent,
      ]),
  );
};

test("saved cash rounding prints separately and historical/noncash receipts keep their saved amount", () => {
  const order = plainOrder(),
    before = structuredClone(order);
  const rows = receiptRows(saleReceiptTable(order));
  assert.equal(rows.get("Subtotal"), money(512321));
  assert.equal(rows.get("Pembulatan"), money(-321));
  assert.equal(rows.get("Total"), money(512000));
  assert.equal(rows.get("Kembalian"), money(88000));
  assert(![...rows.keys()].some((key) => key.startsWith("Diskon")));
  assert.deepEqual(order, before);
  for (const payment of ["Tunai", "QRIS", "Transfer", "Debit"]) {
    const old = plainOrder({ payment, total: 512321 });
    delete old.cash_rounding;
    delete old.cash_rounding_rule;
    const saved = receiptRows(saleReceiptTable(old));
    assert.equal(saved.get("Total"), money(512321));
    assert(
      !saved.has("Pembulatan"),
      "Printing never applies a new policy to saved history",
    );
  }
});

test("promotional discounts, rounding, net product allocation and export reconcile independently", () => {
  const state = stateFor(promotedOrder()),
    before = structuredClone(state);
  const receipt = receiptRows(saleReceiptTable(state.orders[0]));
  assert.equal(receipt.get("Diskon produk"), "−" + money(10321));
  assert.equal(receipt.get("Diskon Promo kasir"), "−" + money(10000));
  assert.equal(receipt.get("Pembulatan"), money(-321));
  const recap = dailySettlement(state, "branch", { date: day, refreshed: true });
  assert.equal(recap.gross, 532642);
  assert.equal(recap.discounts, 20321);
  assert.equal(recap.rounding, -321);
  assert.equal(recap.total, 512000);
  assert.equal(sumProducts(recap.products.map((p) => [p.revenue])), recap.total);
  assert.equal(sumProducts(recap.payments.map((p) => [p.total])), recap.total);
  const printed = receiptRows(settlementReceiptHTML(recap));
  assert.equal(printed.get("Diskon"), "−" + money(20321));
  assert.equal(printed.get("Pembulatan"), money(-321));
  const sales = salesReport(state, range);
  assert.equal(sales.rounding, -321);
  assert.equal(sales.total, 512000);
  assert.equal(sumProducts(sales.products.map((p) => [p.revenue])), sales.total);
  assert.equal(sumProducts(sales.suppliers.map((p) => [p.revenue])), sales.total);
  const detail = reportSheets(state, range).find(
    (sheet) => sheet.name === "Pembulatan tunai",
  );
  assert.deepEqual(detail.rows, [[day, "cash-sale", "Cabang A", 512321, -321, 512000]]);
  const dashboard = dashboardReport(state, range);
  assert.equal(dashboard.rounding, -321);
  assert.equal(dashboard.roundingCount, 1);
  assert.equal(sumProducts(dashboard.discounts.map((row) => [row.revenue])), 20321);
  assert.match(dashboardPrintHTML(state, dashboard), /Pembulatan tunai/);
  delete state.orders[0].discount;
  const fallback = dashboardReport(state, range);
  assert.equal(
    fallback.discounts.find((row) => row.name === "Diskon transaksi").revenue,
    10000,
  );
  state.orders[0].discount = before.orders[0].discount;
  assert.deepEqual(
    state,
    before,
    "Reporting never rewrites saved transaction or inventory data",
  );
});

test("cash below Rp500 remains a paid zero-total sale, with rounding distinct from a free promotion", () => {
  const order = plainOrder({
    subtotal: 499,
    total: 0,
    paid: 500,
    cash_rounding: -499,
    lines: [{ productId: "p", name: "Produk A", unit: "pcs", qty: 1, price: 499 }],
  });
  const rows = receiptRows(saleReceiptTable(order));
  assert.equal(rows.get("Pembulatan"), money(-499));
  assert.equal(rows.get("Total"), money(0));
  assert.equal(rows.get("Kembalian"), money(500));
  const state = stateFor(order),
    report = dailySettlement(state, "branch", { date: day, refreshed: true });
  assert.equal(report.count, 1);
  assert.equal(report.products[0].qty, 1);
  assert.equal(report.products[0].revenue, 0);
  assert.equal(report.rounding, -499);
  assert.equal(report.discounts, 0);
  assert.deepEqual(report.payments, [{ name: "Tunai", count: 1, total: 0 }]);
  assert.equal(dashboardReport(state, range).discounts.length, 0);
});

test("void and cash drawer refund use the saved final total once", () => {
  const order = promotedOrder(),
    state = stateFor(order);
  state.cashierShiftVersion = 83;
  state.cashierShifts = [
    {
      id: "shift",
      storeId: "branch",
      cashierId: "cashier",
      openingCash: 100000,
      revision: 0,
    },
  ];
  recordShiftDemo(state, { orders: [] }, "order_create", { id: order.id });
  assert.equal(state.cashierShiftEntries[0].amount, 512000);
  assert.equal(shiftSummary(state, state.cashierShifts[0]).expectedCash, 612000);
  const before = structuredClone(state);
  Object.assign(order, { status: "cancelled", payment_status: "refunded" });
  recordShiftDemo(state, before, "order_void", { orderId: order.id });
  const drawer = shiftSummary(state, state.cashierShifts[0]);
  assert.equal(drawer.cashRefunds, 512000);
  assert.equal(drawer.expectedCash, 100000);
  const recap = dailySettlement(state, "branch", { date: day, refreshed: true });
  assert.equal(recap.total, 0);
  assert.equal(recap.rounding, 0);
  assert.equal(recap.discounts, 0);
  assert.equal(recap.voidCount, 1);
  assert.equal(recap.voidTotal, 512000);
});

test("invoice snapshots retain rounding and distinguish gross versus item-net line discounts", () => {
  const state = stateFor(promotedOrder());
  Object.assign(state, {
    access: { ...state.access, finance: true },
    stockDemo: { sessionId: "demo" },
    documents: [],
    adminEvents: [],
  });
  applyDocumentDemo(state, "document_save", {
    id: "save",
    documentId: "invoice",
    storeId: "branch",
    kind: "INV",
    date: day,
    version: 0,
    body: { sourceType: "order", sourceId: "cash-sale", party: "Pelanggan" },
  });
  applyDocumentDemo(state, "document_issue", {
    id: "issue",
    documentId: "invoice",
    storeId: "branch",
    version: state.documents[0].version,
  });
  const invoice = readDemoDocument(state, "pos_document_get", { document_id: "invoice" });
  assert.equal(invoice.total, 512000);
  assert.equal(invoice.body.cash_rounding, -321);
  assert.equal(invoice.body.cash_rounding_rule, "down500");
  assert.match(documentPrint(invoice), /Pembulatan: -Rp\s*321/);
  assert.match(documentPrint(invoice), /Diskon: Rp\s*10\.000/);
  const grossLines = {
    ...invoice,
    body: {
      ...invoice.body,
      lines: state.orders[0].lines.map((line) => ({
        ...line,
        total: line.qty * line.price,
      })),
    },
  };
  assert.match(documentPrint(grossLines), /Diskon: Rp\s*20\.321/);
  state.orders = [];
  assert.equal(
    readDemoDocument(state, "pos_document_get", { document_id: "invoice" }).body
      .cash_rounding,
    -321,
  );
});

test("customer snapshots keep promotion and cash rounding separate in payment and paid phases", () => {
  const state = stateFor(promotedOrder());
  for (const phase of ["payment", "confirming", "paid"]) {
    const snapshot = customerSnapshot(
      state,
      { storeId: "branch", payment: "Tunai", lines: state.orders[0].lines },
      { subtotal: 532642, discountAmount: 20321, cashRounding: -321, total: 512000 },
      phase,
    );
    assert.equal(snapshot.discount, 20321);
    assert.equal(snapshot.rounding, -321);
    assert.equal(snapshot.total, 512000);
    assert.equal(
      snapshot.subtotal - snapshot.discount + snapshot.rounding,
      snapshot.total,
    );
  }
  const row = transactions(state)[0];
  assert.equal(row.rounding, -321);
});
