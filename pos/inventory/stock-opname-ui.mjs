import { listFilter } from "../ui/workflow-ui.mjs";
import { barcodeField } from "../ui/barcode-field.mjs";
import { confirmAction, requestReason } from "../../shared/confirmation.mjs";
import {
  bindBarcodeInput,
  normalizeBarcode,
  readyBarcodeInput,
} from "../perangkat/barcode-scanner.mjs";
import { escape as e, id, num } from "../sistem/core.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";
import {
  field,
  options,
  sessionDialog,
  workflowList,
} from "../sistem/supply-session-ui.mjs";
import { skuCardHeader, skuCardRows } from "../produk/sku-card-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { canOpeningStock } from "./opening-stock.mjs";
import { openNewOpeningStock } from "./opening-stock-ui.mjs";
import {
  addOpnameBarcode,
  canApproveStockOpname,
  canStockOpname,
  opnameCounted,
  opnameHasDifference,
  opnameIdentityChanged,
  stockOpnameCount,
  stockOpnameDifference,
  stockOpnameStage,
  stockOpnameStatuses,
  stockOpnameStores,
  stockOpnameSummary,
} from "./stock-opname.mjs";

const placeName = (s, storeId) =>
  (s.stores || []).find((store) => store.id === storeId)?.name || "Cabang";
const stamp = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        dateStyle: "medium",
        timeStyle: "short",
      });
};
const reference = (session) => "SO-" + session.id.slice(0, 8).toUpperCase();
const signed = (value) => (value > 0 ? "+" : "") + num(value);
const qty = (line, amount, pieces, sign = false) =>
  amount == null
    ? '<span class="muted">Belum dihitung</span>'
    : `<strong>${sign ? signed(amount) : num(amount)} ${line.kind === "fruit" ? "kg" : e(line.unit)}</strong>${line.kind === "fruit" ? `<small>${sign ? signed(pieces || 0) : num(pieces || 0)} butir</small>` : ""}`;
const batchLabel = (line) =>
  [
    line.invoiceNo,
    line.supplierName,
    line.receivedDate,
    "Batch " + line.lotId.slice(0, 8),
  ]
    .filter(Boolean)
    .join(" · ");

function emptyOpname(s, workspace) {
  return `<div class="inv-empty"><strong>Belum ada stock opname untuk pilihan ini</strong><small>Buat sesi baru atau periksa filter. ${canOpeningStock(s, workspace) ? "Catat stok awal beserta modal sebelum menghitung persediaan yang belum tercatat." : "Stok awal beserta modal dicatat oleh Back Office. Pembelian baru tetap melalui penerimaan nota supplier."}</small>${canOpeningStock(s, workspace) ? '<button type="button" data-opening-create>Input stok awal</button>' : ""}</div>`;
}

function sessionRows(s, sessions) {
  return workflowList(
    sessions.map((session) => {
      const summary = stockOpnameSummary(session),
        stage = stockOpnameStage(session.status);
      return {
        title: reference(session) + " · " + placeName(s, session.storeId),
        detail: `${stamp(session.createdAt)} WIB · ${summary.counted}/${summary.total} batch dihitung · ${summary.differences} selisih`,
        progress: stage,
        badge: progressBadge(stage, stockOpnameStatuses[session.status]),
        action: progressButton(stage, "opname-open", session.id, reference(session)),
      };
    }),
  );
}

export function stockOpnamePage(s, storeId, workspace) {
  if (!canStockOpname(s))
    return `<section class="panel"><h2>Stock Opname</h2><p>${s.stockDemo ? "Stock opname tersedia di mode operasional." : "Stock opname belum tersedia untuk akun ini."}</p></section>`;
  const stores = stockOpnameStores(s, storeId, workspace),
    scoped = new Set(stores.map((store) => store.id)),
    sessions = (s.stockOpnames || []).filter((session) => scoped.has(session.storeId));
  return `<section class="supply-workspace stock-opname-workspace" data-stock-opname>
    <div class="supply-hero"><div><h2>Hitung stok fisik</h2><p>Simpan hitungan per batch, periksa selisih, lalu ajukan ke Back Office.</p></div><div class="toolbar"><button type="button" data-opname-refresh>${uiIcon("reset")}Perbarui</button><button type="button" class="primary" data-opname-create ${stores.length ? "" : "disabled"}>${uiIcon("add")}Buat opname</button></div></div>
    <section class="panel opname-panel">
      <form role="search" aria-label="Cari dan filter opname">${listFilter(
        field("Cari opname", '<input type="search" data-opname-search placeholder="Nomor, cabang, atau catatan">'),
        `${workspace !== "backoffice" && stores.length <= 1 ? `<input type="hidden" data-opname-store value="${e(stores[0]?.id || "")}">` : field("Cabang", `<select data-opname-store>${workspace === "backoffice" ? '<option value="">Semua cabang</option>' : ""}${options(stores)}</select>`)}
        ${field(
          "Status",
          `<select data-opname-status><option value="">Semua status</option>${Object.entries(
            stockOpnameStatuses,
          )
            .map(([key, label]) => `<option value="${key}">${label}</option>`)
            .join("")}</select>`,
        )}`,
      )}</form>
      <div data-opname-sessions>${sessions.length ? sessionRows(s, sessions) : emptyOpname(s, workspace)}</div>
    </section>
    <p class="inv-footnote">Buah dihitung melalui barcode. Barang satuan dihitung per batch. Stok berubah hanya setelah disetujui Back Office; bila ada mutasi selama penghitungan, buat sesi baru dengan stok terbaru.</p>
  </section>`;
}

