import { dashboardReport } from "../pos/laporan/dashboard-report.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  salesReport,
  stockReport,
  deliveryReport,
  marginReport,
  expenseReport,
  periodRange,
  reportSheets,
} from "../pos/laporan/reports.mjs";
import { createStockDemo } from "../pos/demo/stock-demo.mjs";
import { workbook } from "../pos/laporan/report-export.mjs";
const basic = {
  stores: [
    { id: "a", name: "Depok" },
    { id: "b", name: "Bekasi" },
  ],
  products: [
    { id: "p", name: "Monthong" },
    { id: "r", name: "Dessert" },
  ],
  suppliers: [{ id: "sup", name: "Supplier A" }],
  lots: [
    {
      id: "lot",
      productId: "p",
      supplierId: "sup",
      storeId: "a",
      date: "2026-10-01",
      receivedKg: 10,
      kg: 5,
      pieces: 2,
      unitCost: 10,
    },
  ],
  unitLots: [],
  events: [],
  journal: [],
  expenses: [],
  sales: [],
};
const f = { from: "2026-10-01", to: "2026-10-31", store: "" };
test("discount totals reconcile product, store and supplier; no duplicate same transaction; exclude unpaid/refunded", () => {
  const s = structuredClone(basic);
  s.orders = [
    {
      id: "o",
      store_id: "a",
      paid_date: "2026-10-02",
      status: "paid",
      payment_status: "paid",
      total: 90,
      lines: [
        {
          productId: "p",
          lotId: "lot",
          itemType: "fruit",
          qty: 2,
          kg: 2,
          pieces: 1,
          price: 30,
          unit: "KG",
        },
        {
          productId: "r",
          itemType: "recipe",
          lineId: "dessert",
          qty: 1,
          price: 40,
          unit: "porsi",
        },
      ],
      consumption: [{ lineId: "dessert", lotId: "lot", qty: 1, unitCost: 10 }],
    },
    {
      id: "refund",
      store_id: "a",
      paid_date: "2026-10-02",
      status: "cancelled",
      payment_status: "refunded",
      total: 200,
      lines: [],
    },
    { id: "unpaid", store_id: "b", status: "queued", total: 500, lines: [] },
  ];
  s.sales = [{ id: "o", storeId: "a", date: "2026-10-02", total: 90, lines: [] }];
  const a = salesReport(s, f);
  assert.equal(a.total, 90);
  assert.equal(a.tx.length, 1);
  for (const key of ["products", "suppliers"])
    assert.equal(
      a[key].reduce((n, x) => n + x.revenue, 0),
      90,
    );
  assert.equal(a.stores[0].total, 90);
  assert.equal(a.suppliers.find((x) => x.method === "Alokasi bahan").revenue, 36);
  assert.equal(salesReport(s, { ...f, store: "b" }).total, 0);
});
test("purchases come from original receipts, exclude transferred and opening lots; null cost never treated as complete", () => {
  const s = structuredClone(basic);
  s.lots.push({ ...s.lots[0], id: "transfer", storeId: "b", sourceLotId: "lot" });
  s.unitLots = [
    {
      id: "opening",
      kind: "opening",
      date: "2026-10-01",
      storeId: "a",
      receivedQty: 2,
      unitCost: 10,
    },
    {
      id: "purchase",
      kind: "purchase",
      date: "2026-10-01",
      storeId: "a",
      receivedQty: 2,
      unitCost: null,
    },
  ];
  s.expenses = [
    { id: "e", date: "2026-10-02", store_id: "a", amount: 50 },
    { id: "void", date: "2026-10-02", store_id: "a", amount: 100, voided: true },
  ];
  const x = expenseReport(s, f);
  assert.equal(x.purchases, 100);
  assert.equal(x.operating, 50);
  assert.equal(x.unknown, 1);
  assert.equal(x.rows.length, 3);
});
test("stock period reconstructs closing, rejects stay in physical stock, transfer both stores reconciles", () => {
  const s = structuredClone(basic);
  s.lots[0].kg = 5;
  s.journal = [
    {
      lot_id: "lot",
      product_id: "p",
      store_id: "a",
      qty: 10,
      unit: "kg",
      date: "2026-10-01",
      action: "receipt",
    },
    {
      lot_id: "lot",
      product_id: "p",
      store_id: "a",
      qty: -2,
      unit: "kg",
      date: "2026-10-02",
      action: "sale",
    },
    {
      lot_id: "lot",
      product_id: "p",
      store_id: "a",
      qty: -3,
      unit: "kg",
      date: "2026-10-03",
      action: "movement",
    },
  ];
  const r = stockReport(s, { ...f, to: "2026-10-02" }).rows[0];
  assert.equal(r.opening, 0);
  assert.equal(r.incoming, 10);
  assert.equal(r.sold, 2);
  assert.equal(r.closing, 8);
  assert.equal(r.current, 5);
  const later = stockReport(s, { ...f, from: "2026-10-03", to: "2026-10-03" }).rows[0];
  assert.equal(later.opening, 8);
  assert.equal(later.transferOut, 3);
  assert.equal(later.closing, 5);
});
test("quick date filters include today and cross month and year boundaries", () => {
  const day = "2027-01-01";
  assert.deepEqual(periodRange("today", day), { from: day, to: day });
  assert.deepEqual(periodRange("yesterday", day), {
    from: "2026-12-31",
    to: "2026-12-31",
  });
  assert.deepEqual(periodRange("last7", day), { from: "2026-12-26", to: day });
  assert.deepEqual(periodRange("last30", "2024-03-01"), {
    from: "2024-02-01",
    to: "2024-03-01",
  });
  assert.deepEqual(periodRange("monthToDate", "2026-12-11"), {
    from: "2026-12-01",
    to: "2026-12-11",
  });
});

