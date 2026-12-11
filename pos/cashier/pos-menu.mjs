import { matchesSearchWords } from "../produk/product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { productPhoto } from "../produk/product-photos.mjs";
import { escape as e, money, today } from "../sistem/core.mjs";
import {
  posVisible,
  posCategoryIds,
  posCategories,
  hasPosPrice,
  posProductStatus,
} from "../produk/pos-categories.mjs";

export const menuKey = (p) =>
  p.variantGroupId ? "group:" + p.variantGroupId : "product:" + p.id;
export const variantLabel = (p) =>
  p.variantOptions?.length
    ? p.variantOptions.map((o) => `${o.name}: ${o.value}`).join(" · ")
    : p.variant || p.name;
const compare = (a, b) =>
  a.name.localeCompare(b.name, "id", { numeric: true }) || a.id.localeCompare(b.id);
export function posMenuEntries(state, category = "all", query = "") {
  const groups = new Map(),
    q = query.trim().toLowerCase();
  for (const p of state.products) {
    if (!posVisible(p)) continue;
    const ids = posCategoryIds(state, p);
    if (category !== "all" && !ids.includes(category)) continue;
    const key = menuKey(p);
    if (!groups.has(key))
      groups.set(key, {
        key,
        name: p.variantGroupId ? p.variantGroupName || p.name : p.name,
        hasVariants:
          !!p.variantGroupId ||
          !!String(p.variant || "").trim() ||
          !!p.variantOptions?.length,
        products: [],
      });
    groups.get(key).products.push(p);
  }
  return [...groups.values()]
    .map((entry) => ({ ...entry, products: entry.products.sort(compare) }))
    .filter(
      (entry) =>
        !q ||
        matchesSearchWords(entry.name, q) ||
        entry.products.some((p) =>
          matchesSearchWords([p.name, p.sku, p.barcode, p.variant, variantLabel(p)], q),
        ),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, "id", { numeric: true }) ||
        a.key.localeCompare(b.key),
    );
}
export function posEntryStatus(state, store, entry, draft = []) {
  const statuses = entry.products.map((p) =>
    posProductStatus(state, store, p, draft, today()),
  );
  if (!entry.hasVariants) return statuses[0];
  const ready = statuses.filter((x) => x.ok).length;
  return {
    ok: ready > 0,
    reason: ready
      ? `${ready} dari ${entry.products.length} varian siap dijual`
      : statuses.every((x) => x.reason === statuses[0]?.reason)
        ? statuses[0]?.reason
        : "Semua varian belum siap dijual",
  };
}
export function posPriceLabel(p) {
  if (p.stockUnit === "kg_butir")
    return `${money(p.priceKg)} / kg · ${money(p.pricePiece)} / butir`;
  return hasPosPrice(p)
    ? `${money(p.salePrice)} / ${p.stockUnit || "pcs"}`
    : "Harga belum diisi";
}
function entryPrice(entry) {
  if (!entry.hasVariants) return posPriceLabel(entry.products[0]);
  const range = (values, unit) => {
    const positive = values.map(Number).filter((x) => Number.isFinite(x) && x > 0);
    if (!positive.length) return "";
    const low = Math.min(...positive),
      high = Math.max(...positive);
    return `${money(low)}${low !== high ? " – " + money(high) : ""} / ${unit}`;
  };
  if (entry.products[0].stockUnit === "kg_butir")
    return (
      [
        range(
          entry.products.map((p) => p.priceKg),
          "kg",
        ),
        range(
          entry.products.map((p) => p.pricePiece),
          "butir",
        ),
      ]
        .filter(Boolean)
        .join(" · ") || "Harga belum diisi"
    );
  return (
    range(
      entry.products.map((p) => p.salePrice),
      entry.products[0].stockUnit || "pcs",
    ) || "Harga belum diisi"
  );
}
const entryCategories = (s, entry) => [
  ...new Set(entry.products.flatMap((p) => posCategoryIds(s, p))),
];
const entryCategoryName = (s, entry) => {
  const ids = entryCategories(s, entry);
  return (
    posCategories(s)
      .filter((c) => ids.includes(c.id))
      .map((c) => c.name)
      .join(" · ") || "Semua"
  );
};
// Compute readiness once per card, then sort both ready and unavailable cards by name.
const saleEntries = (state, store, draft, category = "all", query = "") =>
  posMenuEntries(state, category, query)
    .map((entry) => ({ entry, status: posEntryStatus(state, store, entry, draft) }))
    .sort(
      (a, b) =>
        Number(b.status.ok) - Number(a.status.ok) ||
        a.entry.name.localeCompare(b.entry.name, "id", { numeric: true }) ||
        a.entry.key.localeCompare(b.entry.key),
    );
