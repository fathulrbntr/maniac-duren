import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import { parseTrackingBarcode, checkReceiptLabels } from "../perangkat/scale-label.mjs";
import { formSection } from "../ui/workflow-ui.mjs";
import { escape as e, id, today, num, money } from "../sistem/core.mjs";
import { isLegacyStock } from "../produk/catalog.mjs";
import { bindBarcodeInput } from "../perangkat/barcode-scanner.mjs";
import { readDeviceSettings } from "../perangkat/device-settings.mjs";
import { receiptBarcode } from "../perangkat/receipt-barcode.mjs";
import {
  weighingTotals,
  shipmentTotals,
  validateShipment,
} from "../barang-keluar/receipt-shipment.mjs";
export { weighingTotals, shipmentTotals } from "../barang-keluar/receipt-shipment.mjs";

export function openWeighingReceipt(state, store, ctx) {
  const plan = ctx.plan,
    strict = state.warehouseVersion && !state.stockDemo;
  if (strict && !plan)
    return ctx.toast(
      "Pilih nota supplier dari admin back office terlebih dahulu.",
      "neutral",
    );
  const options = (kind, selected) =>
    state[kind]
      .map(
        (p) =>
          `<option value="${e(p.id)}" ${p.id === selected ? "selected" : ""}>${e(p.name)}</option>`,
      )
      .join("");
  const products = state.products.filter(isLegacyStock);
  if (!products.length || !state.stores.length)
    return ctx.toast("Tambahkan produk dan store terlebih dahulu.", "neutral");
  const d = ctx.modal(
    "Penerimaan barang",
    `${formSection(1, "Identitas pengiriman", "Isi supplier, nomor nota, tanggal, dan outlet penerima.")}<div class="form-grid receipt-header-fields"><label class="field">Tanggal masuk<input name="date" type="date" value="${today()}" max="${today()}" required></label><label class="field">Store<select name="storeId">${options("stores", store)}</select></label><label class="field">Supplier<select name="supplierId" required>${options("suppliers")}</select></label><label class="field">Nomor nota<input name="invoiceNo" placeholder="Contoh: NOTA-001" maxlength="100" required></label></div>${formSection(2, "Rincian nota & timbang aktual", "Tambahkan semua jenis durian dalam pengiriman. Pilih produk, pilih Timbang, lalu scan label dari timbangan barcode.")}<div class="receipt-section-head"><h3>Produk dalam pengiriman</h3><span data-product-count></span></div><div class="receipt-lines" data-receipt-lines></div><button type="button" class="receipt-add" data-add-product title="Tambah produk">Tambah</button><label class="field receipt-shipping">Ongkir bersama (Rp.)<input name="shippingCost" type="number" min="0" step="any" value="0" required></label><p class="form-help">Ongkir dibagi otomatis menurut berat aktual setiap produk.</p>${formSection(3, "Periksa modal & selesaikan", "Stok masuk setelah seluruh produk ditimbang dan penerimaan dikonfirmasi.")}<div data-weigh-summary class="weigh-summary receipt-total" aria-live="polite"></div><label class="field">Nomor surat jalan / catatan<input name="note" maxlength="300"></label><p class="form-help">Stok seluruh produk masuk sekaligus setelah penurunan barang dikonfirmasi selesai.</p>`,
    "Selesai",
  );
  d.classList.add("receipt-shipment-dialog");
  const f = d.querySelector("form"),
    requestId = id(),
    error = d.querySelector("#form-error");
  const list = d.querySelector("[data-receipt-lines]"),
    submit = f.querySelector("[type=submit]");
  const lines = [];
  let saving = false;
  const payload = () => ({
    id: requestId,
    date: f.elements.date.value,
    storeId: f.elements.storeId.value,
    supplierId: f.elements.supplierId.value,
    invoiceNo: f.elements.invoiceNo.value.trim(),
    shippingCost: f.elements.shippingCost.value,
    note: f.elements.note.value.trim(),
    unloadingComplete: true,
    lines: structuredClone(lines),
    ...(plan ? { planId: plan.id } : {}),
  });
  const syncOptions = () => {
    const used = new Set(lines.map((line) => line.productId));
    lines.forEach((line, index) => {
      const card = list.children[index],
        select = card.querySelector("[data-product]");
      select.innerHTML = products
        .map(
          (p) =>
            `<option value="${e(p.id)}" ${p.id === line.productId ? "selected" : used.has(p.id) ? "disabled" : ""}>${e(p.name)}</option>`,
        )
        .join("");
      card.querySelector("[data-line-title]").textContent = `Produk ${index + 1}`;
      card.querySelector("[data-remove-product]").hidden = lines.length === 1;
    });
    d.querySelector("[data-product-count]").textContent = `${lines.length} produk`;
    d.querySelector("[data-add-product]").disabled =
      saving || lines.length >= Math.min(products.length, 50);
  };
  const update = () => {
    try {
      const t = shipmentTotals(lines, f.elements.shippingCost.value);
      lines.forEach((line, i) => {
        const x = t.items[i];
        list.children[i].querySelector("[data-line-summary]").innerHTML =
          `<b>${line.weighings.length} kali timbang · ${num(x.kg)} kg · ${num(x.pieces)} butir</b>${x.kg ? `<dl><div><dt>Bagian ongkir</dt><dd>${money(x.shipping)}</dd></div><div><dt>Modal / kg</dt><dd>${money(x.costKg)}</dd></div><div><dt>Modal / butir</dt><dd>${money(x.costPiece)}</dd></div></dl>` : "<p>Belum ada penimbangan.</p>"}`;
      });
      d.querySelector("[data-weigh-summary]").innerHTML =
        `<b>${lines.length} produk · ${num(t.kg)} kg · ${num(t.pieces)} butir</b><dl><div><dt>Total harga nota</dt><dd>${money(t.purchase)}</dd></div><div><dt>Ongkir bersama</dt><dd>${money(t.shipping)}</dd></div><div class="receipt-grand-total"><dt>Total modal</dt><dd>${money(t.total)}</dd></div></dl>`;
      submit.disabled = saving || lines.some((line) => !line.weighings.length);
      d.querySelector("[data-product-count]").textContent =
        `${lines.filter((line) => line.weighings.length).length} / ${lines.length} produk ditimbang`;
      error.textContent = "";
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = true;
    }
  };
  const addLine = (planned = null) => {
    if (saving || lines.length >= 50) return;
    const product = planned
      ? products.find((p) => p.id === planned.productId)
      : products.find((p) => !lines.some((line) => line.productId === p.id));
    if (!product) return;
    const line = {
      id: id(),
      productId: product.id,
      purchaseCost: planned ? planned.purchaseCost : "",
      weighings: [],
    };
    lines.push(line);
    const card = document.createElement("section");
    card.className = "receipt-product";
    card.innerHTML = `<div class="receipt-product-head"><h4 data-line-title></h4><button type="button" data-remove-product class="receipt-remove">Hapus</button></div><div class="form-grid"><label class="field">Produk<select data-product required></select></label><label class="field">Total harga produk di nota (Rp.)<input name="purchaseCost" data-purchase type="number" min="0" step="any" required placeholder="0"></label></div><div class="receipt-product-actions"><button type="button" data-weigh-open title="Catat timbang aktual">Timbang</button></div><div data-line-summary class="receipt-line-summary"></div>`;
    list.append(card);
    card.querySelector("[data-product]").onchange = async (ev) => {
      const next = ev.target.value;
      if (lines.some((other) => other !== line && other.productId === next)) {
        syncOptions();
        return;
      }
      if (
        line.weighings.length &&
        !(await confirmAction(
          "Ganti produk? Catatan timbang dan harga produk ini akan dikosongkan.",
        ))
      ) {
        syncOptions();
        return;
      }
      line.productId = next;
      line.weighings = [];
      line.purchaseCost = "";
      card.querySelector("[data-purchase]").value = "";
      syncOptions();
      update();
    };
    card.querySelector("[data-purchase]").oninput = (ev) => {
      line.purchaseCost = ev.target.value;
      update();
    };
    card.querySelector("[data-remove-product]").onclick = async () => {
      if (saving || lines.length === 1) return;
      if (
        (line.weighings.length || line.purchaseCost !== "") &&
        !(await confirmAction(
          "Hapus produk beserta harga dan catatan timbangnya dari nota ini?",
        ))
      )
        return;
      lines.splice(lines.indexOf(line), 1);
      card.remove();
      d.dataset.dirty = "true";
      syncOptions();
      update();
    };
    card.querySelector("[data-weigh-open]").onclick = () =>
      openLineWeighing(line, state, lines, d, update);
    syncOptions();
    update();
    if (planned) {
      card.querySelector("[data-product]").disabled = true;
      card.querySelector("[data-purchase]").value = planned.purchaseCost;
      card.querySelector("[data-purchase]").readOnly = true;
      card.querySelector("[data-remove-product]").hidden = true;
    }
    return card;
  };
  d.querySelector("[data-add-product]").onclick = () => {
    const card = addLine();
    if (card) {
      d.dataset.dirty = "true";
      card.querySelector("[data-product]").focus();
    }
  };
  f.elements.shippingCost.oninput = update;
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || !f.reportValidity()) return;
    try {
      if (state.receiptShipmentVersion !== 82)
        throw Error("Jalankan database/receipt-shipment-082.sql lalu muat ulang POS.");
      const p = payload(),
        t = validateShipment(p, ctx.getState?.() || state);
      if (
        !(await confirmAction(
          `Penurunan barang sudah selesai?\nNota ${p.invoiceNo}\n${lines.length} produk · ${num(t.kg)} kg · ${num(t.pieces)} butir\nTotal modal ${money(t.total)}\nSeluruh produk akan dimasukkan ke stok sekaligus.`,
        ))
      )
        return;
      saving = true;
      update();
      if (await ctx.mutate("receipt_batch", p)) {
        d.close();
        ctx.render();
        ctx.toast(
          `Nota ${p.invoiceNo} tersimpan · ${lines.length} produk · ${num(t.kg)} kg · ${num(t.pieces)} butir`,
          "success",
        );
      }
    } catch (err) {
      error.textContent = err.message;
    } finally {
      saving = false;
      submit.disabled = lines.some((line) => !line.weighings.length);
    }
  };
  if (plan) {
    for (const [key, value] of Object.entries({
      date: plan.date,
      storeId: plan.storeId,
      supplierId: plan.supplierId,
      invoiceNo: plan.invoiceNo,
      shippingCost: plan.shippingCost,
    })) {
      f.elements[key].value = value;
      if (["storeId", "supplierId"].includes(key)) f.elements[key].disabled = true;
      else f.elements[key].readOnly = true;
    }
    plan.lines.forEach(addLine);
    d.querySelector("[data-add-product]").hidden = true;
    d.querySelectorAll("[data-remove-product]").forEach((b) => (b.hidden = true));
    update();
  } else addLine();
  return d;
}

