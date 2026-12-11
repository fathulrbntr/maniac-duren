import { filterControlContent } from "../ui/workflow-ui.mjs";
import { matchesSearchWords } from "./product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { escape as e, money, num } from "../sistem/core.mjs";
import { costCatalog } from "./cost-prices.mjs";
import { field, options, sessionDialog, table } from "../sistem/supply-session-ui.mjs";
import { openSupplierNote } from "../barang-masuk/supplier-notes-ui.mjs";

function range(batches, key, unit) {
  const values = batches
    .map((b) => b[key])
    .filter((v) => v != null)
    .map(Number)
    .filter(Number.isFinite);
  if (!values.length) return "Belum tersedia";
  const low = Math.min(...values),
    high = Math.max(...values);
  return `${money(low)}${high === low ? "" : " – " + money(high)} /${e(unit)}`;
}
export function costPriceSummary(batches) {
  const active = batches.filter((b) => !b.cancelled);
  const stocked = active.filter((b) => b.remaining > 0);
  const basis = stocked.length ? stocked : active.slice(0, 1);
  let price = "Belum tersedia",
    source =
      batches.length && !active.length ? "Stok awal dibatalkan" : "Belum ada batch";
  if (basis.length) {
    const first = basis[0];
    price = range(basis, "price", first.unit);
    if (first.lot.kg != null)
      price += `<small>Rata-rata per butir · ${range(basis, "perPiece", "butir")}</small>`;
    if (basis.some((b) => b.price == null) && basis.some((b) => b.price != null))
      price += "<small>Sebagian batch belum memiliki modal</small>";
    source = stocked.length
      ? basis.length === 1
        ? e(first.source)
        : `${num(basis.length)} batch stok`
      : "Batch terakhir · Stok habis";
  }
  return { price, source };
}
function rows(catalog, query = "") {
  const products = catalog.filter(
    ({ product, batches }) =>
      !query ||
      matchesSearchWords([product.name, product.sku, product.variant], query) ||
      batches.some((b) => matchesSearchWords([b.supplier, b.invoice, b.lot.id], query)),
  );
  if (!products.length) return '<p class="muted">Produk tidak ditemukan.</p>';
  return table(
    ["Produk", "Harga modal", "Aksi"],
    products.map(({ product, batches }) => {
      const { price, source } = costPriceSummary(batches);
      return `<tr data-cost-product="${e(product.id)}"><td><b>${e(product.name)}</b><small>${e(product.sku)}</small></td>
       <td>${price}<small>${source}</small></td><td><button type="button" data-cost-detail="${e(product.id)}" ${batches.length ? "" : "disabled"}>Lihat batch</button></td></tr>`;
    }),
  );
}
export function openCostBatches(product, batches, shop, ctx) {
  const state = ctx.getState();
  if (!state.access?.backoffice || ctx.workspace !== "backoffice" || state.stockDemo)
    return;
  const html = table(
    [
      "Tanggal / batch",
      "Lokasi",
      "Supplier / nota",
      "Harga modal",
      "Rata-rata per butir",
      "Sisa stok",
    ],
    batches.map((b) => {
      const { lot, invoice } = b;
      const doc = b.noteId
        ? `<button type="button" data-cost-note="${e(b.noteId)}">${e(invoice)}</button>`
        : e(invoice || b.source);
      return `<tr><td>${e(lot.date || "—")}<small>${e(lot.id.slice(0, 8))}</small></td><td>${e(locations(ctx.getState()).find((l) => l.id === lot.storeId)?.name || "—")}</td><td>${e(b.supplier || "—")}<small>${doc}</small></td>
      <td>${b.price == null ? "—" : money(b.price) + " /" + e(b.unit)}</td><td>${b.perPiece == null ? "—" : money(b.perPiece)}</td>
      <td>${num(b.remaining)} ${e(b.unit)}${lot.kg == null ? "" : " · " + num(lot.pieces) + " butir"}</td></tr>`;
    }),
  );
  const dialog = sessionDialog(
    ctx,
    "Modal per batch · " + product.name,
    `<p>${e(shop?.name || "Semua cabang")} · ${e(product.sku)}</p>${html}`,
  );
  dialog.querySelector(".modal-actions .close")?.remove();
  dialog.querySelectorAll("[data-cost-note]").forEach((button) => {
    button.onclick = () => {
      const s = ctx.getState();
      const note = s.receiptPlans?.find((p) => p.id === button.dataset.costNote);
      if (s.access?.backoffice && note) {
        dialog.close();
        openSupplierNote(s, note, ctx);
      }
    };
  });
}
const locations = (s) => s.stores || s.locations || [];
export function costPricesPage(s, activeStore, workspace) {
  if (!s.access?.backoffice || workspace !== "backoffice" || s.stockDemo) return "";
  const shops = locations(s);
  if (!shops.length)
    return '<section class="panel"><p>Belum ada lokasi stok.</p></section>';
  const selected = shops.find((l) => l.id === activeStore)?.id || "";
  return `<section class="supply-workspace" data-cost-prices><header class="note-heading"><h2>Harga modal</h2><button type="button" data-cost-refresh>Perbarui harga</button></header><details class="page-filter"><summary class="filter-trigger" aria-label="Filter barang">${filterControlContent()}</summary><div class="panel form-grid">
    ${field("Cabang toko", `<select data-cost-store><option value="">Semua cabang</option>${options(shops, selected)}</select>`)}
    ${field("Cari produk", '<input type="search" data-cost-search placeholder="Nama produk atau SKU">')}</div></details><section class="panel price-list"><h3>Daftar harga</h3><div data-cost-rows>${rows(costCatalog(s, selected))}</div></section></section>`;
}
export function bindCostPrices(s, store, ctx) {
  const root = document.querySelector("[data-cost-prices]");
  if (!root || !s.access?.backoffice || ctx.workspace !== "backoffice") return;
  const select = root.querySelector("[data-cost-store]"),
    search = root.querySelector("[data-cost-search]"),
    list = root.querySelector("[data-cost-rows]"),
    refresh = root.querySelector("[data-cost-refresh]");
  let catalog = costCatalog(s, select.value);
  bindProductFilter(search, () => catalog.map((row) => row.product));
  const draw = () => {
    list.innerHTML = rows(catalog, search.value.trim().toLowerCase());
  };
  const reload = () => {
    const current = ctx.getState();
    if (!current.access?.backoffice || current.stockDemo) {
      root.innerHTML = "";
      return;
    }
    const shops = locations(current);
    const selected = shops.find((l) => l.id === select.value)?.id || "";
    select.innerHTML =
      '<option value="">Semua cabang</option>' + options(shops, selected);
    select.value = selected || "";
    catalog = costCatalog(current, selected);
    draw();
  };
  select.onchange = reload;
  search.oninput = draw;
  refresh.onclick = async () => {
    if (refresh.disabled) return;
    refresh.disabled = true;
    try {
      await ctx.refresh();
      reload();
    } catch (err) {
      ctx.toast(err.message);
    } finally {
      refresh.disabled = false;
    }
  };
  list.onclick = (ev) => {
    const id = ev.target.closest("[data-cost-detail]")?.dataset.costDetail;
    const current = ctx.getState();
    if (!id || !current.access?.backoffice || current.stockDemo) return;
    const shop = locations(current).find((x) => x.id === select.value);
    if (select.value && !shop) return;
    const row = costCatalog(current, shop?.id).find((r) => r.product.id === id);
    if (row?.batches.length) openCostBatches(row.product, row.batches, shop, ctx);
  };
}
