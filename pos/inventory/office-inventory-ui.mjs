import { filterControlContent } from "../ui/workflow-ui.mjs";
import { barcodeField } from "../ui/barcode-field.mjs";
import { matchesSearchWords } from "../produk/product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { escape as e, num } from "../sistem/core.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";
import { field, options, sessionDialog, table } from "../sistem/supply-session-ui.mjs";
import {
  balanceAt,
  inventoryHistory,
  inventorySnapshot,
  inventoryTotals,
} from "./office-inventory.mjs";
import { inTransitLots } from "../sistem/warehouse-flow.mjs";
import { openFruitHistory } from "../perangkat/fruit-history-ui.mjs";
import { uiIcon as icon } from "../ui/ui-icons.mjs";
import { canOpeningStock } from "./opening-stock.mjs";
import { openOpeningStocks } from "./opening-stock-ui.mjs";
import { itemTypes, productDefaults } from "../produk/catalog.mjs";
import {
  inPosCategory,
  posCategories,
  posCategoryName,
} from "../produk/pos-categories.mjs";
import {
  skuCardHeader,
  skuCardRows,
  bindSkuCardActivation,
} from "../produk/sku-card-ui.mjs";
import {
  inventoryStatusFilters,
  inventoryStockSummary,
  inventoryViewControls,
} from "./inventory-ui.mjs";

const allowed = (s, workspace) =>
  s.access?.backoffice && workspace === "backoffice" && !s.stockDemo;
const columns = ["Tersedia", "Dikirim", "Stok"];
const qty = (value, unit, pieces) =>
  unit === "kg_butir"
    ? num(value) + " kg · " + num(pieces) + " butir"
    : num(value) + " " + e(unit);
const atLocation = (b) => b.onHand > 0 || b.pieces > 0;
const inTransit = (b) => b.transit > 0 || b.transitPieces > 0;
function statusItems(rows, place = "") {
  const balances = rows.map((row) => balanceAt(row, place));
  return [
    { key: "", label: "Semua", count: rows.length },
    { key: "onhand", label: "Tersedia", count: balances.filter(atLocation).length },
    {
      key: "transit",
      label: "Dikirim",
      count: balances.filter(inTransit).length,
    },
  ];
}
function stockCards(s, rows, place) {
  return rows
    .map((row) => {
      const p = productDefaults(row.product),
        b = balanceAt(row, place),
        category = posCategoryName(s, p),
        meta = [
          category && category !== "Semua"
            ? category
            : itemTypes[p.itemType] || p.itemType,
          p.variant,
        ]
          .filter(Boolean)
          .map(e)
          .join(" · "),
        status = atLocation(b)
          ? "Ada stok fisik di lokasi"
          : inTransit(b)
            ? "Stok dalam perjalanan"
            : "Tidak ada stok fisik",
        quantities =
          row.unit === "kg_butir"
            ? [
                { value: b.onHand + b.transit, unit: "kg" },
                { value: b.pieces + b.transitPieces, unit: "butir" },
              ]
            : [{ value: b.onHand + b.transit, unit: row.unit }];
      return `<div class="inv-card-container" data-inv-id="${e(p.id)}" data-inv-unit="${e(row.unit)}"><article class="inv-card inv-office-card sku-card-action" role="button" tabindex="0" data-inv-trace="${e(p.id)}" aria-label="Lihat jejak ${e(p.name)}">
      ${skuCardHeader({
        product: p,
        meta: `<span data-product-categories>${meta}</span>`,
        summary: `<span data-inv-total>${inventoryStockSummary(quantities, {
          label: "Stok",
          status: atLocation(b) ? "ready" : inTransit(b) ? "transit" : "empty",
          statusLabel: status,
        })}</span>`,
      })}
      ${skuCardRows([
        {
          label: "Tersedia",
          value: qty(b.onHand, row.unit, b.pieces),
          attributes: { "data-inv-onhand": "" },
        },
        {
          label: "Dikirim",
          value: qty(b.transit, row.unit, b.transitPieces),
          attributes: { "data-inv-transit": "" },
        },
      ])}
    </article></div>`;
    })
    .join("");
}
function balances(b, unit) {
  return `<td>${qty(b.onHand, unit, b.pieces)}</td><td>${qty(b.transit, unit, b.transitPieces)}</td><td><b>${qty(b.onHand + b.transit, unit, b.pieces + b.transitPieces)}</b></td>`;
}
const signed = (v) => (Number(v) > 0 ? "+" : "") + num(v);
function ledger(dialog, entries) {
  const list = dialog.querySelector("[data-ledger]"),
    search = dialog.querySelector("[data-ledger-search]");
  let page = 0;
  function draw() {
    const q = search.value.trim().toLowerCase();
    const matches = entries.filter(
      (j) =>
        !q ||
        [j.reference, j.lot_id, j.label, j.route, j.store, j.supplier, j.date]
          .join(" ")
          .toLowerCase()
          .includes(q),
    );
    if (!matches.length) {
      list.innerHTML = `<p class="muted">${q ? "Riwayat yang dicari tidak ditemukan." : "Belum ada mutasi stok tercatat untuk pilihan ini."}</p>`;
      return;
    }
    const size = 30,
      start = page * size;
    list.innerHTML = table(
      ["Tanggal", "Kegiatan / lokasi", "Perubahan", "Dokumen / batch"],
      matches.slice(start, start + size).map(
        (j) => `<tr><td>${e(j.date)}</td>
      <td>${e(j.label)}<small>${e(j.store)}</small>${j.route ? "<small>" + e(j.route) + "</small>" : ""}</td>
      <td>${signed(j.qty)} ${e(j.unit)}${Number(j.pieces) ? "<small>" + signed(j.pieces) + " butir</small>" : ""}</td>
      <td>${e(j.reference || "—")}<small>Batch ${e(j.lot_id)}</small>${j.supplier_id ? "<small>" + e(j.supplier) + "</small>" : ""}${j.event_id ? "" : "<small>Berdasarkan catatan batch</small>"}</td></tr>`,
      ),
    );
    if (matches.length > size)
      list.innerHTML += `<div class="shift-pager"><button type="button" data-prev ${page ? "" : "disabled"}>Sebelumnya</button><span>${start + 1}–${Math.min(start + size, matches.length)} dari ${num(matches.length)} mutasi</span><button type="button" data-next ${start + size >= matches.length ? "disabled" : ""}>Berikutnya</button></div>`;
  }
  search.oninput = () => {
    page = 0;
    draw();
  };
  list.onclick = (ev) => {
    const b = ev.target.closest("[data-prev],[data-next]");
    if (b && !b.disabled) {
      page += b.hasAttribute("data-next") ? 1 : -1;
      draw();
    }
  };
  draw();
}