function openLineWeighing(line, state, lines, d, update) {
  const products = state.products;
  let rows = line.weighings,
    editing = null;
  const strict = state.warehouseVersion && !state.stockDemo;
  const scannerEnabled = strict || readDeviceSettings().scanner.enabled;
  const w = document.createElement("dialog");
  w.className = "modal weighing-dialog";
  w.innerHTML = `<div class="modal-head"><h2>Catat timbang aktual</h2><button type="button" data-close aria-label="Tutup">${uiIcon("close")}</button></div><p><b>${e(products.find((p) => p.id === line.productId)?.name)}</b></p><form class="weigh-scan"><label class="field" for="receipt-weigh-scan">Scan barcode timbangan</label><div class="weigh-scan-controls">${barcodeField(`<input id="receipt-weigh-scan" type="text" maxlength="256" autocomplete="off" spellcheck="false" placeholder="Scan label durian di sini" aria-describedby="receipt-scan-help receipt-scan-status" ${scannerEnabled ? "autofocus" : "disabled"}>`)}<button type="submit" class="primary" ${scannerEnabled ? "" : "disabled"} title="Catat barcode">Scan</button></div><p id="receipt-scan-help" class="form-help">1 label = 1 butir. Berat diambil dari barcode timbangan. Setiap scan masuk ke daftar timbang di bawah.</p><p id="receipt-scan-status" class="weigh-scan-status" role="status">${scannerEnabled ? "Siap menerima barcode." : "Scanner nonaktif. Aktifkan di Printer & Scanner atau gunakan input manual."}</p></form><details class="weigh-manual"><summary>Input manual / koreksi timbang</summary><form class="weigh-entry"><div class="form-grid"><label class="field">Berat (kg)<input name="kg" type="number" min="0.000000001" step="any" required></label><label class="field">Butir<input name="pieces" type="number" min="1" step="1" required></label></div><button class="primary" type="submit" title="Tambah timbang">Tambah</button><button type="button" data-reset hidden title="Batal edit">Batal</button><p class="error" data-error></p></form></details><div data-history class="table-wrap"></div><p data-total aria-live="polite"></p><p class="form-help">Catatan terbaru tampil paling atas. Stok masuk setelah penerimaan diselesaikan.</p><div class="modal-actions"><button type="button" data-close class="primary" title="Selesai menghitung">Selesai</button></div>`;
  if (strict) w.querySelector(".weigh-manual").hidden = true;
  document.body.append(w);
  const wf = w.querySelector(".weigh-entry"),
    scanInput = w.querySelector("#receipt-weigh-scan");
  const scanStatus = w.querySelector("#receipt-scan-status");
  const reset = () => {
    editing = null;
    wf.reset();
    wf.querySelector("[type=submit]").textContent = "Tambah";
    w.querySelector("[data-reset]").hidden = true;
    w.querySelector("[data-error]").textContent = "";
    (scannerEnabled ? scanInput : wf.elements.kg).focus();
  };
  const draw = () => {
    w.querySelector("[data-history]").innerHTML =
      `<table><thead><tr><th>Timbang</th><th>Berat kg</th><th>Butir</th><th>Aksi</th></tr></thead><tbody>${
        rows
          .slice()
          .reverse()
          .map(
            (row, i) =>
              `<tr><td>${rows.length - i}${row.editedAt ? "<small>Dikoreksi</small>" : ""}${row.barcode ? `<small class="weigh-barcode">${e(row.barcode)}</small>` : "<small>Manual</small>"}</td><td>${num(row.kg)}</td><td>${num(row.pieces)}</td><td><button type="button" data-edit="${e(row.id)}">Edit</button> <button type="button" data-delete="${e(row.id)}">Hapus</button></td></tr>`,
          )
          .join("") || '<tr><td colspan="4">Belum ada penimbangan.</td></tr>'
      }</tbody></table>`;
    w.querySelector("[data-history]").scrollTop = 0;
    const t = weighingTotals(rows);
    w.querySelector("[data-total]").textContent =
      `Total ${rows.length} kali timbang: ${num(t.kg)} kg · ${num(t.pieces)} butir`;
    w.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          const row = rows.find((r) => r.id === b.dataset.edit);
          if (parseTrackingBarcode(row.barcode || "")) {
            scanFeedback(
              scanStatus,
              "Berat mengikuti label. Hapus catatan yang salah, lalu scan label buah yang benar.",
              "error",
            );
            return;
          }
          editing = row.id;
          wf.elements.kg.value = row.kg;
          wf.elements.pieces.value = row.pieces;
          wf.querySelector("[type=submit]").textContent = "Simpan";
          w.querySelector("[data-reset]").hidden = false;
          w.querySelector(".weigh-manual").open = true;
          wf.elements.kg.focus();
        }),
    );
    w.querySelectorAll("[data-delete]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (!(await confirmAction("Hapus catatan timbang ini?"))) return;
          rows = rows.filter((r) => r.id !== b.dataset.delete);
          if (editing === b.dataset.delete) reset();
          d.dataset.dirty = "true";
          line.weighings = rows;
          draw();
          update();
        }),
    );
  };
  const scan = bindBarcodeInput(scanInput, {
    onScan: async (raw, settings) => {
      if (editing || wf.elements.kg.value || wf.elements.pieces.value)
        throw Error(
          "Selesaikan atau batalkan isian manual/koreksi sebelum scan berikutnya.",
        );
      const result = receiptBarcode(raw, products, line.productId, settings);
      const tracking = parseTrackingBarcode(result.barcode);
      if (state.warehouseVersion && !state.stockDemo && !tracking)
        throw Error("Gunakan label tracking 26 digit untuk setiap buah.");
      if (tracking)
        checkReceiptLabels(
          state,
          lines.map((x) => (x === line ? { ...x, weighings: [...rows, result] } : x)),
        );
      // Legacy EAN-13 labels identify product/weight; tracking labels identify a fruit.
      if (
        !tracking &&
        rows.some((row) => row.barcode === result.barcode) &&
        !(await confirmAction(
          "Barcode dengan produk dan berat ini sudah dicatat. Lanjut hanya jika ini durian lain dengan berat yang sama. Catat sebagai 1 butir tambahan?",
        ))
      )
        return false;
      const next = [
        ...rows,
        { id: id(), ...result, createdAt: new Date().toISOString() },
      ];
      weighingTotals(next);
      rows = next;
      line.weighings = rows;
      d.dataset.dirty = "true";
      draw();
      update();
      scanFeedback(
        scanStatus,
        `Tercatat ${num(result.kg)} kg · 1 butir. Siap scan durian berikutnya.`,
        "success",
      );
      scanInput.focus();
    },
    onError: (message) => {
      scanFeedback(scanStatus, message, "error");
    },
  });
  w.querySelector(".weigh-scan").onsubmit = (ev) => {
    ev.preventDefault();
    return scan();
  };
  wf.onsubmit = (ev) => {
    ev.preventDefault();
    try {
      const old = rows.find((r) => r.id === editing);
      const row = {
        ...old,
        id: old?.id || id(),
        kg: Number(wf.elements.kg.value),
        pieces: Number(wf.elements.pieces.value),
        createdAt: old?.createdAt || new Date().toISOString(),
        ...(old ? { editedAt: new Date().toISOString() } : {}),
      };
      const next = old ? rows.map((r) => (r.id === old.id ? row : r)) : [...rows, row];
      weighingTotals(next);
      rows = next;
      d.dataset.dirty = "true";
      reset();
      line.weighings = rows;
      draw();
      update();
    } catch (err) {
      w.querySelector("[data-error]").textContent = err.message;
    }
  };
  const close = async () => {
    if (
      (editing || wf.elements.kg.value || wf.elements.pieces.value || scanInput.value) &&
      !(await confirmAction("Isian timbang belum dicatat. Tutup popup?"))
    )
      return;
    w.close();
  };
  w.querySelectorAll("[data-close]").forEach((b) => (b.onclick = close));
  w.oncancel = (ev) => {
    ev.preventDefault();
    close();
  };
  w.onclose = () => {
    w.remove();
    update();
  };
  w.querySelector("[data-reset]").onclick = reset;
  if (!scannerEnabled) w.querySelector(".weigh-manual").open = true;
  draw();
  w.showModal();
  (scannerEnabled ? scanInput : wf.elements.kg).focus();
}