export function posProductCards(s, store, draft = []) {
  return (
    saleEntries(s, store, draft)
      .map(({ entry, status }) => {
        const photo = productPhoto(entry.products[0]),
          ids = entryCategories(s, entry),
          p = entry.products[0];
        return `<button type="button" class="order-product ${entry.hasVariants ? "order-product-variants" : ""}" ${!status.ok ? "disabled" : ""} aria-disabled="${!status.ok}" title="${e(entry.name + " · " + status.reason)}" data-menu-key="${e(entry.key)}" ${entry.hasVariants ? `data-order-group="${e(p.variantGroupId || p.id)}" aria-haspopup="dialog"` : `data-order-add="${e(p.id)}"`} data-categories="${e(["all", ...ids].join(" "))}"><span class="order-product-photo" aria-hidden="true">${
          photo
            ? `<img src="${e(photo)}" alt="" loading="lazy" decoding="async">`
            : `<span>${e(
                entry.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((x) => x[0])
                  .join("")
                  .toUpperCase(),
              )}</span>`
        }</span><span class="order-product-info"><strong>${e(entry.name)}</strong><span class="order-product-meta"><span class="order-product-category">${e(entryCategoryName(s, entry))}</span>${entry.hasVariants ? `<span class="order-variant-count">${entry.products.length} pilihan varian</span>` : ""}</span><span class="order-product-price">${e(entryPrice(entry))}</span></span><span class="order-product-footer"><span class="order-stock-status">${e(status.reason)}</span><span class="order-product-add">${uiIcon("bag")}${entry.hasVariants ? "Pilih" : "Tambah"}</span></span></button>`;
      })
      .join("") || '<div class="empty">Belum ada produk jual di Master Barang.</div>'
  );
}
// Move existing nodes only when their order changes. Images, handlers and local inputs survive.
export function updatePosCards(root, state, store, draft, category = "all", query = "") {
  const ordered = saleEntries(state, store, draft, category, query),
    entries = new Map(ordered.map((row) => [row.entry.key, row]));
  const grid = root.querySelector("#order-products") || root,
    cards = [...grid.querySelectorAll("[data-menu-key]")],
    byKey = new Map(cards.map((card) => [card.dataset.menuKey, card]));
  for (const card of cards) {
    const row = entries.get(card.dataset.menuKey);
    card.hidden = !row;
    if (!row) continue;
    const { entry, status } = row;
    card.disabled = !status.ok;
    card.setAttribute("aria-disabled", String(!status.ok));
    card.title = entry.name + " · " + status.reason;
    card.querySelector(".order-stock-status").textContent = status.reason;
    card.querySelector(".order-product-price").textContent = entryPrice(entry);
    card.querySelector(".order-product-category").textContent = entryCategoryName(
      state,
      entry,
    );
    const count = card.querySelector(".order-variant-count");
    if (count)
      count.textContent = entry.hasVariants
        ? `${entry.products.length} pilihan varian`
        : "";
  }
  const desired = [
    ...ordered.map(({ entry }) => byKey.get(entry.key)).filter(Boolean),
    ...cards.filter((card) => card.hidden),
  ];
  desired.forEach((card, index) => {
    if (grid.children[index] !== card)
      grid.insertBefore(card, grid.children[index] || null);
  });
  return entries.size;
}
const choiceSnapshot = (p) =>
  JSON.stringify([
    p.id,
    p.name,
    p.sku,
    p.stockUnit,
    p.itemType,
    p.salePrice,
    p.priceKg,
    p.pricePiece,
    p.variantGroupId,
    p.variantGroupName,
    p.variant,
    p.variantOptions,
  ]);
