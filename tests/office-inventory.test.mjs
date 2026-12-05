import assert from "node:assert/strict";
import {
  inventorySnapshot,
  inventoryTotals,
  inventoryHistory,
  balanceAt,
} from "../pos/inventory/office-inventory.mjs";
import { workspaceGroups } from "../pos/sistem/workspaces.mjs";
import {
  officeInventoryPage,
  bindOfficeInventory,
} from "../pos/inventory/office-inventory-ui.mjs";
import { Node, makeModal } from "./variant-dom.mjs";

const state = {
  products: [
    { id: "fruit", name: "Buah", stockUnit: "kg_butir" },
    { id: "milk", name: "Susu", stockUnit: "ml" },
    { id: "flour", name: "Tepung", stockUnit: "g" },
    { id: "empty", name: "Kemasan", stockUnit: "pcs" },
  ],
  unitLots: [
    {
      id: "m1",
      productId: "milk",
      storeId: "a",
      unit: "ml",
      qty: 100.5,
      receivedQty: 120,
      kind: "purchase",
      date: "2026-11-20",
    },
    {
      id: "f1",
      productId: "flour",
      storeId: "b",
      unit: "g",
      qty: 80.25,
      receivedQty: 80.25,
      date: "2026-11-20",
    },
  ],
  lots: [
    {
      id: "l1",
      productId: "fruit",
      storeId: "a",
      kg: 1.25,
      pieces: 1,
      quality: "reject",
      receivedKg: 1.25,
      receivedPieces: 1,
      date: "2026-11-18",
    },
  ],
  transfers: [
    { status: "cancelled", lines: [{ productId: "flour", qty: 35, unit: "g" }] },
  ],
  access: { backoffice: true },
};
const rows = inventorySnapshot(state),
  totals = inventoryTotals(rows);
assert.equal(totals.get("ml").onHand, 100.5);
assert.equal(totals.get("g").onHand, 80.25);
assert.equal(totals.get("g").transit, 0);
assert.deepEqual(totals.get("kg_butir"), {
  onHand: 1.25,
  pieces: 1,
  transit: 0,
  transitPieces: 0,
});
assert.equal(totals.get("pcs").onHand, 0);
assert.equal(inventoryTotals(rows, "a").get("g").onHand, 0);
const legacyUnits = structuredClone(state);
delete legacyUnits.unitLots[0].unit;
legacyUnits.unitLots.push(
  { productId: "milk", storeId: "a", unit: "pcs", qty: 4 },
  { productId: "unknown-unit", storeId: "b", qty: 3 },
);
const legacyUnitRows = inventorySnapshot(legacyUnits);
assert.equal(
  balanceAt(
    legacyUnitRows.find((row) => row.product.id === "milk" && row.unit === "ml"),
    "a",
  ).onHand,
  100.5,
  "A legacy lot without a unit uses its product's stock unit",
);
assert.equal(
  balanceAt(
    legacyUnitRows.find((row) => row.product.id === "milk" && row.unit === "pcs"),
    "a",
  ).onHand,
  4,
  "An explicitly different lot unit remains a separate balance",
);
assert.equal(
  legacyUnitRows.find((row) => row.product.id === "unknown-unit").unit,
  "pcs",
  "Unknown nonfruit lots without any unit retain a countable fallback",
);
const legacy = inventoryHistory(state, "milk", "a");
assert.equal(legacy.length, 1);
assert.equal(legacy[0].qty, 120);
assert.equal(legacy[0].event_id, undefined);
assert.deepEqual(inventoryHistory(state, "milk", "b"), []);
assert.ok(
  workspaceGroups({ workspace: "backoffice", backoffice: true })
    .find((g) => g.id === "masters")
    .pages.includes("officeInventory"),
);
assert.ok(
  !workspaceGroups({ workspace: "store", backoffice: true }).some((g) =>
    g.pages.includes("officeInventory"),
  ),
);
assert.equal(officeInventoryPage(state, "store"), "");
assert.equal(officeInventoryPage({ ...state, access: {} }, "backoffice"), "");

