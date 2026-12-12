import assert from "node:assert/strict";
import { Node, makeModal } from "./variant-dom.mjs";
import { branchPricingPage, bindBranchPricing } from "../pos/produk/branch-prices-ui.mjs";
import { pricesForBranch } from "../pos/produk/branch-prices.mjs";
import { cashierQuote } from "../pos/cashier/cashier.mjs";
const a = "hi",
  b = "jb";
const products = [
  {
    id: "fruit",
    name: "Monthong",
    sku: "BU-MONTHONG",
    stockUnit: "kg_butir",
    itemType: "direct",
    priceKg: 80000,
    pricePiece: 150000,
  },
  {
    id: "pack",
    name: "Durpas 500 g",
    sku: "DP500",
    stockUnit: "pcs",
    itemType: "finished",
    salePrice: 70000,
  },
  { id: "raw", name: "Gula", stockUnit: "g", itemType: "raw" },
  {
    id: "menu",
    name: "Es durian",
    sku: "MENU-ES",
    stockUnit: "porsi",
    itemType: "recipe",
  },
];
const state = {
  access: { backoffice: true, finance: true },
  branchPricingVersion: 123,
  locations: [
    { id: a, name: "Harapan Indah", locationType: "store" },
    { id: b, name: "Jababeka", locationType: "store" },
    { id: "wh", name: "Gudang pusat", locationType: "warehouse" },
  ],
  products,
  branchPrices: [
    { storeId: b, productId: "pack", stockUnit: "pcs", salePrice: 75000, revision: 1 },
  ],
  unitLots: [
    {
      id: "pack-hi",
      productId: "pack",
      storeId: a,
      unit: "pcs",
      qty: 3,
      unitCost: 40000,
    },
    {
      id: "pack-jb",
      productId: "pack",
      storeId: b,
      unit: "pcs",
      qty: 2,
      unitCost: 42000,
    },
    {
      id: "pack-old",
      productId: "pack",
      storeId: b,
      unit: "pcs",
      qty: 0,
      unitCost: 90000,
      date: "2026-12-01",
    },
    { id: "raw-hi", productId: "raw", storeId: a, unit: "g", qty: 100, unitCost: 0 },
  ],
};
const root = new Node("main"),
  modal = makeModal(),
  calls = [];
const singleStore = new Node("main");
singleStore.innerHTML = branchPricingPage(
  { ...state, locations: [state.locations[1]] },
  null,
);
const singleStoreSale = singleStore
  .querySelector('[data-price-product="pack"]')
  .querySelector("[data-price-sale]");
assert.match(singleStoreSale.textContent, /75.000/);
assert.match(singleStoreSale.textContent, /Khusus cabang/);
assert.doesNotMatch(singleStoreSale.textContent, /Master Barang/);
assert.match(
  singleStore
    .querySelector('[data-price-product="fruit"]')
    .querySelector("[data-price-sale]").textContent,
  /Master Barang/,
);
globalThis.document = { querySelector: (q) => root.querySelector(q) };
root.innerHTML = branchPricingPage(state, a);
let refreshPage;
const ctx = {
  onPageRefresh(update) {
    refreshPage = update;
  },
  workspace: "backoffice",
  getState: () => state,
  modal: modal.modal,
  toast: () => {},
  mutate: async (action, p) => {
    calls.push([action, p]);
    state.branchPrices = state.branchPrices
      .filter((r) => r.storeId !== p.storeId || r.productId !== p.productId)
      .concat({ ...p, revision: p.expectedRevision + 1 });
  },
};
bindBranchPricing(ctx);
const select = root.querySelector("[data-retail-store]"),
  list = root.querySelector("[data-retail-rows]");