test("period boundaries use Monday and handle new year / leap month", () => {
  assert.deepEqual(periodRange("week", "2026-01-01"), {
    from: "2025-12-29",
    to: "2026-01-04",
  });
  assert.deepEqual(periodRange("month", "2024-02-12"), {
    from: "2024-02-01",
    to: "2024-02-29",
  });
});
test("Excel is real XLSX and preserves untrusted strings without formulas", async () => {
  const s = [
    {
      name: "Data",
      headers: ["Text", "Angka"],
      rows: [
        ["=1+1", 1.25],
        ["A & B <test>", 2],
      ],
    },
  ];
  const blob = workbook(s);
  const b = Buffer.from(await blob.arrayBuffer());
  assert.equal(b.readUInt32LE(0), 0x04034b50);
  assert(!b.includes(Buffer.from("<f>")));
  fs.mkdirSync(new URL("../test-results/", import.meta.url), { recursive: true });
  fs.writeFileSync(new URL("../test-results/maniac071-test.xlsx", import.meta.url), b);
});
test("finance and stock access are applied to exported sheets", () => {
  const sheets = reportSheets(
    { ...basic, access: { reports: true, finance: false, trace: false } },
    f,
  );
  assert(!sheets.some((x) => ["Pengeluaran", "Stok", "Jejak stok"].includes(x.name)));
});

test("demo discards real documents, expense entries and admin history", () => {
  const s = createStockDemo({
    ...basic,
    documents: [{ id: "real" }],
    expenses: [{ id: "real" }],
    adminEvents: [{ id: "real" }],
  });
  assert.deepEqual(s.documents, []);
  assert.deepEqual(s.expenses, []);
  assert.deepEqual(s.adminEvents, []);
});

test("a cancelled order cannot reappear through a legacy sale with the same identifier", () => {
  const state = {
    ...basic,
    orders: [{ id: "voided", status: "cancelled", payment_status: "refunded" }],
    sales: [{ id: "voided", date: f.from, storeId: "a", lines: [], total: 30000 }],
  };
  assert.equal(salesReport(state, f).total, 0);
});

test("wholesale dispatch is sold stock in both report and export", () => {
  const state = {
    ...basic,
    journal: [
      {
        event_id: "dispatch",
        lot_id: "lot",
        product_id: "p",
        store_id: "a",
        date: f.from,
        qty: -2,
        unit: "kg",
        action: "wholesale_sale",
      },
    ],
  };
  const report = stockReport(state, f);
  assert.equal(report.rows[0].sold, 2);
  assert.equal(report.rows[0].other, 0);
  assert.equal(
    report.details.find((r) => r.event_id === "dispatch").label,
    "Penjualan grosir",
  );
  const exportRows = reportSheets(state, f, "stock");
  assert.equal(exportRows.find((sheet) => sheet.name === "Stok").rows[0][5], 2);
  assert(!exportRows.some((sheet) => sheet.name === "Pengeluaran"));
});

