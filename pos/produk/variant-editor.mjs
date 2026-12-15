import { posCategories, inPosCategory } from "./pos-categories.mjs";
import { setFeedback } from "../ui/feedback.mjs";
import { barcodeField } from "../ui/barcode-field.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { prepareBarcodeInput } from "../perangkat/barcode-scanner.mjs";
import { escape as e } from "../sistem/core.mjs";
import {
  variantAxes,
  buildVariantRows,
  variantPayload,
  variantSourceSnapshot,
} from "./product-variants.mjs";
const field = (label, html) => `<label class="field">${label}${html}</label>`;
export const variantEditorMarkup =
  () => `<section class="variant-editor" aria-label="Pilihan varian">
 <div class="variant-heading"><b>1. Tentukan pilihan varian</b><small>Satu pilihan per kolom. Pisahkan nilainya dengan koma.</small></div>
 <div data-variant-axes></div><datalist id="variant-axis-names"><option value="Ukuran"><option value="Rasa"><option value="Kondisi"><option value="Warna"><option value="Kemasan"></datalist>
 <div class="variant-tools"><button type="button" data-add-axis title="Tambah pilihan">Tambah</button><button type="button" data-build-variants title="Susun daftar varian">Susun</button></div>
 <p class="muted">Contoh: Kondisi → Fresh, Nitrogen. Ukuran → 500 gr, 1 kg. Keduanya menghasilkan 4 varian.</p>
 <p data-variant-status role="status" aria-live="polite"></p><div data-variant-results></div>
</section>`;
export function bindVariantEditor(
  root,
  { getCommon, state, groupId, operationId, existing = [], source = null, error },
) {
  const axesBox = root.querySelector("[data-variant-axes]"),
    results = root.querySelector("[data-variant-results]"),
    status = root.querySelector("[data-variant-status]");
  let rows = [],
    builtSignature = "",
    axes = variantAxes(existing);
  if (!axes.length)
    axes = source
      ? [{ name: "Varian", values: [], current: source.variant || "Original" }]
      : [{ name: "Ukuran", values: [] }];
  const readAxes = () =>
    [...axesBox.querySelectorAll("[data-axis-row]")].map((row) => ({
      name: row.querySelector("[data-axis-name]").value,
      values: row.querySelector("[data-axis-values]").value,
      ...(source ? { current: row.querySelector("[data-axis-current]").value } : {}),
    }));
  const currentOptions = () =>
    readAxes().map((a) => ({
      name: a.name.trim().replace(/\s+/g, " "),
      value: a.current.trim().replace(/\s+/g, " "),
    }));
  const registered = () =>
    source ? [{ ...source, variantOptions: currentOptions() }] : existing;
  const allAxes = () =>
    readAxes().map((a) =>
      source
        ? {
            name: a.name,
            values: [
              a.current,
              ...a.values
                .split(",")
                .map((v) => v.trim())
                .filter(Boolean),
            ],
          }
        : a,
    );
  const signature = () => JSON.stringify({ axes: readAxes(), ...getCommon() });
  function drawAxes() {
    axesBox.innerHTML = axes
      .map(
        (a, i) =>
          `<div class="variant-axis ${source ? "is-adopting" : ""}" data-axis-row>${field("Nama pilihan", `<input data-axis-name list="variant-axis-names" maxlength="30" value="${e(a.name)}" placeholder="Ukuran, rasa, kondisi…" ${existing.length ? "readonly" : ""}>`)}${source ? field("Varian barang saat ini", `<input data-axis-current value="${e(a.current || "")}" maxlength="40" placeholder="Contoh: Original" required>`) : ""}${field(source ? "Varian baru (pisahkan koma)" : "Nilai pilihan", `<input data-axis-values value="${e(Array.isArray(a.values) ? a.values.join(", ") : a.values)}" placeholder="Contoh: 500 gr, 1 kg">`)}${existing.length ? "" : `<button type="button" data-remove-axis="${i}" aria-label="Hapus pilihan ${i + 1}">${uiIcon("close")}</button>`}</div>`,
      )
      .join("");
    root.querySelector("[data-add-axis]").hidden = !!existing.length || axes.length >= 3;
    axesBox.querySelectorAll("[data-remove-axis]").forEach(
      (button) =>
        (button.onclick = () => {
          axes = readAxes().filter((_, i) => i !== Number(button.dataset.removeAxis));
          if (!axes.length) axes = [{ name: "Ukuran", values: [] }];
          drawAxes();
          markDirty();
        }),
    );
    axesBox
      .querySelectorAll("input")
      .forEach((input) => input.addEventListener("input", markDirty));
  }
  function markDirty() {
    setFeedback(
      status,
      "Klik Susun untuk memperbarui daftar varian sebelum menyimpan.",
      "neutral",
    );
  }
  function capture() {
    results.querySelectorAll("[data-variant-row]").forEach((card) => {
      const row = rows.find((p) => p.id === card.dataset.variantRow);
      card
        .querySelectorAll("[data-value]")
        .forEach((input) => (row[input.dataset.value] = input.value));
    });
  }
  const priceKeys = (common) =>
    ["raw", "prep"].includes(common.itemType)
      ? []
      : common.stockUnit === "kg_butir"
        ? ["priceKg", "pricePiece"]
        : ["salePrice"];
  const priceLabel = (key) =>
    ({
      priceKg: "Harga jual / kg (Rp.)",
      pricePiece: "Harga jual / butir (Rp.)",
      salePrice: "Harga jual / satuan (Rp.)",
      buyPrice: "Harga beli referensi (Rp. / satuan; buah per kg)",
      buyPricePiece: "Harga beli referensi / butir (Rp.)",
    })[key];
  function drawRows() {
    const common = getCommon(),
      prices = priceKeys(common),
      count = rows.filter((p) => !p.existing).length;
    const allPrices =
      state.supplierStockVersion >= 122 && !state.stockDemo
        ? prices
        : [
            "buyPrice",
            ...(common.stockUnit === "kg_butir" && state.access?.finance !== false
              ? ["buyPricePiece"]
              : []),
            ...prices,
          ];
    results.innerHTML = `<div class="variant-heading"><b>2. Periksa ${rows.length} varian</b><small>${existing.length ? `${existing.length} sudah tersimpan · ` : ""}${count} varian baru. SKU dibuat otomatis dan boleh diganti.</small></div>${count && allPrices.length ? `<div class="variant-bulk"><span>Isi harga yang sama untuk varian baru</span><div class="form-grid">${allPrices.map((k) => field(priceLabel(k), `<input data-bulk="${k}" type="number" min="${k.startsWith("buyPrice") ? 0 : 0.01}" step="any" placeholder="Opsional">`)).join("")}</div><button type="button" data-apply-prices title="Terapkan ke varian baru">Terapkan</button></div>` : ""}<div class="variant-cards">${rows.map((p) => `<article class="variant-row" data-variant-row="${e(p.id)}"><div class="variant-row-title"><b>${e(p.name)}</b><span class="variant-tag">${p.existing ? "Sudah tersimpan" : "Baru"}</span></div>${p.existing ? `<small>${e(p.sku)} · Ubah harga dan foto melalui Edit pada varian ini.</small>` : `<div class="form-grid">${field("SKU", `<input data-value="sku" value="${e(p.sku)}" required maxlength="40">`)}${field("Barcode (opsional)", barcodeField(`<input data-value="barcode" value="${e(p.barcode)}" maxlength="80" placeholder="Ketik atau scan barcode">`))}${allPrices.map((k) => field(priceLabel(k), `<input data-value="${k}" type="number" min="${k.startsWith("buyPrice") ? 0 : 0.01}" max="1000000000000" step="any" value="${e(p[k] ?? "")}" ${k.startsWith("buyPrice") || common.itemType === "finished" ? 'placeholder="Opsional"' : "required"}>`)).join("")}</div>`}</article>`).join("")}</div><p class="muted">Stok tiap varian dicatat melalui Barang masuk. Foto dapat ditambahkan lewat Edit pada masing-masing varian.</p>`;
    results.querySelectorAll('[data-value="barcode"]').forEach((input) => {
      prepareBarcodeInput(input);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") event.preventDefault();
      });
    });
    results.querySelector("[data-apply-prices]")?.addEventListener("click", () => {
      for (const input of results.querySelectorAll("[data-bulk]"))
        if (input.value !== "") {
          if (!input.checkValidity()) {
            input.reportValidity();
            return;
          }
          results
            .querySelectorAll(`[data-value="${input.dataset.bulk}"]`)
            .forEach((target) => (target.value = input.value));
        }
      capture();
      setFeedback(
        status,
        "Harga diterapkan ke varian baru. Periksa sebelum menyimpan.",
        "success",
      );
    });
    setFeedback(
      status,
      `${rows.length} varian siap diperiksa. Lengkapi harga yang wajib sebelum menyimpan.`,
      "success",
    );
  }
  function build() {
    error("");
    capture();
    try {
      if (source && currentOptions().some((o) => !o.name || !o.value))
        throw Error("Isi nama pilihan dan varian barang saat ini.");
      const common = getCommon();
      const parent = source || existing[0];
      rows = buildVariantRows({
        name: common.name,
        itemType: common.itemType,
        skuCategory: parent
          ? posCategories(state).find((c) => inPosCategory(state, parent, c.id))?.name
          : common.skuCategory,
        axes: allAxes(),
        previous: rows,
        existing: registered(),
        products: state.products,
      });
      builtSignature = signature();
      drawRows();
    } catch (err) {
      error(err.message);
    }
  }
  root.querySelector("[data-add-axis]").onclick = () => {
    axes = readAxes();
    if (axes.length < 3) axes.push({ name: "", values: [], current: "" });
    drawAxes();
    markDirty();
  };
  root.querySelector("[data-build-variants]").onclick = build;
  drawAxes();
  if (existing.length) build();
  return {
    markDirty,
    payload() {
      if (!rows.length || builtSignature !== signature())
        throw Error(
          "Klik Susun untuk memperbarui daftar varian setelah mengubah nama, kategori, jenis, satuan, atau pilihan.",
        );
      capture();
      const payload = variantPayload({
        id: operationId,
        groupId,
        name: getCommon().name,
        common: getCommon(),
        rows,
        existing: registered(),
        products: state.products,
      });
      if (
        payload.variants.some((p) => p.buyPricePiece != null) &&
        !state.stockDemo &&
        state.opsVersion &&
        state.productCostVersion !== 77
      )
        throw Error(
          "Jalankan SQL product-buy-piece-077.sql, lalu muat ulang POS sebelum menyimpan harga beli per butir.",
        );
      if (source)
        payload.adopt = {
          productId: source.id,
          expected: variantSourceSnapshot(source),
          variantOptions: currentOptions(),
        };
      return payload;
    },
  };
}
export function variantGroupDialog({ groupId, state, modal, mutate, render, toast }) {
  const existing = state.products.filter((p) => p.variantGroupId === groupId),
    first = existing[0];
  if (!first) return;
  const d = modal(
    "Tambah varian",
    `<p><b>${e(first.variantGroupName)}</b></p><p class="muted">Tambahkan nilai pada pilihan di bawah. Varian yang sudah ada tetap disertakan.</p>${variantEditorMarkup()}`,
  );
  d.classList.add("product-modal", "variants-modal");
  const error = (message) => (d.querySelector("#form-error").textContent = message);
  const editor = bindVariantEditor(d, {
    state,
    groupId,
    operationId: crypto.randomUUID(),
    existing,
    error,
    getCommon: () => ({
      name: first.variantGroupName,
      itemType: first.itemType,
      category: first.category,
      stockUnit: first.stockUnit,
    }),
  });
  let saving = false;
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return;
    error("");
    try {
      const payload = editor.payload();
      saving = true;
      if (await mutate("product_variants_save", payload)) {
        d.close();
        render();
        toast("Varian baru tersimpan", "success");
      }
    } catch (err) {
      error(err.message);
    } finally {
      saving = false;
    }
  };
}