function bindSave(dialog, ctx, task, onSaved) {
  let working = false;
  const form = dialog.querySelector("form");
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (working || !form.reportValidity()) return;
    working = true;
    const error = dialog.querySelector("#form-error");
    error.textContent = "";
    try {
      const operation = await task(form);
      if (!operation) return;
      await ctx.mutate(operation.action, operation.payload, { throwOnError: true });
      dialog.dataset.dirty = "false";
      dialog.close();
      ctx.render();
      ctx.toast?.(operation.message);
      onSaved?.();
    } catch (err) {
      error.textContent = err.message;
    } finally {
      working = false;
    }
  };
}

export function openNewStockOpname(s, storeId, ctx) {
  if (!canStockOpname(s)) return;
  const stores = stockOpnameStores(s, storeId, ctx.workspace);
  if (!stores.length) return;
  const request = id(),
    dialog = ctx.modal(
      "Buat stock opname",
      `<p>Pilih cabang yang akan dihitung. Setiap cabang hanya dapat memiliki satu sesi aktif.</p>
      ${field("Cabang", `<select name="storeId" required>${options(stores, storeId)}</select>`)}
      ${field("Catatan", '<textarea name="note" rows="2" maxlength="300" placeholder="Contoh: Pemeriksaan stok sebelum buka toko"></textarea>')}
      <p class="muted">Selesaikan penerimaan dan penyiapan kiriman terlebih dahulu. Persediaan awal yang belum tercatat dimasukkan melalui Stok awal di Back Office sebelum memulai opname.</p>`,
      "Mulai hitung",
    );
  dialog.classList.add("opname-modal");
  bindSave(
    dialog,
    ctx,
    (form) => ({
      action: "stock_opname_create",
      payload: {
        id: request,
        storeId: form.elements.namedItem("storeId").value,
        note: form.elements.namedItem("note").value.trim(),
      },
      message: "Sesi stock opname dibuat.",
    }),
    () => openStockOpname(ctx.getState(), request, ctx),
  );
  return dialog;
}

function countRows(s, session) {
  return `<div class="inventory-workspace opname-lines inv-results">${session.lines
    .map((line, index) => {
      const delta = stockOpnameDifference(line);
      const product = {
        ...(s.products || []).find((entry) => entry.id === line.productId),
        id: line.productId,
        name: line.productName,
        sku: line.sku,
      };
      return `<div class="inv-card-container"><article class="inv-card opname-line-card">${skuCardHeader(
        {
          product,
          meta: e(batchLabel(line)) + (line.quality === "reject" ? " · Reject" : ""),
          summary: `<span class="opname-qty"><small>Fisik</small>${qty(line, line.physicalQty, line.physicalPieces)}</span>`,
        },
      )}${skuCardRows([
        { label: "Sistem", value: qty(line, line.systemQty, line.systemPieces) },
        {
          label: "Selisih",
          value: `<span class="opname-qty ${opnameHasDifference(line) ? "opname-difference" : ""}">${delta ? qty(line, delta.qty, delta.pieces, true) : "—"}${line.identityChanged ? "<small>Barcode berbeda</small>" : ""}</span>`,
        },
      ])}<div class="opname-line-action">${line.reason ? `<small>${e(line.reason)}</small>` : ""}<button type="button" data-opname-line="${index}" aria-label="${session.status === "draft" ? "Hitung" : "Rincian"} ${e(line.productName)} batch ${e(line.lotId.slice(0, 8))}">${session.status === "draft" ? (opnameCounted(line) ? "Ubah hitungan" : "Hitung") : "Rincian"}</button></div></article></div>`;
    })
    .join("")}</div>`;
}

