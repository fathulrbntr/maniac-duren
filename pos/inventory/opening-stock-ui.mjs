import { listFilter } from "../ui/workflow-ui.mjs";
import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { matchesSearchWords } from "../produk/product-search.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { confirmAction, requestReason } from "../../shared/confirmation.mjs";
import {
  bindBarcodeInput,
  normalizeBarcode,
  readyBarcodeInput,
} from "../perangkat/barcode-scanner.mjs";
import { escape as e, id, money, num, today } from "../sistem/core.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
import { bindSupplierSelect } from "../barang-masuk/supplier-ui.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { skuCardHeader, skuCardRows } from "../produk/sku-card-ui.mjs";
import { parseTrackingBarcode } from "../perangkat/scale-label.mjs";
import {
  field,
  options,
  sessionDialog,
  workflowList,
} from "../sistem/supply-session-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import {
  addOpeningStockBarcode,
  canOpeningStock,
  openingStockAcknowledged,
  openingStockDraft,
  openingStockProducts,
  openingStockReference,
} from "./opening-stock.mjs";

const locationName = (s, value) =>
  s.stores?.find((store) => store.id === value)?.name || "—";
const productFor = (s, value) => s.products?.find((product) => product.id === value);
const quantity = (row, remaining = false) => {
  const qty = remaining ? row.remainingQty : row.qty,
    pieces = remaining ? row.remainingPieces : row.pieces;
  return `${num(qty)} ${e(row.unit)}${row.kind === "fruit" || pieces != null ? ` · ${num(pieces)} butir` : ""}`;
};
const createdAt = (value) =>
  value
    ? new Date(value).toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        dateStyle: "medium",
        timeStyle: "short",
      }) + " WIB"
    : "—";
const writable = (s, ctx) => canOpeningStock(s, ctx.workspace);

export function openOpeningStocks(s, storeId, ctx) {
  if (!writable(s, ctx)) return;
  const dialog = sessionDialog(
    ctx,
    "Stok awal",
    `<div class="opening-stock-heading"><p class="muted">Catat barang yang sudah ada beserta modalnya. Setiap baris produk menjadi satu batch.</p></div>
    ${listFilter(field("Cari stok awal", '<input type="search" data-opening-search placeholder="Nama barang, SKU, nomor, atau catatan">'), field("Lokasi", `<select data-opening-store><option value="">Semua lokasi</option>${options(s.stores || [], storeId)}</select>`) + field("Status", '<select data-opening-status><option value="">Semua status</option><option value="posted">Tercatat</option><option value="voided">Dibatalkan</option></select>'))}
    <div data-opening-history></div><footer class="page-action-row"><button type="button" class="primary" data-opening-new title="Input stok awal">${uiIcon("add")}Tambah</button></footer>`,
  );
  dialog.classList.add("opening-stock-dialog");
  const store = dialog.querySelector("[data-opening-store]"),
    search = dialog.querySelector("[data-opening-search]"),
    status = dialog.querySelector("[data-opening-status]"),
    list = dialog.querySelector("[data-opening-history]");
  bindProductFilter(search, () => {
    const s = ctx.getState();
    const ids = new Set(
      (s.openingStocks || [])
        .filter(
          (r) =>
            (!store.value || r.storeId === store.value) &&
            (!status.value || r.status === status.value),
        )
        .map((r) => r.productId),
    );
    return s.products.filter((p) => ids.has(p.id));
  });
  function draw() {
    const current = ctx.getState();
    if (!writable(current, ctx)) return dialog.close();
    const query = search.value.trim().toLowerCase(),
      rows = (current.openingStocks || [])
        .filter((row) => {
          const p = productFor(current, row.productId);
          return (
            (!store.value || row.storeId === store.value) &&
            (!status.value || row.status === status.value) &&
            (!query ||
              matchesSearchWords(
                [
                  openingStockReference(row),
                  p?.name,
                  p?.sku,
                  row.note,
                  locationName(current, row.storeId),
                ],
                query,
              ))
          );
        })
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    list.innerHTML = rows.length
      ? workflowList(
          rows.map((row) => {
            const p = productFor(current, row.productId),
              stage = row.status === "voided" ? "cancelled" : "done";
            return {
              title: (p?.name || row.productId) + " · " + openingStockReference(row),
              detail: `${row.date} · ${locationName(current, row.storeId)} · ${quantity(row)} · ${money(row.totalCost)}`,
              progress: stage,
              badge: progressBadge(
                stage,
                row.status === "voided" ? "Dibatalkan" : "Tercatat",
              ),
              action: progressButton(
                stage,
                "opening-detail",
                row.id,
                openingStockReference(row),
              ),
            };
          }),
        )
      : '<div class="inv-empty"><strong>Belum ada stok awal untuk pilihan ini</strong><small>Pilih Tambah untuk mencatat jumlah fisik dan harga modal barang.</small></div>';
    list.querySelectorAll("[data-opening-detail]").forEach((button) => {
      button.onclick = () => {
        dialog.close();
        openOpeningStockDetail(ctx.getState(), button.dataset.openingDetail, ctx);
      };
    });
  }
  store.onchange = status.onchange = search.oninput = draw;
  dialog.querySelector("[data-opening-new]").onclick = () => {
    const selected = store.value || storeId;
    dialog.close();
    openNewOpeningStock(ctx.getState(), selected, ctx);
  };
  draw();
  return dialog;
}