assert.ok(
  select.closest("form").matches('form[role="search"]'),
  "Price filters belong to a named search form, excluded from unsaved-data tracking",
);
assert.equal(select.closest("form").attrs["aria-label"], "Filter harga");
assert.equal(select.value, a);
assert.equal(select.options.length, 4);
assert(list.textContent.includes("Gula"));
assert(select.textContent.includes("Gudang pusat"));
assert.equal(list.querySelectorAll("[data-price-product]").length, products.length);
assert.match(
  list.querySelector('[data-price-product="raw"]').textContent,
  /Bahan internal/,
);
assert.match(list.querySelector('[data-price-product="raw"]').textContent, /Rp\. 0,00/);
assert.match(
  list.querySelector('[data-price-product="menu"]').textContent,
  /Belum tersedia/,
);
assert.equal(list.querySelectorAll("input").length, 0);
assert.match(list.querySelector('[data-price-product="pack"]').textContent, /40.000/);
assert.doesNotMatch(list.textContent, /90.000/);
select.value = b;
await select.fire("change");
assert.match(list.textContent, /75.000/);
const search = root.querySelector("[data-retail-search]");
search.value = "DP500";
await search.fire("input");
assert(!list.textContent.includes("Monthong"));
const open = (product, shop = select.value) => {
  list.listeners.click[0]({
    target: list.querySelector('[data-price-product="' + product + '"]'),
  });
  const detail = modal.latest;
  detail.listeners.click[0]({
    target: detail.querySelector(
      `[data-edit-retail="${product}"][data-price-branch="${shop}"]`,
    ),
  });
};
open("pack");
let form = modal.latest.querySelector("form");
assert(modal.latest.textContent.includes("Jababeka"));
assert.equal(form.elements.namedItem("salePrice").value, "75000");
form.elements.namedItem("salePrice").value = "77000";
await form.fire("submit");
assert.equal(calls[0][0], "branch_price_save");
assert.equal(calls[0][1].storeId, b);
assert.equal(calls[0][1].expectedRevision, 1);
assert.match(list.textContent, /77.000/);
assert.equal(select.value, b);
assert.equal(pricesForBranch(state, a).products[1].salePrice, 70000);
assert.equal(pricesForBranch(state, b).products[1].salePrice, 77000);
assert.equal(state.products[1].salePrice, 70000);
const checkout = { storeId: b, lines: [{ productId: "pack", qty: 2, price: 77000 }] };
assert.equal(cashierQuote(state, checkout).subtotal, 154000);
assert.throws(
  () => cashierQuote(state, { ...checkout, storeId: a }),
  /Harga jual cabang/,
);
search.value = "";
await search.fire("input");
open("fruit");
form = modal.latest.querySelector("form");
assert(form.elements.namedItem("priceKg"));
assert(form.elements.namedItem("pricePiece"));
assert(!form.elements.namedItem("salePrice"));
assert.equal(
  pricesForBranch({ ...state, stockDemo: { sessionId: "demo" } }, b).products[1]
    .salePrice,
  70000,
);

root.innerHTML = branchPricingPage(state, null);
bindBranchPricing(ctx);
assert.equal(root.querySelector("[data-retail-store]").value, "");
const allRows = root.querySelector("[data-retail-rows]");
assert.equal(allRows.querySelectorAll("[data-price-product]").length, products.length);
const packCard = allRows.querySelector('[data-price-product="pack"]');
for (const value of ["70.000", "77.000", "40.000", "42.000"])
  assert.ok(packCard.textContent.includes(value), value);
assert.doesNotMatch(packCard.textContent, /90.000/);
for (const shop of [a, b]) {
  allRows.listeners.click[0]({ target: packCard });
  const detail = modal.latest;
  const edit = detail.querySelector(
    `[data-edit-retail="pack"][data-price-branch="${shop}"]`,
  );
  assert(edit);
  detail.listeners.click[0]({ target: edit });
  assert(
    modal.latest.textContent.includes(state.locations.find((st) => st.id === shop).name),
  );
  modal.latest.close();
}

allRows.listeners.click[0]({ target: packCard });
let detail = modal.latest;
assert.equal(detail.querySelectorAll('[data-edit-retail="pack"]').length, 2);
detail.listeners.click[0]({ target: detail.querySelector('[data-cost-detail="pack"]') });
assert.match(modal.latest.textContent, /Modal per batch/);
for (const label of ["Harapan Indah", "Jababeka", "40.000", "42.000", "90.000"])
  assert.ok(modal.latest.textContent.includes(label), label);