export function openStockOpname(s, sessionId, ctx) {
  if (!canStockOpname(s)) return;
  const session = (s.stockOpnames || []).find((entry) => entry.id === sessionId);
  if (!session) return;
  const summary = stockOpnameSummary(session),
    stage = stockOpnameStage(session.status),
    draft = session.status === "draft",
    approve = session.status === "submitted" && canApproveStockOpname(s, ctx.workspace);
  const dialog = sessionDialog(
    ctx,
    reference(session) + " · " + placeName(s, session.storeId),
    `<div class="opname-heading">${progressBadge(stage, stockOpnameStatuses[session.status])}<span>${e(stamp(session.createdAt))} WIB</span></div>
    <p class="muted">Dicatat oleh ${e(session.createdName || "petugas")}${session.approvedAt ? ` · Disetujui ${e(session.approvedName || "Back Office")} pada ${e(stamp(session.approvedAt))} WIB` : ""}</p>
    ${session.note ? `<p>${e(session.note)}</p>` : ""}
    <div class="opname-summary"><span>Sudah dihitung <strong>${summary.counted} / ${summary.total} batch</strong></span><span>Selisih <strong>${summary.differences} batch</strong></span></div>
    ${draft ? '<p class="muted">Hitung setiap batch, termasuk barang yang habis. Isi 0 bila tidak ditemukan. Simpan hitungan sebelum mengajukan.</p>' : ""}
    ${countRows(s, session)}
    ${session.cancelReason ? `<p>Alasan pembatalan: ${e(session.cancelReason)}</p>` : ""}
    <div class="opname-actions">
      ${draft ? `<button type="button" class="primary" data-opname-submit ${summary.complete ? "" : "disabled"}>Ajukan hasil</button>` : ""}
      ${approve ? '<button type="button" class="primary" data-opname-approve>Setujui & sesuaikan stok</button>' : ""}
      ${["draft", "submitted"].includes(session.status) ? '<button type="button" data-opname-cancel>Batalkan opname</button>' : ""}
    </div>
    ${session.status === "submitted" && !approve ? '<p class="muted">Hasil sudah diajukan. Persetujuan dilakukan oleh owner atau admin di Back Office.</p>' : ""}
    ${session.status === "completed" ? '<p class="muted">Stok sudah disesuaikan. Hasil ini terkunci dan tersimpan di riwayat mutasi.</p>' : ""}`,
  );
  dialog.classList.add("opname-modal");
  dialog.querySelector(".modal-actions .close")?.remove();
  const reopen = () => {
    dialog.close();
    openStockOpname(ctx.getState(), sessionId, ctx);
  };
  dialog.querySelectorAll("[data-opname-line]").forEach((button) => {
    button.onclick = () =>
      openStockOpnameLine(
        ctx.getState(),
        sessionId,
        Number(button.dataset.opnameLine),
        ctx,
        reopen,
      );
  });
  let working = false;
  for (const action of ["submit", "approve", "cancel"]) {
    const button = dialog.querySelector(`[data-opname-${action}]`);
    if (!button) continue;
    const request = id();
    button.onclick = async () => {
      if (working) return;
      working = true;
      try {
        let reason;
        if (action === "cancel") {
          reason = await requestReason("Tuliskan alasan pembatalan stock opname.");
          if (!reason) return;
          if (reason.length > 300) throw Error("Alasan maksimal 300 karakter.");
        } else if (
          !(await confirmAction(
            action === "approve"
              ? `Setujui hasil dan sesuaikan stok ${placeName(s, session.storeId)}? ${summary.differences} batch memiliki selisih. Hasil yang disetujui tidak dapat diubah.`
              : "Ajukan seluruh hitungan ke Back Office? Hasil akan terkunci sampai disetujui atau dibatalkan.",
          ))
        )
          return;
        await ctx.mutate(
          "stock_opname_" + action,
          {
            id: request,
            sessionId,
            expectedRevision: session.revision,
            ...(reason ? { reason } : {}),
          },
          { throwOnError: true },
        );
        dialog.close();
        ctx.render();
        openStockOpname(ctx.getState(), sessionId, ctx);
        ctx.toast?.(
          action === "approve"
            ? "Stock opname selesai. Stok sudah disesuaikan."
            : action === "submit"
              ? "Hasil diajukan ke Back Office."
              : "Stock opname dibatalkan.",
        );
      } catch (error) {
        dialog.querySelector("#form-error").textContent = error.message;
      } finally {
        working = false;
      }
    };
  }
  return dialog;
}

