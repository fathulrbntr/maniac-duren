import { answerConfirmations } from "./helpers/confirmation-ui.mjs";
import assert from "node:assert/strict";
import { Node, makeModal, FormDataAdapter } from "./variant-dom.mjs";
import { scanQueueLocks, scanQueueStorage } from "./helpers/scan-queue-fixture.mjs";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { locks: scanQueueLocks() },
});
globalThis.localStorage = scanQueueStorage();
import {
  supplyHome,
  openDispatch,
  bindSupply,
  transfersPage,
  pricingPage,
  cuttingPage,
  servicePage,
  supplierNotesPage,
} from "../pos/sistem/warehouse-ui.mjs";
import {
  applySupplyResponse,
  transferDocument,
  scanForDispatch,
  batchLocationRows,
} from "../pos/sistem/warehouse-flow.mjs";
import { workspaceGroups } from "../pos/sistem/workspaces.mjs";
import { stockReport } from "../pos/laporan/reports.mjs";
import { batchReports } from "../pos/inventory/batch-report.mjs";
globalThis.FormData = FormDataAdapter;
const match = Node.prototype.matches;
Node.prototype.matches = function (s) {
  return match.call(this, s.replace(/\[([\w-]+)=([^"\]\s]+)\]/g, '[$1="$2"]'));
};
Object.defineProperties(Node.prototype, {
  elements: {
    get() {
      return new Proxy(
        { namedItem: (n) => this.querySelector(`[name="${n}"]`) },
        { get: (t, k) => (k in t ? t[k] : this.querySelector(`[name="${k}"]`)) },
      );
    },
  },
  lastElementChild: {
    get() {
      return this.children.at(-1);
    },
  },
  isConnected: {
    get() {
      return !!this.closest("body");
    },
  },
});
const body = new Node("body");
globalThis.document = {
  body,
  createElement: (t) => new Node(t),
  querySelector: (s) => body.querySelector(s),
  querySelectorAll: (s) => body.querySelectorAll(s),
};
answerConfirmations(document);
const modal = makeModal(),
  calls = [],
  messages = [];
let rejectOnce = false;
const wh = "warehouse",
  store = "store",
  code = (n) => "9201131126" + String(n).padStart(6, "0") + "0001002000";
let s = {
  warehouseVersion: 107,
  access: {
    backoffice: true,
    dispatch: true,
    receive: true,
    sell: true,
    serve: true,
    cut: true,
  },
  stores: [
    { id: wh, name: "PT. Altara Rasa Nusantara", locationType: "warehouse" },
    { id: store, name: "Depok", locationType: "store" },
  ],
  products: [
    {
      id: "fruit",
      name: "Monthong <img src=x>",
      sku: "MD",
      stockUnit: "kg_butir",
      itemType: "direct",
    },
    { id: "unit", name: "Gula <script>", stockUnit: "g", itemType: "raw" },
  ],
  suppliers: [{ id: "supplier", name: "Supplier" }],
  lots: [
    { id: "lot", storeId: wh, productId: "fruit", quality: "ready", kg: 6, pieces: 3 },
  ],
  unitLots: [{ id: "unitlot", storeId: wh, productId: "unit", qty: 1000, unit: "g" }],
  fruitUnits: [1, 2, 3].map((n) => ({
    barcode: code(n),
    lotId: "lot",
    receiptLotId: "lot",
    productId: "fruit",
    storeId: wh,
    status: "available",
    grams: 2000,
  })),
  transferPrices: [
    { productId: "fruit", price: 60000, unit: "kg" },
    { productId: "unit", price: 20, unit: "g" },
  ],
  transfers: [],
  receiptPlans: [],
  orders: [],
  cutChecks: [],
};
const ctx = {
  modal(title, html, submit) {
    const d = modal.modal(title, html, submit);
    body.append(d);
    return d;
  },
  render() {},
  toast: (m) => messages.push(m),
  getState: () => s,
  refresh: async () => {},
  mutate: async (action, p) => {
    calls.push({ action, p: structuredClone(p) });
    if (rejectOnce) {
      rejectOnce = false;
      throw Error("Uji gangguan jaringan");
    }
    if (action === "transfer_scan")
      s = {
        ...s,
        transfers: s.transfers.map((t) => ({
          ...t,
          items: t.items.map((i) => ({
            ...i,
            scannedAt: p.barcodes.includes(i.barcode) ? "now" : i.scannedAt,
          })),
        })),
      };
    return true;
  },
};
const set = (d, n, v) => (d.querySelector(`[name="${n}"]`).value = v);
let d = openDispatch(s, wh, ctx);
set(d, "toStoreId", store);
set(d, "carrier", "Budi / B 1");
set(d, "note", "Kirim pagi");
const scan = async (c) => {
  d.querySelector("[data-dispatch-scan]").value = c;
  await d.querySelector("[data-dispatch-add]").fire("click");
};
await scan(code(1));
await scan(code(1));
assert.match(d.querySelector("[data-scan-message]").textContent, /sudah masuk/);
await scan(code(2));
d.querySelector("[data-unit-lot]").value = "unitlot";
d.querySelector("[data-unit-qty]").value = "200";
await d.querySelector("[data-unit-add]").fire("click");
assert(d.querySelector("[data-remove-unit]"));
await d.querySelector("[data-remove-unit]").fire("click");
assert(!d.querySelector("[data-remove-unit]"), "unit can be removed before dispatch");
rejectOnce = true;
await d.querySelector("form").fire("submit");
assert.match(d.querySelector("#form-error").textContent, /gangguan/);
assert(!d.closed);
await d.querySelector("form").fire("submit");
assert(d.closed);
assert.equal(calls[0].p.id, calls[1].p.id, "retry retains idempotency key");
assert.deepEqual(calls[1].p.barcodes, [code(1), code(2)]);
assert.equal(calls[1].p.note, "Kirim pagi");
assert(!("price" in calls[1].p), "server owns transfer price");
const t = {
  id: "transfer",
  sourceId: wh,
  targetId: store,
  status: "in_transit",
  origin: s.stores[0],
  destination: s.stores[1],
  invoiceNo: "INV-001",
  deliveryNo: "SJ-001",
  createdAt: "2026-11-13T08:00:00Z",
  carrier: "Budi",
  note: "<script>alert(1)</script>",
  paid: 0,
  total: 240000,
  lines: [
    {
      kind: "fruit",
      sourceLotId: "lot",
      targetLotId: "target",
      productId: "fruit",
      productName: s.products[0].name,
      supplierName: "Supplier",
      qty: 4,
      kg: 4,
      pieces: 2,
      unit: "kg",
      price: 60000,
      total: 240000,
    },
  ],
  items: [1, 2].map((n) => ({
    barcode: code(n),
    sourceLotId: "lot",
    grams: 2000,
    scannedAt: null,
  })),
};
s.transfers = [t];
const mount = (html, view) => {
  body.innerHTML = html;
  bindSupply(s, store, view, ctx);
};
mount(transfersPage(s, store, true), "receiving");
assert(body.querySelector("[data-transfer]").textContent.includes("Buka"));
await body
  .querySelector(".supply-workspace")
  .listeners.click[0]({ target: body.querySelector("[data-transfer]") });
d = modal.latest;
set(d, "confirmed", "on");
d.querySelector('[name="confirmed"]').checked = true;
const before = calls.length;
await d.querySelector("form").fire("submit");
assert.equal(calls.length, before);
assert.match(d.querySelector("#form-error").textContent, /belum dipindai/);
const receive = async (c) => {
  d.querySelector("[data-receive-code]").value = c;
  await d.querySelector("[data-receive-add]").fire("click");
};
await receive(code(3));
assert.equal(calls.length, before);
assert.match(d.querySelector("[data-receive-message]").textContent, /tidak tercantum/);
await receive(code(1));
assert.equal(s.transfers[0].items.filter((i) => i.scannedAt).length, 1);
d.close();
await body
  .querySelector(".supply-workspace")
  .listeners.click[0]({ target: body.querySelector("[data-transfer]") });
d = modal.latest;
assert.equal(d.querySelector("[data-receive-progress]").textContent, "1 / 2");
assert(d.querySelector('[type="submit"]').disabled);
d.querySelector('[name="confirmed"]').checked = true;
await receive(code(1));
assert.match(d.querySelector("[data-receive-message]").textContent, /sudah dipindai/);
await receive(code(2));
await d.querySelector("form").fire("submit");
assert.equal(calls.at(-1).action, "transfer_receive");
assert.equal(calls.at(-1).p.deliveryNo, "SJ-001");
assert.equal(calls.at(-1).p.confirmed, true);
assert(d.closed);
// Destination scans from another terminal update the open form without
// discarding its count, confirmation or next typed label.
{
  const previous = s;
  s = {
    ...s,
    transfers: [
      {
        ...structuredClone(t),
        lines: [
          ...structuredClone(t.lines),
          {
            kind: "unit",
            sourceLotId: "unitlot",
            productName: "Gula",
            qty: 200,
            unit: "g",
          },
        ],
      },
    ],
  };
  mount(transfersPage(s, store, true), "receiving");
  await body
    .querySelector(".supply-workspace")
    .listeners.click[0]({ target: body.querySelector("[data-transfer]") });
  const dialog = modal.latest;
  const scanner = dialog.querySelector("[data-receive-code]");
  const count = dialog.querySelector("[data-receive-unit]");
  const confirm = dialog.querySelector('[name="confirmed"]');
  scanner.value = "9201";
  count.value = "200";
  confirm.checked = true;
  s = {
    ...s,
    transfers: s.transfers.map((row) => ({
      ...row,
      items: row.items.map((item) => ({ ...item, scannedAt: "other-terminal" })),
    })),
  };
  for (const update of dialog.listeners["pos-data-refresh"] || []) update({ detail: s });
  assert.equal(dialog.querySelector("[data-receive-progress]").textContent, "2 / 2");
  assert.equal(dialog.querySelector("[data-receive-code]"), scanner);
  assert.equal(scanner.value, "9201");
  assert.equal(dialog.querySelector("[data-receive-unit]"), count);
  assert.equal(count.value, "200");
  assert.equal(confirm.checked, true);
  assert.equal(dialog.querySelector('[type="submit"]').disabled, false);
  const before = calls.length;
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.length, before, "typed label must be resolved before completion");
  scanner.value = "";
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.at(-1).action, "transfer_receive");
  assert.deepEqual(calls.at(-1).p.units, [{ lotId: "unitlot", qty: 200 }]);
  s = previous;
}
const legacy = s;
s = { ...s, branchStockVersion: 132, transfers: [{ ...t, invoiceNo: null }] };
mount(transfersPage(s, store, true, "store"), "receiving");
await body
  .querySelector(".supply-workspace")
  .listeners.click[0]({ target: body.querySelector("[data-transfer]") });
d = modal.latest;
assert(d.querySelector("[data-receive-code]"));
assert(!d.querySelector("[data-receive-fruit]"));
assert(d.querySelector('[type="submit"]').disabled);
await receive(code(1));
assert(d.querySelector('[type="submit"]').disabled);
await receive(code(2));
assert(!d.querySelector('[type="submit"]').disabled);
d.querySelector('[name="confirmed"]').checked = true;
await d.querySelector("form").fire("submit");
assert.equal(calls.at(-1).action, "transfer_receive");
assert.deepEqual(calls.at(-1).p.fruitCounts, { lot: 2 });
s = legacy;
mount(pricingPage(s), "pricing");
await body.querySelector("[data-transfer-price]").fire("click");
d = modal.latest;
set(d, "price", 75000);
set(d, "unit", "kg");
await d.querySelector("form").fire("submit");
assert.equal(calls.at(-1).action, "transfer_price_save");
assert.equal(calls.at(-1).p.price, 75000);
mount(supplierNotesPage(s, wh), "supplierNotes");
await body.querySelector("[data-note-new]").fire("click");
d = modal.latest;
set(d, "supplierId", "supplier");
set(d, "invoiceNo", "SUP-001");
set(d, "date", "2026-11-13");
set(d, "shippingCost", 10000);
const noteProduct = d.querySelector("[data-note-product]");
noteProduct.value = s.products[0].id;
await noteProduct.fire("change");
const cost = d.querySelector("[data-note-cost]");
cost.value = 400000;
await cost.fire("input");
await d.querySelector("form").fire("submit");
assert.equal(calls.at(-1).action, "receipt_plan_save");
assert.equal(calls.at(-1).p.lines[0].purchaseCost, 400000);
mount(cuttingPage(s, store), "cutting");
const cf = body.querySelector("[data-cut-form]");
set(cf, "barcode", code(1));
set(cf, "tableNo", "7");
set(cf, "note", "Cek");
await cf.fire("submit");
assert.equal(calls.at(-1).action, "fruit_cut_check");
assert.equal(calls.at(-1).p.tableNo, "7");
s.orders = [
  {
    id: "order",
    store_id: store,
    status: "ready",
    payment_status: "paid",
    table_no: "7",
    note: "Antar",
    lines: [{ productId: "fruit", qty: 1 }],
  },
];
mount(servicePage(s, store), "service");
await body.querySelector("[data-service-complete]").fire("click");
assert.equal(calls.at(-1).action, "service_complete");
const invoice = transferDocument(t, "invoice"),
  delivery = transferDocument(t);
assert(invoice.includes("INVOICE TRANSFER"));
assert(!invoice.includes("<script>alert"));
assert(invoice.includes("&lt;img"));
assert(delivery.includes(code(1)));
assert(!delivery.includes("Harga transfer"));
const cashier = workspaceGroups({
  workspace: "store",
  sell: true,
  viewStock: true,
}).flatMap((g) => g.pages);
assert(cashier.includes("orders") && cashier.includes("stock"));
assert(!cashier.includes("receiving"));
assert(
  !cashier.includes("pricing") &&
    !cashier.includes("products") &&
    !cashier.includes("transfers"),
);
const waitress = workspaceGroups({ workspace: "store", serve: true }).flatMap(
  (g) => g.pages,
);
assert(waitress.includes("service"));
const waitressHome = supplyHome({ ...s, access: { serve: true } }, store, "store");
assert(waitressHome.includes("Siap diantar"));
assert(!waitressHome.includes("Tagihan tersisa"));
const cutterHome = supplyHome({ ...s, access: { cut: true } }, store, "store");
assert(cutterHome.includes("Pemeriksaan buah"));
assert(!cutterHome.includes("Tagihan tersisa"));
assert(!waitress.includes("orders") && !waitress.includes("cutting"));
const storeAccess = { receive: true, sell: true, waste: true };
const storeState = { ...s, access: storeAccess };
const storeSummary = supplyHome(storeState, store, "store");
assert.match(storeSummary, /Buah siap jual/);
assert.match(storeSummary, /Buah reject/);
assert(!storeSummary.includes("Tagihan tersisa"));
const taskViews = (html) => {
  const root = new Node("main");
  root.innerHTML = html;
  return root.querySelectorAll(".supply-task").map((button) => button.dataset.view);
};
assert.deepEqual(taskViews(supplyHome(storeState, store, "store")), [
  "receiving",
  "orders",
  "waste",
]);
assert.deepEqual(
  taskViews(
    transfersPage(
      {
        ...storeState,
        transfers: [
          { status: "received", targetId: wh },
          { status: "in_transit", targetId: store },
        ],
      },
      store,
      true,
    ),
  ),
  [],
);
const received = { ...storeState, transfers: [{ status: "received", targetId: store }] };
assert.deepEqual(taskViews(transfersPage(received, store, true)), ["orders", "waste"]);
assert.deepEqual(
  taskViews(
    transfersPage({ ...received, access: { receive: true, sell: true } }, store, true),
  ),
  ["orders"],
);
assert.deepEqual(
  taskViews(transfersPage({ ...received, access: { receive: true } }, store, true)),
  [],
);
const storeGroups = workspaceGroups({ workspace: "store", ...storeAccess });
assert.deepEqual(
  storeGroups.filter((g) => g.pages.includes("waste")).map((g) => g.label),
  ["Stok & Penerimaan"],
);
const cutter = workspaceGroups({
  workspace: "store",
  cut: true,
  waste: true,
  trace: true,
}).flatMap((g) => g.pages);
assert(cutter.includes("cutting"));
assert(!cutter.includes("orders"));
assert.throws(
  () =>
    scanForDispatch(
      { ...s, fruitUnits: s.fruitUnits.map((u) => ({ ...u, status: "in_transit" })) },
      wh,
      code(1),
    ),
  /tidak tersedia/,
);
assert.equal(
  batchLocationRows(s, "lot").reduce((n, r) => n + r.kg, 0),
  6,
);
assert.equal(openDispatch({ ...s, stockDemo: true }, wh, ctx), undefined);
assert.match(messages.at(-1), /mode demo/);
// Processed products retain supplier attribution after an internal transfer markup.
const root = {
  id: "root",
  storeId: wh,
  productId: "fruit",
  supplierId: "supplier",
  date: "2026-11-13",
  quality: "ready",
  receivedKg: 10,
  receivedPieces: 5,
  kg: 0,
  pieces: 0,
  unitCost: 40000,
};
const reportState = {
  warehouseVersion: 107,
  stores: s.stores,
  lots: [root],
  unitLots: [
    {
      id: "coral",
      storeId: wh,
      productId: "coral",
      receivedQty: 4,
      qty: 0,
      unit: "kg",
      unitCost: 100000,
    },
    {
      id: "coral-store",
      sourceLotId: "coral",
      storeId: store,
      productId: "coral",
      receivedQty: 4,
      qty: 2,
      unit: "kg",
      unitCost: 200000,
    },
  ],
  origins: [{ lot_id: "coral", inputs: [{ lotId: "root", qty: 10 }] }],
  orders: [
    {
      id: "order",
      status: "paid",
      payment_status: "paid",
      subtotal: 500000,
      total: 500000,
      lines: [{ lineId: "line", itemType: "finished", qty: 2, price: 250000 }],
      consumption: [{ lineId: "line", lotId: "coral-store", qty: 2, unitCost: 200000 }],
    },
  ],
};
const merged = applySupplyResponse(s, {
  warehouseDelta: true,
  transferId: t.id,
  scans: [{ barcode: code(1), scannedAt: "delta-time" }],
  event: { id: "delta-event" },
});
assert.equal(merged.transfers[0].items[0].scannedAt, "delta-time");
assert.equal(merged.products, s.products);
assert.equal(merged.supplyEvents.at(-1).id, "delta-event");
const report = batchReports(reportState)[0];
assert.equal(
  report.allocatedRevenue,
  500000,
  "internal markup does not dilute attribution",
);
assert.equal(report.cogs, 200000);
assert.equal(report.remainingCost, 200000);
const movementState = {
  stores: s.stores,
  products: s.products,
  lots: [
    { ...root, id: "stock", kg: 80, pieces: 40, receivedKg: 100 },
    {
      ...root,
      id: "stock-store",
      sourceLotId: "stock",
      storeId: store,
      receivedKg: 20,
      kg: 20,
      pieces: 10,
    },
  ],
  unitLots: [],
  events: [],
  journal: [
    ["receipt", "stock", wh, 100],
    ["transfer_dispatch", "stock", wh, -20],
    ["transfer_dispatch", "stock", wh, -2],
    ["transfer_cancel", "stock", wh, 2],
    ["transfer_receive", "stock-store", store, 20],
  ].map(([action, lot_id, store_id, qty], i) => ({
    event_id: String(i),
    action,
    lot_id,
    store_id,
    product_id: "fruit",
    unit: "kg",
    qty,
    date: "2026-11-13",
  })),
};
const ledger = stockReport(movementState, { from: "2026-11-13", to: "2026-11-13" });
assert.equal(ledger.rows.find((r) => r.storeId === wh).transferOut, 20);
assert.equal(ledger.rows.find((r) => r.storeId === store).transferIn, 20);
console.log(
  "PASS warehouse UI: dispatch, scan mismatch, partial receiving, persistent scan, retry, prices, supplier plans, roles, cutting, service, print escaping, demo isolation and supplier cost attribution",
);