test("delivery period uses dispatch in Jakarta, includes either end and counts only posted shipments", () => {
  const first = {
    id: "1",
    sourceId: "a",
    targetId: "b",
    deliveryNo: "SJ-01",
    status: "received",
    createdAt: "2026-09-30T17:01:00Z",
    receivedAt: "2026-10-02T01:00:00Z",
  };
  const state = {
    ...basic,
    warehouseVersion: 107,
    access: { trace: true },
    branchNotes: [
      { number: "NT-01", transferId: "1" },
      { number: "NT-02", status: "approved" },
    ],
    transfers: [
      first,
      { ...first, id: "2", deliveryNo: "SJ-02", status: "cancelled", receivedAt: null },
      { ...first, id: "3", deliveryNo: "SJ-03", createdAt: "2026-10-31T17:00:00Z" },
    ],
  };
  for (const store of ["a", "b", ""]) {
    const r = deliveryReport(state, { ...f, store });
    assert.deepEqual(r.counts, { in_transit: 0, received: 1, cancelled: 1 });
    assert.equal(r.sheet.rows.length, 2);
  }
  assert.deepEqual(
    deliveryReport(state, { ...f, query: "nt-01", status: "received" }).sheet.rows,
    [
      [
        "2026-10-01",
        "SJ-01",
        "NT-01",
        "Depok",
        "Bekasi",
        "Diterima lengkap",
        "2026-10-02",
      ],
    ],
  );
  assert.equal(deliveryReport(state, { ...f, store: "c" }).sheet.rows.length, 0);
  assert(
    !reportSheets({ ...state, access: { finance: true } }, f).some(
      (x) => x.name === "Pengiriman",
    ),
  );
});

test("dashboard, margin and export agree on incomplete and subsequently reconciled costs", () => {
  const state = {
    ...structuredClone(basic),
    orders: [],
    money: [{ event_id: "w", store_id: "a", category: "loss", cost: 7 }],
    sales: [{ id: "s", storeId: "a", date: f.from, total: 50, lines: [] }],
  };
  function check(expected) {
    assert.equal(marginReport(state, f).result, expected);
    assert.equal(dashboardReport(state, f).financial.result, expected);
    const sheet = reportSheets(state, f, "margin")[0];
    assert.equal(
      sheet.rows[0][sheet.headers.indexOf("Hasil setelah biaya")],
      expected ?? "Belum lengkap",
    );
  }
  check(null);
  state.sales[0].lines = [{ lotId: "lot", productId: "p", unit: "KG", kg: 1, total: 50 }];
  check(null);
  state.events.push({ id: "w", business_date: f.from });
  check(33);
});

test("margin and exported stock opname preserve signed adjustments, scope and incomplete costs", () => {
  const state = {
    ...structuredClone(basic),
    orders: [],
    sales: [],
    events: [
      { id: "short", business_date: f.from },
      { id: "found", business_date: f.from },
      { id: "foreign", business_date: f.from },
      { id: "later", business_date: "2026-11-01" },
    ],
    money: [
      { event_id: "short", store_id: "a", category: "adjustment", cost: 20 },
      { event_id: "found", store_id: "a", category: "adjustment", cost: -5 },
      { event_id: "foreign", store_id: "b", category: "adjustment", cost: 100 },
      { event_id: "later", store_id: "a", category: "adjustment", cost: 100 },
    ],
  };
  const filter = { ...f, store: "a" };
  const result = marginReport(state, filter);
  assert.equal(result.revenue, 0);
  assert.equal(result.loss, 0, "stock opname does not become reject or waste");
  assert.equal(result.adjustment, 15);
  assert.equal(result.knownAdjustment, 15);
  assert.equal(result.unknownAdjustment, 0);
  assert.equal(result.adjustments.length, 2);
  assert.equal(result.result, -15);
  const values = () => {
    const sheet = reportSheets(state, filter, "margin").find(
      (entry) => entry.name === "HPP dan hasil",
    );
    return Object.fromEntries(
      sheet.headers.map((header, index) => [header, sheet.rows[0][index]]),
    );
  };
  assert.equal(values()["Stock opname (+kurang / −lebih)"], 15);
  assert.equal(values()["Hasil setelah biaya"], -15);
  state.money[0].cost = null;
  const incomplete = marginReport(state, filter);
  assert.equal(incomplete.unknown, 1);
  assert.equal(incomplete.unknownAdjustment, 1);
  assert.equal(incomplete.knownAdjustment, -5);
  assert.equal(incomplete.result, null);
  assert.equal(values()["Stock opname (+kurang / −lebih)"], "Belum lengkap");
  assert.equal(values()["Hasil setelah biaya"], "Belum lengkap");
});