function showTrace(s, rows, storeId, ctx) {
  const p = rows[0].product,
    places = new Map((s.locations || s.stores || []).map((st) => [st.id, st.name]));
  const positions = rows
    .flatMap((row) =>
      [...row.places]
        .filter(([id]) => !storeId || id === storeId)
        .map(([id, b]) => ({ name: places.get(id) || id, unit: row.unit, b })),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
  const shipments = inTransitLots(s).filter(
    (l) => l.productId === p.id && (!storeId || l.targetStoreId === storeId),
  );
  const inTransit = shipments.length
    ? "<h3>Surat jalan dalam perjalanan</h3>" +
      table(
        ["Surat jalan", "Asal → tujuan", "Jumlah"],
        shipments.map(
          (l) =>
            `<tr><td>${e(l.deliveryNo)}<small>Batch ${e(l.sourceLotId)}</small></td><td>${e(places.get(l.storeId) || l.storeId)} → ${e(places.get(l.targetStoreId) || l.targetStoreId)}</td><td>${qty(l.kg ?? l.qty, l.kg != null ? "kg_butir" : l.unit, l.pieces)}</td></tr>`,
        ),
      )
    : "";
  const dialog = sessionDialog(
    ctx,
    "Jejak stok · " + p.name,
    `<p>${e(p.sku || "—")} · ${e(places.get(storeId) || "Semua lokasi")}</p><h3>Posisi stok</h3>${table(
      ["Lokasi", ...columns],
      positions.map((r) => `<tr><td>${e(r.name)}</td>${balances(r.b, r.unit)}</tr>`),
    )}
  ${inTransit}<h3>Riwayat mutasi</h3>${field("Cari mutasi", '<input type="search" data-ledger-search placeholder="Kegiatan, lokasi, nota, surat jalan, atau batch">')}<div data-ledger></div>`,
  );
  dialog.querySelector(".modal-actions .close")?.remove();
  for (const event of ["input", "change"])
    dialog.addEventListener(event, () => delete dialog.dataset.dirty);
  ledger(dialog, inventoryHistory(s, p.id, storeId));
}

export function officeInventoryPage(s, workspace) {
  if (!allowed(s, workspace)) return "";
  return `<section class="inventory-workspace sku-workspace" data-office-inventory data-inventory-mode="office" data-filters-open="false">
    <h2 class="sr-only">Inventory</h2>
    ${canOpeningStock(s, workspace) ? `<div class="opening-stock-entry"><button type="button" data-opening-stocks>${icon("add")}Stok awal</button></div>` : ""}
    ${inventoryStatusFilters(statusItems(inventorySnapshot(s)), "", "Posisi stok fisik")}
    <div class="inv-search-row"><label class="inv-search">${icon("search")}<input type="search" placeholder="Cari nama, SKU atau barcode…" aria-label="Cari barang" data-inv-search></label><button type="button" class="inv-filter-toggle filter-trigger" aria-controls="office-inventory-options" aria-expanded="false">${filterControlContent()}</button></div>
    <div class="inv-layout"><div class="inv-filters" id="office-inventory-options">
      <form id="office-inventory-filter" class="filter-fields">
        <label class="inv-filter-section filter-field"><span class="inv-label">Lokasi stok</span><select name="place" data-inv-place></select></label>
        <label class="inv-filter-section filter-field"><span class="inv-label">Jenis item</span><select name="itemType" data-inv-type><option value="">Semua jenis item</option>${options(
          Object.entries(itemTypes)
            .filter(([id]) => id !== "recipe")
            .map(([id, name]) => ({ id, name })),
          "",
        )}</select></label>
        <label class="inv-filter-section filter-field"><span class="inv-label">Kategori</span><select name="category" data-inv-category></select></label>
        <label class="inv-filter-section filter-field"><span class="inv-label">Urutkan</span><select name="sort" data-inv-sort><option value="az">Nama: A–Z</option><option value="za">Nama: Z–A</option></select></label>
        <div class="inv-filter-actions filter-actions">${inventoryViewControls()}
        <button type="button" data-inv-refresh>${icon("reset")}Perbarui stok</button>
        <button type="submit" class="primary">Terapkan</button></div>
      </form>
      <form id="office-inventory-barcode" class="filter-fields inv-barcode-filter" data-inv-barcode-form role="search" aria-label="Jejak per buah">${field("Jejak per buah", barcodeField('<input type="text" data-inv-barcode autocomplete="off" placeholder="Scan atau ketik barcode buah" required>'))}<button type="submit">Telusuri barcode</button></form>
      <details class="inv-office-overview"><summary>Ringkasan stok</summary><p class="muted">Kiriman dalam perjalanan dikelompokkan menurut lokasi tujuan sampai penerimaan dikonfirmasi.</p><div data-inv-totals></div></details>
      <p class="inv-footnote">Tersedia menampilkan stok fisik di lokasi, termasuk barang yang belum siap dipakai. Ringkasan mengikuti lokasi yang dipilih dan tetap menampilkan semua satuan meskipun daftar difilter.</p>
    </div><div class="inv-content">
      <div class="inv-context"><span data-inv-scope></span><span data-inv-count aria-live="polite"></span></div>
      <div class="inv-results" data-inv-rows></div>
    </div></div></section>`;
}

export function bindOfficeInventory(s, ctx, initialPlace = "") {
  const root = document.querySelector("[data-office-inventory]");
  if (!root || !allowed(s, ctx.workspace)) return;
  const place = root.querySelector("[data-inv-place]"),
    search = root.querySelector("[data-inv-search]"),
    summary = root.querySelector("[data-inv-totals]"),
    list = root.querySelector("[data-inv-rows]"),
    refresh = root.querySelector("[data-inv-refresh]"),
    form = root.querySelector("#office-inventory-filter"),
    type = root.querySelector("[data-inv-type]"),
    category = root.querySelector("[data-inv-category]"),
    sort = root.querySelector("[data-inv-sort]"),
    toggle = root.querySelector(".inv-filter-toggle"),
    filters = { status: "", itemType: "", category: "", sort: "az" };
  let rows;
  bindProductFilter(search, () => (rows || []).map((row) => row.product));
  function drawList() {
    const q = search.value.trim().toLowerCase();
    const matches = rows
      .filter((row) => {
        const p = productDefaults(row.product),
          b = balanceAt(row, place.value);
        return (
          (!q || matchesSearchWords([p.name, p.sku, p.variant, p.barcode], q)) &&
          (!filters.itemType || p.itemType === filters.itemType) &&
          (!filters.category || inPosCategory(s, p, filters.category)) &&
          (!filters.status ||
            (filters.status === "onhand" ? atLocation(b) : inTransit(b)))
        );
      })
      .sort((a, b) => {
        const order = a.product.name.localeCompare(b.product.name, "id");
        return (filters.sort === "za" ? -order : order) || a.unit.localeCompare(b.unit);
      });
    list.innerHTML = matches.length
      ? stockCards(s, matches, place.value)
      : '<div class="inv-empty"><span>Barang tidak ditemukan.</span><small>Coba kata kunci lain atau reset filter.</small></div>';
    root.querySelector("[data-inv-count]").textContent =
      `${matches.length} dari ${rows.length} item`;
    for (const item of statusItems(rows, place.value)) {
      const button = root.querySelector(`[data-inv-status="${item.key}"]`),
        selected = filters.status === item.key;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.querySelector("b").textContent = item.count;
    }
  }
  function draw() {
    const totals = [...inventoryTotals(rows, place.value)].filter(
      ([, b]) => b.onHand || b.transit || b.pieces || b.transitPieces,
    );
    summary.innerHTML = totals.length
      ? table(
          ["Satuan", ...columns],
          totals.map(
            ([unit, b]) =>
              `<tr><td>${e(unit === "kg_butir" ? "Buah timbang" : unit)}</td>${balances(b, unit)}</tr>`,
          ),
        )
      : '<p class="muted">Belum ada stok di lokasi atau dalam perjalanan.</p>';
    root.querySelector("[data-inv-scope]").textContent =
      (s.locations || s.stores || []).find((location) => location.id === place.value)
        ?.name || "";
    drawList();
  }
  function load(state, selected = place.value) {
    if (!allowed(state, ctx.workspace)) {
      root.replaceChildren();
      return;
    }
    s = state;
    rows = inventorySnapshot(s);
    const selectedCategory = category.value,
      categories = posCategories(s);
    place.innerHTML =
      '<option value="">Semua lokasi</option>' +
      options(s.locations || s.stores || [], selected);
    category.innerHTML =
      '<option value="">Semua</option>' + options(categories, selectedCategory);
    if (!categories.some((item) => item.id === filters.category)) filters.category = "";
    draw();
  }
  load(s, initialPlace);
  bindLiveData(root, s, (fresh) => {
    if (!allowed(fresh, ctx.workspace)) return;
    s = fresh;
    rows = inventorySnapshot(s);
    draw();
  });
  root
    .querySelector("[data-opening-stocks]")
    ?.addEventListener("click", () =>
      openOpeningStocks(ctx.getState(), place.value, ctx),
    );
  place.onchange = draw;
  search.oninput = drawList;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    Object.assign(filters, {
      itemType: type.value,
      category: category.value,
      sort: sort.value,
    });
    drawList();
  };
  toggle.onclick = () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    root.setAttribute("data-filters-open", String(open));
  };
  root.addEventListener("click", (ev) => {
    const status = ev.target.closest("[data-inv-status]");
    if (status) {
      filters.status = status.dataset.invStatus;
      drawList();
    }
    const layout = ev.target.closest("[data-inv-view]");
    if (layout) {
      list.classList.toggle("is-grid", layout.dataset.invView === "grid");
      root.querySelector(".inv-content").scrollLeft = 0;
      root.querySelectorAll("[data-inv-view]").forEach((button) => {
        const selected = button === layout;
        button.classList.toggle("selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
    }
    if (ev.target.closest("[data-inv-reset]")) {
      Object.assign(filters, { status: "", itemType: "", category: "", sort: "az" });
      place.value = search.value = type.value = category.value = "";
      sort.value = "az";
      draw();
    }
  });
  list.onclick = (ev) => {
    const id = ev.target.closest("[data-inv-trace]")?.dataset.invTrace;
    if (id && allowed(ctx.getState(), ctx.workspace))
      showTrace(
        s,
        rows.filter((r) => r.product.id === id),
        place.value,
        ctx,
      );
  };
  bindSkuCardActivation(list, "[data-inv-trace]");
  refresh.onclick = async () => {
    if (refresh.disabled || !allowed(ctx.getState(), ctx.workspace)) return;
    refresh.disabled = true;
    const account = s.me?.id;
    try {
      await ctx.refresh();
      const current = ctx.getState();
      if (root.isConnected && current.me?.id === account) load(current);
    } catch (err) {
      ctx.toast(err.message);
    } finally {
      refresh.disabled = false;
    }
  };
  root.querySelector("[data-inv-barcode-form]").onsubmit = async (ev) => {
    ev.preventDefault();
    const form = ev.currentTarget,
      button = form.querySelector("button"),
      code = form.querySelector("input").value.trim();
    if (!code || button.disabled || !allowed(ctx.getState(), ctx.workspace)) return;
    button.disabled = true;
    try {
      await openFruitHistory(s, code, ctx);
    } catch (err) {
      ctx.toast(err.message);
    } finally {
      button.disabled = false;
    }
  };
}
