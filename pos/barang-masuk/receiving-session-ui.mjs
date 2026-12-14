import { periodOptions, bindDateRange } from "../ui/date-filter-ui.mjs";
import { filterDateRange } from "../sistem/filter-dates.mjs";
import { filterControlContent } from "../ui/workflow-ui.mjs";
import { barcodeField } from "../ui/barcode-field.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import {
  captureQueuedBarcode,
  prepareBarcodeInput,
  readyBarcodeInput,
} from "../perangkat/barcode-scanner.mjs";
import { escape as e, id, num, money, today } from "../sistem/core.mjs";
import {
  invoiceGroup,
  supplierInvoiceBalance,
  supplierNoteSummary,
} from "./supplier-notes.mjs";
import { pageIcon } from "../sistem/navigation.mjs";
import {
  backOffice,
  receiptProgress,
  receiptTotals,
  receiptVariance,
  saveWorkflow,
  loadWorkflowPending,
} from "../sistem/warehouse-workflow.mjs";
import {
  field,
  options,
  recordTable,
  workflowList,
  table,
  name,
  shipmentHeading,
  shipmentBarcodes,
  barcodeRows,
  submitSession,
  bindRecovery,
  noteFigures,
} from "../sistem/supply-session-ui.mjs";
import { paymentStage, progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { bindScanQueue, pauseScanQueue } from "./scan-queue-ui.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";

function receiptBadge(p) {
  const detail = { paused: "Dijeda", reopened: "Dibuka kembali" }[p.receiving?.status];
  return progressBadge(receiptProgress(p), detail);
}

function receivedSummary(p) {
  const units = p.lines.filter((l) => p.expected?.[l.productId]?.unit);
  const result = [];
  if (units.length < p.lines.length) {
    const t = receiptTotals(p);
    result.push(`${num(t.kg)} kg / ${num(t.pieces)} butir`);
  }
  if (units.length)
    result.push(
      `${units.filter((l) => p.receiving?.quantities?.[l.productId]?.qty > 0).length} dari ${units.length} jenis barang satuan diterima`,
    );
  return result.join(" · ");
}
function quantityInput(attr, unit, value) {
  const whole = ["pcs", "porsi"].includes(unit);
  const step = whole ? 1 : 0.000001;
  return `<input ${attr} type="number" inputmode="${whole ? "numeric" : "decimal"}" min="${step}" step="${step}" value="${e(value ?? "")}" required>`;
}
function quantityEntry(productId, productName, actual, unit) {
  const saved = actual != null;
  const label = saved ? "Ubah jumlah" : "Isi jumlah diterima";
  return `<div class="receipt-quantity-entry">${saved ? `<strong>${num(actual)} ${e(unit)}</strong>` : ""}<button type="button" class="receipt-quantity-button${saved ? "" : " primary"}" data-session-quantity="${e(productId)}" aria-label="${e(label + " untuk " + productName)}" aria-haspopup="dialog">${pageIcon("edit")}${saved ? "Edit" : "Isi"}</button></div>`;
}
export function varianceTable(s, p, { enterQuantities = false } = {}) {
  const rows = recordTable(
    [
      "Produk",
      "Nota supplier",
      "Hasil penerimaan",
      ...(enterQuantities ? [] : ["Selisih nota − aktual", "Penyusutan berat"]),
    ],
    p.lines.map((l) => {
      const expected = p.expected?.[l.productId];
      const productName = name(s, "products", l.productId);
      if (expected?.unit) {
        const actual = p.receiving?.quantities?.[l.productId]?.qty;
        const unit = e(expected.unit);
        const diff =
          p.receiving?.status === "completed" && actual != null
            ? `${num(expected.qty - actual)} ${unit}`
            : "Belum final";
        return [
          e(productName),
          `${num(expected.qty)} ${unit}`,
          enterQuantities
            ? quantityEntry(l.productId, productName, actual, expected.unit)
            : actual == null
              ? "Belum dicatat"
              : `${num(actual)} ${unit}`,
          ...(enterQuantities ? [] : [diff, "—"]),
        ];
      }
      const v = receiptVariance(p, l.productId);
      const diff =
        v.kg === null ? "Menunggu selesai" : `${num(v.kg)} kg / ${num(v.pieces)} butir`;
      const pct =
        v.percent === null
          ? v.expected
            ? "Belum final"
            : "Data nota belum diisi"
          : v.percent < 0
            ? `Kelebihan ${num(-v.percent)}%`
            : `${num(v.percent)}%`;
      return [
        e(productName),
        v.expected
          ? `${num(v.expected.kg)} kg / ${num(v.expected.pieces)} butir`
          : "Belum dicatat",
        `${num(v.actual.kg)} kg / ${num(v.actual.pieces)} butir`,
        ...(enterQuantities ? [] : [diff, pct]),
      ];
    }),
  );
  return enterQuantities ? `<div class="receipt-entry-table">${rows}</div>` : rows;
}
function cancelledNotes(s) {
  const notes = s.cancelledReceiptPlans || [];
  if (!notes.length)
    return '<p class="empty">Belum ada nota supplier yang dibatalkan.</p>';
  return table(
    ["Nomor nota / supplier", "Cabang", "Tanggal pembatalan", "Alasan", ""],
    notes.map(
      (p) =>
        `<tr data-progress="cancelled"><td><b>${e(p.invoiceNo)}</b><small>${e(name(s, "suppliers", p.supplierId))}</small></td><td>${e(name(s, "locations", p.storeId))}</td><td>${e(new Date(p.cancelled.at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" }))}</td><td>${e(p.cancelled.reason)}</td><td>${progressButton("cancelled", "note-open", p.id, `nota ${p.invoiceNo}`)}</td></tr>`,
    ),
  );
}
const defaultFilters = { payment: "all", period: "", from: "", to: "", branch: "" };
let filterScope, noteFilters;
function filtersFor(s, store, space) {
  const scope = JSON.stringify([s.me?.userId || s.me?.id, space, store]);
  if (scope !== filterScope) {
    filterScope = scope;
    noteFilters = { ...defaultFilters, section: "notes" };
  }
  return noteFilters;
}
function noteFilterPanel(s, filters) {
  const count = ["period", "branch", "payment"].filter(
    (k) => filters[k] !== defaultFilters[k],
  ).length;
  const locations = s.locations || s.stores || [];
  const payments = { all: "Semua", payable: "Tagihan", settled: "Lunas" };
  return `<details class="page-filter note-filter" name="supplier-options" data-supplier-section="notes"><summary class="filter-trigger">${filterControlContent(count)}</summary><form class="panel filter-fields" role="search" aria-label="Filter nota supplier" data-note-filter>
    ${field(
      "Status pembayaran",
      `<select name="payment">${Object.entries(payments)
        .map(
          ([key, label]) =>
            `<option value="${key}" ${key === filters.payment ? "selected" : ""}>${label}</option>`,
        )
        .join("")}</select>`,
    )}
    ${field("Periode", `<select name="period">${periodOptions(filters.period, { all: { value: "", label: "Semua tanggal" } })}</select>`)}
    ${field("Dari tanggal", `<input type="date" name="from" value="${e(filters.from)}">`)}
    ${field("Sampai tanggal", `<input type="date" name="to" value="${e(filters.to)}">`)}
    ${field("Cabang", `<select name="branch"><option value="">Semua cabang</option>${options(locations, filters.branch)}</select>`)}
    <div class="filter-actions"><button type="button" data-note-reset>Reset</button><button type="submit" class="primary">Terapkan</button></div></form></details>`;
}
function scopedNotes(plans, filters) {
  const { from, to } =
    filters.period === "custom" ? filters : filterDateRange(filters.period, today());
  return plans.filter(
    (p) =>
      !p.cancelled &&
      (!filters.branch || p.storeId === filters.branch) &&
      (!from || p.date >= from) &&
      (!to || p.date <= to),
  );
}
export function bindNoteSummary(ctx) {
  const form = document.querySelector("[data-note-filter]");
  if (!form) return;
  const redraw = (values, focus) => {
    Object.assign(noteFilters, values);
    ctx.render();
    document.querySelector(focus)?.focus({ preventScroll: true });
  };
  const { period, from, to } = form.elements;
  const setRequired = () => {
    from.required = to.required = period.value === "custom";
  };
  const syncDates = bindDateRange(period, from, to, setRequired);
  setRequired();
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (period.value === "custom") {
      from.required = to.required = true;
      if (!form.reportValidity()) return;
    }
    redraw(Object.fromEntries(new FormData(form)), ".note-filter summary");
  };
  form.querySelector("[data-note-reset]").onclick = () =>
    redraw(defaultFilters, ".note-filter summary");
  const panel = form.closest(".note-filter");
  panel.ontoggle = () => {
    if (panel.open) return;
    for (const k of ["period", "branch", "from", "to", "payment"]) {
      form.elements[k].value = noteFilters[k];
      if (form.elements[k].matches("select"))
        form.elements[k].dispatchEvent(new Event("select-sync"));
    }
    setRequired();
    syncDates();
  };
  const root = form.closest(".supply-workspace");
  const tabs = root.querySelectorAll("[data-supplier-tab]");
  const select = (section) => {
    noteFilters.section = section;
    for (const tab of tabs)
      tab.setAttribute("aria-pressed", String(tab.dataset.supplierTab === section));
    for (const part of root.querySelectorAll("[data-supplier-section]"))
      part.hidden = part.dataset.supplierSection !== section;
  };
  select(noteFilters.section);
  for (const tab of tabs) tab.onclick = () => select(tab.dataset.supplierTab);
}
function supplierNoteSummaryPanel(plans, selectedBalance, filter) {
  const { total, inTransit, payable, settled, unclassified } = supplierNoteSummary(plans);
  const amount = (metric) =>
    metric.amount == null ? "Nilai belum tersedia" : money(metric.amount);
  const count = (metric) => `${num(metric.count)} nota`;
  return `<section class="note-summary" id="supplier-note-summary" aria-label="Ringkasan nota">
    <div class="note-toolbar document-toolbar">
      <div class="note-document-tabs view-tabs segmented-control" role="group" aria-label="Daftar dokumen supplier">
        <button type="button" data-supplier-tab="notes" aria-pressed="true" title="Daftar nota">Nota</button>
        <button type="button" data-supplier-tab="cancelled" aria-pressed="false">Dibatalkan</button>
      </div>${filter}
    </div>
    <div data-supplier-section="notes" data-payment="${e(selectedBalance)}">
    ${noteFigures(
      "supplier",
      `
      <span data-balance="all"><strong>${amount(total)}</strong><small>Nilai barang · ${count(total)}</small></span>
      <span data-balance="payable"><strong>${amount(payable)}</strong><small>Sisa tagihan · ${count(payable)}</small></span>
      <span data-balance="settled"><strong>${amount(settled)}</strong><small>Nilai lunas · ${count(settled)}</small></span>`,
      `
    <div class="note-totals">
      <div><span>Total nota</span><strong>${count(total)}</strong><small>${amount(total)}</small></div>
      <div><span>Dalam perjalanan</span><strong>${count(inTransit)}</strong><small>${amount(inTransit)}</small></div>
    </div>
    <small class="note-scope">Nilai barang di luar ongkir</small>
    <p class="notice" data-feedback="error" data-note-summary-warning ${unclassified ? "" : "hidden"}>Tagihan dan Lunas hanya mencakup nota dengan data pembayaran lengkap. Periksa ${num(unclassified)} nota lainnya.</p>`,
    )}</div>
  </section>`;
}
function officeNoteRows(s, plans, extraAction) {
  const rows = plans.map((p) => {
    const invoice = supplierInvoiceBalance(p);
    const supplier = name(s, "suppliers", p.supplierId);
    const branch = name(s, s.locations ? "locations" : "stores", p.storeId);
    const description = `Lokasi penerima ${branch} · ${p.date || "—"}`;
    return `<tr>
      <td class="note-who"><button class="note-row-open" type="button" data-note-open="${e(p.id)}" aria-haspopup="dialog" title="${e(p.invoiceNo)} · ${e(description)}" aria-label="Buka nota ${e(p.invoiceNo)} dari ${e(supplier)}. ${e(description)}"><strong>${e(supplier)}</strong><small>${e(p.invoiceNo)}</small></button>${extraAction?.(p) || ""}</td>

      <td class="note-invoice"><b>${invoice ? money(invoice.total) : "—"}</b><small>${progressBadge(paymentStage(invoice?.status || "unknown"), invoice?.label || "Nilai belum tersedia")}</small></td>

    </tr>`;
  });
  return table(["Supplier / nota", "Pembayaran nota"], rows);
}
function officeNoteList(s, plans, extraAction) {
  return `<section class="panel note-list-panel" data-supplier-section="notes"><h3>Daftar nota</h3>${officeNoteRows(s, plans, extraAction)}</section>`;
}
export function officeNoteOverview(s, source, store, space, extraAction) {
  const filters = filtersFor(s, store, space);
  const plans = scopedNotes(source, filters);
  const visible =
    filters.payment === "all"
      ? plans
      : plans.filter((p) => invoiceGroup(p) === filters.payment);
  return (
    supplierNoteSummaryPanel(plans, filters.payment, noteFilterPanel(s, filters)) +
    officeNoteList(s, visible, extraAction) +
    `<section class="panel note-list-panel" data-supplier-section="cancelled" hidden><h3>Nota dibatalkan</h3><div data-note-cancelled>${cancelledNotes(s)}</div></section>`
  );
}
export function receivingPage(s, store, space) {
  if (backOffice(s, space)) {
    return `<section class="supply-workspace note-office supplier-note-office">
      ${officeNoteOverview(s, s.receiptPlans || [], store, space)}
      <footer class="page-action-row"><button type="button" class="primary" data-note-new><span aria-hidden="true">+</span> Buat</button></footer>
    </section>`;
  }
  return `<section class="supply-workspace"><section class="panel receipt-list-panel">
    <header class="note-heading"><h2>Daftar nota</h2></header>
    <div data-supplier-receipts>${receivingRows(s, store)}</div></section></section>`;
}
function receivingRows(s, store) {
  const plans = (s.receiptPlans || []).filter((p) => p.storeId === store);
  if (!plans.length)
    return '<p class="empty">Belum ada nota penerimaan di lokasi ini.</p>';
  return workflowList(
    plans.map((p) => {
      const progress = receiptProgress(p);
      return {
        progress,
        title: p.invoiceNo,
        detail: [name(s, "suppliers", p.supplierId), p.date, receivedSummary(p)]
          .filter(Boolean)
          .join(" · "),
        badge: receiptBadge(p),
        action: progressButton(
          progress,
          "session-open",
          p.id,
          `penerimaan ${p.invoiceNo}`,
        ),
      };
    }),
  );
}
export function bindReceivingLive(s, store, space, onRows) {
  const root = document.querySelector(".supply-workspace");
  if (!root) return;
  bindLiveData(root, s, (fresh) => {
    if (backOffice(fresh, space)) {
      const filters = filtersFor(fresh, store, space);
      const plans = scopedNotes(fresh.receiptPlans || [], filters);
      const visible =
        filters.payment === "all"
          ? plans
          : plans.filter((p) => invoiceGroup(p) === filters.payment);
      const list = root.querySelector('.note-list-panel[data-supplier-section="notes"]');
      if (list) {
        const rows = list.querySelector(".table-wrap");
        const top = rows?.scrollTop || 0;
        list.innerHTML = `<h3>Daftar nota</h3>${officeNoteRows(fresh, visible)}`;
        const next = list.querySelector(".table-wrap");
        if (next) next.scrollTop = top;
      }
      const summary = supplierNoteSummary(plans);
      const amount = (value) =>
        value.amount == null ? "Nilai belum tersedia" : money(value.amount);
      for (const [key, metric, label] of [
        ["all", summary.total, "Nilai barang"],
        ["payable", summary.payable, "Sisa tagihan"],
        ["settled", summary.settled, "Nilai lunas"],
      ]) {
        const row = root.querySelector(`[data-balance="${key}"]`);
        if (row) {
          row.querySelector("strong").textContent = amount(metric);
          row.querySelector("small").textContent = `${label} · ${num(metric.count)} nota`;
        }
      }
      const totals = root.querySelectorAll(".note-totals strong");
      const amounts = root.querySelectorAll(".note-totals small");
      [summary.total, summary.inTransit].forEach((metric, index) => {
        if (totals[index]) totals[index].textContent = `${num(metric.count)} nota`;
        if (amounts[index]) amounts[index].textContent = amount(metric);
      });
      const warning = root.querySelector("[data-note-summary-warning]");
      if (warning) {
        warning.hidden = !summary.unclassified;
        warning.textContent = `Tagihan dan Lunas hanya mencakup nota dengan data pembayaran lengkap. Periksa ${num(summary.unclassified)} nota lainnya.`;
      }
      const cancelled = root.querySelector("[data-note-cancelled]");
      if (cancelled) cancelled.innerHTML = cancelledNotes(fresh);
    } else {
      const list = root.querySelector("[data-supplier-receipts]");
      if (list) list.innerHTML = receivingRows(fresh, store);
    }
    onRows?.();
  });
}
export function receiptOfficeControls(s, p, d, ctx) {
  if (!backOffice(s, ctx.workspace)) return;
  const section = document.createElement("section");
  section.className = "receipt-comparison";
  section.innerHTML = `<h3>Nota supplier & hasil penerimaan</h3><p>${receiptBadge(p)}</p>${varianceTable(s, p)}<p class="muted">Penyusutan = (kg nota − kg aktual) ÷ kg nota × 100%. Selisih positif berarti kekurangan; negatif berarti kelebihan. Hasil final setelah penerimaan selesai.</p><div class="toolbar"><button type="button" data-expected-edit title="Koreksi jumlah pada nota">Koreksi</button>${p.receiving?.status === "completed" ? '<button type="button" data-receipt-reopen title="Buka ulang penerimaan">Buka</button>' : ""}<button type="button" data-receiving-view title="Lihat detail penerimaan">Detail</button></div>`;
  d.querySelector(".note-detail").prepend(section);
  const change = (action, title, body, payload) => {
    d.close();
    const next = ctx.modal(title, body, "Simpan");
    next.classList.add("supply-modal");
    submitSession(next, ctx, p.id, action, (f) => ({
      planId: p.id,
      expectedSessionRevision: p.receiving.revision,
      expectedRevision: p.revision,
      reason: f.elements.reason.value.trim(),
      ...payload(f),
    }));
    bindRecovery(next, ctx, p.id, () => ctx.render());
  };
  section.querySelector("[data-expected-edit]").onclick = () =>
    change(
      "receipt_expected_edit",
      "Koreksi jumlah pada nota",
      p.lines
        .map(
          (l) =>
            `<fieldset data-expected-product="${e(l.productId)}"><legend>${e(name(s, "products", l.productId))}</legend><div class="form-grid">${p.expected?.[l.productId]?.unit ? field(`Jumlah nota (${p.expected[l.productId].unit})`, quantityInput("data-expected-qty", p.expected[l.productId].unit, p.expected[l.productId].qty)) : field("Berat nota (kg)", `<input data-expected-kg type="number" min="0.001" step="0.001" value="${p.expected?.[l.productId]?.kg || ""}" required>`) + field("Jumlah nota (butir)", `<input data-expected-pieces type="number" min="1" step="1" value="${p.expected?.[l.productId]?.pieces || ""}" required>`)}</div></fieldset>`,
        )
        .join("") +
        field(
          "Alasan koreksi",
          '<textarea name="reason" minlength="5" maxlength="500" required></textarea>',
        ),
      (f) => ({
        lines: [...f.querySelectorAll("[data-expected-product]")].map((el) => ({
          productId: el.dataset.expectedProduct,
          ...(el.querySelector("[data-expected-qty]")
            ? { expectedQty: Number(el.querySelector("[data-expected-qty]").value) }
            : {
                expectedKg: Number(el.querySelector("[data-expected-kg]").value),
                expectedPieces: Number(el.querySelector("[data-expected-pieces]").value),
              }),
        })),
      }),
    );
  section
    .querySelector("[data-receipt-reopen]")
    ?.addEventListener("click", () =>
      change(
        "receipt_reopen",
        "Buka ulang penerimaan",
        field(
          "Alasan pembukaan",
          '<textarea name="reason" minlength="5" maxlength="500" required></textarea>',
        ) +
          "<p>Petugas penerimaan dapat membetulkan scan. Barang yang sudah berpindah atau terjual tidak dapat dihapus. Batch dibekukan untuk transaksi baru sampai penerimaan diselesaikan kembali.</p>",
        () => ({}),
      ),
    );
  section.querySelector("[data-receiving-view]").onclick = () => {
    d.close();
    openReceivingSession(ctx.getState(), p.id, ctx, true);
  };
}
export function openReceivingSession(
  s,
  pid,
  ctx,
  readOnly = false,
  { automatic = false } = {},
) {
  let p = s.receiptPlans.find((x) => x.id === pid);
  if (!p) return;
  const bo = backOffice(s, ctx.workspace);
  readOnly ||= bo;
  const list = document.querySelector("[data-supplier-receipts]");
  const record = list?.querySelector(`[data-session-open="${CSS.escape(pid)}"]`);
  record?.focus({ preventScroll: true });
  const d = ctx.modal(
    `Penerimaan · ${e(p.invoiceNo)}`,
    `<div data-receiving-session><div data-session-summary></div><section data-session-header class="record-section incoming-inspection"><div class="record-section-title"><h3>Pemeriksaan barcode</h3><strong data-session-count></strong></div></section><div data-session-detail></div></div>`,
  );
  d.dataset.receivingPlan = pid;
  d.classList.add(
    "supply-modal",
    "detail-dialog",
    "receiving-session-dialog",
    "shipment-detail",
  );
  d.querySelector("form").onsubmit = (event) => event.preventDefault();
  const actions = d.querySelector(".modal-actions");
  const body = d.querySelector("[data-receiving-session]");
  const header = body.querySelector("[data-session-header]");
  const detail = body.querySelector("[data-session-detail]");
  const feedback = d.querySelector("#form-error");
  feedback.setAttribute("role", "status");
  body.insertBefore(feedback, detail);
  let working = false,
    queue,
    pendingLiveDraw = false;
  const queuePending = () => queue?.status().pending;
  const reopen = () => openReceivingSession(ctx.getState(), pid, ctx, readOnly);
  const recovery = bindRecovery(d, ctx, pid, reopen);
  const updateControls = (status = queue?.status() || {}) => {
    const { pending = false } = status;
    const blocked = working || pending,
      editable = !readOnly && ["open", "reopened"].includes(p.receiving.status);
    body
      .querySelectorAll("[data-session-quantity],[data-session-remove]")
      .forEach((node) => {
        node.disabled = blocked || !editable;
      });
    body.querySelectorAll("[data-session-code],[data-session-scan]").forEach((node) => {
      node.disabled = working || !editable;
    });
    const finish = actions.querySelector("[data-session-finish]");
    if (finish) {
      const products = new Set(p.receiving.scans.map((row) => row.productId));
      finish.disabled =
        blocked ||
        !editable ||
        p.lines.some(({ productId }) =>
          p.expected?.[productId]?.unit
            ? !(p.receiving.quantities?.[productId]?.qty > 0)
            : !products.has(productId),
        );
    }
    const pause = actions.querySelector("[data-session-pause]");
    if (pause) {
      // Keep one Jeda in the footer. With a blocked queue it retains the
      // device journal instead of submitting an incomplete receipt_pause.
      const retain = pending && !status.sending && !status.writing;
      pause.toggleAttribute("data-scan-queue-close", retain);
      pause.disabled = working || !editable || (pending && !retain);
    }
    const resume = actions.querySelector("[data-session-resume]");
    if (resume) resume.disabled = blocked || readOnly || p.receiving.status !== "paused";
  };
  const perform = async (action, extra = {}) => {
    if (working || queuePending()) return;
    if (
      ["receipt_finish", "receipt_pause"].includes(action) &&
      body.querySelector("[data-session-code]")?.value.trim()
    ) {
      feedback.className = "error";
      feedback.textContent =
        "Barcode di kolom scan belum masuk antrean. Tekan Enter atau Scan, atau kosongkan kolom sebelum melanjutkan.";
      readyBarcodeInput(body.querySelector("[data-session-code]"));
      return;
    }
    p = ctx.getState().receiptPlans.find((x) => x.id === pid) || p;
    working = true;
    updateControls();
    const scanning = action === "receipt_scan";
    feedback.className = scanning ? "muted" : "error";
    feedback.textContent = scanning ? "Menyimpan scan…" : "";
    try {
      await saveWorkflow(ctx.getState(), pid, ctx, action, {
        id: id(),
        planId: pid,
        expectedSessionRevision: p.receiving.revision,
        ...extra,
      });
      p = ctx.getState().receiptPlans.find((x) => x.id === pid);
      if (!p) {
        d.close();
        ctx.render();
        return;
      }
      d.dataset.dirty = "false";
      draw();
      recovery();
      feedback.className = scanning ? "positive" : "error";
      feedback.textContent = scanning ? `Barcode ${extra.barcode} sudah tersimpan.` : "";
    } catch (err) {
      feedback.className = "error";
      feedback.textContent = err.message;
      recovery();
    } finally {
      working = false;
      if (pendingLiveDraw) drawLive();
      updateControls();
      readyBarcodeInput(body.querySelector("[data-session-code]"));
    }
  };
  const draw = () => {
    const status = p.receiving.status,
      editable = !readOnly && ["open", "reopened"].includes(status),
      totals = receiptTotals(p),
      unitLines = p.lines.filter((l) => p.expected?.[l.productId]?.unit),
      fruit = unitLines.length < p.lines.length;
    // Keep the scanner node and a partially typed next label intact when a
    // previous scan is acknowledged. Only the summaries and saved rows change.
    const previousScan = header.querySelector(".supply-scan");
    const summary = body.querySelector("[data-session-summary]");
    summary.innerHTML = shipmentHeading("Penerimaan supplier", receiptBadge(p), [
      ["Dari", name(s, "suppliers", p.supplierId)],
      ["Ke", name(s, "stores", p.storeId)],
      ["Tanggal", p.date],
      ["Diterima", receivedSummary(p)],
    ]);
    header.hidden = !fruit;
    header.querySelector("[data-session-count]").textContent =
      num(totals.pieces) + " butir";
    if (editable && fruit) {
      if (!previousScan)
        header.insertAdjacentHTML(
          "beforeend",
          `<div class="supply-scan">${barcodeField('<input data-session-code data-editor-refocus data-scan-queue-input autocomplete="off" maxlength="26" inputmode="numeric" placeholder="Scan barcode buah" aria-label="Scan barcode buah" aria-describedby="form-error">')}<button type="button" data-session-scan data-scan-queue-add>Scan</button></div>`,
        );
      else
        previousScan.querySelectorAll("input,button").forEach((node) => {
          node.disabled = false;
        });
    } else if (previousScan?.querySelector("[data-session-code]")?.value.trim()) {
      previousScan.querySelectorAll("input,button").forEach((node) => {
        node.disabled = true;
      });
    } else previousScan?.remove();
    queue?.syncSession?.(editable && fruit);
    const barcodesOpen = detail.querySelector(".shipment-barcodes")?.open;
    const barcodePage = detail.querySelector("[data-receive-rows]")?.dataset.page;
    detail.innerHTML = `${!readOnly && status === "completed" ? "<p>Penerimaan terkunci. Koreksi harus dibuka dari Back Office.</p>" : ""}<section class="record-section" aria-label="Jumlah barang"><h3>Jumlah barang</h3>${varianceTable(ctx.getState(), p, { enterQuantities: editable && unitLines.length > 0 })}</section><div data-receiving-barcodes ${fruit ? "" : "hidden"}>${shipmentBarcodes(
      totals.pieces,
      "",
      barcodesOpen,
    )}</div>`;
    body.querySelectorAll("[data-session-quantity]").forEach((button) => {
      button.onclick = () => {
        if (working || queuePending()) return;
        const productId = button.dataset.sessionQuantity;
        const expected = p.expected[productId];
        const unit = expected.unit;
        const saved = p.receiving.quantities?.[productId];
        d.close();
        const next = ctx.modal(
          `Penerimaan · ${e(name(s, "products", productId))}`,
          `<p class="muted">Jumlah pada nota <strong>${num(expected.qty)} ${e(unit)}</strong></p>` +
            field(
              `Jumlah diterima (${unit})`,
              quantityInput('name="qty" autofocus', unit, saved?.qty),
            ) +
            field(
              "Kedaluwarsa (opsional)",
              `<input type="date" name="expiry" min="${e(p.date)}" value="${e(saved?.expiry || "")}">`,
            ),
        );
        next.classList.add("supply-modal");
        const refreshRecovery = bindRecovery(next, ctx, pid, reopen);
        submitSession(
          next,
          ctx,
          pid,
          "receipt_quantity",
          (f) => {
            const state = ctx.getState(),
              pending = loadWorkflowPending(state, pid),
              current = state.receiptPlans.find((x) => x.id === pid);
            if (!current) throw Error("Nota penerimaan tidak lagi tersedia.");
            return {
              planId: pid,
              expectedSessionRevision:
                pending?.action === "receipt_quantity" &&
                pending.payload?.productId === productId
                  ? pending.payload.expectedSessionRevision
                  : current.receiving.revision,
              productId,
              qty: Number(f.elements.qty.value),
              expiry: f.elements.expiry.value || null,
            };
          },
          reopen,
          refreshRecovery,
        );
      };
    });
    const input = body.querySelector("[data-session-code]");
    prepareBarcodeInput(input);
    if (input && !input.dataset.queueBound) {
      input.dataset.queueBound = "true";
      const scan = async () => {
        const code = input.value.trim();
        if (!code || working || !queue) return;
        try {
          if (!/^92\d{24}$/.test(code)) throw Error("Gunakan barcode tracking 26 digit");
          const current = ctx.getState().receiptPlans.find((x) => x.id === pid);
          const pending = loadWorkflowPending(ctx.getState(), pid);
          if (
            pending &&
            !queue.status().rows.some((row) => row.id === pending.payload.id)
          )
            throw Error(
              "Pilih Ulangi untuk menyelesaikan penyimpanan sebelumnya sebelum scan baru.",
            );
          if (current?.receiving.scans.some((row) => row.barcode === code))
            throw Error(`Barcode ${code} sudah tersimpan.`);
          const captured = await captureQueuedBarcode(input, () => queue.enqueue(code));
          // The queue already shows its progress or the blocking label.
          // Rescanning that label must not replace its rejection with "queued".
          feedback.className = "error";
          feedback.textContent =
            captured.duplicate && !queue.status().rows[0]?.error
              ? `Barcode ${code} sudah ada dalam antrean.`
              : "";
          await queue.flush();
        } catch (err) {
          feedback.className = "error";
          feedback.textContent = err.message;
          if (input.value.trim() === code) readyBarcodeInput(input);
        }
      };
      input.addEventListener("keydown", (ev) => {
        const scanSuffix =
          ev.key === "Enter" || (ev.key === "Tab" && !ev.shiftKey && input.value.trim());
        if (scanSuffix && !ev.repeat && !ev.isComposing) {
          ev.preventDefault();
          return scan();
        }
      });
      body.querySelector("[data-session-scan]").addEventListener("click", scan);
    }
    if (editable) {
      if (!actions.parentNode) d.querySelector("form").append(actions);
      if (!actions.querySelector("[data-session-finish]"))
        actions.innerHTML =
          '<button type="button" data-session-pause>Jeda</button><button type="button" class="primary" data-session-finish title="Selesaikan penerimaan">Selesai</button>';
      actions.querySelector("[data-session-pause]").onclick = () => {
        if (working) return;
        if (queuePending()) return pauseScanQueue(d, queue);
        return perform("receipt_pause");
      };
      const finish = actions.querySelector("[data-session-finish]");
      const scannedProducts = new Set(p.receiving.scans.map((scan) => scan.productId));
      finish.disabled = p.lines.some(({ productId }) =>
        p.expected?.[productId]?.unit
          ? !(p.receiving.quantities?.[productId]?.qty > 0)
          : !scannedProducts.has(productId),
      );
      finish.onclick = async () => {
        if (
          !working &&
          !queuePending() &&
          (await confirmAction(
            "Semua barang pada nota sudah diperiksa dan jumlah aktualnya sesuai? Selesaikan penerimaan untuk membukukan stok.",
          ))
        ) {
          return perform("receipt_finish", { confirmed: true });
        }
      };
    } else if (!readOnly && status === "paused") {
      if (!actions.parentNode) d.querySelector("form").append(actions);
      if (!actions.querySelector("[data-session-resume]"))
        actions.innerHTML =
          '<button type="button" class="primary" data-session-resume>Lanjutkan</button>';
      actions.querySelector("[data-session-resume]").onclick = () =>
        perform("receipt_resume");
    } else {
      actions.innerHTML = "";
      actions.remove();
    }
    if (barcodePage)
      detail.querySelector("[data-receive-rows]").dataset.page = barcodePage;
    barcodeRows(
      detail,
      p.receiving.scans,
      (rows) =>
        recordTable(
          ["Barcode", "Produk", "Berat", ...(editable ? ["Aksi"] : [])],
          rows.map((x) => [
            `<code>${e(x.barcode)}</code>`,
            e(name(ctx.getState(), "products", x.productId)),
            `${num(x.grams / 1000)} kg`,
            ...(editable
              ? [
                  `<button type="button" data-session-remove="${e(x.barcode)}" title="Hapus scan">Hapus</button>`,
                ]
              : []),
          ]),
        ),
      (box) => {
        const pending = !!queuePending();
        box.querySelectorAll("[data-session-remove]").forEach((b) => {
          b.disabled = pending;
          b.onclick = async () => {
            if (
              !queuePending() &&
              (await confirmAction("Hapus scan ini dari daftar penerimaan?"))
            )
              perform("receipt_scan_remove", { barcode: b.dataset.sessionRemove });
          };
        });
      },
      true,
    );
  };
  const inChangingRegion = (node) => {
    const summary = body.querySelector("[data-session-summary]");
    for (; node && node !== d; node = node.parentNode)
      if (node === summary || node === detail || node === actions) return true;
    return false;
  };
  const drawLive = () => {
    if (working || inChangingRegion(document.activeElement)) {
      pendingLiveDraw = true;
      updateControls();
      return;
    }
    pendingLiveDraw = false;
    draw();
    recovery();
    updateControls();
  };
  draw();
  bindLiveData(d, s, (fresh) => {
    if (!d.open) return;
    const next = fresh.receiptPlans.find((x) => x.id === pid);
    if (!next) return;
    const changed =
      next.receiving.revision !== p.receiving.revision || next.revision !== p.revision;
    p = next;
    if (changed) drawLive();
  });
  d.addEventListener("focusout", (event) => {
    if (inChangingRegion(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (pendingLiveDraw && d.open) drawLive();
    });
  });
  if (!readOnly) {
    queue = bindScanQueue(d, ctx, {
      kind: "supplier",
      automatic,
      documentId: pid,
      prepare: (entry) => {
        const state = ctx.getState();
        const plan = state.receiptPlans.find((x) => x.id === pid);
        if (!plan || !["open", "reopened"].includes(plan.receiving.status))
          throw Error(
            "Penerimaan terkunci. Periksa dokumen sebelum melanjutkan antrean.",
          );
        return {
          id: entry.id,
          planId: pid,
          barcode: entry.code,
          expectedSessionRevision: plan.receiving.revision,
          ...(state.dataEpoch ? { dataEpoch: state.dataEpoch } : {}),
        };
      },
      reload: (fresh) => {
        p = fresh.receiptPlans.find((row) => row.id === pid);
        draw();
      },
      send: async (payload, scanCtx) => {
        const pending = loadWorkflowPending(ctx.getState(), pid);
        if (pending && pending.payload.id !== payload.id)
          throw Error(
            "Selesaikan pemulihan penyimpanan sebelumnya sebelum melanjutkan antrean scan.",
          );
        await saveWorkflow(ctx.getState(), pid, scanCtx, "receipt_scan", payload);
        const acknowledged = () => {
          const current = ctx.getState().receiptPlans.find((row) => row.id === pid);
          return (
            current?.receiving.revision > payload.expectedSessionRevision &&
            current.receiving.scans.some((row) => row.barcode === payload.barcode)
          );
        };
        // An acknowledged mutation can deliberately reject a stale snapshot.
        // Read only in that case, before preparing the next revision.
        if (!acknowledged()) {
          await ctx.refresh();
          if (!acknowledged())
            throw Error(
              "Scan sudah dikonfirmasi, tetapi data sesi belum terbaru. Periksa hasil penyimpanan lalu kirim ulang antrean yang sama.",
            );
        }
      },
      saved: (code) => {
        p = ctx.getState().receiptPlans.find((x) => x.id === pid);
        if (!p) return;
        draw();
        recovery();
        feedback.className = "positive";
        feedback.textContent = `Barcode ${code} sudah tersimpan.`;
        d.dataset.dirty = String(!!body.querySelector("[data-session-code]")?.value);
      },
      changed: (status) => {
        if (status.error || status.rows[0]?.error) feedback.textContent = "";
        updateControls(status);
      },
    });
    const queueBox = d.querySelector("[data-scan-queue]");
    body.insertBefore(queueBox, detail);
  }
  d.addEventListener("close", () => {
    if (!list) return ctx.render();
    list
      .closest("[data-live-region]")
      ?.dispatchEvent(new CustomEvent("pos-data-refresh", { detail: ctx.getState() }));
  });
  readyBarcodeInput(body.querySelector("[data-session-code]"));
  return d;
}
