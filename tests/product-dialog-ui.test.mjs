import assert from "node:assert/strict";
import { emptyState } from "../pos/sistem/core.mjs";
import { productDialog } from "../pos/produk/product-dialog.mjs";
import { saveProduct } from "../pos/produk/catalog.mjs";
import { saveVariantProducts } from "../pos/produk/product-variants.mjs";
import {
  defaultPosCategories,
  savePosCategory,
  posCategoryIds,
} from "../pos/produk/pos-categories.mjs";
import { makeModal, FormDataAdapter } from "./variant-dom.mjs";

const original = globalThis.FormData;
globalThis.FormData = FormDataAdapter;
function setup(product) {
  let state = {
    ...emptyState(),
    products: product ? [product] : [],
    posCategories: defaultPosCategories(),
    posCategoryMembershipVersion: 2,
    opsVersion: 19,
    productCostVersion: 77,
    stores: [{ id: "outlet", name: "Outlet" }],
  };
  let categoryFailure = "",
    failProduct = false;
  const modal = makeModal(),
    calls = [];
  const ctx = {
    state,
    store: "outlet",
    modal: modal.modal,
    getState: () => state,
    render() {},
    toast() {},
    mutate: async (action, payload) => {
      calls.push({ action, payload: structuredClone(payload) });
      if (action === "product_save" && failProduct) return false;
      if (action === "pos_category_save" && categoryFailure === "before")
        throw Error("Koneksi terputus");
      const next = structuredClone(state);
      if (action === "product_save") saveProduct(next, payload, payload.editing);
      else if (action === "product_variants_save") saveVariantProducts(next, payload);
      else if (action === "pos_category_save") savePosCategory(next, payload);
      else throw Error(action);
      state = next;
      if (action === "pos_category_save" && categoryFailure === "after")
        throw Error("Respons terputus");
      return true;
    },
  };
  productDialog({ ...ctx, product });
  const d = modal.latest,
    f = d.querySelector("form"),
    c = (name) => f.elements.namedItem(name);
  const fill = () => {
    for (const [name, value] of Object.entries({
      name: "Monthong",
      sku: "MT-1",
      buyPrice: "60000",
      buyPricePiece: "80000",
      priceKg: "100000",
      pricePiece: "150000",
      barcode: "0001",
    }))
      c(name).value = value;
  };
  return {
    d,
    f,
    c,
    fill,
    calls,
    state: () => state,
    failCategory: (value) => (categoryFailure = value),
    failProduct: (value) => (failProduct = value),
    fruitCategory: state.posCategories.find((c) => c.name === "Buah").id,
  };
}
try {
  let h = setup();
  const change = async (key, value, event = "change") => {
    h.c(key).value = value;
    await h.c(key).fire(event);
  };
  const drinks = h.state().posCategories.find((c) => c.name === "Minuman").id;
  assert.equal(h.c("sku").value, "");
  for (const [name, suffix] of [
    ["Durian Monthong", "BUAH"],
    ["Coral Monthong", "CORAL"],
    ["Daging Durian Monthong", "DAGING"],
    ["Durpas Monthong 500 gr", "DP500"],
    ["Durpas Monthong 1 kg", "DP1KG"],
  ]) {
    await change("name", name, "input");
    assert.equal(h.c("sku").value, `MD-MONTHONG-${suffix}`);
  }
  h.state().products.push({ id: "old", sku: "md-monthong-buah" });
  await change("name", "Monthong", "input");
  await change("posCategory", h.fruitCategory);
  assert.equal(h.c("sku").value, "MD-MONTHONG-BUAH-2");
  const categoryId = (name) => h.state().posCategories.find((c) => c.name === name).id;
  await change("posCategory", categoryId("Coral"));
  await change("itemType", "finished");
  assert.equal(h.c("sku").value, "MD-MONTHONG-CORAL");
  await change("posCategory", categoryId("Durpas"));
  await change("name", "Musang King Fresh 500g", "input");
  assert.equal(h.c("sku").value, "MD-MK-FRESH-DP500");
  await change("name", "Durian Kupas Black Thorn Nitrogen 1000 gram", "input");
  assert.equal(h.c("sku").value, "MD-BT-NITROGEN-DP1KG");
  await change("name", "Durpas Monthong", "input");
  await h.d.querySelector("[data-toggle-product-variants]").fire("click");
  h.d.querySelector("[data-axis-values]").value = "500 gr, 1 kg";
  await h.d.querySelector("[data-build-variants]").fire("click");
  assert.deepEqual(
    h.d.querySelectorAll('[data-value="sku"]').map((row) => row.value),
    ["MD-MONTHONG-DP500", "MD-MONTHONG-DP1KG"],
  );
  console.log("PASS durian catalog SKUs, categories, aliases, weights and variants.");

  h = setup();
  await change("name", "  És   Durian!  ", "input");
  assert.equal(h.c("sku").value, "MD-ES-DURIAN-JUAL");
  await change("posCategory", drinks);
  assert.equal(h.c("sku").value, "MD-ES-DURIAN-MINUMAN-JUAL");
  await change("itemType", "recipe");
  const base = "MD-ES-DURIAN-MINUMAN-MENU";
  assert.equal(h.c("sku").value, base);
  h.state().products.push(
    { id: "used", sku: base.toLowerCase() },
    { id: "used-2", sku: base + "-2" },
  );
  await change("name", "Es Durian", "input");
  assert.equal(h.c("sku").value, base + "-3");
  await change("sku", "CUSTOM-1", "input");
  await change("name", "Es Durian Susu", "input");
  await change("itemType", "raw");
  assert.equal(h.c("sku").value, "CUSTOM-1");
  await change("sku", "", "blur");
  assert.equal(h.c("sku").value, "MD-ES-DURIAN-SUSU-BAKU");
  await change("itemType", "prep");
  assert.equal(h.c("sku").value, "MD-ES-DURIAN-SUSU-PRODUKSI");
  await change("itemType", "recipe");
  await change("name", "Es Durian", "input");
  h.c("salePrice").value = "22000";
  h.c("barcode").value = "000237";
  await h.f.fire("submit");
  const added = h.state().products.at(-1);
  assert.equal(added.sku, base + "-3");
  assert.equal(added.barcode, "000237");
  assert.deepEqual(posCategoryIds(h.state(), added), [drinks]);
  h = setup(added);
  await change("name", "Es Durian Baru", "input");
  await change("itemType", "finished");
  assert.equal(h.c("sku").value, added.sku);

  h = setup();
  await change("name", "A".repeat(85), "input");
  await change("posCategory", drinks);
  const long = h.c("sku").value;
  assert.equal(long.length, 40);
  h.state().products.push({ id: "long", sku: long });
  await change("name", "A".repeat(86), "input");
  assert.match(h.c("sku").value, /-MINUMAN-JUAL-2$/);
  assert.equal(h.c("sku").value.length, 40);
  await change("name", "", "input");
  assert.equal(h.c("sku").value, "");
  console.log(
    "PASS automatic SKU: visible category, item type, collision, max length, override, barcode, edit and save.",
  );

  // The visible Add Variant button uses the existing editor without submitting
  // the product. Returning to one product preserves all entered values.
  h = setup();
  h.fill();
  const toggle = h.d.querySelector("[data-toggle-product-variants]");
  await toggle.fire("click");
  assert.equal(h.c("hasVariants").checked, true);
  assert.equal(toggle.attrs["aria-expanded"], "true");
  assert.equal(h.d.querySelector("#single-product-fields").disabled, true);
  assert.equal(h.calls.length, 0);
  await toggle.fire("click");
  assert.equal(h.c("hasVariants").checked, false);
  assert.equal(toggle.attrs["aria-expanded"], "false");
  assert.equal(h.c("priceKg").value, "100000");
  assert.equal(h.c("buyPricePiece").value, "80000");
  await h.f.fire("submit");
  assert.deepEqual(
    h.calls.map((c) => c.action),
    ["product_save"],
  );
  assert.equal(h.state().products[0].barcode, "0001");
  assert.equal(
    h.state().products[0].photo,
    "",
    "Dummy preview must never be saved as an upload",
  );

  // A category failure after a successful product save must never create or
  // adjust the product again. Retry retains the exact category operation ID.
  for (const failure of ["before", "after"]) {
    h = setup();
    h.fill();
    h.c("posCategory").value = h.fruitCategory;
    h.failCategory(failure);
    await h.f.fire("submit");
    assert.equal(h.state().products.length, 1);
    assert(!h.d.closed);
    assert(h.d.querySelector(".product-entry-fields").disabled);
    assert.match(h.d.querySelector("#form-error").textContent, /Barang sudah tersimpan/);
    assert.equal(h.d.querySelector("[data-finish-product]").hidden, false);
    h.failCategory("");
    await h.f.fire("submit");
    assert.deepEqual(
      h.calls.map((c) => c.action),
      ["product_save", "pos_category_save", "pos_category_save"],
    );
    assert.deepEqual(h.calls[1].payload, h.calls[2].payload);
    assert.equal(h.state().products.length, 1);
    assert.deepEqual(posCategoryIds(h.state(), h.state().products[0]), [h.fruitCategory]);
    assert(h.d.closed);
    assert.deepEqual(h.state().lots, []);
    assert.deepEqual(h.state().unitLots, []);
  }

  // Failed product writes cannot issue a category write.
  h = setup();
  h.fill();
  h.c("posCategory").value = h.fruitCategory;
  h.failProduct(true);
  await h.f.fire("submit");
  assert.equal(h.calls.length, 1);
  assert.equal(h.state().products.length, 0);
  assert.equal(h.d.querySelector(".product-entry-fields").disabled, false);

  // A category may be left for later without losing the confirmed product.
  h = setup();
  h.fill();
  h.c("posCategory").value = h.fruitCategory;
  h.failCategory("before");
  await h.f.fire("submit");
  await h.d.querySelector("[data-finish-product]").fire("click");
  assert(h.d.closed);
  assert.equal(h.state().products.length, 1);

  // All new variants receive the selected shared category in one operation.
  h = setup();
  h.c("name").value = "Monthong";
  h.c("posCategory").value = h.fruitCategory;
  await h.d.querySelector("[data-toggle-product-variants]").fire("click");
  h.d.querySelector("[data-axis-values]").value = "Kecil, Besar";
  await h.d.querySelector("[data-build-variants]").fire("click");
  for (const key of ["priceKg", "pricePiece"])
    h.d.querySelector(`[data-bulk="${key}"]`).value = "100000";
  await h.d.querySelector("[data-apply-prices]").fire("click");
  await h.f.fire("submit");
  assert.deepEqual(
    h.calls.map((c) => c.action),
    ["product_variants_save", "pos_category_save"],
  );
  assert.equal(h.state().products.length, 2);
  assert.deepEqual(
    h.state().products.map((p) => p.sku),
    ["MD-MONTHONG-KECIL-BUAH", "MD-MONTHONG-BESAR-BUAH"],
  );
  assert(
    h
      .state()
      .products.every((p) => posCategoryIds(h.state(), p).includes(h.fruitCategory)),
  );

  // Rebuilding only changes generated values. A custom SKU also reserves
  // its place before other rows of this group receive automatic suggestions.
  const variantSkus = () =>
    h.d.querySelectorAll('[data-value="sku"]').map((input) => input.value);
  h = setup();
  await change("name", "Es Durian", "input");
  await change("itemType", "finished");
  await h.d.querySelector("[data-toggle-product-variants]").fire("click");
  h.d.querySelector("[data-axis-values]").value = "Kecil, Besar";
  const build = h.d.querySelector("[data-build-variants]");
  await build.fire("click");
  assert.deepEqual(variantSkus(), ["MD-ES-DURIAN-KECIL-OLAH", "MD-ES-DURIAN-BESAR-OLAH"]);
  const reserved = "MD-ES-DURIAN-KECIL-MINUMAN-OLAH";
  h.d.querySelectorAll('[data-value="sku"]')[1].value = reserved;
  await change("posCategory", drinks);
  await build.fire("click");
  assert.deepEqual(variantSkus(), [reserved + "-2", reserved]);
  await build.fire("click");
  assert.deepEqual(variantSkus(), [reserved + "-2", reserved]);

  // Raw/prep stock stays outside sale categories; selecting another unit
  // removes the per-piece field from the submitted payload.
  h = setup();
  h.c("name").value = "Gula";
  h.c("sku").value = "GULA";
  h.c("posCategory").value = h.fruitCategory;
  h.c("itemType").value = "raw";
  await h.c("itemType").fire("change");
  h.c("stockUnit").value = "g";
  await h.c("stockUnit").fire("change");
  assert(h.c("posCategory").disabled);
  assert(h.c("buyPricePiece").disabled);
  assert.equal(h.d.querySelector(".product-buy-field span").textContent, "Harga Beli /g");
  await h.f.fire("submit");
  assert.deepEqual(
    h.calls.map((c) => c.action),
    ["product_save"],
  );
  assert.equal(h.state().products[0].category, null);
  assert.equal(h.state().products[0].stockUnit, "g");
  console.log(
    "PASS product popup: real Add Variant toggle, retained values, category assignment for products/variants, partial-save recovery before/after commit, stable retry IDs, raw exclusion, barcode and photo preservation.",
  );
} finally {
  globalThis.FormData = original;
}