export function openStockOpnameLine(s, sessionId, index, ctx, onSaved) {
  if (!canStockOpname(s)) return;
  const session = (s.stockOpnames || []).find((entry) => entry.id === sessionId),
    line = session?.lines[index];
  if (!line) return;
  const editable = session.status === "draft",
    fruit = line.kind === "fruit",
    request = id();
  let scanned = [...(line.barcodes || [])];
  const dialog = ctx.modal(
    (editable ? "Hitung · " : "Rincian · ") + e(line.productName),
    `<p class="muted">${e(batchLabel(line))}</p>
    <div class="opname-summary"><span>Stok sistem <span class="opname-qty">${qty(line, line.systemQty, line.systemPieces)}</span></span><span>Hitungan fisik <span data-opname-physical class="opname-qty"></span></span></div>
    ${
      fruit
        ? `${editable ? `<p>Scan setiap buah pada batch ini, lalu simpan hitungan.</p><div class="opname-scan-row">${field("Barcode buah", barcodeField('<input type="text" data-opname-code autocomplete="off" placeholder="Scan atau ketik barcode lengkap" autofocus>'))}<button type="button" data-opname-scan>Tambahkan</button></div><p data-opname-scan-message class="opname-scan-message" role="status" aria-live="polite"></p>` : ""}<div class="opname-barcode-list" data-opname-barcodes></div><details class="opname-unseen"><summary data-opname-unseen-label>Belum ditemukan</summary><div data-opname-unseen></div></details>`
        : field(
            "Jumlah fisik (" + line.unit + ")",
            `<input type="number" name="qty" data-opname-qty min="0" ${line.maxQty != null ? `max="${e(line.maxQty)}"` : ""} step="${["pcs", "porsi"].includes(line.unit) ? "1" : "0.000001"}" value="${e(line.physicalQty ?? "")}" ${editable ? "required autofocus" : "disabled"} placeholder="Isi 0 bila habis">`,
          )
    }
    <div class="opname-count-difference" data-opname-count-difference></div>
    ${field("Alasan selisih", `<textarea name="reason" rows="2" maxlength="300" ${editable ? "" : "readonly"} placeholder="Wajib jika hitungan berbeda dari sistem">${e(line.reason || "")}</textarea>`)}
    ${editable ? `<p class="muted">${fruit ? "Barcode tersimpan setelah tombol Simpan hitungan ditekan. " : ""}Barang tambahan yang belum tercatat harus diterima melalui nota supplier.</p>` : ""}`,
    editable ? "Simpan hitungan" : "Tutup",
  );
  dialog.classList.add("opname-modal");
  const form = dialog.querySelector("form"),
    amount = dialog.querySelector("[data-opname-qty]"),
    reason = form.elements.namedItem("reason"),
    physical = dialog.querySelector("[data-opname-physical]"),
    difference = dialog.querySelector("[data-opname-count-difference]");
  const barcodeMap = new Map(
    (line.availableBarcodes || []).map((entry) => [entry.barcode, entry]),
  );
  function draw() {
    const physicalQty = fruit
        ? scanned.reduce(
            (total, code) => total + Number(barcodeMap.get(code)?.grams || 0),
            0,
          ) / 1000
        : amount.value.trim() === ""
          ? null
          : Number(amount.value),
      candidate = {
        ...line,
        physicalQty,
        physicalPieces: fruit ? scanned.length : null,
        identityChanged: fruit && opnameIdentityChanged(line, scanned),
      },
      delta = stockOpnameDifference(candidate);
    physical.innerHTML = qty(line, physicalQty, scanned.length);
    difference.innerHTML = delta
      ? `<span>Selisih</span><span class="opname-qty ${opnameHasDifference(candidate) ? "opname-difference" : ""}">${qty(line, delta.qty, delta.pieces, true)}${candidate.identityChanged ? "<small>Barcode berbeda</small>" : ""}</span>`
      : "";
    reason.required = editable && opnameHasDifference(candidate);
    if (!fruit) return;
    const barcodeRows = (codes, removal) =>
      codes
        .map((code) => {
          const row = barcodeMap.get(code);
          return `<div class="opname-barcode"><span><code>${e(code)}</code><small>${num(Number(row?.grams || 0) / 1000)} kg${row?.status === "missing" ? " · Ditemukan kembali" : row?.status === "reject" ? " · Reject" : ""}</small></span>${removal ? `<button type="button" data-opname-remove="${e(code)}" aria-label="Hapus barcode ${e(code)}">Hapus</button>` : ""}</div>`;
        })
        .join("");
    const unseen = (line.availableBarcodes || [])
      .filter((entry) => entry.status !== "missing" && !scanned.includes(entry.barcode))
      .map((entry) => entry.barcode);
    dialog.querySelector("[data-opname-barcodes]").innerHTML = scanned.length
      ? barcodeRows([...scanned].reverse(), editable)
      : '<p class="muted">Belum ada barcode dihitung.</p>';
    dialog.querySelector("[data-opname-unseen-label]").textContent =
      `Belum ditemukan · ${unseen.length} butir`;
    dialog.querySelector("[data-opname-unseen]").innerHTML =
      barcodeRows(unseen, false) ||
      '<p class="muted">Semua barcode yang tercatat sudah dihitung.</p>';
    dialog.querySelectorAll("[data-opname-remove]").forEach((button) => {
      button.onclick = () => {
        scanned = scanned.filter((code) => code !== button.dataset.opnameRemove);
        dialog.dataset.dirty = "true";
        draw();
        readyBarcodeInput(dialog.querySelector("[data-opname-code]"));
      };
    });
  }
  if (editable && fruit) {
    const input = dialog.querySelector("[data-opname-code]"),
      message = dialog.querySelector("[data-opname-scan-message]");
    const scan = bindBarcodeInput(input, {
      onScan(raw, settings) {
        const barcode = normalizeBarcode(raw, settings);
        scanned = addOpnameBarcode(line, scanned, barcode);
        dialog.dataset.dirty = "true";
        message.textContent = `Barcode dihitung · ${scanned.length} butir. Simpan setelah selesai.`;
        message.dataset.error = "false";
        draw();
      },
      onError(error) {
        message.textContent = error;
        message.dataset.error = "true";
      },
    });
    dialog.querySelector("[data-opname-scan]").onclick = scan;
    readyBarcodeInput(input);
  }
  if (amount) amount.oninput = draw;
  draw();
  if (!editable) {
    form.onsubmit = (event) => {
      event.preventDefault();
      dialog.close();
    };
    dialog.querySelector(".modal-actions .close")?.remove();
    return dialog;
  }
  bindSave(
    dialog,
    ctx,
    async () => {
      if (
        fruit &&
        scanned.length === 0 &&
        !(await confirmAction(
          "Simpan hitungan 0 butir? Semua buah dalam batch ini dinyatakan tidak ditemukan.",
        ))
      )
        return;
      const count = stockOpnameCount(line, {
        barcodes: scanned,
        qty: amount?.value,
        reason: reason.value,
      });
      return {
        action: "stock_opname_count",
        payload: {
          id: request,
          sessionId,
          expectedRevision: session.revision,
          ...count.payload,
        },
        message: "Hitungan batch disimpan.",
      };
    },
    onSaved,
  );
  return dialog;
}