const ui = structuredClone(state);
ui.me = { id: "central-user" };
ui.access.master = false;
ui.stores = [
  { id: "a", name: "Gudang", locationType: "warehouse" },
  { id: "b", name: "Cabang", locationType: "store" },
];
ui.posCategories = [{ id: "fruit-category", name: "Buah", sortOrder: 1 }];
Object.assign(ui.products[0], {
  sku: "FRUIT",
  barcode: "000123",
  itemType: "direct",
  posCategoryIds: ["fruit-category"],
});
Object.assign(ui.products[1], { sku: "MILK", itemType: "raw" });
Object.assign(ui.products[2], { sku: "FLOUR", itemType: "raw" });
ui.products.push({
  id: "recipe",
  name: "Menu resep",
  itemType: "recipe",
  stockUnit: "porsi",
});
ui.unitLots.push(
  {
    id: "fruit-pieces",
    productId: "fruit",
    storeId: "a",
    unit: "pcs",
    qty: 4,
    receivedQty: 4,
    date: "2026-11-20",
  },
  {
    id: "unknown-batch",
    productId: "unknown-product",
    storeId: "b",
    unit: "pcs",
    qty: 3,
    receivedQty: 3,
    date: "2026-11-20",
  },
);
ui.transfers.push({
  id: "in-transit",
  status: "in_transit",
  sourceId: "a",
  targetId: "b",
  createdAt: "2026-11-21T10:00:00Z",
  deliveryNo: "SJ-INVENTORY-1",
  origin: ui.stores[0],
  destination: ui.stores[1],
  lines: [
    { kind: "fruit", sourceLotId: "fruit-shipped", productId: "fruit", kg: 2, pieces: 1 },
    { kind: "unit", sourceLotId: "milk-shipped", productId: "milk", qty: 25, unit: "ml" },
  ],
});
const physicalRows = inventorySnapshot(ui);
assert.equal(
  physicalRows.length,
  6,
  "Recipe menus are excluded; unknown SKUs and separate units remain visible",
);
assert.deepEqual(inventoryTotals(physicalRows).get("kg_butir"), {
  onHand: 1.25,
  pieces: 1,
  transit: 2,
  transitPieces: 1,
});
assert.deepEqual(inventoryTotals(physicalRows, "a").get("kg_butir"), {
  onHand: 1.25,
  pieces: 1,
  transit: 0,
  transitPieces: 0,
});
assert.deepEqual(inventoryTotals(physicalRows, "b").get("kg_butir"), {
  onHand: 0,
  pieces: 0,
  transit: 2,
  transitPieces: 1,
});
assert.equal(inventoryTotals(physicalRows).get("ml").transit, 25);
assert.equal(
  balanceAt(
    physicalRows.find((row) => row.product.id === "unknown-product"),
    "b",
  ).onHand,
  3,
);
assert.equal(officeInventoryPage(ui, "warehouse"), "");
assert.equal(officeInventoryPage({ ...ui, stockDemo: true }, "backoffice"), "");
const markup = officeInventoryPage(ui, "backoffice");
assert.match(markup, /class="inventory-workspace sku-workspace"/);
assert(
  !markup.includes('class="panel"'),
  "Inventory must use the original Master Barang workspace, not the replaced two-panel layout",
);
assert(!markup.includes("data-edit-product") && !markup.includes("add-catalog-product"));

const root = new Node();
root.innerHTML = markup;
root.isConnected = true;
root.replaceChildren = () => {
  root.innerHTML = "";
};
const modal = makeModal(),
  previousDocument = globalThis.document,
  calls = [],
  messages = [];
let current = ui,
  refreshCalls = 0,
  refreshAction = async () => {};
const ctx = {
  workspace: "backoffice",
  getState: () => current,
  modal: modal.modal,
  toast: (message) => messages.push(message),
  refresh: async () => {
    refreshCalls++;
    await refreshAction();
  },
  rpc: async (name, payload) => {
    calls.push({ name, payload });
    return [];
  },
};
const get = (selector) => root.querySelector(selector);
const ids = () =>
  root.querySelectorAll("[data-inv-id]").map((node) => node.dataset.invId);
const click = (selector) =>
  root.listeners.click.at(-1)({ target: get(selector), preventDefault() {} });