export function posSingleProductDialog({
  key,
  category = "all",
  getState,
  getDraft,
  store,
  modal,
  onConfirm,
}) {
  const current = () => {
    const state = getState();
    const entry = posMenuEntries(state, category).find((item) => item.key === key);
    const product = entry && !entry.hasVariants ? entry.products[0] : null;
    const status = product
      ? posProductStatus(state, store, product, getDraft(), today())
      : { ok: false, reason: "Produk sudah tidak tersedia dalam kategori ini." };
    return { product, status };
  };
  const initial = current();
  if (!initial.status.ok) return null;
  const d = modal(
    "Tambah produk",
    `<div class="pos-sale-product"><img alt="" data-product-photo hidden><div><h3 data-product-name></h3><strong data-product-price></strong><p data-product-status role="status"></p></div></div>`,
    "Tambah 1 ke pesanan",
    { centered: true },
  );
  d.classList.add("pos-sale-product-modal");
  const submit = d.querySelector('[type="submit"]');
  let shown = "";
  function refresh(latest) {
    if (!d.hasAttribute("open")) return;
    const { product, status } = latest || current();
    if (product) {
      const img = d.querySelector("[data-product-photo]");
      const photo = productPhoto(product);
      if (photo && img.getAttribute("src") !== photo) img.setAttribute("src", photo);
      img.hidden = !photo;
      d.querySelector("[data-product-name]").textContent = product.name;
      d.querySelector("[data-product-price]").textContent = posPriceLabel(product);
      shown = choiceSnapshot(product);
    }
    d.querySelector("[data-product-status]").textContent = status.reason;
    submit.disabled = !status.ok;
  }
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    if (!d.hasAttribute("open")) return;
    const latest = current();
    const previous = shown;
    refresh(latest);
    if (!latest.status.ok) return;
    if (previous !== shown) {
      d.querySelector("#form-error").textContent =
        "Data produk berubah. Periksa kembali sebelum menambahkannya.";
      return;
    }
    if (onConfirm(latest.product)) d.close();
  };
  refresh(initial);
  return { dialog: d, refresh };
}
export function posVariantDialog({
  key,
  category = "all",
  getState,
  getDraft,
  store,
  modal,
  onConfirm,
}) {
  const state = getState(),
    initial = posMenuEntries(state, category).find((entry) => entry.key === key);
  if (!initial?.hasVariants || !posEntryStatus(state, store, initial, getDraft()).ok)
    return null;
  const d = modal(
    "Pilih varian",
    `<div class="pos-variant-heading"><h3>${e(initial.name)}</h3><p class="muted">Pilih varian yang akan dijual, lalu konfirmasi.</p></div><label class="field">Cari varian<input type="text" data-variant-search placeholder="Ketik nama atau SKU" autocomplete="off"></label><div class="pos-variant-options" data-sale-variants role="radiogroup" aria-label="Pilihan varian"></div><div class="pos-variant-confirmation" data-variant-confirmation aria-live="polite">Belum ada varian dipilih.</div>`,
    "Tambah ke pesanan",
    { centered: true },
  );
  d.classList.add("pos-sale-variant-modal");
  const submit = d.querySelector('[type="submit"]');
  let selected = "",
    snapshot = "",
    confirming = false,
    completed = false;
  // Selecting an option is temporary; cancel can dismiss it without a save warning.
  for (const event of ["input", "change"])
    d.addEventListener(event, () => (d.dataset.dirty = "false"));
  const error = (message) => (d.querySelector("#form-error").textContent = message);
  const current = () => {
    const state = getState();
    return {
      state,
      entry: posMenuEntries(state, category).find((entry) => entry.key === key),
    };
  };
  const search = d.querySelector("[data-variant-search]");
  bindProductFilter(search, () => current().entry?.products || []);
  search?.addEventListener("input", refresh);
  function updateConfirmation(entry) {
    const product = entry?.products.find((p) => p.id === selected);
    submit.disabled = !product;
    submit.textContent =
      product?.stockUnit === "kg_butir"
        ? "Konfirmasi · Penjualan buah"
        : "Konfirmasi · Tambah ke pesanan";
    d.querySelector("[data-variant-confirmation]").textContent = product
      ? `${product.name} · ${posPriceLabel(product)}`
      : "Belum ada varian dipilih.";
  }
  function refresh() {
    if (completed || d.closed || d.open === false) return;
    const { state, entry } = current();
    const product = entry?.products.find((p) => p.id === selected);
    if (selected) {
      let reason = "";
      if (!product) reason = "Varian sudah tidak tersedia dalam kategori ini.";
      else if (choiceSnapshot(product) !== snapshot)
        reason = "Data atau harga varian berubah. Pilih kembali untuk konfirmasi.";
      else {
        const status = posProductStatus(state, store, product, getDraft(), today());
        if (!status.ok) reason = status.reason;
      }
      if (reason) {
        selected = "";
        snapshot = "";
        error(reason);
      }
    }
    d.querySelector("[data-sale-variants]").innerHTML =
      entry?.products
        .filter(
          (p) =>
            !search?.value ||
            matchesSearchWords([p.name, p.sku, variantLabel(p)], search.value),
        )
        .map((p) => {
          const status = posProductStatus(state, store, p, getDraft(), today());
          return `<label class="pos-sale-variant ${status.ok ? "" : "is-unavailable"}"><input type="radio" name="saleVariant" value="${e(p.id)}" data-sale-variant="${e(p.id)}" ${selected === p.id ? "checked" : ""} ${status.ok ? "" : "disabled"}><span class="pos-sale-variant-copy">${productPhoto(p) ? `<img class="pos-sale-variant-photo" src="${e(productPhoto(p))}" alt="" loading="lazy" decoding="async">` : ""}<b>${e(variantLabel(p))}</b><small>${e(p.name)}</small><small>${e(p.sku)}</small><span class="pos-sale-variant-status">${e(status.reason)}</span></span><strong class="pos-sale-variant-price">${e(posPriceLabel(p))}</strong></label>`;
        })
        .join("") ||
      (search?.value
        ? '<p class="empty">Varian tidak ditemukan.</p>'
        : '<p class="empty">Produk sudah tidak tersedia dalam kategori ini.</p>');
    updateConfirmation(entry);
  }
  d.querySelector("[data-sale-variants]").addEventListener("change", (ev) => {
    const input = ev.target.closest("[data-sale-variant]");
    if (!input || input.disabled) return;
    const { state, entry } = current(),
      product = entry?.products.find((p) => p.id === input.dataset.saleVariant);
    if (!product) {
      refresh();
      return;
    }
    const status = posProductStatus(state, store, product, getDraft(), today());
    if (!status.ok) {
      error(status.reason);
      refresh();
      return;
    }
    selected = product.id;
    snapshot = choiceSnapshot(product);
    error("");
    refresh();
  });
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (confirming || completed) return;
    if (!selected) {
      error("Pilih varian terlebih dahulu.");
      return;
    }
    refresh();
    if (!selected) return;
    const { entry } = current(),
      product = entry?.products.find((p) => p.id === selected);
    if (!product) return;
    confirming = true;
    submit.disabled = true;
    try {
      if (await onConfirm(product)) {
        completed = true;
        d.close();
      }
    } catch (err) {
      error(err.message);
    } finally {
      confirming = false;
      if (!completed) refresh();
    }
  };
  refresh();
  return { dialog: d, refresh };
}