export function openOpeningStockDetail(s, openingId, ctx) {
  if (!writable(s, ctx)) return;
  const row = s.openingStocks?.find((record) => record.id === openingId);
  if (!row) return;
  const product = productFor(s, row.productId) || {
      id: row.productId,
      name: row.productId,
    },
    stage = row.status === "voided" ? "cancelled" : "done",
    supplier = s.suppliers?.find((entry) => entry.id === row.supplierId)?.name;
  const dialog = sessionDialog(
    ctx,
    "Stok awal · " + openingStockReference(row),
    `<div class="opening-stock-heading">${progressBadge(stage, row.status === "voided" ? "Dibatalkan" : "Tercatat")}<span>${e(row.date)} · ${e(locationName(s, row.storeId))}</span></div>
    <div class="inventory-workspace opening-stock-record"><article class="inv-card">${skuCardHeader(
      {
        product,
        meta: e(supplier || "Stok awal tanpa supplier"),
        summary: `<span class="opening-stock-number"><small>Jumlah awal</small><strong>${quantity(row)}</strong></span>`,
      },
    )}${skuCardRows([
      { label: "Harga modal", value: `${money(row.unitCost)} /${e(row.costUnit)}` },
      { label: "Total nilai awal", value: money(row.totalCost) },
      ...(row.kind === "fruit"
        ? [{ label: "Modal per kg", value: `${money(row.stockUnitCost)} /kg` }]
        : []),
      { label: "Sisa stok batch", value: quantity(row, true) },
    ])}</article></div>
    <p class="muted">Dicatat oleh ${e(row.createdByName || "Back Office")} · ${e(createdAt(row.createdAt))}</p>
    ${row.note ? `<p>${e(row.note)}</p>` : ""}
    ${row.barcodes?.length ? `<details class="opening-stock-labels"><summary>Barcode buah (${row.barcodes.length})</summary><div>${row.barcodes.map((code) => `<p><code>${e(code)}</code><span>${num(parseTrackingBarcode(code)?.kg || 0)} kg</span></p>`).join("")}</div></details>` : ""}
    ${row.status === "voided" ? `<p class="notice" data-feedback="error">Dibatalkan pada ${e(createdAt(row.voidedAt))}. ${e(row.voidReason)}</p>` : '<p class="muted">Stok dan modal sudah tercatat. Nilai ini tetap mengikuti batch saat barang dijual atau dipindahkan.</p>'}
    ${
      row.supplierEdits?.length
        ? `<details><summary>Riwayat perubahan supplier (${row.supplierEdits.length})</summary>${row.supplierEdits
            .slice()
            .reverse()
            .map((edit) => {
              const label = (key) =>
                s.suppliers?.find((entry) => entry.id === key)?.name || "Tanpa supplier";
              return `<p>${e(createdAt(edit.at))} · ${e(label(edit.previousSupplierId))} → ${e(label(edit.supplierId))}</p>`;
            })
            .join("")}</details>`
        : ""
    }
    <div class="opening-stock-actions">${row.status === "posted" && Array.isArray(row.supplierEdits) ? '<button type="button" data-opening-supplier title="Edit supplier">Edit</button>' : ""}<button type="button" data-opening-history-open title="Riwayat stok awal">Riwayat</button>${row.status === "posted" && row.canVoid ? '<button type="button" class="danger" data-opening-void title="Batalkan stok awal">Batalkan</button>' : ""}</div>
    ${row.status === "posted" && !row.canVoid ? '<p class="muted">Batch ini sudah digunakan atau berubah. Pencatatan awal tetap disimpan untuk riwayat.</p>' : ""}`,
  );
  dialog.classList.add("opening-stock-dialog");
  dialog.querySelector("[data-opening-history-open]").onclick = () => {
    dialog.close();
    openOpeningStocks(ctx.getState(), row.storeId, ctx);
  };
  dialog
    .querySelector("[data-opening-supplier]")
    ?.addEventListener("click", () => editOpeningSupplier(row, ctx, dialog));
  const button = dialog.querySelector("[data-opening-void]");
  if (button) {
    let working = false,
      payload = null;
    button.onclick = async () => {
      if (working) return;
      working = true;
      button.disabled = true;
      try {
        if (!writable(ctx.getState(), ctx))
          throw Error("Akses pencatatan stok awal diperlukan.");
        if (!payload) {
          const reason = await requestReason(
            `Batalkan ${openingStockReference(row)}? ${quantity(row)} dengan nilai ${money(row.totalCost)} akan dikeluarkan dari stok.${row.kind === "fruit" ? " Barcode batch ini tetap tersimpan sebagai dibatalkan; gunakan label baru bila stok dicatat kembali." : ""} Isi alasan pembatalan.`,
          );
          if (reason === null) return;
          if (reason.length < 3 || reason.length > 300)
            throw Error("Alasan pembatalan harus 3–300 karakter.");
          payload = { id: id(), openingId, expectedRevision: row.revision, reason };
        }
        await ctx.mutate("opening_stock_void", payload, { throwOnError: true });
        if (!openingStockAcknowledged(ctx.getState(), "opening_stock_void", payload))
          throw Error(
            "Pembatalan belum terkonfirmasi. Periksa status sebelum mencoba lagi.",
          );
        dialog.dataset.dirty = "false";
        dialog.close();
        ctx.render();
        ctx.toast?.("Stok awal dibatalkan.", "success");
        openOpeningStockDetail(ctx.getState(), openingId, ctx);
      } catch (error) {
        dialog.querySelector("#form-error").textContent = error.message;
        if (error.definitive) payload = null;
      } finally {
        working = false;
        button.disabled = false;
      }
    };
  }
  return dialog;
}