export function showWeighingHistory(lot, ctx) {
  const rows = lot.weighings || [];
  const d = ctx.modal(
    "Riwayat timbang barang masuk",
    `<p>Nomor nota: <b>${e(lot.invoiceNo || "—")}</b></p><p>${num(lot.receivedKg)} kg · ${num(lot.receivedPieces)} butir</p><div class="table-wrap"><table><thead><tr><th>Timbang</th><th>Berat kg</th><th>Butir</th><th>Waktu</th></tr></thead><tbody>${
      rows
        .slice()
        .reverse()
        .map(
          (r, i) =>
            `<tr><td>${rows.length - i}${r.editedAt ? " · dikoreksi" : ""}${r.barcode ? `<small class="weigh-barcode">${e(r.barcode)}</small>` : ""}</td><td>${num(r.kg)}</td><td>${num(r.pieces)}</td><td>${e(new Date(r.editedAt || r.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }))}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="4">Penerimaan lama tidak memiliki rincian timbang.</td></tr>'
    }</tbody></table></div>${lot.totalCost != null ? `<p>Harga barang: ${money(lot.purchaseCost)} · Ongkir: ${money(lot.shippingCost)}<br>Modal/kg: ${money(lot.totalCost / lot.receivedKg)} · Modal/butir: ${money(lot.totalCost / lot.receivedPieces)}</p>` : ""}`,
  );
  d.querySelector("[type=submit]").hidden = true;
  d.querySelector("form").onsubmit = (ev) => ev.preventDefault();
}