export function bindStockOpname(s, storeId, ctx) {
  const root = document.querySelector("[data-stock-opname]");
  if (!root || !canStockOpname(s)) return;
  const store = root.querySelector("[data-opname-store]"),
    status = root.querySelector("[data-opname-status]"),
    search = root.querySelector("[data-opname-search]"),
    list = root.querySelector("[data-opname-sessions]");
  const stores = new Set(
    stockOpnameStores(s, storeId, ctx.workspace).map((entry) => entry.id),
  );
  function draw() {
    const current = ctx.getState(),
      query = search.value.trim().toLowerCase(),
      sessions = (current.stockOpnames || [])
        .filter(
          (session) =>
            stores.has(session.storeId) &&
            (!store.value || session.storeId === store.value) &&
            (!status.value || session.status === status.value) &&
            (!query ||
              [reference(session), placeName(current, session.storeId), session.note]
                .join(" ")
                .toLowerCase()
                .includes(query)),
        )
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    list.innerHTML = sessions.length
      ? sessionRows(current, sessions)
      : emptyOpname(current, ctx.workspace);
    list
      .querySelector("[data-opening-create]")
      ?.addEventListener("click", () =>
        openNewOpeningStock(ctx.getState(), store.value || storeId, ctx),
      );
    list.querySelectorAll("[data-opname-open]").forEach((button) => {
      button.onclick = () =>
        openStockOpname(ctx.getState(), button.dataset.opnameOpen, ctx);
    });
  }
  root.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    draw();
  };
  store.onchange = draw;
  status.onchange = draw;
  search.oninput = draw;
  root.querySelector("[data-opname-create]").onclick = () =>
    openNewStockOpname(ctx.getState(), store.value || storeId, ctx);
  root.querySelector("[data-opname-refresh]").onclick = async () => {
    try {
      await ctx.refresh();
      ctx.render();
    } catch (error) {
      ctx.toast?.(error.message);
    }
  };
  draw();
}