function editOpeningSupplier(row, ctx, detail) {
  const s = ctx.getState();
  if (!writable(s, ctx)) return;
  const editor = ctx.modal(
    "Edit supplier stok awal",
    `<p>${e(openingStockReference(row))} · ${e(productFor(s, row.productId)?.name)} · ${e(locationName(s, row.storeId))}</p>
     ${field("Supplier batch", `<select name="supplierId"><option value="">Tanpa supplier</option>${options(s.suppliers || [], row.supplierId)}</select>`)}
     <p class="muted">Perubahan berlaku pada batch ini dan stok turunannya. Dokumen transaksi sebelumnya menyimpan supplier saat transaksi.</p>`,
  );
  const select = editor.querySelector('[name="supplierId"]'),
    submit = editor.querySelector('[type="submit"]');
  let payload,
    working = false;
  editor.querySelector("form").onsubmit = async (event) => {
    event.preventDefault();
    if (working) return;
    const supplierId = select.value || null;
    if (!payload && supplierId === row.supplierId) {
      editor.querySelector("#form-error").textContent = "Pilih supplier yang berbeda.";
      return;
    }
    payload ??= {
      id: id(),
      openingId: row.id,
      supplierId,
      expectedSupplierRevision: row.supplierEdits.length,
    };
    working = true;
    select.disabled = submit.disabled = true;
    try {
      await ctx.mutate("opening_stock_supplier", payload, { throwOnError: true });
      if (!openingStockAcknowledged(ctx.getState(), "opening_stock_supplier", payload))
        throw Error("Koreksi supplier belum terkonfirmasi. Coba lagi.");
      editor.dataset.dirty = "false";
      editor.close();
      detail.close();
      ctx.render();
      ctx.toast?.("Supplier batch diperbarui.", "success");
      openOpeningStockDetail(ctx.getState(), row.id, ctx);
    } catch (err) {
      editor.querySelector("#form-error").textContent = err.message;
      if (err.definitive) {
        payload = null;
        select.disabled = false;
      }
    } finally {
      working = false;
      submit.disabled = false;
    }
  };
}

