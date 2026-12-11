import { filterControlContent } from "../ui/workflow-ui.mjs";
import { matchesSearchWords } from "./product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { escape as e, money, num, id } from "../sistem/core.mjs";
import { categoryEligible } from "./pos-categories.mjs";
import { itemTypes, productDefaults } from "./catalog.mjs";
import { productWithRate } from "./branch-prices.mjs";
import { costCatalog } from "./cost-prices.mjs";
import { costPriceSummary, openCostBatches } from "./cost-prices-ui.mjs";
import { field, options, sessionDialog, table } from "../sistem/supply-session-ui.mjs";
import { uiIcon as icon } from "../ui/ui-icons.mjs";
import { skuCardHeader, skuCardRows, bindSkuCardActivation } from "./sku-card-ui.mjs";

const locations = (s) => s.stores || s.locations || [];
const branches = (s) => locations(s).filter((st) => st.locationType === "store");
const permitted = (s, workspace) =>
  Boolean(s.access?.backoffice && workspace === "backoffice" && !s.stockDemo);
const displayPrice = (n, u) => (n == null ? "Belum diisi" : `${money(n)} /${e(u)}`);
const priceFields = (p) =>
  p.stockUnit === "kg_butir"
    ? [
        ["priceKg", "kg"],
        ["pricePiece", "butir"],
      ]
    : [["salePrice", p.stockUnit]];
