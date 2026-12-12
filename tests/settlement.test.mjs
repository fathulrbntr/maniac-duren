import assert from "node:assert/strict";
import { today } from "../pos/sistem/core.mjs";
import { dailySettlement, canReadSettlement } from "../pos/cashier/settlement.mjs";
import {
  settlementReceiptHTML,
  showDailySettlement,
} from "../pos/cashier/settlement-ui.mjs";
import { shiftBanner, bindShiftBanner } from "../pos/cashier/cashier-shifts-ui.mjs";
import { makeModal, Node } from "./variant-dom.mjs";
import { printDocument } from "./receipt-print-dom.mjs";

const date = today();
const fruit = (kg) => ({
  productId: "fruit",
  name: "Monthong <aman>",
  unit: "KG",
  qty: kg,
  kg,
  pieces: 1,
  price: 100000,
});
const order = (id, extra = {}) => ({
  id,
  store_id: "hi",
  business_date: date,
  status: "paid",
  payment_status: "paid",
  cashierId: "cashier",
  total: 241400,
  subtotal: 241400,
  payment: "Tunai",
  lines: [fruit(2.414)],
  ...extra,
});
const state = {
  me: { id: "cashier", userId: "auth", role: "cashier", name: "Kasir HI" },
  access: { sell: true },
  dataEpoch: "ledger",
  cashierShiftVersion: 83,
  stores: [
    { id: "hi", name: "Harapan Indah" },
    { id: "jb", name: "Jababeka" },
  ],
  products: [{ id: "fruit", name: "Monthong" }],
  orders: [
    order("fruit-sale"),
    order("durpas-sale", {
      payment: "QRIS",
      total: 90000,
      subtotal: 100000,
      lines: [{ productId: "durpas", name: "Durpas", unit: "pcs", qty: 2, price: 50000 }],
    }),
    order("another-cashier", {
      cashierId: "other",
      total: 10000,
      subtotal: 10000,
      lines: [fruit(0.1)],
    }),
    order("old-day", { business_date: "2020-01-01" }),
    order("unpaid", { status: "queued", payment_status: "unpaid" }),
    order("voided", { status: "cancelled", payment_status: "refunded", total: 60000 }),
    order("other-outlet", { store_id: "jb" }),
  ],
  sales: [
    {
      id: "fruit-sale",
      storeId: "hi",
      date,
      cashierId: "cashier",
      total: 241400,
      lines: [],
    },
  ],
};
state.orders.push(structuredClone(state.orders[1]));
const initial = JSON.stringify(state);
let report = dailySettlement(state, "hi", { refreshed: true });
assert.equal(report.count, 2);
assert.equal(report.total, 331400);
assert.equal(report.gross, 341400);
assert.equal(report.discounts, 10000);
assert.equal(report.cashier, "Kasir HI");
assert.equal(report.sourceLabel, "Transaksi kasir");
assert.equal(report.productCount, 2);
assert.deepEqual(report.units, [
  { unit: "kg", qty: 2.414 },
  { unit: "pcs", qty: 2 },
]);
assert.equal(report.fruitPieces, 1);
assert.equal(report.fruitKg, 2.414);
assert.equal(report.voidCount, 1);
assert.equal(report.voidTotal, 60000);
assert.equal(report.provisional, false);
assert.equal(
  report.products.reduce((total, product) => total + product.revenue, 0),
  report.total,
);
assert.equal(
  report.payments.reduce((total, payment) => total + payment.total, 0),
  report.total,
);
assert.equal(JSON.stringify(state), initial, "Reporting cannot mutate orders or stock");
assert(!settlementReceiptHTML(report).includes("Monthong <aman>"));
assert.match(settlementReceiptHTML(report), /Monthong &lt;aman&gt;/);
assert.throws(() => dailySettlement(state, "missing"), /Akses/);
assert(!canReadSettlement({ ...state, access: { attendance: true } }, "hi"));
assert(!canReadSettlement({ ...state, me: null }, "hi"));
for (const access of [{ reports: true }, { finance: true }]) {
  const all = dailySettlement({ ...state, access }, "hi", { refreshed: true });
  assert.equal(all.count, 3);
  assert.equal(all.total, 341400);
  assert.equal(all.fruitKg, 2.514);
  assert.equal(all.cashier, "Semua kasir");
}
const pending = structuredClone(state);
pending.orders.find((row) => row.id === "fruit-sale").localSync = "pending";
report = dailySettlement(pending, "hi", { refreshed: true });
assert.equal(report.total, 331400, "A local saved sale is counted once");
assert.equal(report.pendingCount, 1);
assert.equal(report.pendingTotal, 241400);
assert.equal(report.provisional, true);
assert.match(settlementReceiptHTML(report), /SEMENTARA/);
assert.equal(dailySettlement(state, "hi").provisional, true, "Cached data is labeled");