export function openNewOpeningStock(s, storeId, ctx) {
  if (!writable(s, ctx)) return;
  const products = openingStockProducts(s)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
  if (!products.length || !s.stores?.length) {
    ctx.toast?.("Lengkapi lokasi dan SKU barang sebelum mencatat stok awal.", "neutral");
    return;
  }
  const request = id(),
    multi = s.openingStockBatchVersion >= 147,
    dialog = ctx.modal(
      "Input stok awal",
      `<p class="muted">Setiap baris produk menjadi satu batch dengan harga modal sendiri.</p>
      <fieldset data-opening-fields><div class="form-grid">${field("Lokasi stok", `<select name="storeId" required><option value="">Pilih lokasi</option>${options(s.stores, storeId)}</select>`)}${field("Tanggal stok awal", `<input type="date" name="date" value="${today()}" max="${today()}" required>`)}</div>
      <div class="opening-stock-products" data-opening-products></div>
      ${multi ? `<button type="button" data-opening-add>${uiIcon("add")}Tambah</button>` : ""}</fieldset>
      <div class="opening-stock-total" aria-live="polite"><span>Total nilai stok awal</span><strong data-opening-total>—</strong></div>
      <p class="muted">Pembayaran atau utang supplier dicatat melalui alur masing-masing.</p>`,
      "Simpan",
    );
  dialog.classList.add("opening-stock-dialog");
  const form = dialog.querySelector("form"),
    c = (name) => form.elements.namedItem(name),
    fields = dialog.querySelector("[data-opening-fields]"),
    list = dialog.querySelector("[data-opening-products]"),
    total = dialog.querySelector("[data-opening-total]"),
    submit = dialog.querySelector('.modal-actions [type="submit"]'),
    rows = [];
  let working = false,
    pending = null,
    action;
  const shared = () => ({ storeId: c("storeId").value, date: c("date").value });
  const locked = () => Boolean(working || pending);
  function updateTotal() {
    total.textContent =
      rows.length && rows.every((r) => r.cost !== null)
        ? money(sumProducts(rows.map((r) => [r.cost])))
        : "—";
  }
  function layout() {
    rows.forEach((r, index) => {
      r.node.querySelector("[data-opening-position]").textContent = `Produk ${index + 1}`;
      r.node.querySelector("[data-opening-delete]").hidden = rows.length === 1;
    });
    updateTotal();
  }
  function addProduct() {
    if (locked()) return;
    const row = document.createElement("details");
    row.className = "opening-stock-product";
    row.open = true;
    list.append(row);
    const previous = rows.at(-1);
    if (previous?.cost != null) previous.node.open = false;
    const editor = openingProductEditor({
      row,
      dialog,
      ctx,
      products,
      shared,
      locked,
      updateTotal,
      usedElsewhere: (code) => rows.some((r) => r.node !== row && r.hasBarcode(code)),
    });
    rows.push(editor);
    row.querySelector("[data-opening-delete]").onclick = async () => {
      if (locked() || rows.length < 2) return;
      if (
        editor.hasInput() &&
        !(await confirmAction("Hapus baris produk ini dari formulir stok awal?"))
      )
        return;
      rows.splice(rows.indexOf(editor), 1);
      row.remove();
      if (rows.length === 1) rows[0].node.open = true;
      dialog.dataset.dirty = "true";
      layout();
    };
    if (previous) {
      dialog.dataset.dirty = "true";
      queueMicrotask(() => row.querySelector("[data-sku-input]")?.focus());
    }
    layout();
  }
  c("storeId").onchange = c("date").onchange = () => rows.forEach((r) => r.preview());
  const add = dialog.querySelector("[data-opening-add]");
  if (add) add.onclick = addProduct;
  addProduct();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (working || (!pending && !form.reportValidity())) return;
    working = true;
    submit.disabled = true;
    const error = dialog.querySelector("#form-error");
    error.textContent = "";
    try {
      if (!writable(ctx.getState(), ctx))
        throw Error("Akses pencatatan stok awal diperlukan.");
      if (!pending) {
        const drafts = rows.map((r, index) => {
          try {
            return openingStockDraft(ctx.getState(), r.values());
          } catch (err) {
            r.node.open = true;
            throw Error(
              rows.length === 1 ? err.message : `Produk ${index + 1} · ${err.message}`,
            );
          }
        });
        const [draft] = drafts;
        const many = drafts.length > 1;
        if (
          !(await confirmAction(
            many
              ? `Simpan ${drafts.length} batch produk di ${locationName(s, draft.payload.storeId)} dengan total nilai stok awal ${money(sumProducts(drafts.map((d) => [d.totalCost])))}?`
              : `Tambahkan ${quantity(draft)} ${draft.product.name} ke ${locationName(s, draft.payload.storeId)}? Harga modal ${money(draft.payload.unitCost)} /${draft.payload.costUnit}; total nilai stok awal ${money(draft.totalCost)}. Pastikan jumlah ini belum tercatat sebelumnya.`,
          ))
        )
          return;
        action = many ? "opening_stock_create_many" : "opening_stock_create";
        pending = many
          ? {
              id: request,
              ...shared(),
              lines: drafts.map(({ payload }) => {
                const { storeId: _store, date: _date, ...line } = payload;
                return line;
              }),
            }
          : { id: request, ...draft.payload };
      }
      fields.disabled = true;
      await ctx.mutate(action, pending, { throwOnError: true });
      if (!openingStockAcknowledged(ctx.getState(), action, pending))
        throw Error(
          "Penyimpanan belum terkonfirmasi. Periksa status sebelum mencoba lagi.",
        );
      dialog.dataset.dirty = "false";
      dialog.close();
      ctx.render();
      if (action === "opening_stock_create_many") {
        ctx.toast?.(`${pending.lines.length} batch stok awal disimpan.`, "success");
        openOpeningStocks(ctx.getState(), pending.storeId, ctx);
      } else {
        ctx.toast?.("Stok awal dan harga modal disimpan.", "success");
        openOpeningStockDetail(ctx.getState(), pending.id, ctx);
      }
    } catch (err) {
      if (err.definitive) {
        pending = null;
        fields.disabled = false;
      }
      error.textContent = err.message;
      if (pending)
        error.textContent +=
          " Data pengiriman tetap tersimpan. Coba lagi dengan data yang sama atau periksa status koneksi.";
    } finally {
      working = false;
      submit.disabled = false;
      submit.textContent = pending ? "Ulangi" : "Simpan";
    }
  };
  return dialog;
}

