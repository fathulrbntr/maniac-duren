import { pageActions, recordTable } from "../sistem/supply-session-ui.mjs";
import { listSearch, filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { matchesSearchWords } from "../produk/product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { uiIcon as icon } from "../ui/ui-icons.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";
import { pricesForBranch } from "../produk/branch-prices.mjs";
import {
  posCategories,
  inPosCategory,
  posCategoryName,
} from "../produk/pos-categories.mjs";
import { posCategoryManager } from "../produk/pos-categories-ui.mjs";
import { showWeighingHistory } from "../barang-masuk/receipt-weighing.mjs";
import { escape as e, money, num, today } from "../sistem/core.mjs";
import {
  productDefaults,
  itemTypes,
  isMaterial,
  isLegacyStock,
} from "../produk/catalog.mjs";
import { availableStock, menuStatus } from "../cashier/order-stock.mjs";
import { inventoryAssets } from "../laporan/dashboard-report.mjs";
import { balanceAt, inventorySnapshot } from "./office-inventory.mjs";
import {
  skuCardHeader,
  skuCardRows,
  bindSkuCardActivation,
} from "../produk/sku-card-ui.mjs";
const options = (values, selected) =>
  values
    .map(
      ([key, label]) =>
        `<option value="${e(key)}" ${key === selected ? "selected" : ""}>${e(label)}</option>`,
    )
    .join("");
const amount = (p) => (isMaterial(p) ? null : isLegacyStock(p) ? p.priceKg : p.salePrice);
function entries(state, store, mode) {
  if (mode === "stock") state = pricesForBranch(state, store);
  const central = mode === "products" && store === null;
  const locations = central ? state.stores.map((l) => l.id) : [store];
  const balances = locations.map((id) => availableStock(state, id, today()));
  const physical = new Map(
    inventorySnapshot(state).map((row) => [
      row.product.id + "|" + row.unit,
      balanceAt(row, central ? "" : store),
    ]),
  );
  const available = (key, unit) =>
    balances.reduce(
      (sum, balance) => sum + Math.max(0, balance.get(key)?.[unit] || 0),
      0,
    );
  return (state.products || [])
    .map((p) => ({ ...productDefaults(p), ...(isMaterial(p) ? { category: null } : {}) }))
    .filter((p) => mode !== "stock" || p.itemType !== "recipe")
    .map((p) => {
      const dual = isLegacyStock(p),
        lots = (dual ? state.lots : state.unitLots) || [];
      const own = lots.filter(
        (l) => (central || l.storeId === store) && l.productId === p.id,
      );
      const qty = own.reduce((n, l) => n + Number(dual ? l.kg : l.qty), 0),
        pieces = own.reduce((n, l) => n + Number(l.pieces || 0), 0),
        shipment = physical.get(p.id + "|" + p.stockUnit);
      const usable = dual
        ? own.reduce((n, l) => n + available("lot:" + l.id, "qty"), 0)
        : available("product:" + p.id, "qty");
      const availablePieces = dual
        ? own.reduce((n, l) => n + available("lot:" + l.id, "pieces"), 0)
        : 0;
      const menu =
        p.itemType === "recipe"
          ? { ok: locations.some((id) => menuStatus(state, id, p, [], today()).ok) }
          : null;
      const ready = menu ? menu.ok : usable > 0 && (!dual || availablePieces > 0);
      return {
        p,
        qty,
        pieces,
        transit: shipment?.transit || 0,
        transitPieces: shipment?.transitPieces || 0,
        usable,
        availablePieces,
        ready,
        menu,
        own,
        expired: own.some((l) => l.expiry && l.expiry < today() && Number(l.qty) > 0),
      };
    });
}
const onHand = (row) => !row.menu && (row.qty > 0 || row.pieces > 0);
const inTransit = (row) => row.transit > 0 || row.transitPieces > 0;
function statusMatches(row, status) {
  if (status === "onhand") return onHand(row);
  if (status === "transit") return inTransit(row);
  if (status === "ready") return row.ready;
  if (status === "empty") return !row.ready;
  return true;
}
function filtered(rows, f, state) {
  const q = (f.query || "").toLowerCase().trim();
  const category = posCategories(state).some((c) => c.id === f.category)
    ? f.category
    : "";
  return rows
    .filter((row) => {
      const { p, expired } = row;
      return (
        (!q ||
          matchesSearchWords(
            [p.name, p.variantGroupName, p.sku, p.variant, p.barcode],
            q,
          )) &&
        (!f.itemType || p.itemType === f.itemType) &&
        (!category || inPosCategory(state, p, category)) &&
        statusMatches(row, f.status) &&
        statusMatches(row, f.availability) &&
        (!f.expired || expired) &&
        (!f.minPrice || (amount(p) != null && Number(amount(p)) >= Number(f.minPrice))) &&
        (!f.maxPrice || (amount(p) != null && Number(amount(p)) <= Number(f.maxPrice)))
      );
    })
    .sort((a, b) =>
      f.sort === "za"
        ? b.p.name.localeCompare(a.p.name, "id")
        : f.sort === "price-low"
          ? (amount(a.p) ?? Infinity) - (amount(b.p) ?? Infinity)
          : f.sort === "price-high"
            ? (amount(b.p) ?? -Infinity) - (amount(a.p) ?? -Infinity)
            : a.p.name.localeCompare(b.p.name, "id"),
    );
}
export function inventoryStockSummary(
  quantities,
  { label = "Stok", status = "ready", statusLabel = "Tersedia", note = "" } = {},
) {
  const tone = status === "transit" ? "is-transit" : status === "empty" ? "is-empty" : "";
  return `<span class="inv-stock-summary" data-card-stock><span class="inv-stock-caption"><span>${e(label)}</span><span class="inv-ready-dot ${tone}" role="img" aria-label="${e(statusLabel)}" title="${e(statusLabel)}"></span></span>${
    note
      ? `<span class="inv-stock-note">${e(note)}</span>`
      : `<span class="inv-stockline">${quantities
          .map(
            ({ value, unit }) =>
              `<span class="inv-stock-quantity"><strong>${num(value)}</strong><span> ${e(unit)}</span></span>`,
          )
          .join('<span class="sr-only"> · </span>')}</span>`
  }</span>`;
}
function stockSummary(group) {
  const dual = isLegacyStock(group[0].p),
    ready = group.some((row) => row.ready),
    quantities = [
      {
        value: group.reduce((sum, row) => sum + row.qty + row.transit, 0),
        unit: dual ? "kg" : group[0].p.stockUnit,
      },
      ...(dual
        ? [
            {
              value: group.reduce((sum, row) => sum + row.pieces + row.transitPieces, 0),
              unit: "butir",
            },
          ]
        : []),
    ];
  return inventoryStockSummary(quantities, {
    label: group[0].menu ? "Menu" : "Stok",
    status: ready ? "ready" : group.some(inTransit) ? "transit" : "empty",
    statusLabel: ready
      ? "Tersedia"
      : group.some(inTransit)
        ? "Dikirim"
        : "Habis / belum siap",
    note: group[0].menu ? "Dibuat sesuai pesanan" : "",
  });
}
function stockQuantity(row, transit = false) {
  const dual = isLegacyStock(row.p);
  return `${num(transit ? row.transit : row.qty)} ${dual ? "kg" : row.p.stockUnit}${dual ? ` · ${num(transit ? row.transitPieces : row.pieces)} butir` : ""}`;
}
function cardMeta(state, p, variant = "") {
  const category = posCategoryName(state, p);
  return `<span data-product-categories>${e(category && category !== "Semua" ? category : itemTypes[p.itemType] || p.itemType)}</span>${variant ? ` · ${e(variant)}` : ""}`;
}
export function inventoryValuation(state, store, byUnit = false) {
  if (!state.access?.finance || (store && !state.stores.some((s) => s.id === store)))
    return null;
  const assets = inventoryAssets(state, store);
  const items = new Map();
  for (const lot of assets.rows) {
    const key = byUnit ? lot.productId + "|" + lot.stockUnit : lot.productId;
    const sku = items.get(key) || { known: 0, unknown: 0, lots: 0 };
    sku.known += lot.value ?? 0;
    if (lot.value === null) sku.unknown++;
    sku.lots++;
    items.set(key, sku);
  }
  return { ...assets, items };
}
function assetAmount(known, unknown, lots) {
  if (!unknown) return money(known);
  return unknown === lots ? "Belum tersedia" : `${money(known)} (sebagian)`;
}
export function inventoryAssetSummary(assets) {
  if (!assets) return "";
  const note = assets.unknown ? ` · ${num(assets.unknown)} batch belum lengkap` : "";
  return `<div class="inv-asset-summary"><div><span>Estimasi nilai aset</span><small>Modal stok fisik seluruh produk${note}</small></div><strong>${assetAmount(assets.known, assets.unknown, assets.rows.length)}</strong></div>`;
}
export function inventoryAssetRow(assets, productId, unit) {
  if (!assets) return [];
  const sku = assets.items.get(unit ? productId + "|" + unit : productId);
  return [
    {
      label: "Nilai aset",
      value: sku ? assetAmount(sku.known, sku.unknown, sku.lots) : money(0),
      attributes: { "data-inv-asset": "" },
    },
  ];
}

function leafCards(rows, mode, state, assets) {
  return (
    rows
      .map((row) => {
        const { p, expired } = row;
        const variant = p.variantOptions?.length
          ? p.variantOptions.map((o) => o.value).join(" / ")
          : p.variant;
        const action =
          mode === "stock"
            ? ` role="button" tabindex="0" data-stock-detail="${e(p.id)}" aria-label="Detail stok ${e(p.name)}"`
            : "";
        return `<div class="inv-card-container"><article class="inv-card"${action}>
  ${skuCardHeader({
    product: p,
    meta: cardMeta(state, p, variant),
    extra: expired ? '<span class="inv-expired">Ada kedaluwarsa</span>' : "",
    summary: stockSummary([row]),
  })}
  ${
    mode === "stock"
      ? skuCardRows([
          {
            label: "Tersedia",
            value: e(stockQuantity(row)),
            attributes: { "data-inv-onhand": "" },
          },
          {
            label: "Dikirim",
            value: e(stockQuantity(row, true)),
            attributes: { "data-inv-transit": "" },
          },
          ...inventoryAssetRow(assets, p.id),
        ])
      : summaryPrices([row], state)
  }
  ${mode === "products" ? `<button class="inv-more" type="button" data-edit-product="${e(p.id)}" aria-label="Edit ${e(p.name)}">Edit ${icon("arrow")}</button>` : ""}
 </article></div>`;
      })
      .join("") ||
    '<div class="inv-empty">Tidak ada item yang sesuai.<br><small>Coba kata kunci lain atau reset filter.</small></div>'
  );
}
function priceRange(products, value, allowZero = false) {
  const values = products
    .map(value)
    .filter((v) => v !== null && v !== undefined && v !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n) && (allowZero ? n >= 0 : n > 0));
  if (!values.length) return { label: "—", missing: products.length };
  const low = Math.min(...values),
    high = Math.max(...values);
  return {
    label: low === high ? money(low) : `${money(low)} – ${money(high)}`,
    missing: products.length - values.length,
    range: low !== high,
  };
}
function batchCostValue(group) {
  const dual = isLegacyStock(group[0].p);
  const unit = dual ? "kg" : group[0].p.stockUnit;
  const batches = group
    .flatMap((row) => row.own)
    .filter((l) => Number(dual ? l.kg : l.qty) > 0);
  const price = priceRange(batches, (l) => l.unitCost, true);
  const pieces = dual
    ? priceRange(
        batches,
        (l) =>
          l.unitCost != null && l.receivedPieces > 0
            ? (l.unitCost * l.receivedKg) / l.receivedPieces
            : null,
        true,
      )
    : null;
  return `<span class="inv-price-value"><strong>${e(price.label)}</strong>${price.label !== "—" ? `<em>/${e(unit)}</em>` : ""}</span>${pieces && pieces.label !== "—" ? `<small>${e(pieces.label)} /butir</small>` : ""}<small>${price.missing === batches.length ? "Belum ada modal batch" : "Per batch"}</small>`;
}
function summaryPrices(group, state) {
  const products = group.map((row) => row.p),
    p = products[0],
    dual = isLegacyStock(p),
    material = isMaterial(p);
  const sale = priceRange(products, amount),
    buy = priceRange(products, (p) => p.buyPrice, true);
  const unit = dual ? "kg" : p.stockUnit;
  const missing = (range) =>
    range.missing
      ? range.missing === products.length
        ? "Belum diisi"
        : `${range.missing} harga belum diisi`
      : "";
  return skuCardRows([
    {
      label: "Jual",
      value: `<span class="inv-price-value ${sale.range ? "is-range" : ""}"><strong>${e(sale.label)}</strong>${!material && sale.missing < products.length ? `<em>/${e(unit)}</em>` : ""}</span><small>${material ? "Bahan internal" : dual ? `${e(priceRange(products, (p) => p.pricePiece).label)} /butir` : ""}</small>${!material && missing(sale) ? `<small>${e(missing(sale))}</small>` : ""}`,
      attributes: { "data-card-sale": "" },
    },
    {
      label: "Modal",
      value:
        state.supplierStockVersion >= 122 && !state.stockDemo
          ? batchCostValue(group)
          : `<span class="inv-price-value ${buy.range ? "is-range" : ""}"><strong>${e(buy.label)}</strong>${buy.missing < products.length ? `<em>/${e(unit)}</em>` : ""}</span><small>${dual ? `${e(priceRange(products, (p) => p.buyPricePiece, true).label)} /butir` : e(missing(buy) || "Harga referensi")}</small>`,
      attributes: { "data-card-buy": "" },
    },
  ]);
}
function cards(rows, mode, state, assets) {
  if (mode !== "products") return leafCards(rows, mode, state, assets);
  const groups = new Map(),
    totals = new Map();
  for (const p of state.products)
    if (p.variantGroupId)
      totals.set(p.variantGroupId, (totals.get(p.variantGroupId) || 0) + 1);
  for (const row of rows) {
    const key = row.p.variantGroupId
      ? "group:" + row.p.variantGroupId
      : "product:" + row.p.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return (
    [...groups.values()]
      .map((group) => {
        const p = group[0].p,
          total = totals.get(p.variantGroupId) || 1,
          grouped = !!p.variantGroupId && total > 1;
        const title = grouped ? p.variantGroupName : p.name;
        const subtitle = grouped
          ? `${group.length === total ? total : `${group.length} dari ${total}`} variant`
          : "";
        const categoryNames = posCategories(state)
          .filter((c) => group.some((row) => inPosCategory(state, row.p, c.id)))
          .map((c) => c.name)
          .join(" · ");
        const action = `<button type="button" class="inv-add-first-variant" ${grouped ? `data-add-variant="${e(p.variantGroupId)}"` : `data-add-product-variant="${e(p.id)}"`} aria-label="Tambah variant ${e(title)}"><span aria-hidden="true">+</span> Varian</button>`;
        const detailRows =
          !grouped && p.variantGroupId
            ? group.map((row) => ({
                ...row,
                p: { ...row.p, variant: "", variantOptions: [] },
              }))
            : group;
        return `<article class="inv-catalog-card ${grouped ? "has-variants" : "no-variants"}" data-catalog-product="${e(p.id)}"><details class="inv-variant-group"><summary data-catalog-detail="${e(p.id)}" aria-haspopup="dialog" aria-label="${grouped ? "Lihat varian" : "Lihat detail"} ${e(title)}">${skuCardHeader(
          {
            product: p,
            title,
            meta: `<span data-product-categories>${e(categoryNames || itemTypes[p.itemType] || p.itemType)}</span>${subtitle ? ` · <span data-variant-count>${e(subtitle)}</span>` : ""}`,
            extra: group.some((row) => row.expired)
              ? '<span class="inv-expired">Ada kedaluwarsa</span>'
              : "",
            summary: stockSummary(group),
          },
        )}${summaryPrices(group, state)}</summary><div class="variant-group-actions">${action}<small>${grouped ? "Pilih Edit pada varian" : "Pilih Edit pada barang"} untuk mengubah harga, SKU, barcode, atau foto.</small></div><div class="variant-group-items">${leafCards(detailRows, mode, state)}</div></details></article>`;
      })
      .join("") || leafCards([], mode, state)
  );
}
export function inventoryToolbar(heading, description, actions) {
  return `<div class="inv-toolbar"><div class="inv-heading"><h2>${e(heading)}</h2><p>${e(description)}</p></div><div class="inv-primary-actions">${actions}</div></div>`;
}
export function inventoryStatusFilters(
  items,
  selected = "",
  label = "Ketersediaan barang",
) {
  return `<div class="inv-status-filters view-tabs segmented-control" role="group" aria-label="${e(label)}">${items
    .map(
      ({ key, label, count }) =>
        `<button type="button" data-inv-status="${e(key)}" class="${selected === key ? "selected" : ""}" aria-pressed="${selected === key}"><span>${e(label)}</span><b class="tab-count">${e(count)}</b></button>`,
    )
    .join("")}</div>`;
}
export function inventoryPanel(state, store, filter = {}, mode = "products") {
  const rows = entries(state, store, mode),
    shown = filtered(rows, filter, state),
    cats = posCategories(state);
  const selectedCategory = cats.some((c) => c.id === filter.category)
    ? filter.category
    : "";
  const assets = mode === "stock" && store ? inventoryValuation(state, store) : null;
  const scopeName = (state.stores || []).find((s) => s.id === store)?.name;
  const canManage = !state.access || state.access.master;
  const centralized = state.warehouseVersion && !state.stockDemo,
    warehouse = state.stores.find((x) => x.id === store)?.locationType === "warehouse";
  const stockActions =
    state.branchStockVersion >= 132 && !state.stockDemo && !warehouse
      ? `${state.access?.stock ? '<button type="button" id="add-receipt" class="inv-add" title="Terima dari supplier">Supplier</button>' : ""}${state.access?.receive ? '<button type="button" data-view="receiving" title="Terima dari cabang">Cabang</button>' : ""}`
      : state.branchStockVersion >= 132 && !state.stockDemo && warehouse
        ? ""
        : centralized
          ? `${warehouse && state.access?.dispatch ? '<button type="button" id="movement" class="inv-transfer" title="Kirim ke toko">Kirim</button>' : ""}${warehouse && state.access?.stock ? '<button type="button" class="inv-add" id="add-receipt" title="Barang masuk gudang">Terima</button>' : ""}${!warehouse && state.access?.receive ? '<button type="button" class="inv-add" data-view="receiving" title="Terima kiriman">Terima</button>' : ""}`
          : '<button type="button" id="movement" class="inv-transfer">Transfer</button><button type="button" class="inv-add" id="add-receipt">' +
            icon("plus") +
            "Terima</button>";
  const create =
    mode === "products" && canManage
      ? `<button type="button" class="inv-add" id="add-catalog-product">${icon("plus")}Tambah</button>`
      : "";
  const more =
    (canManage
      ? '<button type="button" data-inventory-category-manage title="Kelola kategori">Kategori</button>'
      : "") + (mode === "stock" ? stockActions : "");
  return `<section class="inventory-workspace sku-workspace" data-inventory-mode="${mode}" data-filters-open="false">
  <h2 class="sr-only">${mode === "stock" ? "Inventory" : "Master Barang"}</h2>
  <div class="list-view-toolbar inv-view-toolbar">${inventoryStatusFilters(
    [
      { key: "", label: "Semua", count: rows.length },
      { key: "onhand", label: "Tersedia", count: rows.filter(onHand).length },
      { key: "transit", label: "Dikirim", count: rows.filter(inTransit).length },
    ],
    filter.status || "",
    "Posisi stok",
  )}</div>
    <div class="inv-search-row">${listSearch(`<input form="catalog-filter" name="query" type="search" value="${e(filter.query || "")}" placeholder="Cari nama, SKU atau barcode…" aria-label="Cari produk">`, { className: "inv-search" })}${mode === "stock" ? '<button type="button" data-stock-history data-preview-manual aria-haspopup="dialog">Rincian</button>' : ""}<button type="button" class="inv-filter-toggle filter-trigger" aria-controls="catalog-filter-options" aria-expanded="false">${filterControlContent()}</button></div>
  <div class="inv-layout"><div class="inv-filters" id="catalog-filter-options"><form id="catalog-filter" class="filter-fields">
   <label class="inv-filter-section filter-field"><span class="inv-label">Jenis item</span><select name="itemType"><option value="">Semua jenis item</option>${options(
     Object.entries(itemTypes).filter(([k]) => mode !== "stock" || k !== "recipe"),
     filter.itemType,
   )}</select></label>
   <label class="inv-filter-section filter-field"><span class="inv-label">Urutkan</span><select name="sort">${options(
     [
       ["az", "Nama: A–Z"],
       ["za", "Nama: Z–A"],
       ["price-low", "Harga jual terendah"],
       ["price-high", "Harga jual tertinggi"],
     ],
     filter.sort || "az",
   )}</select></label>
   <div class="inv-filter-section filter-field inv-shared-categories"><label class="inv-label" for="inv-category">Kategori</label><select id="inv-category" name="category"><option value="">Semua</option>${options(
     cats.map((c) => [c.id, c.name]),
     selectedCategory,
   )}</select></div>
   <label class="inv-filter-section filter-field"><span class="inv-label">Siap pakai</span><select name="availability">${options(
     [
       ["", "Semua kondisi"],
       ["ready", "Siap dipakai"],
       ["empty", "Habis / belum siap"],
     ],
     filter.availability || "",
   )}</select></label>
   <label class="inv-check"><input type="checkbox" name="expired" ${filter.expired ? "checked" : ""}><span>Ada stok kedaluwarsa</span></label><div class="inv-price-filters"><label class="filter-field"><span class="inv-label">Harga minimum</span><span class="inv-price"><span>Rp.</span><input type="number" min="0" step="any" name="minPrice" value="${e(filter.minPrice || "")}" aria-label="Harga minimum"></span></label><label class="filter-field"><span class="inv-label">Harga maksimum</span><span class="inv-price"><span>Rp.</span><input type="number" min="0" step="any" name="maxPrice" value="${e(filter.maxPrice || "")}" aria-label="Harga maksimum"></span></label></div>
   <div class="filter-actions"><button type="button" data-inv-reset>Reset</button></div></form></div>
  <div class="inv-content"><div class="inv-context"><span>${e(scopeName || "")}</span><span data-inv-count aria-live="polite">${shown.length} dari ${rows.length} item</span>${more ? pageActions(more, "Tindakan barang") : ""}</div>${mode === "stock" ? `<div data-inv-asset-summary>${inventoryAssetSummary(assets)}</div>` : ""}<div class="inv-results">${cards(shown, mode, state, assets)}</div></div></div>
  ${create ? `<footer class="page-action-row">${create}</footer>` : ""}
 </section>`;
}
export function bindInventory(state, store, filter, mode, ctx) {
  const root = document.querySelector(".inventory-workspace");
  if (!root) return;
  let rows = entries(state, store, mode);
  let assets = mode === "stock" && store ? inventoryValuation(state, store) : null;
  bindProductFilter(root.querySelector('[name="query"]'), () => rows.map((row) => row.p));
  const form = root.querySelector("form");
  const draw = () => {
    const shown = filtered(rows, filter, state);
    root.querySelector(".inv-results").innerHTML = cards(shown, mode, state, assets);
    root.querySelector("[data-inv-count]").textContent =
      `${shown.length} dari ${rows.length} item`;
    root.querySelectorAll("[data-inv-status]").forEach((b) => {
      const active = b.dataset.invStatus === (filter.status || "");
      b.classList.toggle("selected", active);
      b.setAttribute("aria-pressed", String(active));
    });
  };
  const update = () => {
    const f = Object.fromEntries(new FormData(form));
    Object.assign(filter, f, { expired: form.elements.expired.checked });
    draw();
  };
  const results = root.querySelector(".inv-results");
  let pendingLiveDraw = false;
  const drawLive = () => {
    if (results.contains(document.activeElement)) {
      pendingLiveDraw = true;
      return;
    }
    pendingLiveDraw = false;
    const expanded = new Set(
      [...root.querySelectorAll("[data-catalog-product]")]
        .filter((node) => node.querySelector("details")?.open)
        .map((node) => node.dataset.catalogProduct),
    );
    draw();
    root.querySelectorAll("[data-catalog-product]").forEach((node) => {
      if (expanded.has(node.dataset.catalogProduct)) {
        const detail = node.querySelector("details");
        if (detail) detail.open = true;
      }
    });
  };
  bindLiveData(root, state, (fresh) => {
    state = fresh;
    rows = entries(state, store, mode);
    if (mode === "stock") {
      const previous = assets;
      assets = store ? inventoryValuation(state, store) : null;
      root.querySelector("[data-inv-asset-summary]").innerHTML =
        inventoryAssetSummary(assets);
      if (previous && !assets) {
        draw();
        return;
      }
    }
    drawLive();
  });
  results.addEventListener("focusout", (event) => {
    // Native focus can temporarily be on body between focusout and focusin.
    // Keep the clicked control intact when focus moves within the same list.
    if (results.contains(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (pendingLiveDraw && root.isConnected) drawLive();
    });
  });
  const toggle = root.querySelector(".inv-filter-toggle");
  toggle?.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    root.setAttribute("data-filters-open", String(open));
  });
  form.onchange = update;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    update();
  };
  const search = root.querySelector(".inv-search input");
  search?.addEventListener("input", () => {
    filter.query = search.value;
    draw();
  });
  const catalogAction = (button) => {
    if (button.hasAttribute("data-edit-product")) ctx.edit(button.dataset.editProduct);
    else if (button.hasAttribute("data-add-product-variant"))
      ctx.addProductVariant?.(button.dataset.addProductVariant);
    else ctx.addVariant?.(button.dataset.addVariant);
  };
  bindSkuCardActivation(root, "[data-stock-detail]");
  root.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-inventory-category-manage]")) {
      if (!state.access || state.access.master)
        posCategoryManager({ ...ctx, state: ctx.getState?.() || state });
      return;
    }
    const status = ev.target.closest("[data-inv-status]");
    if (status) {
      filter.status = status.dataset.invStatus;
      draw();
    }
    if (ev.target.closest("[data-inv-reset]")) {
      for (const k of Object.keys(filter)) delete filter[k];
      form.reset();
      root.querySelectorAll("input").forEach((i) => {
        if (i.type === "checkbox") i.checked = false;
        else i.value = "";
      });
      form.elements.itemType.value = "";
      form.elements.category.value = "";
      form.elements.sort.value = "az";
      form.elements.availability.value = "";
      for (const select of form.querySelectorAll("select"))
        select.dispatchEvent(new Event("select-sync"));
      draw();
    }
    const actionSelector =
      "[data-edit-product], [data-add-product-variant], [data-add-variant]";
    const action = ev.target.closest(actionSelector);
    if (action) {
      ev.preventDefault();
      catalogAction(action);
      return;
    }
    const summary = ev.target.closest("[data-catalog-detail]");
    if (summary) {
      ev.preventDefault();
      const details = summary.parentElement;
      const product = state.products.find((p) => p.id === summary.dataset.catalogDetail);
      if (!product) return;
      const dialog = ctx.modal(
        e(product.variantGroupName || product.name),
        '<div class="catalog-detail"></div>',
        "Tutup",
      );
      const host = dialog.querySelector(".catalog-detail");
      for (const section of details.children) {
        if (section !== summary) host.append(section.cloneNode(true));
      }
      const actions = host.querySelector(".variant-group-actions");
      if (actions) host.append(actions);
      host.onclick = (event) => {
        const control = event.target.closest(actionSelector);
        if (!control) return;
        dialog.close();
        catalogAction(control);
      };
      dialog.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
        dialog.close();
      };
      return;
    }
    const detail = ev.target.closest("[data-stock-detail]");
    if (detail) {
      const row = rows.find((x) => x.p.id === detail.dataset.stockDetail);
      const { p, own, usable, availablePieces } = row,
        dual = isLegacyStock(p);
      const showCost = state.supplierStockVersion >= 122 && state.access?.finance;
      const d = ctx.modal(
        "Stok " + e(p.name),
        `<section class="record-section"><h3>Ringkasan stok</h3>
          ${recordFacts(
            [
              ["Tersedia", stockQuantity(row)],
              ["Dikirim", stockQuantity(row, true)],
              [
                "Siap dipakai",
                `${num(usable)} ${dual ? "kg" : p.stockUnit}${dual ? ` · ${num(availablePieces)} butir` : ""}`,
              ],
            ],
            { metrics: true },
          )}
          ${recordFacts([
            ["SKU", p.sku],
            ["Jenis barang", itemTypes[p.itemType]],
            ["Kategori", posCategoryName(state, p)],
          ])}</section>
        <section class="record-section"><h3>Rincian lot</h3>${
          own.length
            ? recordTable(
                [
                  "Tanggal / lot",
                  "Supplier / asal",
                  ...(showCost ? ["Modal batch"] : []),
                  "Sisa fisik",
                  "Kondisi / kedaluwarsa",
                ],
                own.map((l) => [
                  e(l.date) + `<small>${e(l.id)}</small>`,
                  e(
                    (state.suppliers || []).find(
                      (supplier) => supplier.id === l.supplierId,
                    )?.name ||
                      l.kind ||
                      "—",
                  ) + `<small>${e(l.invoiceNo || "")}</small>`,
                  ...(showCost
                    ? [
                        l.unitCost == null
                          ? "—"
                          : `${money(l.unitCost)} /${e(dual ? "kg" : p.stockUnit)}`,
                      ]
                    : []),
                  dual
                    ? `${num(l.kg)} kg / ${num(l.pieces)} butir`
                    : `${num(l.qty)} ${e(p.stockUnit)}`,
                  `${dual ? e({ ready: "Matang / siap jual", unripe: "Belum matang", unsorted: "Belum disortir", reject: "Reject" }[l.quality] || l.quality || "—") : e(l.expiry || "Tanpa tanggal")}<small>${e(l.note || "")}</small>${l.weighings?.length ? `<button type="button" data-weigh-log="${e(l.id)}" title="Riwayat timbang">Riwayat</button>` : ""}`,
                ]),
              )
            : '<p class="muted">Belum ada penerimaan di toko ini.</p>'
        }</section>`,
        "Tutup",
      );
      d.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
        d.close();
      };
      d.querySelectorAll("[data-weigh-log]").forEach(
        (b) =>
          (b.onclick = () =>
            showWeighingHistory(
              own.find((l) => l.id === b.dataset.weighLog),
              ctx,
            )),
      );
    }
  });
}