const directSale = (id, extra = {}) => ({
  id,
  storeId: "hi",
  date,
  cashierId: "cashier",
  total: 1000,
  payment: "Tunai",
  lines: [{ productId: "fruit", unit: "KG", kg: 0.01, pieces: 1, total: 1000 }],
  ...extra,
});
const mixed = {
  ...state,
  access: { reports: true },
  orders: [],
  sales: [
    directSale("legacy-paid"),
    directSale("explicit-paid", { paymentStatus: "paid" }),
    ...["pending", "partial", "paid"].map((paymentStatus) =>
      directSale("wholesale-" + paymentStatus, {
        sourceType: "wholesale",
        paymentStatus,
      }),
    ),
    ...["pending", "partial", "unpaid", "refunded"].map((paymentStatus) =>
      directSale("direct-" + paymentStatus, { paymentStatus }),
    ),
    directSale("direct-snake-unpaid", { payment_status: "unpaid" }),
    directSale("direct-cancelled", { status: "cancelled" }),
  ],
};
const retail = dailySettlement(mixed, "hi", { refreshed: true });
assert.equal(retail.count, 2, "Only paid direct retail belongs to the cashier recap");
assert.equal(retail.total, 2000);
assert.equal(retail.gross, 2000);
assert.equal(retail.products[0].qty, 0.02);
assert.deepEqual(retail.payments, [{ name: "Tunai", count: 2, total: 2000 }]);
assert.equal(retail.sourceLabel, "Transaksi kasir dan penjualan langsung");
assert.match(settlementReceiptHTML(retail), /Penjualan grosir tidak termasuk/);
for (const access of [{ sell: true }, { finance: true }]) {
  const limited = dailySettlement({ ...mixed, access }, "hi", { refreshed: true });
  assert.equal(limited.count, 0, "Accounts without reports do not include legacy sales");
  assert.equal(limited.sourceLabel, "Transaksi kasir");
}
assert.equal(
  dailySettlement(
    { ...mixed, me: { ...mixed.me, role: "owner" }, access: { sell: true } },
    "hi",
  ).count,
  2,
  "Owner retains authorized direct retail sales",
);
const oldPaidToday = dailySettlement(
  {
    ...state,
    orders: [
      order("created-long-ago", {
        created_at: "2020-01-01T00:00:00Z",
        business_date: "2020-01-01",
        paid_date: date,
      }),
    ],
    sales: [],
  },
  "hi",
  { refreshed: true },
);
assert.equal(oldPaidToday.count, 1, "Payment date includes an old order paid today");
assert.equal(oldPaidToday.total, 241400);
const busyDay = dailySettlement(
  {
    ...state,
    orders: Array.from({ length: 351 }, (_, index) =>
      order("busy-" + index, {
        total: 1000,
        subtotal: 1000,
        lines: [fruit(0.01)],
      }),
    ),
    sales: [],
  },
  "hi",
  { refreshed: true },
);
assert.equal(busyDay.count, 351, "Daily totals must not truncate to recent orders");
assert.equal(busyDay.total, 351000);
assert.equal(busyDay.products[0].qty, 3.51);

