import { uiIcon as icon } from "./ui-icons.mjs";
import { pricesForBranch } from "./branch-prices.mjs";
import { productPhoto } from "./product-photos.mjs";
import { posCategories, inPosCategory, posCategoryName } from "./pos-categories.mjs";
import { posCategoryManager, posCategoryDialog } from "./pos-categories-ui.mjs";
import { showWeighingHistory } from "./receipt-weighing.mjs";
import { escape as e, money, num, today } from "./core.mjs";
import { productDefaults, itemTypes, isMaterial, isLegacyStock } from "./catalog.mjs";
import { availableStock, menuStatus } from "./order-stock.mjs";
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
        pieces = own.reduce((n, l) => n + Number(l.pieces || 0), 0);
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
        usable,
        availablePieces,
        ready,
        menu,
        own,
        expired: own.some((l) => l.expiry && l.expiry < today() && Number(l.qty) > 0),
      };
    });
}
function filtered(rows, f, state) {
  const q = (f.query || "").toLowerCase().trim();
  const category = posCategories(state).some((c) => c.id === f.category)
    ? f.category
    : "";
  return rows
    .filter(
      ({ p, ready, expired }) =>
        (!q ||
          [p.name, p.variantGroupName, p.sku, p.variant, p.barcode]
            .join(" ")
            .toLowerCase()
            .includes(q)) &&
        (!f.itemType || p.itemType === f.itemType) &&
        (!category || inPosCategory(state, p, category)) &&
        (!f.status || (f.status === "ready" ? ready : !ready)) &&
        (!f.expired || expired) &&
        (!f.minPrice || (amount(p) != null && Number(amount(p)) >= Number(f.minPrice))) &&
        (!f.maxPrice || (amount(p) != null && Number(amount(p)) <= Number(f.maxPrice))),
    )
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
function statusDot(ready) {
  return `<span class="inv-ready-dot ${ready ? "" : "is-empty"}" role="img" aria-label="${ready ? "Tersedia" : "Habis / belum siap"}" title="${ready ? "Tersedia" : "Habis / belum siap"}"></span>`;
}
function stockLabel(group) {
  if (group[0].menu) return "Dibuat sesuai pesanan";
  const dual = isLegacyStock(group[0].p);
  return `${num(group.reduce((sum, row) => sum + row.qty, 0))} ${dual ? "kg" : e(group[0].p.stockUnit)}${dual ? ` · ${num(group.reduce((sum, row) => sum + row.pieces, 0))} butir` : ""}`;
}
function leafCards(rows, mode, state) {
  return (
    rows
      .map((row) => {
        const { p, usable, availablePieces, ready, expired, own } = row;
        const dual = isLegacyStock(p),
          unit = dual ? "kg" : p.stockUnit;
        const variant = p.variantOptions?.length
          ? p.variantOptions.map((o) => o.value).join(" / ")
          : p.variant;
        const sale = priceRange([p], amount),
          buy = priceRange([p], (p) => p.buyPrice, true);
        return `<div class="inv-card-container"><article class="inv-card"><div class="inv-card-top">
  <div class="inv-photo">${productPhoto(p) ? `<img src="${e(productPhoto(p))}" alt="" loading="lazy" decoding="async">` : `<span>${icon("box")}</span>`}</div>
  <div class="inv-copy"><h3 title="${e(p.name)}">${e(p.name)}</h3><span class="inv-sku" title="${e(p.sku || "—")}">${e(p.sku || "—")}</span><small>${e(itemTypes[p.itemType] || p.itemType)}${variant ? ` · ${e(variant)}` : ""}</small><span class="inv-meta" title="${e(posCategoryName(state, p))}" data-product-categories>${e(posCategoryName(state, p))}</span><p class="inv-stockline">${stockLabel([row])}</p>${expired ? '<span class="inv-expired">Ada kedaluwarsa</span>' : ""}</div>
  </div>${statusDot(ready)}
  <button class="inv-more" type="button" ${mode === "products" ? `data-edit-product="${e(p.id)}"` : `data-stock-detail="${e(p.id)}"`} aria-label="${mode === "products" ? "Edit" : "Detail stok"} ${e(p.name)}">${mode === "products" ? "Edit barang" : "Detail stok"} ${icon("arrow")}</button>
  <div class="inv-metric" data-card-sale><span>HARGA JUAL</span><div class="inv-price-value"><strong>${e(sale.label)}</strong>${!isMaterial(p) && !sale.missing ? `<em>/${e(unit)}</em>` : ""}</div><small>${isMaterial(p) ? "Bahan internal" : dual ? `${e(priceRange([p], (p) => p.pricePiece).label)} /butir` : sale.missing ? "Belum diisi" : ""}</small></div>
  ${state.supplierStockVersion >= 122 && !state.stockDemo ? batchCostMetric([row]) : `<div class="inv-metric inv-secondary" data-card-buy><span>HARGA BELI</span><div class="inv-price-value"><strong>${e(buy.label)}</strong>${!buy.missing ? `<em>/${e(unit)}</em>` : ""}</div><small>${dual ? `${e(priceRange([p], (p) => p.buyPricePiece, true).label)} /butir` : buy.missing ? "Belum diisi" : "Harga referensi"}</small></div>`}
  ${mode === "stock" ? `<div class="inv-stock-details"><span>Tersedia dipakai <b>${num(usable)} ${e(unit)}${dual ? ` · ${num(availablePieces)} butir` : ""}</b></span><span>${own.filter((l) => Number(dual ? l.kg : l.qty) > 0).length} penerimaan</span></div>` : ""}
 </article></div>`;
      })
      .join("") ||
    '<div class="inv-empty">Tidak ada item yang sesuai.<br><small>Coba kata kunci lain atau reset filter.</small></div>'
  );
}
const cardMoney = (value) => money(value).replace(/^Rp\s*/, "Rp");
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
    label: low === high ? cardMoney(low) : `${cardMoney(low)} – ${cardMoney(high)}`,
    missing: products.length - values.length,
    range: low !== high,
  };
}
function batchCostMetric(group) {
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
  return `<span class="inv-summary-metric inv-secondary" data-card-buy><span>MODAL BATCH</span><span class="inv-price-value"><strong>${e(price.label)}</strong>${price.label !== "—" ? `<em>/${e(unit)}</em>` : ""}</span>${pieces && pieces.label !== "—" ? `<small>${e(pieces.label)} /butir</small>` : ""}</span>`;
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
  return `<span class="inv-summary-prices">
  <span class="inv-summary-metric" data-card-sale><span>HARGA JUAL</span><span class="inv-price-value ${sale.range ? "is-range" : ""}"><strong>${e(sale.label)}</strong>${!material && sale.missing < products.length ? `<em>/${e(unit)}</em>` : ""}</span><small>${material ? "Bahan internal" : dual ? `${e(priceRange(products, (p) => p.pricePiece).label)} /butir` : ""}</small>${!material && missing(sale) ? `<small>${e(missing(sale))}</small>` : ""}</span>
  ${state.supplierStockVersion >= 122 && !state.stockDemo ? batchCostMetric(group) : `<span class="inv-summary-metric" data-card-buy><span>HARGA BELI</span><span class="inv-price-value ${buy.range ? "is-range" : ""}"><strong>${e(buy.label)}</strong>${buy.missing < products.length ? `<em>/${e(unit)}</em>` : ""}</span><small>${dual ? `${e(priceRange(products, (p) => p.buyPricePiece, true).label)} /butir` : e(missing(buy) || "Harga referensi")}</small></span>`}
 </span>`;
}
function cards(rows, mode, state) {
  if (mode !== "products") return leafCards(rows, mode, state);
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
        const categoryNames =
          posCategories(state)
            .filter((c) => group.some((row) => inPosCategory(state, row.p, c.id)))
            .map((c) => c.name)
            .join(" · ") || "Semua";
        // The thumbnail follows the first row actually shown after sorting/filtering.
        const photo = productPhoto(p)
          ? `<img src="${e(productPhoto(p))}" alt="" loading="lazy" decoding="async">`
          : `<span>${icon("box")}</span>`;
        const action = `<button type="button" class="inv-add-first-variant" ${grouped ? `data-add-variant="${e(p.variantGroupId)}"` : `data-add-product-variant="${e(p.id)}"`} aria-label="Tambah variant ${e(title)}"><span aria-hidden="true">+</span> Tambah Variant</button>`;
        const detailRows =
          !grouped && p.variantGroupId
            ? group.map((row) => ({
                ...row,
                p: { ...row.p, variant: "", variantOptions: [] },
              }))
            : group;
        return `<article class="inv-catalog-card ${grouped ? "has-variants" : "no-variants"}" data-catalog-product="${e(p.id)}"><details class="inv-variant-group"><summary aria-label="${grouped ? "Lihat varian" : "Lihat detail"} ${e(title)}"><span class="inv-card-top"><span class="inv-summary-photo">${photo}</span><span class="inv-summary-copy"><b title="${e(title)}">${e(title)}</b><span class="inv-summary-meta"><span class="inv-sku" title="${e(p.sku || "—")}">${e(p.sku || "—")}</span><small class="inv-kind" title="${e(itemTypes[p.itemType])}${subtitle ? ` · ${e(subtitle)}` : ""}">${e(itemTypes[p.itemType])}${subtitle ? ` · <span data-variant-count>${e(subtitle)}</span>` : ""}</small><small class="inv-summary-categories" title="${e(categoryNames)}" data-product-categories>${e(categoryNames)}</small></span><span class="inv-stockline">${stockLabel(group)}</span>${group.some((row) => row.expired) ? '<small class="inv-expired">Ada kedaluwarsa</small>' : ""}</span></span>${statusDot(group.some((row) => row.ready))}${summaryPrices(group, state)}${action}</summary><div class="variant-group-actions"><small>${grouped ? "Pilih Edit pada varian" : "Pilih Edit pada barang"} untuk mengubah harga, SKU, barcode, atau foto.</small></div><div class="variant-group-items">${leafCards(detailRows, mode, state)}</div></details></article>`;
      })
      .join("") || leafCards([], mode, state)
  );
}
function catalogWorkspace(state, store, filter, rows, shown) {
  const cats = posCategories(state),
    canManage = !state.access || state.access.master,
    category = cats.some((c) => c.id === filter.category) ? filter.category : "",
    ready = rows.filter((row) => row.ready).length,
    place =
      state.stores.find((location) => location.id === store)?.name || "Semua cabang";
  return `<section class="inventory-workspace supply-workspace" data-inventory-mode="products" data-master-catalog>
  <section class="panel inv-catalog-summary">
    <div class="toolbar"><h2>Pengaturan barang</h2><button type="button" class="primary" id="add-catalog-product">${icon("plus")}Tambah barang</button></div>
    <p class="muted">Kelola barang, varian, dan kategori. Ketersediaan stok: ${e(place)}.</p>
    <div class="form-grid">
      <label class="field inv-search">Cari barang<input form="catalog-filter" name="query" type="search" value="${e(filter.query || "")}" placeholder="Nama barang, SKU, atau barcode" aria-label="Cari produk"></label>
      <label class="field">Ketersediaan barang<select form="catalog-filter" name="status" data-inv-availability>${options(
        [
          ["", `Semua (${rows.length})`],
          ["ready", `Tersedia (${ready})`],
          ["empty", `Habis / belum siap (${rows.length - ready})`],
        ],
        filter.status || "",
      )}</select></label>
    </div>
    <div class="inv-catalog-filters"><button type="button" class="inv-filter-toggle" aria-controls="catalog-filter" aria-expanded="${Boolean(filter.filtersOpen)}">Filter barang</button><form id="catalog-filter" class="form-grid">
      <label class="field">Jenis barang<select name="itemType"><option value="">Semua jenis item</option>${options(Object.entries(itemTypes), filter.itemType)}</select></label>
      <label class="field">Kategori<select id="inv-category" name="category"><option value="">Semua</option>${options(
        cats.map((c) => [c.id, c.name]),
        category,
      )}</select></label>
      <label class="field">Urutkan<select name="sort">${options(
        [
          ["az", "Nama: A–Z"],
          ["za", "Nama: Z–A"],
          ["price-low", "Harga jual terendah"],
          ["price-high", "Harga jual tertinggi"],
        ],
        filter.sort || "az",
      )}</select></label>
      <details class="inv-advanced" ${filter.expired || filter.minPrice || filter.maxPrice ? "open" : ""}><summary>Filter lainnya</summary><div class="inv-advanced-fields">
        <label class="inv-check"><input type="checkbox" name="expired" ${filter.expired ? "checked" : ""}><span>Ada stok kedaluwarsa</span></label>
        <div class="inv-price-filters"><label class="field">Harga jual minimum<input type="number" name="minPrice" min="0" step="any" value="${e(filter.minPrice || "")}" placeholder="Rp0" aria-label="Harga minimum"></label><label class="field">Harga jual maksimum<input type="number" name="maxPrice" min="0" step="any" value="${e(filter.maxPrice || "")}" placeholder="Tanpa batas" aria-label="Harga maksimum"></label></div>
      </div></details>
      <div class="toolbar inv-filter-actions"><button type="submit" class="primary">Terapkan</button>${canManage ? '<button type="button" data-inventory-category-manage>Kelola Kategori</button><button type="button" data-inventory-category-add>Tambah kategori</button>' : ""}</div>
    </form></div>
  </section>
  <section class="panel inv-catalog-list-panel inv-content">
    <div class="toolbar"><h2>Daftar barang</h2><span class="muted" data-inv-count aria-live="polite">${shown.length} dari ${rows.length} item</span></div>
    <div class="inv-layout-tools"><div class="inv-view segmented-control" role="group" aria-label="Tampilan produk">${["list", "grid"].map((layout) => `<button type="button" data-inv-view="${layout}" class="${(filter.layout || "list") === layout ? "selected" : ""}" aria-pressed="${(filter.layout || "list") === layout}" aria-label="Tampilan ${layout === "list" ? "daftar" : "kisi ringkas"}">${icon(layout)}${layout === "list" ? "Daftar" : "Kisi"}</button>`).join("")}</div><button type="button" data-inv-reset>Reset filter</button></div>
    <div class="inv-results ${filter.layout === "grid" ? "is-grid" : ""}">${cards(shown, "products", state)}</div>
    <p class="inv-footnote">Buka barang untuk melihat detail dan mengedit setiap SKU atau varian. Ketersediaan menu mengikuti bahan siap pakai; Habis juga mencakup barang yang belum siap dipakai.</p>
  </section>
  </section>`;
}
export function inventoryPanel(state, store, filter = {}, mode = "products") {
  const rows = entries(state, store, mode),
    shown = filtered(rows, filter, state);
  if (mode === "products") return catalogWorkspace(state, store, filter, rows, shown);
  const cats = posCategories(state);
  const selectedCategory = cats.some((c) => c.id === filter.category)
    ? filter.category
    : "";
  const canManage = !state.access || state.access.master;
  const centralized = state.warehouseVersion && !state.stockDemo,
    warehouse = state.stores.find((x) => x.id === store)?.locationType === "warehouse";
  const stockActions =
    state.branchStockVersion >= 132 && !state.stockDemo && !warehouse
      ? `${state.access?.stock ? '<button type="button" id="add-receipt" class="inv-add">Terima dari supplier</button>' : ""}${state.access?.receive ? '<button type="button" data-view="receiving">Terima dari cabang</button>' : ""}`
      : state.branchStockVersion >= 132 && !state.stockDemo && warehouse
        ? ""
        : centralized
          ? `${warehouse && state.access?.dispatch ? '<button type="button" id="movement" class="inv-transfer">Kirim ke toko</button>' : ""}${warehouse && state.access?.stock ? '<button type="button" class="inv-add" id="add-receipt">Barang masuk gudang</button>' : ""}${!warehouse && state.access?.receive ? '<button type="button" class="inv-add" data-view="receiving">Terima kiriman</button>' : ""}`
          : '<button type="button" id="movement" class="inv-transfer">Transfer</button><button type="button" class="inv-add" id="add-receipt">' +
            icon("plus") +
            "Barang masuk</button>";
  const stockHeading = stockActions ? "Stok & penerimaan" : "Stok cabang";
  const stockDescription = stockActions
    ? "Catat barang datang, periksa hasil timbang, lalu selesaikan penerimaan."
    : "Lihat ketersediaan dan riwayat stok di cabang ini.";
  return `<section class="inventory-workspace" data-inventory-mode="${mode}">
  <div class="inv-toolbar"><div class="inv-heading"><h2>${mode === "stock" ? stockHeading : "Master Barang"}</h2><p>${mode === "stock" ? stockDescription : "Kelola produk, varian, harga, dan kategori dalam satu tempat."}</p></div><div class="inv-primary-actions">${mode === "stock" ? stockActions : `<button type="button" class="inv-add" id="add-catalog-product">${icon("plus")}Tambah barang</button>`}</div></div>
  <label class="inv-search">${icon("search")}<input form="catalog-filter" name="query" type="search" value="${e(filter.query || "")}" placeholder="Cari nama, SKU atau barcode…" aria-label="Cari produk"></label>
  <div class="inv-status-filters segmented-control" role="group" aria-label="Ketersediaan barang">${[
    ["", "Semua"],
    ["ready", "Tersedia"],
    ["empty", "Habis"],
  ]
    .map(
      ([key, label]) =>
        `<button type="button" data-inv-status="${key}" class="${(filter.status || "") === key ? "selected" : ""}" aria-pressed="${(filter.status || "") === key}"><span>${label}</span><b>${key === "" ? rows.length : rows.filter((x) => (key === "ready" ? x.ready : !x.ready)).length}</b></button>`,
    )
    .join("")}</div>
  <div class="inv-layout"><div class="inv-filters"><button type="button" class="inv-filter-toggle" aria-controls="catalog-filter" aria-expanded="${Boolean(filter.filtersOpen)}">Filter dan tampilan</button><form id="catalog-filter">
   <label class="inv-filter-section"><span class="inv-label">JENIS ITEM</span><select name="itemType"><option value="">Semua jenis item</option>${options(
     Object.entries(itemTypes).filter(([k]) => mode !== "stock" || k !== "recipe"),
     filter.itemType,
   )}</select></label>
   <label class="inv-filter-section"><span class="inv-label">URUTKAN</span><select name="sort">${options(
     [
       ["az", "Nama: A–Z"],
       ["za", "Nama: Z–A"],
       ["price-low", "Harga jual terendah"],
       ["price-high", "Harga jual tertinggi"],
     ],
     filter.sort || "az",
   )}</select></label>
   <div class="inv-filter-section inv-shared-categories"><div class="inv-category-heading"><label class="inv-label" for="inv-category">KATEGORI</label>${canManage ? '<button type="button" data-inventory-category-manage>Kelola Kategori</button>' : ""}</div><select id="inv-category" name="category"><option value="">Semua</option>${options(
     cats.map((c) => [c.id, c.name]),
     selectedCategory,
   )}</select></div>
   <div class="inv-layout-tools"><div class="inv-view segmented-control" role="group" aria-label="Tampilan produk">${["list", "grid"].map((v) => `<button type="button" data-inv-view="${v}" class="${(filter.layout || "list") === v ? "selected" : ""}" aria-pressed="${(filter.layout || "list") === v}" aria-label="Tampilan ${v === "list" ? "daftar" : "kisi ringkas"}" title="${v === "list" ? "Tampilan daftar" : "Tampilan kisi ringkas"}">${icon(v)}</button>`).join("")}</div><button type="button" class="inv-reset" data-inv-reset aria-label="Reset filter" title="Reset filter">${icon("reset")}</button></div>
   <details class="inv-advanced" ${filter.expired || filter.minPrice || filter.maxPrice ? "open" : ""}><summary>Filter lainnya</summary><div class="inv-advanced-fields"><label class="inv-check"><input type="checkbox" name="expired" ${filter.expired ? "checked" : ""}><span>Ada stok kedaluwarsa</span></label><div class="inv-price-filters"><label class="inv-price"><span>Rp</span><input type="number" min="0" step="any" name="minPrice" value="${e(filter.minPrice || "")}" placeholder="Harga minimum" aria-label="Harga minimum"></label><label class="inv-price"><span>Rp</span><input type="number" min="0" step="any" name="maxPrice" value="${e(filter.maxPrice || "")}" placeholder="Harga maksimum" aria-label="Harga maksimum"></label></div>${canManage ? '<button type="button" data-inventory-category-add>+ Tambah kategori</button>' : ""}</div></details>
  <button type="submit" class="primary">Terapkan</button></form></div>
  <div class="inv-content"><div class="inv-context"><span>${e((state.stores || []).find((s) => s.id === store)?.name || (mode === "products" && store === null ? "Semua cabang" : "Pilih toko"))}</span><span data-inv-count aria-live="polite">${shown.length} dari ${rows.length} item</span></div><div class="inv-results ${filter.layout === "grid" ? "is-grid" : ""}">${cards(shown, mode, state)}</div><p class="inv-footnote">${mode === "stock" ? "Stok fisik termasuk barang belum siap dan kedaluwarsa. Tersedia dipakai menghitung tanggal, kondisi buah, kedaluwarsa, serta cadangan pesanan." : `Harga jual berlaku di semua toko. Harga beli merupakan referensi, bukan HPP. Ketersediaan ${e(itemTypes.recipe)} mengikuti bahan siap pakai.`} Filter Habis juga mencakup barang yang belum siap dipakai.</p></div></div>
 </section>`;
}
export function bindInventory(state, store, filter, mode, ctx) {
  const root = document.querySelector(".inventory-workspace");
  if (!root) return;
  const rows = entries(state, store, mode),
    form = root.querySelector("form");
  const draw = () => {
    const shown = filtered(rows, filter, state);
    root.querySelector(".inv-results").innerHTML = cards(shown, mode, state);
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
  const toggle = root.querySelector(".inv-filter-toggle");
  toggle?.addEventListener("click", () => {
    filter.filtersOpen = !filter.filtersOpen;
    toggle.setAttribute("aria-expanded", String(filter.filtersOpen));
  });
  form.onsubmit = (ev) => {
    ev.preventDefault();
    update();
  };
  const search = root.querySelector(".inv-search input");
  search?.addEventListener("input", () => {
    filter.query = search.value;
    draw();
  });
  const availability = root.querySelector("[data-inv-availability]");
  availability?.addEventListener("change", () => {
    filter.status = availability.value;
    draw();
  });
  root.addEventListener("click", (ev) => {
    const manage = ev.target.closest("[data-inventory-category-manage]"),
      add = ev.target.closest("[data-inventory-category-add]");
    if (manage || add) {
      if (state.access && !state.access.master) return;
      const categoryContext = { ...ctx, state: ctx.getState?.() || state };
      if (manage) posCategoryManager(categoryContext);
      else posCategoryDialog(categoryContext);
      return;
    }
    const status = ev.target.closest("[data-inv-status]");
    if (status) {
      filter.status = status.dataset.invStatus;
      draw();
    }
    const layout = ev.target.closest("[data-inv-view]");
    if (layout) {
      filter.layout = layout.dataset.invView;
      root
        .querySelector(".inv-results")
        .classList.toggle("is-grid", filter.layout === "grid");
      const content = root.querySelector(".inv-content");
      if (content) content.scrollLeft = 0;
      root.querySelectorAll("[data-inv-view]").forEach((b) => {
        const active = b === layout;
        b.classList.toggle("selected", active);
        b.setAttribute("aria-pressed", String(active));
      });
    }
    if (ev.target.closest("[data-inv-reset]")) {
      for (const k of Object.keys(filter))
        if (k !== "layout" && k !== "filtersOpen") delete filter[k];
      form.reset();
      root.querySelectorAll("input").forEach((i) => {
        if (i.type === "checkbox") i.checked = false;
        else i.value = "";
      });
      form.elements.itemType.value = "";
      form.elements.category.value = "";
      form.elements.sort.value = "az";
      if (availability) availability.value = "";
      draw();
    }
    const firstVariant = ev.target.closest("[data-add-product-variant]");
    if (firstVariant) {
      ev.preventDefault();
      ctx.addProductVariant?.(firstVariant.dataset.addProductVariant);
      return;
    }
    const addVariant = ev.target.closest("[data-add-variant]");
    if (addVariant) {
      ev.preventDefault();
      ctx.addVariant?.(addVariant.dataset.addVariant);
      return;
    }
    const edit = ev.target.closest("[data-edit-product]");
    if (edit) ctx.edit(edit.dataset.editProduct);
    const detail = ev.target.closest("[data-stock-detail]");
    if (detail) {
      const { p, own } = rows.find((x) => x.p.id === detail.dataset.stockDetail),
        dual = isLegacyStock(p);
      const d = ctx.modal(
        "Stok " + e(p.name),
        `<p>${e(itemTypes[p.itemType])} · ${e(p.sku)}</p><p>Kategori: ${e(posCategoryName(state, p))}</p><div class="table-wrap"><table><thead><tr><th>Tanggal / lot</th><th>Supplier / asal</th>${state.supplierStockVersion >= 122 && state.access?.finance ? "<th>Modal batch</th>" : ""}<th>Sisa fisik</th><th>Kondisi / kedaluwarsa</th></tr></thead><tbody>${own.map((l) => `<tr><td>${e(l.date)}<small>${e(l.id)}</small></td><td>${e((state.suppliers || []).find((s) => s.id === l.supplierId)?.name || l.kind || "—")}<small>${e(l.invoiceNo || "")}</small></td>${state.supplierStockVersion >= 122 && state.access?.finance ? `<td>${l.unitCost == null ? "—" : `${money(l.unitCost)} /${e(dual ? "kg" : p.stockUnit)}`}</td>` : ""}<td>${dual ? `${num(l.kg)} kg / ${num(l.pieces)} butir` : `${num(l.qty)} ${e(p.stockUnit)}`}</td><td>${dual ? e({ ready: "Matang / siap jual", unripe: "Belum matang", unsorted: "Belum disortir", reject: "Reject" }[l.quality] || l.quality || "—") : e(l.expiry || "Tanpa tanggal")}<small>${e(l.note || "")}</small>${l.weighings?.length ? `<button type="button" data-weigh-log="${e(l.id)}">Riwayat timbang</button>` : ""}</td></tr>`).join("") || '<tr><td colspan="4">Belum ada penerimaan di toko ini.</td></tr>'}</tbody></table></div>`,
      );
      d.querySelector("[type=submit]").hidden = true;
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