test("report evidence reconciles POS, wholesale, cancellations and receipts without item detail", () => {
  const state = structuredClone(basic);
  const paid = {
    id: "ticket-1",
    status: "paid",
    payment_status: "paid",
    store_id: "a",
    paid_date: f.from,
    subtotal: 100000,
    total: 85000,
    discount: { amount: 15000 },
    payment: "Tunai",
    cashierName: "Kasir A",
    lines: [
      {
        productId: "p",
        lotId: "lot",
        itemType: "fruit",
        unit: "KG",
        kg: 1,
        pieces: 1,
        qty: 1,
        price: 100000,
        barcode: "000123",
      },
    ],
  };
  state.orders = [
    paid,
    {
      ...paid,
      id: "void",
      status: "cancelled",
      payment_status: "refunded",
      void_meta: { date: f.to },
    },
  ];
  state.sales = [
    { id: "void", storeId: "a", date: f.from, total: 85000, lines: [] },
    {
      id: "invoice",
      invoiceNo: "WS-01",
      sourceType: "wholesale",
      total: 24000,
      storeId: "a",
      date: f.from,
      lines: [],
    },
    { id: "elsewhere", total: 40, storeId: "b", date: f.from, lines: [] },
  ];
  const scoped = { ...f, store: "a" };
  const sheets = reportSheets(state, scoped, "summary");
  const sheet = (name) => sheets.find((row) => row.name === name);
  assert.equal(sheet("Pengeluaran"), undefined);
  const components = Object.fromEntries(sheet("Perhitungan penjualan").rows);
  assert.equal(components["Penjualan bersih"], 109000);
  assert.equal(components["Penjualan tanpa rincian bruto"], 24000);
  assert.equal(components["Diskon tercatat"], -15000);
  assert.equal(sheet("Pembatalan penjualan").rows.length, 1);
  assert.equal(
    sheet("Dokumen penjualan").rows.find((r) => r[1] === "invoice")[3],
    "Wholesale",
  );
  assert.equal(
    sheet("Item penjualan").rows.find((r) => r[1] === "ticket-1")[10],
    "000123",
  );
  const sales = salesReport(state, scoped, { traceSuppliers: true });
  assert.equal(
    sales.allocations.reduce((sum, r) => sum + r.amount, 0),
    sales.total,
  );
  assert.equal(
    sales.products.reduce((sum, r) => sum + r.revenue, 0),
    sales.total,
  );
});

test("summary statement reconciles expenses, HPP, losses and scope across screen, print and Excel", async () => {
  const { summaryPrint, summaryStatement } =
    await import("../pos/laporan/report-export.mjs");
  const state = structuredClone(basic);
  const filter = { ...f, store: "a" };
  state.products[0].category = "Buah";
  state.sales = [
    {
      id: "one",
      storeId: "a",
      date: f.from,
      total: 100,
      payment: "Tunai",
      lines: [{ lotId: "lot", productId: "p", unit: "KG", kg: 2, total: 100 }],
    },
  ];
  const expense = {
    id: "one-cost",
    store_id: "a",
    date: f.from,
    category: "Listrik",
    amount: 60,
  };
  state.expenses = [
    expense,
    { ...expense, id: "other", amount: 30, category: "Gaji" },
    { ...expense, id: "outside", store_id: "b" },
    { ...expense, id: "void", voided: true },
    { ...expense, id: "late", date: "2027-01-01" },
  ];
  state.events = [{ id: "stock", business_date: f.from }];
  state.money = [{ store_id: "a", event_id: "stock", category: "adjustment", cost: -5 }];
  const get = () => reportSheets(state, filter, "summary");
  const data = get(),
    statement = Object.fromEntries(data[0].rows);
  assert.equal(data[0].name, "Laba rugi");
  assert.equal(statement["Laba kotor"], 80);
  assert.equal(statement["Selisih stok opname"], 5);
  assert.equal(statement["Laba / rugi operasional"], -5);
  assert.equal(statement["Laba / rugi operasional"], marginReport(state, filter).result);
  const categories = data.find((sheet) => sheet.name === "Rincian pengeluaran").rows;
  assert.deepEqual(
    categories.map(([name, , value]) => [name, value]),
    [
      ["Listrik", 60],
      ["Gaji", 30],
    ],
  );
  assert(Math.abs(categories[0][1] - (100 * 2) / 3) < 1e-8);
  assert.equal(data.find((sheet) => sheet.name === "Bukti pengeluaran").rows.length, 2);
  assert.deepEqual(data.find((sheet) => sheet.name === "Penjualan per kategori").rows, [
    ["Buah", 2, "kg", 100],
  ]);
  assert.match(summaryStatement(data, true), /data-expense-group="Listrik"/);
  const print = summaryPrint(data, { name: "Depok" }, "Oktober");
  assert(print.indexOf("Rugi operasional") < print.indexOf("Rincian pengeluaran"));
  assert(print.indexOf("Rincian pengeluaran") < print.indexOf("Rincian penjualan"));
  assert(!print.includes("data-expense-group") && !print.includes("one-cost"));
  assert(
    Buffer.from(await workbook(data).arrayBuffer()).includes(
      Buffer.from("Bukti pengeluaran"),
    ),
  );
  state.expenses[0].amount = null;
  const partial = get();
  assert.equal(
    Object.fromEntries(partial[0].rows)["Laba / rugi operasional"],
    "Belum lengkap",
  );
  assert(
    partial
      .find((sheet) => sheet.name === "Rincian pengeluaran")
      .rows.every((row) => row[1] === ""),
  );
  assert.match(summaryPrint(partial, {}, ""), /Belum lengkap/);
  state.access = { reports: true, finance: false };
  const restricted = get();
  assert(
    !restricted.some((sheet) =>
      ["Laba rugi", "Rincian pengeluaran", "Dasar HPP", "Bukti pengeluaran"].includes(
        sheet.name,
      ),
    ),
  );
  assert.equal(summaryStatement(restricted), "");
  assert(!summaryPrint(restricted, {}, "").includes("Listrik"));
});

