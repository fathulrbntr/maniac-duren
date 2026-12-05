import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { emptyState, applyAction, money as formatMoney } from "../pos/sistem/core.mjs";
import { normalizeProduct } from "../pos/produk/catalog.mjs";
import { productDialog } from "../pos/produk/product-dialog.mjs";
import { inventoryPanel } from "../pos/inventory/inventory-ui.mjs";
import { Node, FormDataAdapter, makeModal } from "./variant-dom.mjs";

const money = (value) => formatMoney(value).replace(/^Rp\s*/, "Rp");
const fruit = {
  id: id(),
  name: "Durian",
  sku: "DURIAN",
  itemType: "direct",
  category: "Buah",
  stockUnit: "kg_butir",
  priceKg: 100000,
  pricePiece: 200000,
  buyPrice: 60000,
};
assert(
  !Object.hasOwn(normalizeProduct(fruit), "buyPricePiece"),
  "Older payloads preserve the existing optional field",
);
for (const value of [null, "", "  "])
  assert.equal(normalizeProduct({ ...fruit, buyPricePiece: value }).buyPricePiece, null);
for (const value of [0, "0", 75000, "75000.50", 1e12])
  assert.equal(
    normalizeProduct({ ...fruit, buyPricePiece: value }).buyPricePiece,
    Number(value),
  );
for (const value of [-1, 1e12 + 1, Infinity, NaN, "n/a", true, {}, []])
  assert.throws(
    () => normalizeProduct({ ...fruit, buyPricePiece: value }),
    /Harga beli per butir/,
  );
assert.throws(
  () =>
    normalizeProduct({
      ...fruit,
      stockUnit: "pcs",
      salePrice: 200000,
      buyPricePiece: 75000,
    }),
  /khusus/,
);
let state = {
  ...emptyState(),
  products: [],
  stores: [{ id: "outlet", name: "Outlet A" }],
  productCostVersion: 77,
};
state = applyAction(state, "product_save", { ...fruit, buyPricePiece: 75000 });
state = applyAction(state, "product_save", { ...fruit, editing: true });
assert.equal(state.products[0].buyPricePiece, 75000);
assert.equal(state.products[0].buyPrice, 60000);
const root = new Node();
root.innerHTML = inventoryPanel(state, "outlet", {}, "products");
assert(
  root
    .querySelector(".inv-variant-group summary [data-card-buy] small")
    .textContent.includes(`${money(75000)} /butir`),
);
assert.equal(
  root.querySelector(".inv-ready-dot").attrs["aria-label"],
  "Habis / belum siap",
);
state.lots.push({
  id: id(),
  productId: fruit.id,
  storeId: "outlet",
  kg: 6,
  pieces: 2,
  date: "2000-01-01",
  quality: "ready",
});
root.innerHTML = inventoryPanel(state, "outlet", {}, "stock");
assert.equal(root.querySelector(".inv-ready-dot").attrs["aria-label"], "Tersedia");
assert.equal(
  root.querySelector("[data-card-buy]"),
  null,
  "Inventory lists focus on physical stock rather than cost controls",
);
assert.match(root.querySelector("[data-inv-onhand]").textContent, /6 kg · 2 butir/);
assert.match(root.querySelector("[data-inv-transit]").textContent, /0 kg · 0 butir/);
const groupId = id();
state.products[0].variantGroupId = groupId;
state.products.push({
  ...fruit,
  id: id(),
  sku: "DURIAN-2",
  variantGroupId: groupId,
  buyPricePiece: 90000,
});
root.innerHTML = inventoryPanel(state, "outlet", {}, "products");
assert(
  root
    .querySelector(".inv-variant-group summary [data-card-buy] small")
    .textContent.includes(`${money(75000)} – ${money(90000)} /butir`),
);
delete state.products[1].buyPricePiece;
state.products[0].buyPricePiece = null;
root.innerHTML = inventoryPanel(state, "outlet", {}, "products");
assert.equal(
  root.querySelector(".inv-variant-group summary [data-card-buy] small").textContent,
  "— /butir",
);