export function productVariantDialog({ productId, state, modal, mutate, render, toast }) {
  const source = state.products.find((p) => p.id === productId);
  if (!source) return;
  if (source.variantGroupId)
    return variantGroupDialog({
      groupId: source.variantGroupId,
      state,
      modal,
      mutate,
      render,
      toast,
    });
  const d = modal(
    "Tambah varian",
    `${field("Nama kelompok barang", `<input data-variant-group-name value="${e(source.name)}" maxlength="100" required>`)}<p class="variant-notice"><b>${e(source.name)}</b> menjadi varian pertama. Tentukan pilihannya di “Varian barang saat ini”, lalu isi varian baru.</p>${variantEditorMarkup()}`,
  );
  d.classList.add("product-modal", "variants-modal");
  const error = (message) => (d.querySelector("#form-error").textContent = message);
  const editor = bindVariantEditor(d, {
    state,
    groupId: crypto.randomUUID(),
    operationId: crypto.randomUUID(),
    source,
    error,
    getCommon: () => ({
      ...variantSourceSnapshot(source),
      name: d.querySelector("[data-variant-group-name]").value,
    }),
  });
  d.querySelector("[data-variant-group-name]").addEventListener(
    "input",
    editor.markDirty,
  );
  let saving = false;
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving) return;
    error("");
    try {
      const payload = editor.payload();
      saving = true;
      if (await mutate("product_variants_save", payload)) {
        d.close();
        render();
        toast("Varian ditambahkan ke barang", "success");
      }
    } catch (err) {
      error(err.message);
    } finally {
      saving = false;
    }
  };
}