test("Rupiah display and Excel currency styles preserve counts, weights, percentages and IDs", async () => {
  const { money } = await import("../shared/rupiah.mjs");
  const { reportPrint, summaryPrint } = await import("../pos/laporan/report-export.mjs");
  const { reportCurrencyValue } = await import("../pos/laporan/report-values.mjs");
  for (const [v, display] of [
    [32075305, "Rp. 32.075.305,00"],
    [-24056418.09, "-Rp. 24.056.418,09"],
    [8018886.91, "Rp. 8.018.886,91"],
    [0.5, "Rp. 0,50"],
    [0, "Rp. 0,00"],
    [-0, "Rp. 0,00"],
    [-0.001, "Rp. 0,00"],
    [null, "—"],
  ]) {
    assert.equal(money(v), display);
  }
  const statement = {
    name: "Laba rugi",
    headers: ["Komponen", "Jumlah (Rp.)"],
    rows: [
      ["Penjualan bersih", 32075305],
      ["Harga pokok penjualan", -24056418.09],
      ["Laba kotor", 8018886.91],
      ["Pengeluaran operasional", 0],
      ["Laba / rugi operasional", 8018886.91],
    ],
  };
  const stock = {
    name: "Barang dikirim",
    headers: ["Barcode", "Kg aktual", "Butir"],
    rows: [["000001", 1.234, 2]],
  };
  const review = {
    name: "Perlu diperiksa",
    headers: ["Komponen", "Nilai"],
    rows: [
      ["Pengeluaran tanpa sumber dana dalam periode (Rp.)", "500.50"],
      ["Refund tanpa tanggal · jumlah transaksi", 3],
    ],
  };
  const expenses = {
    name: "Rincian pengeluaran",
    headers: ["Kategori", "Porsi (%)", "Jumlah (Rp.)"],
    rows: [],
  };
  const docs = [statement, expenses, stock, review];
  assert.equal(reportCurrencyValue(review, review.rows[0], 1), 500.5);
  assert.equal(reportCurrencyValue(review, review.rows[1], 1), null);
  for (const html of [reportPrint(docs, {}, ""), summaryPrint(docs, {}, "")]) {
    assert(html.includes("-Rp. 24.056.418,09") && html.includes("Rp. 0,00"));
  }
  const xlsx = Buffer.from(await workbook(docs).arrayBuffer());
  assert(xlsx.includes(Buffer.from('<c r="B3" s="2"><v>-24056418.09</v>')));
  assert(xlsx.includes(Buffer.from('<c r="B2" s="2"><v>32075305</v>')));
  assert(
    xlsx.includes(
      Buffer.from(
        'formatCode="&quot;Rp. &quot;#,##0.00;-&quot;Rp. &quot;#,##0.00;&quot;Rp. &quot;0.00"',
      ),
    ),
  );
  assert(xlsx.includes(Buffer.from('<c r="B2"><v>1.234</v>')));
  assert(xlsx.includes(Buffer.from("000001")));
});