function branchRates(s, product, location) {
  return branches(s)
    .filter((shop) => !location || shop.id === location)
    .map((shop) => {
      const rate = (s.branchPrices || []).find(
        (row) => row.storeId === shop.id && row.productId === product.id,
      );
      return { shop, effective: productWithRate(product, rate) };
    });
}
function saleSummary(s, product, location) {
  if (!categoryEligible(product)) return { price: "—", source: "Bahan internal" };
  const rates = branchRates(s, product, location);
  if (location && !rates.length)
    return { price: "—", source: "Harga jual di cabang toko" };
  const effective = rates.length ? rates.map((row) => row.effective) : [product];
  let missing = false;
  const price = priceFields(product)
    .map(([key, unit]) => {
      const values = effective
        .map((row) => row[key])
        .filter((value) => value != null && value !== "")
        .map(Number)
        .filter((value) => Number.isFinite(value) && value > 0);
      missing ||= values.length < effective.length;
      if (!values.length)
        return `<span class="sku-price-value">Belum diisi /${e(unit)}</span>`;
      const low = Math.min(...values),
        high = Math.max(...values);
      return `<span class="sku-price-value">${money(low)}${low === high ? "" : " – " + money(high)} /${e(unit)}</span>`;
    })
    .join("");
  const source =
    rates.length > 1
      ? `${num(rates.length)} cabang`
      : rates[0] && rates[0].effective !== product
        ? "Khusus cabang"
        : "Master Barang";
  return { price, source: source + (missing ? " · Harga belum lengkap" : "") };
}
function matchingCatalog(s, location, query, kind) {
  const q = query.trim().toLowerCase();
  return costCatalog(s, location).filter(
    ({ product, batches }) =>
      (!kind || productDefaults(product).itemType === kind) &&
      (!q ||
        matchesSearchWords(
          [product.name, product.sku, product.variant, product.barcode],
          q,
        ) ||
        batches.some((b) => matchesSearchWords([b.supplier, b.invoice, b.lot.id], q))),
  );
}
function priceCards(s, location, query = "", kind = "") {
  const rows = matchingCatalog(s, location, query, kind);
  const place = locations(s).find((shop) => shop.id === location);
  const scope = place?.name || `${num(locations(s).length)} lokasi`;
  const html = rows
    .map(({ product: raw, batches }) => {
      const product = productDefaults(raw);
      const sale = saleSummary(s, product, location);
      const cost = costPriceSummary(batches);
      return `<div class="inv-card-container"><article class="inv-card sku-price-card" data-price-product="${e(product.id)}" data-cost-product="${e(product.id)}" role="button" tabindex="0" aria-label="Rincian harga ${e(product.name)}">${skuCardHeader(
        {
          product,
          meta: e(itemTypes[product.itemType] || product.itemType),
          summary: `<span class="sku-price-scope"><small>${place?.locationType === "store" ? "Cabang" : "Lokasi"}</small><strong>${e(scope)}</strong></span>`,
        },
      )}${skuCardRows([
        {
          label: "Jual",
          value: `<span class="sku-price-values">${sale.price}<small>${e(sale.source)}</small></span>`,
          attributes: { "data-price-sale": "" },
        },
        {
          label: "Modal",
          value: `<span class="sku-price-values">${cost.price}<small>${cost.source}</small></span>`,
          attributes: { "data-price-cost": "" },
        },
      ])}</article></div>`;
    })
    .join("");
  return {
    html: html || '<p class="inv-empty">Produk tidak ditemukan.</p>',
    count: rows.length,
  };
}
export function branchPricingPage(state, activeStore, workspace = "backoffice") {
  if (!permitted(state, workspace)) return "";
  const shops = locations(state);
  const selected = shops.find((shop) => shop.id === activeStore)?.id || "";
  const result = priceCards(state, selected);
  return `<section class="inventory-workspace sku-workspace sku-pricing-workspace" data-branch-pricing data-filters-open="false">
    <h2 class="sr-only">Daftar harga</h2>
    <div class="inv-search-row"><label class="inv-search">${icon("search")}<input type="search" data-retail-search placeholder="Cari nama, SKU atau barcode…" aria-label="Cari harga barang"></label><button type="button" class="inv-filter-toggle filter-trigger" data-price-filter aria-controls="pricing-filter" aria-expanded="false">${filterControlContent()}</button></div>
    <div class="inv-filters"><form id="pricing-filter" class="inv-filter-panel filter-fields" role="search" aria-label="Filter harga" hidden>
      ${field("Lokasi", `<select data-retail-store><option value="">Semua cabang</option>${options(shops, selected)}</select>`)}
      ${field(
        "Jenis barang",
        `<select data-price-kind><option value="">Semua jenis</option>${Object.entries(
          itemTypes,
        )
          .map(([value, label]) => `<option value="${e(value)}">${e(label)}</option>`)
          .join("")}</select>`,
      )}
      <div class="inv-filter-actions filter-actions"><button type="button" data-retail-refresh>${icon("reset")}Perbarui harga</button><button type="button" data-price-reset>Reset filter</button><button type="submit" class="primary">Terapkan</button></div>
    </form></div>
    <div class="inv-context"><span data-price-location>${e(shops.find((shop) => shop.id === selected)?.name || "Semua cabang")}</span><span data-price-count aria-live="polite">${num(result.count)} barang</span></div>
    <div class="inv-results" data-retail-rows>${result.html}</div>
    <p class="inv-footnote">Harga jual mengikuti cabang yang dipilih. Modal berasal dari batch; rentang menunjukkan perbedaan antarbatch. Ketuk kartu untuk melihat rincian.</p>
  </section>`;
}
function editRetailPrice(ctx, productId, shopId, draw) {
  const state = ctx.getState();
  if (!permitted(state, ctx.workspace) || !(state.branchPricingVersion >= 123)) return;
  const shop = branches(state).find((st) => st.id === shopId);
  const p = state.products.find((item) => item.id === productId);
  if (!shop || !p || !categoryEligible(p)) return;
  const row = (state.branchPrices || []).find(
    (r) => r.storeId === shop.id && r.productId === p.id,
  );
  const current = productWithRate(p, row),
    fields = priceFields(p);
  const dialog = ctx.modal(
    "Harga jual · " + e(p.name),
    `<p><b>${e(shop.name)}</b></p>${field("Sumber harga", '<select name="source"><option value="branch">Harga khusus cabang</option><option value="master">Ikuti Master Barang</option></select>')}<div data-retail-inputs class="form-grid">${fields.map(([key, u]) => field("Harga jual per " + u + " (Rp)", `<input name="${key}" type="number" min="0.01" max="1000000000000" step="0.01" value="${e(current[key] ?? "")}" required>`)).join("")}</div><p class="muted">Harga master · ${fields.map(([k, u]) => displayPrice(p[k], u)).join(" · ")}</p>`,
  );
  const form = dialog.querySelector("form"),
    source = form.elements.namedItem("source"),
    inputs = dialog.querySelector("[data-retail-inputs]");
  source.onchange = () => {
    const follow = source.value === "master";
    inputs.hidden = follow;
    inputs.querySelectorAll("input").forEach((i) => (i.disabled = follow));
  };
  const request = id();
  let saving = false;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || !form.reportValidity()) return;
    const live = ctx.getState();
    if (
      !permitted(live, ctx.workspace) ||
      !branches(live).some((branch) => branch.id === shop.id)
    ) {
      dialog.querySelector("#form-error").textContent =
        "Akses pengaturan harga tidak tersedia.";
      return;
    }
    const inherit = source.value === "master";
    const payload = {
      id: request,
      storeId: shop.id,
      productId: p.id,
      stockUnit: p.stockUnit,
      expectedRevision: row?.revision || 0,
      inherit,
    };
    if (!inherit)
      for (const [key] of fields)
        payload[key] = Number(form.elements.namedItem(key).value);
    saving = true;
    try {
      await ctx.mutate("branch_price_save", payload, { throwOnError: true });
      dialog.dataset.dirty = "false";
      dialog.close();
      draw();
      ctx.toast("Harga jual tersimpan untuk " + shop.name + ".");
    } catch (error) {
      dialog.querySelector("#form-error").textContent = error.message;
    } finally {
      saving = false;
    }
  };
}
function openPriceDetail(productId, location, ctx, draw) {
  const s = ctx.getState();
  if (!permitted(s, ctx.workspace)) return;
  const selected = locations(s).find((shop) => shop.id === location);
  if (location && !selected) return;
  const row = costCatalog(s, location).find(({ product }) => product.id === productId);
  if (!row) return;
  const product = productDefaults(row.product),
    cost = costPriceSummary(row.batches);
  const rates = categoryEligible(product) ? branchRates(s, row.product, location) : [];
  const sale = !categoryEligible(product)
    ? '<p class="muted">Bahan internal tidak dijual di POS.</p>'
    : !rates.length
      ? '<p class="muted">Pilih cabang toko untuk mengatur harga jual.</p>'
      : table(
          ["Cabang", "Harga jual", "Pengaturan"],
          rates.map(
            ({ shop, effective }) =>
              `<tr><td><b>${e(shop.name)}</b><small>${effective === row.product ? "Master Barang" : "Khusus cabang"}</small></td><td>${priceFields(
                product,
              )
                .map(
                  ([key, unit]) =>
                    `<span class="sku-price-value">${displayPrice(effective[key], unit)}</span>`,
                )
                .join(
                  "",
                )}</td><td><button type="button" data-edit-retail="${e(product.id)}" data-price-branch="${e(shop.id)}" ${s.branchPricingVersion >= 123 ? "" : "disabled"}>Atur harga</button></td></tr>`,
          ),
        );
  const dialog = sessionDialog(
    ctx,
    "Harga · " + product.name,
    `<p>${e(product.sku || "—")} · ${e(selected?.name || "Semua cabang")}</p><section class="sku-price-detail"><h3>Harga jual</h3>${sale}</section><section class="sku-price-detail"><h3>Harga modal</h3><div class="sku-price-values">${cost.price}<small>${cost.source}</small></div><button type="button" data-cost-detail="${e(product.id)}" ${row.batches.length ? "" : "disabled"}>Lihat batch</button><p class="muted">Modal dihitung dari batch penerimaan. Koreksi mengikuti kewenangan pada nota supplier.</p></section>`,
  );
  dialog.addEventListener("click", (event) => {
    const current = ctx.getState();
    if (!permitted(current, ctx.workspace)) return;
    const edit = event.target.closest("[data-edit-retail]");
    if (edit) {
      dialog.close();
      editRetailPrice(ctx, edit.dataset.editRetail, edit.dataset.priceBranch, draw);
      return;
    }
    const costButton = event.target.closest("[data-cost-detail]");
    if (costButton && !costButton.disabled) {
      const currentRow = costCatalog(current, location).find(
        (r) => r.product.id === productId,
      );
      if (!currentRow?.batches.length) return;
      dialog.close();
      openCostBatches(currentRow.product, currentRow.batches, selected, ctx);
    }
  });
}
export function bindBranchPricing(ctx) {
  const root = document.querySelector("[data-branch-pricing]");
  if (!root || !permitted(ctx.getState(), ctx.workspace)) return;
  const select = root.querySelector("[data-retail-store]"),
    search = root.querySelector("[data-retail-search]"),
    kind = root.querySelector("[data-price-kind]"),
    list = root.querySelector("[data-retail-rows]"),
    filter = root.querySelector("[data-price-filter]"),
    form = root.querySelector("#pricing-filter"),
    refresh = root.querySelector("[data-retail-refresh]");
  bindProductFilter(search, () =>
    matchingCatalog(ctx.getState(), select.value, "", kind.value).map(
      (row) => row.product,
    ),
  );
  const toggle = (open) => {
    root.dataset.filtersOpen = String(open);
    filter.setAttribute("aria-expanded", String(open));
    form.hidden = !open;
  };
  const draw = () => {
    const current = ctx.getState();
    if (!permitted(current, ctx.workspace)) {
      root.innerHTML = "";
      return;
    }
    const result = priceCards(current, select.value, search.value, kind.value);
    list.innerHTML = result.html;
    root.querySelector("[data-price-count]").textContent = `${num(result.count)} barang`;
    root.querySelector("[data-price-location]").textContent =
      locations(current).find((shop) => shop.id === select.value)?.name || "Semua cabang";
  };
  const reload = () => {
    const current = ctx.getState(),
      shops = locations(current);
    const selected = shops.find((shop) => shop.id === select.value)?.id || "";
    select.innerHTML =
      '<option value="">Semua cabang</option>' + options(shops, selected);
    select.value = selected;
    draw();
  };
  filter.addEventListener("click", () => toggle(root.dataset.filtersOpen !== "true"));
  form.onsubmit = (event) => {
    event.preventDefault();
    draw();
    toggle(false);
  };
  refresh.addEventListener("click", async () => {
    if (refresh.disabled) return;
    refresh.disabled = true;
    try {
      await ctx.refresh();
      reload();
    } catch (error) {
      ctx.toast(error.message);
    } finally {
      refresh.disabled = false;
    }
  });
  root.querySelector("[data-price-reset]").addEventListener("click", () => {
    select.value = "";
    search.value = "";
    kind.value = "";
    draw();
  });
  select.addEventListener("change", draw);
  search.addEventListener("input", draw);
  kind.addEventListener("change", draw);
  list.addEventListener("click", (event) => {
    const card = event.target.closest("[data-price-product]");
    if (card) openPriceDetail(card.dataset.priceProduct, select.value, ctx, draw);
  });
  bindSkuCardActivation(list, "[data-price-product]");
}