const change = async (selector, value, event = "change") => {
  get(selector).value = value;
  await get(selector).fire(event);
};
try {
  globalThis.document = {
    querySelector: (selector) =>
      selector === "[data-office-inventory]" ? root : get(selector),
  };
  bindOfficeInventory(ui, ctx);
  const overview = get(".inv-office-overview");
  assert(!overview.hasAttribute("open"), "Stock overview is initially compact");
  assert(overview.closest(".inv-filters"), "Optional overview stays in the filter panel");
  assert.equal(get(".inv-search-row .inv-filter-toggle").textContent, "Filter");
  assert.equal(get('[data-inv-status="onhand"] span').textContent, "Tersedia");
  assert.equal(get('[data-inv-status="transit"] span').textContent, "Dikirim");
  assert.equal(get("[data-inv-scope]").textContent, "");
  assert.equal(get("button[data-inv-trace]"), null, "The whole card opens stock history");
  const stockCard = get('[data-inv-trace="milk"]');
  assert.equal(stockCard.attrs.role, "button");
  assert.equal(stockCard.attrs.tabindex, "0");
  assert(stockCard.querySelector(".sku-card-top"));
  assert(stockCard.querySelector(".sku-card-details"));
  assert(!stockCard.textContent.includes("Semua lokasi"));
  assert.equal(stockCard.querySelector("[data-inv-onhand] span").textContent, "Tersedia");
  assert.equal(stockCard.querySelector("[data-inv-transit] span").textContent, "Dikirim");
  assert.equal(ids().length, 6);
  assert.equal(ids().filter((id) => id === "fruit").length, 2);
  assert(!ids().includes("recipe"));
  assert.match(
    get('[data-inv-id="fruit"][data-inv-unit="kg_butir"] [data-inv-onhand]').textContent,
    /1,25 kg · 1 butir/,
    "Rejected fruit is physical stock even when not ready to sell",
  );
  const originalTotals = get("[data-inv-totals]").textContent;
  const before = structuredClone(current);
  await change("[data-inv-search]", "000123", "input");
  assert(!overview.hasAttribute("open"), "Searching preserves the collapsed overview");
  assert.deepEqual(ids(), ["fruit", "fruit"]);
  assert.equal(get("[data-inv-totals]").textContent, originalTotals);
  await change("[data-inv-search]", "nothing-matches", "input");
  assert.equal(ids().length, 0);
  assert.match(get(".inv-empty").textContent, /Barang tidak ditemukan/);
  await click("[data-inv-reset]");
  await change("[data-inv-place]", "b");
  await click('[data-inv-status="transit"]');
  assert.deepEqual(ids(), ["fruit", "milk"]);
  assert.match(
    get('[data-inv-id="fruit"] [data-inv-onhand]').textContent,
    /0 kg · 0 butir/,
  );
  assert.match(
    get('[data-inv-id="fruit"] [data-inv-transit]').textContent,
    /2 kg · 1 butir/,
  );
  assert.match(
    get('[data-inv-id="fruit"] [data-inv-total]').textContent,
    /2 kg · 1 butir/,
  );
  assert.equal(get('[data-inv-status="transit"]').attrs["aria-pressed"], "true");
  const destinationTotals = get("[data-inv-totals]").textContent;
  await click('[data-inv-status="onhand"]');
  assert.deepEqual(ids(), ["flour", "unknown-product"]);
  assert.equal(get("[data-inv-totals]").textContent, destinationTotals);
  await click("[data-inv-reset]");
  assert.equal(get("[data-inv-place]").value, "");
  assert.equal(get("[data-inv-search]").value, "");
  assert.equal(get('[data-inv-status=""]').attrs["aria-pressed"], "true");
  assert.equal(get("[data-inv-totals]").textContent, originalTotals);
  await change("[data-inv-type]", "raw");
  assert.equal(ids().length, 6, "Type filters wait for Apply");
  await get("#office-inventory-filter").fire("submit");
  assert.deepEqual(ids(), ["milk", "flour"]);
  await click("[data-inv-reset]");
  await change("[data-inv-category]", "fruit-category");
  await get("#office-inventory-filter").fire("submit");
  assert.deepEqual(ids(), ["fruit", "fruit"]);
  assert.equal(get("[data-inv-totals]").textContent, originalTotals);
  await click("[data-inv-reset]");
  await change("[data-inv-sort]", "za");
  await get("#office-inventory-filter").fire("submit");
  assert.equal(ids()[0], "unknown-product");
  await click("[data-inv-reset]");
  await get("[data-inv-rows]").onclick({ target: get('[data-inv-trace="fruit"]') });
  assert.match(modal.latest.textContent, /SJ-INVENTORY-1/);
  assert.match(
    modal.latest.textContent,
    /4 pcs/,
    "SKU trace retains its additional stock unit",
  );
  const traceCard = get('[data-inv-trace="milk"]');
  traceCard.click = () => get("[data-inv-rows]").onclick({ target: traceCard });
  for (const key of ["Enter", " "]) {
    const previousDialog = modal.latest;
    let prevented = false;
    get("[data-inv-rows]").listeners.keydown[0]({
      target: traceCard,
      key,
      preventDefault() {
        prevented = true;
      },
    });
    assert(prevented, "Card activation prevents Space from scrolling the page");
    assert.notEqual(modal.latest, previousDialog);
    assert.match(modal.latest.textContent, /MILK/);
  }
  await change("[data-inv-barcode]", "000123", "input");
  await get("[data-inv-barcode-form]").fire("submit");
  assert.deepEqual(calls, [{ name: "pos_fruit_history", payload: { code: "000123" } }]);
  assert.match(modal.latest.textContent, /000123/);
  assert.deepEqual(
    current,
    before,
    "Filtering, layout and tracing cannot change stock or product data",
  );
  await change("[data-inv-place]", "a");
  await change("[data-inv-search]", "MILK", "input");
  await click('[data-inv-status="onhand"]');
  await change("[data-inv-type]", "raw");
  await get("#office-inventory-filter").fire("submit");
  await click('[data-inv-view="grid"]');
  const toggle = get(".inv-filter-toggle");
  toggle.getAttribute = (name) => toggle.attrs[name];
  await toggle.fire("click");
  overview.setAttribute("open", "");
  refreshAction = async () => {
    current = structuredClone(current);
    current.unitLots.find((lot) => lot.id === "m1").qty = 120.5;
  };
  await get("[data-inv-refresh]").fire("click");
  assert.equal(refreshCalls, 1);
  assert.deepEqual(ids(), ["milk"]);
  assert.equal(get("[data-inv-place]").value, "a");
  assert.equal(get("[data-inv-search]").value, "MILK");
  assert.equal(get('[data-inv-status="onhand"]').attrs["aria-pressed"], "true");
  assert.equal(get('[data-inv-view="grid"]').attrs["aria-pressed"], "true");
  assert.equal(toggle.attrs["aria-expanded"], "true");
  assert.equal(get(".inv-office-overview"), overview);
  assert(overview.hasAttribute("open"), "Refresh preserves the expanded overview");
  assert.match(get('[data-inv-id="milk"] [data-inv-onhand]').textContent, /120,5 ml/);
  const previousText = root.textContent;
  refreshAction = async () => {
    current = { ...current, me: { id: "different-account" } };
  };
  await get("[data-inv-refresh]").fire("click");
  assert.equal(
    root.textContent,
    previousText,
    "An older refresh must not redraw a different account",
  );
  current = { ...current, me: ui.me, access: {} };
  await get("[data-inv-refresh]").fire("click");
  await get("[data-inv-barcode-form]").fire("submit");
  await get("[data-inv-rows]").onclick({ target: get('[data-inv-trace="milk"]') });
  assert.equal(refreshCalls, 2);
  assert.equal(calls.length, 1, "Revoked access blocks refresh and barcode requests");
  assert.deepEqual(messages, []);
} finally {
  globalThis.document = previousDocument;
}
console.log(
  "PASS Inventory: physical and in-transit stock per location, separate units, unknown and zero-stock SKUs, legacy Master layout, applied filters/reset, trace/barcode, refresh preservation and access/session guards.",
);