function openingProductEditor({
  row,
  dialog,
  ctx,
  products,
  shared,
  locked,
  updateTotal,
  usedElsewhere,
}) {
  row.innerHTML = `<summary><span><small data-opening-position></small><strong data-opening-name>Pilih barang</strong></span><b data-opening-line-total></b></summary>
    <div class="opening-stock-product-body"><div class="form-grid">${field("Barang / SKU", '<select name="productId" required><option value="">Pilih barang</option></select>')}</div>
    <div data-opening-product-fields><p class="muted">Pilih barang untuk mengisi jumlah dan harga modal.</p></div>
    <div class="form-grid">${field("Supplier (opsional)", `<select name="supplierId"><option value="">Tanpa supplier</option>${options(ctx.getState().suppliers || [])}</select>`)}${field("Catatan (opsional)", '<textarea name="note" rows="2" maxlength="300" placeholder="Catatan batch"></textarea>')}</div>
    <button type="button" data-opening-delete hidden title="Hapus produk">Hapus</button></div>`;
  const c = (name) => row.querySelector(`[name="${name}"]`),
    productFields = row.querySelector("[data-opening-product-fields]");
  bindSupplierSelect(c("supplierId"), ctx);
  let scanned = [],
    chosen = "",
    cost = null;
  const values = () => ({
    ...shared(),
    productId: c("productId").value,
    supplierId: c("supplierId").value,
    qty: c("qty")?.value,
    costUnit: c("costUnit")?.value,
    unitCost: c("unitCost")?.value,
    barcodes: scanned,
    note: c("note").value,
  });
  function preview() {
    const equivalent = row.querySelector("[data-opening-equivalent]");
    try {
      const draft = openingStockDraft(ctx.getState(), values());
      cost = draft.totalCost;
      if (equivalent)
        equivalent.textContent = `Setara ${money(draft.stockUnitCost)} /kg · rata-rata ${money(draft.totalCost / draft.pieces)} /butir.`;
    } catch {
      cost = null;
      if (equivalent) equivalent.textContent = "";
    }
    row.querySelector("[data-opening-name]").textContent =
      products.find((p) => p.id === chosen)?.name || "Pilih barang";
    row.querySelector("[data-opening-line-total]").textContent =
      cost === null ? "" : money(cost);
    updateTotal();
  }
  function barcodeRows() {
    const grams = scanned.reduce(
      (total, code) => total + parseTrackingBarcode(code).grams,
      0,
    );
    row.querySelector("[data-opening-physical]").textContent =
      `${num(grams / 1000)} kg · ${scanned.length} butir`;
    row.querySelector("[data-opening-barcodes]").innerHTML = scanned.length
      ? [...scanned]
          .reverse()
          .map(
            (code) =>
              `<div class="opening-stock-barcode"><span><code>${e(code)}</code><small>${num(parseTrackingBarcode(code).kg)} kg · 1 butir</small></span><button type="button" data-opening-remove="${e(code)}" aria-label="Hapus barcode ${e(code)}">Hapus</button></div>`,
          )
          .join("")
      : '<p class="muted">Belum ada barcode. Scan setiap buah yang benar-benar tersedia.</p>';
    row.querySelectorAll("[data-opening-remove]").forEach((button) => {
      button.onclick = () => {
        if (locked()) return;
        scanned = scanned.filter((code) => code !== button.dataset.openingRemove);
        dialog.dataset.dirty = "true";
        barcodeRows();
        preview();
        readyBarcodeInput(row.querySelector("[data-opening-code]"));
      };
    });
    preview();
  }
  function productInputs() {
    const product = products.find((entry) => entry.id === chosen);
    if (!product) {
      productFields.innerHTML =
        '<p class="muted">Pilih barang untuk mengisi jumlah dan harga modal.</p>';
      preview();
      return;
    }
    const fruit = product.stockUnit === "kg_butir";
    productFields.innerHTML = `${fruit ? `<div class="opening-stock-scan">${field("Barcode buah", barcodeField('<input type="text" data-opening-code autocomplete="off" inputmode="numeric" placeholder="Scan label tracking 26 digit">'))}<button type="button" data-opening-scan>Tambahkan</button></div><p data-opening-scan-status role="status" aria-live="polite"></p><div class="opening-stock-count"><span>Jumlah fisik</span><strong data-opening-physical></strong></div><div data-opening-barcodes class="opening-stock-barcode-list"></div>` : field(`Jumlah stok awal (${product.stockUnit})`, `<input type="number" name="qty" min="${["pcs", "porsi"].includes(product.stockUnit) ? "1" : "0.000001"}" max="1000000000" step="${["pcs", "porsi"].includes(product.stockUnit) ? "1" : "0.000001"}" required>`)}
      <div class="form-grid">${field("Satuan harga modal", `<select name="costUnit">${options((fruit ? ["kg", "butir"] : [product.stockUnit]).map((unit) => ({ id: unit, name: "Rupiah per " + unit })))}</select>`)}${field("Harga modal (Rp.)", '<input type="number" name="unitCost" min="0" max="999999999999" step="0.01" inputmode="decimal" placeholder="Isi harga per satuan" required>')}</div>${fruit ? '<p class="muted" data-opening-equivalent></p>' : ""}`;
    c("qty")?.addEventListener("input", preview);
    c("unitCost").oninput = c("costUnit").onchange = preview;
    if (fruit) {
      const input = row.querySelector("[data-opening-code]"),
        status = row.querySelector("[data-opening-scan-status]");
      const scan = bindBarcodeInput(input, {
        onScan(raw, settings) {
          if (locked()) return;
          const code = normalizeBarcode(raw, settings);
          if (usedElsewhere(code))
            throw Error("Barcode buah sudah ditambahkan pada baris produk lain.");
          scanned = addOpeningStockBarcode(ctx.getState(), chosen, scanned, code);
          dialog.dataset.dirty = "true";
          scanFeedback(
            status,
            `Barcode ditambahkan · ${scanned.length} butir. Simpan stok awal setelah selesai.`,
            "success",
          );
          barcodeRows();
        },
        onError(message) {
          scanFeedback(status, message, "error");
        },
      });
      row.querySelector("[data-opening-scan]").onclick = scan;
      barcodeRows();
      readyBarcodeInput(input);
    } else c("qty").focus();
    preview();
  }
  c("productId").innerHTML += options(products);
  c("productId").onchange = async () => {
    if (locked()) return;
    if (
      scanned.length &&
      !(await confirmAction(
        "Ganti SKU? Daftar barcode sementara untuk barang sebelumnya akan dikosongkan.",
      ))
    ) {
      c("productId").value = chosen;
      c("productId").dispatchEvent(new Event("select-sync"));
      return;
    }
    chosen = c("productId").value;
    scanned = [];
    productInputs();
  };

  return {
    node: row,
    values,
    preview,
    get cost() {
      return cost;
    },
    hasInput: () => Boolean(chosen || c("note").value || c("supplierId").value),
    hasBarcode: (code) =>
      scanned.some((existing) => existing.slice(0, 16) === code.slice(0, 16)),
  };
}
