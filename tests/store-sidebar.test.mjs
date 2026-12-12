import assert from "node:assert/strict";
import { Node } from "./variant-dom.mjs";
import { navigation, visibleSections } from "../pos/sistem/navigation.mjs";
import { storePageTitles } from "../pos/sistem/workspaces.mjs";
import { cashierTransactions } from "../pos/laporan/reports.mjs";

const access = {
  workspace: "store",
  receive: true,
  stock: true,
  waste: true,
  sell: true,
  cashierExpenses: true,
  cut: true,
  kitchen: true,
  produce: true,
  serve: true,
  reports: true,
  attendance: true,
};
const groups = visibleSections(access);
assert.deepEqual(
  groups.map((g) => [g.label, g.pages]),
  [
    ["Toko", ["home"]],
    ["Stok & Penerimaan", ["receiving", "stock", "waste"]],
    ["Kasir", ["orders", "storeExpenses", "shifts"]],
    ["Kitchen", ["kitchen", "production"]],
    ["Waiters", ["service"]],
    ["Tukang Potong", ["cutting"]],
    ["Manajemen Toko", ["reports"]],
    ["Akun & perangkat", ["attendance", "devices", "guide"]],
    ["Riwayat", ["history"]],
  ],
);
const all = groups.flatMap((g) => g.pages);
assert.equal(all.length, new Set(all).size);
for (const [flags, expected] of [
  [
    { sell: true, cashierExpenses: true },
    ["orders", "storeExpenses", "shifts", "devices", "guide"],
  ],
  [{ kitchen: true, produce: true }, ["stock", "kitchen", "production", "guide"]],
  [{ cut: true, waste: true }, ["waste", "cutting", "guide"]],
  [{ serve: true }, ["service", "guide"]],
  [{ receive: true }, ["receiving", "stock", "guide"]],
  [{ reports: true }, ["reports", "guide"]],
])
  assert.deepEqual(
    visibleSections({ workspace: "store", ...flags }).flatMap((g) => g.pages),
    ["home", ...expected, "history"],
  );
for (const workspace of ["backoffice", "warehouse"])
  assert(
    !visibleSections({ ...access, workspace, backoffice: true }).some((g) =>
      g.pages.includes("salesreport"),
    ),
  );
const titles = { ...Object.fromEntries(all.map((v) => [v, v])), ...storePageTitles };
const root = new Node("main");
root.innerHTML = navigation(titles, "orders", () => "", access, {
  cashier: true,
  store_stock: true,
});
const button = (k) => root.querySelector(`[data-view="${k}"]`);
assert.equal(button("storehome"), null);
assert(!button("home").closest("details"));
assert.equal(button("stock").attrs["aria-label"], "Inventory");
assert.equal(button("orders").attrs["aria-label"], "POS");
assert.equal(button("salesreport"), null);
assert.equal(button("orders").attrs["aria-current"], "page");
assert(button("orders").closest("details").hasAttribute("open"));
assert(!button("receiving").closest("details").hasAttribute("open"));

const order = (id, store_id, cashierId, payment_status = "paid") => ({
  id,
  store_id,
  cashierId,
  payment_status,
  status: "paid",
  business_date: "2026-11-26",
  total: 100,
  payment: "Tunai",
  lines: [{ name: id, unit: "pcs", qty: 1, price: 100 }],
});
const sale = (id, storeId, cashierId) => ({
  id,
  storeId,
  cashierId,
  date: "2026-11-26",
  total: 100,
  payment: "Tunai",
  lines: [{ productId: "durian", kg: 2, unit: "KG", total: 100 }],
});
const state = {
  access: { sell: true },
  me: { id: "me" },
  products: [{ id: "durian", name: "Durian Bawor" }],
  orders: [
    order("own-order", "A", "me"),
    order("colleague", "A", "other"),
    order("other-branch", "B", "me"),
    order("refunded", "A", "me", "refunded"),
  ],
  sales: [
    sale("own-order", "A", "me"),
    sale("own-sale", "A", "me"),
    sale("refunded", "A", "me"),
    sale("historic", "A", null),
  ],
};
const cashierRows = cashierTransactions(state, "A");
assert.deepEqual(cashierRows.map((row) => row.id).sort(), ["own-order", "own-sale"]);
assert(cashierRows.some((row) => row.lines.some((line) => line.name === "Durian Bawor")));
const supervisorRows = cashierTransactions({ ...state, access: { reports: true } }, "A");
assert.deepEqual(supervisorRows.map((row) => row.id).sort(), [
  "colleague",
  "historic",
  "own-order",
  "own-sale",
]);
console.log(
  "PASS store sidebar, role visibility and branch-scoped cashier transactions.",
);
