import { confirmAction } from "../../shared/confirmation.mjs";
import { prepareBarcodeInput, readyBarcodeInput } from "../perangkat/barcode-scanner.mjs";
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
  submitSession,
  bindRecovery,
  pageActions,
  noteSegments,
} from "../sistem/supply-session-ui.mjs";
import { paymentStage, progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { bindScanQueue } from "./scan-queue-ui.mjs";
import { workspaceEditorMedia } from "../ui/workspace-editor.mjs";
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
  return `<div class="receipt-quantity-entry">${saved ? `<strong>${num(actual)} ${e(unit)}</strong>` : ""}<button type="button" class="receipt-quantity-button${saved ? "" : " primary"}" data-session-quantity="${e(productId)}" aria-label="${e(label + " untuk " + productName)}" aria-haspopup="dialog">${pageIcon("edit")}${label}</button></div>`;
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
  if (!notes.length) return "";
  return `<details class="panel"><summary>Nota dibatalkan (${num(notes.length)})</summary>${table(
    ["Nomor nota / supplier", "Cabang", "Tanggal pembatalan", "Alasan", ""],
    notes.map(
      (p) =>
        `<tr data-progress="cancelled"><td><b>${e(p.invoiceNo)}</b><small>${e(name(s, "suppliers", p.supplierId))}</small></td><td>${e(name(s, "locations", p.storeId))}</td><td>${e(new Date(p.cancelled.at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" }))}</td><td>${e(p.cancelled.reason)}</td><td>${progressButton("cancelled", "note-open", p.id, `nota ${p.invoiceNo}`)}</td></tr>`,
    ),
  )}</details>`;
}
const paymentOptions = [
  { id: "all", name: "Semua" },
  { id: "payable", name: "Tagihan" },
  { id: "settled", name: "Lunas" },
];
const defaultFilters = { payment: "all", period: "", branch: "" };
let filterScope, noteFilters;
function filtersFor(s, store, space) {
  const scope = JSON.stringify([s.me?.userId || s.me?.id, space, store]);
  if (scope !== filterScope) {
    filterScope = scope;
    noteFilters = { ...defaultFilters };
  }
  return noteFilters;
}
function noteFilterPanel(s, filters) {
  const count = Object.keys(defaultFilters).filter(
    (k) => filters[k] !== defaultFilters[k],
  ).length;
  const periods = [
    { id: "", name: "Semua tanggal" },
    { id: "today", name: "Hari ini" },
    { id: "yesterday", name: "Kemarin" },
  ];
  const locations = s.locations || s.stores || [];
  return `<details class="page-filter note-filter"><summary>Filter${count ? ` (${count})` : ""}</summary><form class="panel filter-fields" data-note-filter>
    ${field("Pembayaran", `<select name="payment">${options(paymentOptions, filters.payment)}</select>`)}
    ${field("Periode", `<select name="period">${options(periods, filters.period)}</select>`)}
    ${field("Cabang", `<select name="branch"><option value="">Semua cabang</option>${options(locations, filters.branch)}</select>`)}
    <div class="filter-actions"><button type="button" data-note-reset>Reset filter</button><button type="submit" class="primary">Terapkan</button></div></form></details>`;
}
function scopedNotes(plans, filters) {
  let date = "";
  if (filters.period) {
    const day = new Date(today() + "T00:00:00Z");
    if (filters.period === "yesterday") day.setUTCDate(day.getUTCDate() - 1);
    date = day.toISOString().slice(0, 10);
  }
  return plans.filter(
    (p) =>
      !p.cancelled &&
      (!filters.branch || p.storeId === filters.branch) &&
      (!date || p.date === date),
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
  form.onsubmit = (ev) => {
    ev.preventDefault();
    redraw(Object.fromEntries(new FormData(form)), ".note-filter summary");
  };
  form.querySelector("[data-note-reset]").onclick = () =>
    redraw(defaultFilters, ".note-filter summary");
  const panel = form.closest(".note-filter");
  const summaryToggle = panel.parentElement.querySelector("[data-note-summary-toggle]");
  if (summaryToggle) {
    summaryToggle.onclick = () => {
      panel.open = false;
      const expanded = summaryToggle.getAttribute("aria-expanded") === "true";
      summaryToggle.setAttribute("aria-expanded", String(!expanded));
    };
  }
  panel.ontoggle = () => {
    if (panel.open) summaryToggle?.setAttribute("aria-expanded", "false");
    if (!panel.open)
      for (const k of Object.keys(defaultFilters))
        form.elements[k].value = noteFilters[k];
  };
  document.querySelectorAll('input[name="note-summary-balance"]').forEach((input) => {
    input.onchange = () => {
      if (input.checked)
        redraw({ payment: input.value }, 'input[name="note-summary-balance"]:checked');
    };
  });
}
function supplierNoteSummaryPanel(plans, selectedBalance = "all") {
  const { total, inTransit, payable, settled, unclassified } = supplierNoteSummary(plans);
  const amount = (metric) =>
    metric.amount == null ? "Nilai belum tersedia" : money(metric.amount);
  const count = (metric) => `${num(metric.count)} nota`;
  return `<section class="note-summary" id="supplier-note-summary" aria-label="Ringkasan nota">
    ${noteSegments(
      "note-summary-balance",
      "Pilih nominal pembayaran barang",
      [
        ["all", "Semua"],
        ["payable", "Tagihan"],
        ["settled", "Lunas"],
      ],
      selectedBalance,
    )}
    <div class="note-balances" aria-live="polite">
      <div data-balance="all"><strong>${amount(total)}</strong><small>${count(total)}</small></div>
      <div data-balance="payable"><strong>${amount(payable)}</strong><small>${count(payable)} dengan sisa tagihan</small></div>
      <div data-balance="settled"><strong>${amount(settled)}</strong><small>${count(settled)} lunas</small></div>
    </div>
    <div class="note-totals">
      <div><span>Total nota</span><strong>${count(total)}</strong><small>${amount(total)}</small></div>
      <div><span>Dalam perjalanan</span><strong>${count(inTransit)}</strong><small>${amount(inTransit)}</small></div>
    </div>
    <small class="note-scope">Nilai barang di luar ongkir</small>
    <p class="notice" data-note-summary-warning ${unclassified ? "" : "hidden"}>Tagihan dan Lunas hanya mencakup nota dengan data pembayaran lengkap. Periksa ${num(unclassified)} nota lainnya.</p>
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
  return `<section class="panel note-list-panel"><h3>Daftar nota</h3>${officeNoteRows(s, plans, extraAction)}</section>`;
}
export function officeNoteOverview(s, source, store, space, extraAction) {
  const filters = filtersFor(s, store, space);
  const plans = scopedNotes(source, filters);
  const visible =
    filters.payment === "all"
      ? plans
      : plans.filter((p) => invoiceGroup(p) === filters.payment);
  const summary = supplierNoteSummaryPanel(plans, filters.payment);
  return `<div class="supplier-note-controls page-filter">${noteFilterPanel(s, filters)}
    <button type="button" data-note-summary-toggle aria-expanded="false" aria-controls="supplier-note-summary">Ringkasan nota</button>
    ${summary}</div>${officeNoteList(s, visible, extraAction)}`;
}
export function receivingPage(s, store, space) {
  if (backOffice(s, space)) {
    return `<section class="supply-workspace note-office supplier-note-office">
      <header class="note-heading"><h2>${s.branchStockVersion >= 132 ? "Nota supplier" : "Nota barang masuk gudang"}</h2>
        ${pageActions('<button type="button" class="primary" data-note-new><span aria-hidden="true">+</span> Buat nota</button>', '<button type="button" data-supply-refresh>Perbarui</button><button type="button" data-legacy-labels>Registrasi barcode stok lama</button>', "Tindakan nota lainnya")}</header>
      ${officeNoteOverview(s, s.receiptPlans || [], store, space)}<div data-note-cancelled>${cancelledNotes(s)}</div>
    </section>`;
  }
  return `<section class="supply-workspace"><div class="supply-hero"><div><span class="supply-eyebrow">PENERIMAAN SUPPLIER</span><h2>Penerimaan & penimbangan</h2><p>Pilih nota untuk mencatat jumlah barang dan memindai label buah.</p></div><div class="toolbar"><button type="button" data-supply-refresh data-editor-list-refresh>Perbarui</button></div></div><section class="panel" data-supplier-receipts>${receivingRows(s, store)}</section></section>`;
}
function receivingRows(s, store) {
  const plans = (s.receiptPlans || []).filter((p) => p.storeId === store);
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
function markReceiptRow(list, planId) {
  for (const button of list.querySelectorAll("[data-session-open]")) {
    if (button.dataset.sessionOpen === planId)
      button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}
// Keep a dismissal for this visit, including live refreshes and page redraws.
let receiptVisit;
export function bindReceiptPreview(s, store, view, ctx) {
  receiptVisit?.detach?.();
  const list =
    view === "supplierNotes" &&
    ctx.workspace === "store" &&
    document.querySelector("[data-supplier-receipts]");
  if (!list) {
    receiptVisit = null;
    return;
  }
  const scope = JSON.stringify([s.me?.userId || s.me?.id, s.dataEpoch, store]);
  if (receiptVisit?.scope !== scope) receiptVisit = { scope, opened: false };
  const visit = receiptVisit;
  const media = workspaceEditorMedia();
  const sync = () => {
    if (!list.isConnected || receiptVisit !== visit) return;
    const current = document.querySelector("dialog[open][data-receiving-plan]");
    markReceiptRow(list, current?.dataset.receivingPlan);
    if (visit.opened || !media.matches || document.querySelector("dialog[open]")) return;
    const first = list.querySelector("[data-session-open]");
    if (!first) return;
    first.focus({ preventScroll: true });
    openReceivingSession(ctx.getState(), first.dataset.sessionOpen, ctx, false, {
      automatic: true,
    });
  };
  media.addEventListener("change", sync);
  visit.detach = () => media.removeEventListener("change", sync);
  queueMicrotask(sync);
  return sync;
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
      const list = root.querySelector(".note-list-panel");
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
      for (const [key, metric, suffix] of [
        ["all", summary.total, "nota"],
        ["payable", summary.payable, "nota dengan sisa tagihan"],
        ["settled", summary.settled, "nota lunas"],
      ]) {
        const row = root.querySelector(`[data-balance="${key}"]`);
        if (row) {
          row.querySelector("strong").textContent = amount(metric);
          row.querySelector("small").textContent = `${num(metric.count)} ${suffix}`;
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
  section.innerHTML = `<h3>Nota supplier & hasil penerimaan</h3><p>${receiptBadge(p)}</p>${varianceTable(s, p)}<p class="muted">Penyusutan = (kg nota − kg aktual) ÷ kg nota × 100%. Selisih positif berarti kekurangan; negatif berarti kelebihan. Hasil final setelah penerimaan selesai.</p><div class="toolbar"><button type="button" data-expected-edit>Koreksi jumlah pada nota</button>${p.receiving?.status === "completed" ? '<button type="button" data-receipt-reopen>Buka ulang penerimaan</button>' : ""}<button type="button" data-receiving-view>Lihat detail penerimaan</button></div>`;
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
  const d = ctx.modal(
    `Penerimaan · ${e(p.invoiceNo)}`,
    "<div data-receiving-session><div data-session-header></div><div data-session-detail></div></div>",
  );
  d.dataset.receivingPlan = pid;
  const list =
    ctx.workspace === "store" && document.querySelector("[data-supplier-receipts]");
  if (list && receiptVisit) {
    receiptVisit.opened = true;
    markReceiptRow(list, pid);
  }
  d.classList.add("supply-modal", "detail-dialog", "receiving-session-dialog");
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
  const updateControls = ({ pending = false } = queue?.status() || {}) => {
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
    if (pause) pause.disabled = blocked || !editable;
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
    let summary = header.querySelector("[data-session-summary]");
    if (!summary) {
      summary = document.createElement("div");
      summary.dataset.sessionSummary = "";
      header.prepend(summary);
    }
    summary.innerHTML = `<div class="receipt-session-heading"><p class="muted">${e(name(s, "suppliers", p.supplierId))} · ${e(p.date)}</p><div class="receipt-session-status">${receiptBadge(p)}<span>${receivedSummary(p)}${unitLines.length ? "" : " tersimpan"}</span></div></div><section class="receipt-session-section" aria-label="Jumlah barang"><h3>Jumlah barang</h3>${varianceTable(ctx.getState(), p, { enterQuantities: editable && unitLines.length > 0 })}</section>`;
    if (editable && fruit) {
      if (!previousScan)
        header.insertAdjacentHTML(
          "beforeend",
          '<div class="supply-scan"><input data-session-code data-scan-queue-input autocomplete="off" maxlength="26" inputmode="numeric" placeholder="Scan barcode buah" aria-label="Scan barcode buah" aria-describedby="form-error"><button type="button" data-session-scan data-scan-queue-add>Scan</button></div>',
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
    detail.innerHTML = `${editable && fruit ? '<p class="muted">Scan berikutnya dapat langsung dilanjutkan. Barcode menunggu di antrean sampai dikonfirmasi server; satu label untuk satu buah.</p>' : ""}${!readOnly && status === "completed" ? "<p>Penerimaan terkunci. Koreksi harus dibuka dari Back Office.</p>" : ""}<section class="receipt-session-section" ${fruit ? "" : "hidden"} data-receiving-barcodes aria-label="Barcode tersimpan"><h3>Barcode tersimpan (${totals.pieces})</h3>${recordTable(
      ["Barcode", "Produk", "Berat", ...(editable ? ["Aksi"] : [])],
      p.receiving.scans
        .slice()
        .reverse()
        .map((x) => [
          `<code>${e(x.barcode)}</code>`,
          e(name(ctx.getState(), "products", x.productId)),
          `${num(x.grams / 1000)} kg`,
          ...(editable
            ? [
                `<button type="button" data-session-remove="${e(x.barcode)}">Hapus scan</button>`,
              ]
            : []),
        ]),
    )}</section>`;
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
              "Selesaikan Kirim ulang penyimpanan sebelumnya sebelum menambah scan baru.",
            );
          if (current?.receiving.scans.some((row) => row.barcode === code))
            throw Error(`Barcode ${code} sudah tersimpan.`);
          const captured = await queue.enqueue(code);
          if (input.value.trim() === code) input.value = "";
          if (!input.value) readyBarcodeInput(input);
          feedback.className = "muted";
          feedback.textContent = captured.duplicate
            ? `Barcode ${code} sudah ada dalam antrean.`
            : `Barcode ${code} masuk antrean.`;
          await queue.flush();
        } catch (err) {
          feedback.className = "error";
          feedback.textContent = err.message;
          readyBarcodeInput(input);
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
          '<button type="button" data-session-pause>Jeda</button><button type="button" class="primary" data-session-finish>Selesai</button>';
      actions.querySelector("[data-session-pause]").onclick = () =>
        perform("receipt_pause");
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
    body.querySelectorAll("[data-session-remove]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (
            !queuePending() &&
            (await confirmAction("Hapus scan ini dari daftar penerimaan?"))
          )
            perform("receipt_scan_remove", { barcode: b.dataset.sessionRemove });
        }),
    );
  };
  const inChangingRegion = (node) => {
    const summary = header.querySelector("[data-session-summary]");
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
      send: async (payload) => {
        const pending = loadWorkflowPending(ctx.getState(), pid);
        if (pending && pending.payload.id !== payload.id)
          throw Error(
            "Selesaikan pemulihan penyimpanan sebelumnya sebelum melanjutkan antrean scan.",
          );
        await saveWorkflow(ctx.getState(), pid, ctx, "receipt_scan", payload);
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
              "Scan sudah dikonfirmasi, tetapi data sesi belum terbaru. Perbarui status lalu kirim ulang antrean yang sama.",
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
      changed: updateControls,
    });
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