const original = globalThis.FormData;
globalThis.FormData = FormDataAdapter;
try {
  const modal = makeModal(),
    posted = [];
  const ctx = {
    state: {
      ...emptyState(),
      stores: [{ id: "outlet", name: "Outlet A" }],
      opsVersion: 19,
      productCostVersion: 77,
    },
    store: "outlet",
    modal: modal.modal,
    mutate: async (action, payload) => {
      posted.push({ action, payload });
      return true;
    },
    render() {},
    toast() {},
  };
  const open = (product = fruit) => {
    productDialog({ ...ctx, product });
    const d = modal.latest;
    return {
      d,
      f: d.querySelector("form"),
      c: (name) => d.querySelector(`[name="${name}"]`),
    };
  };
  let { d, f, c } = open({ ...fruit, buyPricePiece: 75000 });
  assert.equal(c("buyPricePiece").value, "75000");
  assert.equal(c("buyPricePiece").disabled, false);
  c("buyPricePiece").value = "81000";
  await f.fire("submit");
  assert.equal(posted.at(-1).payload.buyPricePiece, 81000);
  ({ d, f, c } = open());
  c("buyPricePiece").value = "0";
  await f.fire("submit");
  assert.equal(posted.at(-1).payload.buyPricePiece, 0);
  ({ d, f, c } = open());
  c("buyPricePiece").value = "";
  await f.fire("submit");
  assert.equal(posted.at(-1).payload.buyPricePiece, null);
  ({ d, f, c } = open());
  c("buyPricePiece").value = "75000";
  c("stockUnit").value = "pcs";
  await c("stockUnit").fire("change");
  c("salePrice").value = "100000";
  assert.equal(c("buyPricePiece").disabled, true);
  await f.fire("submit");
  assert(!Object.hasOwn(posted.at(-1).payload, "buyPricePiece"));
  ctx.state.productCostVersion = undefined;
  ({ d, f, c } = open());
  c("buyPricePiece").value = "75000";
  const before = posted.length;
  await f.fire("submit");
  assert.equal(posted.length, before);
  assert.match(d.querySelector("#form-error").textContent, /product-buy-piece-077/);
  ctx.state.productCostVersion = 77;
  ctx.state.access = { master: true, finance: false };
  ({ d, f, c } = open());
  assert.equal(c("buyPricePiece").disabled, true);
  assert.equal(c("buyPricePiece").closest("label").hidden, true);
  await f.fire("submit");
  assert(!Object.hasOwn(posted.at(-1).payload, "buyPricePiece"));
  delete ctx.state.access;
  productDialog(ctx);
  d = modal.latest;
  f = d.querySelector("form");
  c = (name) => d.querySelector(`[name="${name}"]`);
  c("name").value = "Durian baru";
  c("hasVariants").checked = true;
  await c("hasVariants").fire("change");
  d.querySelector("[data-axis-values]").value = "A, B";
  await d.querySelector("[data-build-variants]").fire("click");
  for (const [key, value] of Object.entries({
    buyPrice: 50000,
    buyPricePiece: 80000,
    priceKg: 100000,
    pricePiece: 150000,
  }))
    d.querySelector(`[data-bulk="${key}"]`).value = String(value);
  await d.querySelector("[data-apply-prices]").fire("click");
  await d.querySelector("[data-build-variants]").fire("click");
  assert(
    d.querySelectorAll('[data-value="buyPricePiece"]').every((x) => x.value === "80000"),
    "Rebuilding retains per-piece cost",
  );
  ctx.state.productCostVersion = undefined;
  const n = posted.length;
  await f.fire("submit");
  assert.equal(posted.length, n);
  assert.match(d.querySelector("#form-error").textContent, /product-buy-piece-077/);
  ctx.state.productCostVersion = 77;
  await f.fire("submit");
  assert.equal(posted.at(-1).action, "product_variants_save");
  assert(posted.at(-1).payload.variants.every((p) => p.buyPricePiece === 80000));
} finally {
  globalThis.FormData = original;
}
console.log(
  "PASS per-piece cost: validation, zero/null/omitted values, demo persistence, card ranges/availability, actual edit and bulk variant handlers, permissions and migration gate.",
);