const before = {
  document: globalThis.document,
  requestAnimationFrame: globalThis.requestAnimationFrame,
};
let live = structuredClone(state),
  reads = 0,
  release;
const modals = makeModal(),
  printing = printDocument(),
  messages = [];
const ctx = {
  getState: () => live,
  modal: modals.modal,
  toast: (message) => messages.push(message),
  refresh: async () => {
    reads++;
    return true;
  },
  mutate: () => {
    throw Error("Settlement cannot post transactions or close shifts");
  },
  render: () => {
    throw Error("Settlement cannot replace the cashier workspace");
  },
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
try {
  globalThis.document = printing.document;
  globalThis.requestAnimationFrame = (fn) => fn();
  const banner = new Node();
  banner.innerHTML = shiftBanner(live, "hi");
  bindShiftBanner(ctx, "hi", banner);
  assert(banner.querySelector('[data-settlement-store="hi"]'));
  await banner.querySelector('[data-settlement-store="hi"]').fire("click");
  await settle();
  let d = modals.latest;
  assert.equal(reads, 1);
  assert(!d.querySelector(".receipt-print").textContent.includes("SEMENTARA"));
  await d.querySelector("[data-settlement-print]").fire("click");
  await d.querySelector("[data-settlement-print]").fire("click");
  assert.equal(reads, 1, "Reprints use the same snapshot without another network wait");
  assert.equal(printing.printed.length, 2);
  assert.equal(printing.printed[0].text, printing.printed[1].text);
  assert.equal(
    printing.printed[0].frame.contentDocument.body.querySelectorAll(".receipt-print")
      .length,
    1,
  );
  assert.equal(JSON.stringify(live), initial);
  assert.match(printing.printed[0].text, /Rp\. [0-9]/);
  const reopenReport = async () => {
    d.close();
    await banner.querySelector('[data-settlement-store="hi"]').fire("click");
    await settle();
    d = modals.latest;
  };
  ctx.refresh = async () => {
    throw Error("Koneksi terputus");
  };
  await reopenReport();
  assert.match(
    d.querySelector("[data-settlement-status]").textContent,
    /Koneksi terputus/,
  );
  assert.match(d.querySelector(".receipt-print").textContent, /SEMENTARA/);
  let attempts = 0;
  ctx.refresh = async () => ++attempts === 2;
  await reopenReport();
  assert.equal(attempts, 2);
  assert.doesNotMatch(d.querySelector(".receipt-print").textContent, /SEMENTARA/);
  attempts = 0;
  ctx.refresh = async () => {
    attempts++;
    return false;
  };
  await reopenReport();
  assert.equal(attempts, 2);
  assert.match(d.querySelector(".receipt-print").textContent, /SEMENTARA/);
  d.close();
  ctx.refresh = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  d = showDailySettlement(ctx, "hi");
  const originalPreview = d.querySelector("[data-settlement-preview]").textContent;
  live = { ...live, me: { id: "next-user", userId: "next-auth", role: "cashier" } };
  release(true);
  await settle();
  assert.equal(d.querySelector("[data-settlement-preview]").textContent, originalPreview);
  const count = printing.printed.length;
  await d.querySelector("[data-settlement-print]").fire("click");
  assert.equal(printing.printed.length, count, "Old session cannot print on new login");
  assert.equal(messages.length, 0);
  console.log(
    "PASS settlement: day/outlet/cashier scope, mirrored and duplicate IDs, paid/void/unpaid handling, exact kg and unit totals, local pending warning, escaped thermal receipt, one-copy reprint, stale/offline/session guards, no transaction writes or workspace replacement.",
  );
} finally {
  Object.assign(globalThis, before);
}