assert.equal(modal.latest.querySelectorAll('input[type="number"]').length, 0);

allRows.listeners.click[0]({
  target: allRows.querySelector('[data-price-product="raw"]'),
});
assert.match(modal.latest.textContent, /Bahan internal/);
assert.equal(modal.latest.querySelectorAll("[data-edit-retail]").length, 0);
allRows.listeners.click[0]({
  target: allRows.querySelector('[data-price-product="menu"]'),
});
assert.ok(modal.latest.querySelector('[data-cost-detail="menu"]').disabled);

const allSelect = root.querySelector("[data-retail-store]");
allSelect.value = "wh";
await allSelect.fire("change");
assert.match(allRows.textContent, /Harga jual di cabang/);
allRows.listeners.click[0]({
  target: allRows.querySelector('[data-price-product="pack"]'),
});
assert.equal(modal.latest.querySelectorAll("[data-edit-retail]").length, 0);

assert.equal(branchPricingPage({ ...state, access: {} }, a, "backoffice"), "");
assert.equal(branchPricingPage(state, a, "warehouse"), "");
assert.equal(branchPricingPage({ ...state, stockDemo: { sessionId: "demo" } }, a), "");
assert.match(branchPricingPage({ ...state, branchPricingVersion: 0 }, a), /40.000/);

root.innerHTML = branchPricingPage(state, a);
bindBranchPricing(ctx);
const guardedList = root.querySelector("[data-retail-rows]");
guardedList.listeners.click[0]({
  target: guardedList.querySelector('[data-price-product="pack"]'),
});
detail = modal.latest;
detail.listeners.click[0]({ target: detail.querySelector('[data-edit-retail="pack"]') });
form = modal.latest.querySelector("form");
const before = calls.length;
state.access = {};
await form.fire("submit");
assert.equal(calls.length, before, "Revoked access must not submit a price mutation");
assert.match(modal.latest.textContent, /Akses pengaturan harga tidak tersedia/);
state.access = { backoffice: true, finance: true };

const save = ctx.mutate,
  attempts = [];
ctx.mutate = async (action, payload) => {
  attempts.push({ ...payload });
  if (attempts.length === 1) throw Error("Gangguan sementara");
  return save(action, payload);
};
form.elements.namedItem("salePrice").value = "72000";
await form.fire("submit");
assert.match(modal.latest.textContent, /Gangguan sementara/);
await form.fire("submit");
assert.equal(attempts.length, 2);
assert.deepEqual(
  attempts[0],
  attempts[1],
  "Retry preserves the operation ID and revision",
);
assert.equal(pricesForBranch(state, a).products[1].salePrice, 72000);
ctx.mutate = save;

const filter = root.querySelector("[data-price-filter]");
assert.ok(root.querySelector("#pricing-filter").hidden);
await filter.fire("click");
assert.ok(!root.querySelector("#pricing-filter").hidden);
await root.querySelector("#pricing-filter").fire("submit");
assert.ok(root.querySelector("#pricing-filter").hidden);

const refreshSelect = root.querySelector("[data-retail-store]"),
  refreshSearch = root.querySelector("[data-retail-search]");
refreshSelect.value = b;
await refreshSelect.fire("change");
refreshSearch.value = "DP500";
await refreshSearch.fire("input");
ctx.refresh = async () => {
  state.branchPrices = state.branchPrices.map((rate) =>
    rate.storeId === b && rate.productId === "pack"
      ? { ...rate, salePrice: 78000 }
      : rate,
  );
};
await filter.fire("click");
assert.equal(root.querySelector("[data-retail-refresh]"), null);
await ctx.refresh();
await refreshPage();
assert.equal(refreshSelect.value, b);
assert.equal(refreshSearch.value, "DP500");
assert.equal(guardedList.querySelectorAll("[data-price-product]").length, 1);
assert.match(guardedList.textContent, /78.000/);
