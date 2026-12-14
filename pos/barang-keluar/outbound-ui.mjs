import { barcodeField } from "../ui/barcode-field.mjs";
import { filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { warehouseEnabled } from "../sistem/warehouse-flow.mjs";
import { isWarehouseDocument } from "../sistem/workspaces.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";
import { wholesaleRates, wholesaleRateRows } from "./wholesale-scan.mjs";
import { bindScanQueue } from "../barang-masuk/scan-queue-ui.mjs";
import { wholesaleScanner, bindWholesaleScanner } from "./wholesale-scan-ui.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import { prepareBarcodeInput, readyBarcodeInput } from "../perangkat/barcode-scanner.mjs";
import { fruitBatchCosts } from "../barang-masuk/supplier-notes.mjs";
import { escape as e, id, num, money, today } from "../sistem/core.mjs";
import {
  backOffice,
  canPrepareWholesale,
  outboundStatuses,
  shipmentProgress,
  outboundBatches,
  outboundRateRows,
  outboundBalance,
  saveWorkflow,
  loadWorkflowPending,
  invoicePeriod,
  invoicePeriods,
  invoiceDate,
  invoicePaymentStatus,
  outboundInvoiceView,
  loadInvoiceFilters,
  saveInvoiceFilters,
} from "../sistem/warehouse-workflow.mjs";
import {
  field,
  workflowList,
  noteFigures,
  documentSectionTabs,
  bindDocumentSections,
  recordTable,
  name,
  options,
  sessionDialog,
  shipmentHeading,
  shipmentBarcodes,
  barcodeRows,
  submitSession,
  bindRecovery,
} from "../sistem/supply-session-ui.mjs";
import { paymentStage, progressBadge, progressButton } from "../ui/progress-ui.mjs";

function invoiceScope(s, store, space, kind = null) {
  const bo = backOffice(s, space);
  return {
    bo,
    orders: (s.outboundOrders || []).filter(
      (o) =>
        (bo || o.sourceId === store) &&
        (!kind ||
          (kind === "legacy"
            ? isWarehouseDocument(s, o)
            : o.kind === kind && !isWarehouseDocument(s, o))),
    ),
  };
}
function branchWholesale(s, o) {
  return (
    s.wholesaleApprovalVersion >= 164 &&
    o.kind === "wholesale" &&
    (s.locations || s.stores).some(
      (place) => place.id === o.sourceId && place.locationType === "store",
    )
  );
}
function statusLabel(s, o) {
  if (branchWholesale(s, o)) {
    if (o.status === "packing") return "Disiapkan cabang";
    if (o.status === "ready") return "Menunggu persetujuan admin";
    if (o.status === "dispatched") return "Barang keluar";
  }
  return outboundStatuses[o.status] || o.status;
}
function outboundContents(o) {
  const parts = [];
  if (o.items.length || !o.rates?.some((r) => r.kind === "unit"))
    parts.push(
      `${num(o.items.length)} butir / ${num(o.items.reduce((sum, i) => sum + i.grams, 0) / 1000)} kg`,
    );
  const totals = new Map();
  for (const r of o.rates || [])
    if (r.kind === "unit" && r.qty != null)
      totals.set(r.unit, (totals.get(r.unit) || 0) + Number(r.qty));
  for (const [unit, qty] of totals) parts.push(`${num(qty)} ${e(unit)}`);
  return parts.join(" · ");
}
function invoiceTable(s, rows, bo, group, compact = false) {
  return workflowList(
    rows.map((o) => {
      const transfer = s.transfers?.find((t) => t.id === o.id),
        balance = bo ? outboundBalance(o) : null;
      const cancelled = group === "cancelled",
        payment = invoicePaymentStatus(o);
      const status = cancelled
        ? "Dibatalkan"
        : transfer?.status === "received"
          ? "Diterima toko"
          : statusLabel(s, o);
      const progress = shipmentProgress(o.status, {
        transferStatus: cancelled ? "cancelled" : transfer?.status,
        hasPacking: o.items.length,
        wholesale: o.kind === "wholesale",
      });
      const destination =
        o.kind === "transfer" ? name(s, "locations", o.targetId) : o.buyer?.name;
      const title = o.invoiceNo || (cancelled ? "Dokumen dibatalkan" : "Belum terbit");
      const paymentLabel = {
        paid: "Lunas",
        partial: "Dibayar sebagian",
        unpaid: "Belum dibayar",
        unknown: "Nilai belum tersedia",
      }[payment];
      const showPayment = bo && group === "issued";
      if (compact) {
        const label = showPayment ? paymentLabel : status;
        const tone = showPayment
          ? { paid: "done", partial: "active", unpaid: "pending", unknown: "attention" }[
              payment
            ]
          : progress;
        const reference =
          group === "delivery"
            ? o.deliveryNo
            : o.invoiceNo || o.deliveryNo || o.id.slice(0, 8);
        return {
          title: destination || "Pembeli wholesale",
          detail: [
            reference,
            name(s, s.locations ? "locations" : "stores", o.sourceId),
            invoiceDate(
              group === "issued" || group === "delivery" ? o.issuedAt : o.createdAt,
            ),
          ]
            .filter(Boolean)
            .join(" · "),
          progress,
          badge:
            (showPayment && payment !== "unknown"
              ? `<b>${money(balance.total)}</b>`
              : "") + progressBadge(tone, label),
          action: progressButton(
            progress,
            "outbound-open",
            o.id,
            `nota ${reference} · ${destination || ""} · ${label}`,
          ),
        };
      }
      return {
        title,
        detail: [
          destination,
          branchWholesale(s, o) ? name(s, "locations", o.sourceId) : "",
          invoiceDate(group === "issued" ? o.issuedAt : o.createdAt),
          o.deliveryNo || o.id.slice(0, 8),
        ]
          .filter(Boolean)
          .join(" · "),
        progress,
        badge:
          showPayment && o.total != null
            ? `<b>${money(balance.total)}</b>`
            : progressBadge(progress, status),
        action:
          showPayment && o.total != null
            ? `<button type="button" class="progress-open" data-outbound-open="${e(o.id)}" aria-label="Buka ${e(title)} · ${e(paymentLabel)}">${progressBadge({ paid: "done", partial: "active", unpaid: "pending", unknown: "attention" }[payment], paymentLabel)}</button>`
            : progressButton(progress, "outbound-open", o.id, title),
      };
    }),
  );
}
function invoiceSummary(view) {
  const ready = view.summary && !view.summary.incomplete;
  return `<div class="supply-stats outbound-summary">${[
    ["total", "Total nota aktif", `${num(view.activeCount)} invoice dalam periode`],
    ["paid", "Sudah dibayar", "Pembayaran tercatat untuk invoice periode ini"],
    ["remaining", "Sisa tagihan", "Total nota aktif dikurangi pembayaran"],
  ]
    .map(
      ([key, label, hint]) =>
        `<article class="supply-stat"><span>${label}</span><strong data-invoice-total="${key}">${ready ? money(view.summary[key]) : "—"}</strong><small>${e(hint)}</small></article>`,
    )
    .join(
      "",
    )}</div>${view.summary?.incomplete ? '<p class="notice" data-feedback="error">Nilai invoice belum lengkap. Perbarui data untuk menghitung ringkasan.</p>' : ""}`;
}
function invoiceSection(s, view, bo, group) {
  const titles = {
    issued: "Sudah diterbitkan",
    drafts: "Belum diterbitkan",
    cancelled: "Dibatalkan",
  };
  const hint =
    group === "issued"
      ? `${num(view.issued.length)} dari ${num(view.activeCount)} invoice aktif dalam periode ditampilkan.`
      : group === "drafts"
        ? "Semua dokumen yang masih disiapkan atau menunggu penerbitan."
        : "Semua dokumen dibatalkan, termasuk yang belum memiliki nomor invoice.";
  return `<div class="outbound-table-heading"><h3>${titles[group]}</h3><span class="supply-badge">${num(view[group].length)}</span></div><p class="muted">${e(hint)}</p>${invoiceTable(s, view[group], bo, group)}`;
}
function wholesaleSummary(view, payment, expanded = false) {
  const ready = view.summary && !view.summary.incomplete;
  const amount = (key) => (ready ? money(view.summary[key]) : "—");
  const label = {
    all: "invoice terbit",
    unpaid: "invoice dengan sisa tagihan",
    paid: "invoice lunas",
  }[payment];
  return noteFigures(
    "wholesale",
    `<span><strong ${payment === "all" ? 'data-invoice-total="total"' : ""}>${ready ? money(view.selectedAmount) : "—"}</strong><small>${num(view.issued.length)} ${label}</small></span>`,
    `
    <div class="note-totals">
      <div><span>Sudah dibayar</span><strong data-invoice-total="paid">${amount("paid")}</strong></div>
      <div><span>Sisa tagihan</span><strong data-invoice-total="remaining">${amount("remaining")}</strong></div>
    </div>
    ${payment === "all" ? "" : `<small class="note-scope">Total ${num(view.activeCount)} invoice dalam periode ini · <b data-invoice-total="total">${amount("total")}</b></small>`}
    ${view.summary?.incomplete ? '<p class="notice" data-feedback="error">Nilai invoice belum lengkap. Perbarui data untuk menghitung ringkasan.</p>' : ""}`,
    expanded,
  );
}

function wholesaleGroup(s, view, bo, group) {
  const rows = view[group];
  if (group === "drafts" && !rows.length) return "";
  const heading = {
    drafts: "Dalam proses",
    issued: "Daftar invoice",
    cancelled: "Nota wholesale dibatalkan",
    delivery: "Surat jalan wholesale",
  }[group];
  const empty = {
    cancelled: "Belum ada nota wholesale yang dibatalkan.",
    delivery: "Belum ada surat jalan wholesale.",
  }[group];
  const list =
    !rows.length && empty
      ? `<p class="empty">${empty}</p>`
      : invoiceTable(s, rows, bo, group, true);
  return `<section class="panel note-list-panel"><h3>${heading}</h3>${list}</section>`;
}
function wholesaleDeliveries(orders, cancelled) {
  const voided = new Set(cancelled.map((o) => o.id));
  return orders
    .filter((o) => o.deliveryNo && !voided.has(o.id))
    .sort((a, b) =>
      String(b.issuedAt || b.createdAt || "").localeCompare(
        String(a.issuedAt || a.createdAt || ""),
      ),
    );
}

function invoiceFilterControl(filters) {
  return filterControlContent(
    Number(filters.period !== "all") + Number(filters.payment !== "all"),
  );
}
const invoiceSections = new Map();
export function outboundPage(s, store, space, kind = null, showCreate = true) {
  const { bo, orders } = invoiceScope(s, store, space, kind),
    filters = loadInvoiceFilters(s, store, space);
  const view = outboundInvoiceView(orders, filters, today(), {
    finance: bo,
    transfers: s.transfers,
  });
  const filterPanel = `<section class="panel outbound-filter-panel" aria-label="Filter invoice terbit"><div class="outbound-filters filter-fields">${field(
    "Periode",
    `<select data-invoice-period>${Object.entries(invoicePeriods)
      .map(
        ([k, v]) =>
          `<option value="${k}" ${filters.period === k ? "selected" : ""}>${v}</option>`,
      )
      .join("")}</select>`,
  )}${bo ? field("Status pembayaran", `<select data-invoice-payment><option value="all" ${filters.payment === "all" ? "selected" : ""}>Semua pembayaran</option><option value="paid" ${filters.payment === "paid" ? "selected" : ""}>Lunas</option><option value="unpaid" ${filters.payment === "unpaid" ? "selected" : ""}>Belum lunas / sebagian</option></select>`) : ""}<div class="filter-fields filter-field-wide" data-invoice-dates ${filters.period !== "custom" ? "hidden" : ""}>${field("Tanggal awal", `<input data-invoice-from type="date" value="${e(view.period.from)}">`)}${field("Tanggal akhir", `<input data-invoice-to type="date" value="${e(view.period.to)}">`)}</div><div class="filter-actions"><button type="button" data-invoice-reset>Reset</button><button type="button" class="primary" data-invoice-apply>Terapkan</button></div><p class="error" data-invoice-error role="alert">${e(view.period.error)}</p><p class="muted">Periode hanya menyaring invoice yang sudah terbit (WIB).${bo ? " Total pembayaran dan sisa tagihan mencakup semua invoice dalam periode ini." : ""}</p></div><p class="notice" data-feedback="error" data-invoice-missing-dates ${view.missingDates ? "" : "hidden"}>${num(view.missingDates)} invoice belum memiliki tanggal terbit yang valid. Invoice tersebut hanya muncul pada Semua periode.</p></section>`;
  const filter = `<details class="page-filter note-filter" name="wholesale-options" data-document-for="notes" data-invoice-filters><summary class="filter-trigger">${invoiceFilterControl(filters)}</summary>${filterPanel}</details>`;
  if (kind === "wholesale") {
    view.delivery = wholesaleDeliveries(orders, view.cancelled);
    return `<section class="supply-workspace note-office outgoing-notes" id="wholesale-notes" data-note-pane="wholesale" data-outbound-page data-outbound-kind="wholesale">
        <div class="note-toolbar document-toolbar">${documentSectionTabs()}${filter}</div>
        ${bo ? `<section class="note-summary" aria-label="Ringkasan wholesale" data-invoice-summary data-document-for="notes">${wholesaleSummary(view, filters.payment)}</section>` : ""}
      <div data-note-section="notes" class="outgoing-notes">
      ${["drafts", "issued"].map((group) => `<div data-invoice-table="${group}">${wholesaleGroup(s, view, bo, group)}</div>`).join("")}
      </div>
      ${["cancelled", "delivery"].map((group) => `<div data-note-section="${group}" data-invoice-table="${group}" hidden>${wholesaleGroup(s, view, bo, group)}</div>`).join("")}
      ${showCreate && bo && warehouseEnabled(s) && s.stores?.length ? '<footer class="page-action-row"><button class="primary" type="button" data-outbound-new="wholesale" title="Buat nota">Buat</button></footer>' : ""}
    </section>`;
  }
  const legacy = kind === "legacy";
  return `<section class="supply-workspace" data-outbound-page data-outbound-kind="${legacy ? "legacy" : "all"}">
    ${legacy ? "" : `<div class="supply-hero"><h2>Transfer toko & invoice wholesale</h2></div>`}<section class="note-summary"><div class="note-toolbar document-toolbar">
      <div class="view-tabs segmented-control note-document-tabs" role="group" aria-label="Daftar invoice">
        ${[
          ["issued", "Invoice"],
          ["drafts", "Proses"],
          ["cancelled", "Dibatalkan"],
        ]
          .map(
            ([key, label]) =>
              `<button type="button" data-invoice-tab="${key}" aria-pressed="${key === "issued"}">${label}</button>`,
          )
          .join("")}
      </div>${filter}
    </div>${bo ? `<div data-invoice-summary aria-live="polite">${invoiceSummary(view)}</div>` : ""}</section>${["issued", "drafts", "cancelled"].map((group) => `<section class="panel outbound-table-panel" data-invoice-table="${group}" ${group === "issued" ? "" : "hidden"} aria-label="${{ issued: "Invoice sudah diterbitkan", drafts: "Dokumen belum diterbitkan", cancelled: "Dokumen dibatalkan" }[group]}">${invoiceSection(s, view, bo, group)}</section>`).join("")}${!legacy && bo && showCreate ? '<footer class="page-action-row"><button type="button" class="primary" data-outbound-new="" title="Transaksi baru">Buat</button></footer>' : ""}</section>`;
}
export function bindOutboundPage(s, store, context) {
  const ctx = { ...context, activeStoreId: store };
  for (const button of document.querySelectorAll(".home-work [data-outbound-open]")) {
    button.onclick = () => {
      const state = ctx.getState();
      const order = state.outboundOrders?.find(
        (o) => o.id === button.dataset.outboundOpen,
      );
      if (!order || state.stockDemo || !branchWholesale(state, order)) return;
      if (
        !backOffice(state, ctx.workspace) &&
        (order.sourceId !== store || !canPrepareWholesale(state, ctx.workspace))
      )
        return;
      openOutbound(state, order.id, ctx);
    };
  }
  const root = document.querySelector("[data-outbound-page]");
  if (!root) return;
  let filters = loadInvoiceFilters(s, store, ctx.workspace);
  const period = root.querySelector("[data-invoice-period]"),
    from = root.querySelector("[data-invoice-from]"),
    to = root.querySelector("[data-invoice-to]"),
    payment = root.querySelector("[data-invoice-payment]");
  const kind = root.dataset.outboundKind === "all" ? null : root.dataset.outboundKind;
  const compact = kind === "wholesale";
  const panel = root.querySelector("[data-invoice-filters]");
  if (compact) {
    bindDocumentSections(root, s, store, ctx.workspace);
  } else {
    const scope = JSON.stringify([
      s.me?.userId || s.me?.id,
      s.dataEpoch,
      store,
      ctx.workspace,
      kind,
    ]);
    const tabs = root.querySelectorAll("[data-invoice-tab]");
    const selectSection = (section) => {
      invoiceSections.set(scope, section);
      for (const tab of tabs)
        tab.setAttribute("aria-pressed", String(tab.dataset.invoiceTab === section));
      for (const table of root.querySelectorAll("[data-invoice-table]"))
        table.hidden = table.dataset.invoiceTable !== section;
      panel.hidden = section !== "issued";
      const summary = root.querySelector("[data-invoice-summary]");
      if (summary) summary.hidden = panel.hidden;
    };
    selectSection(invoiceSections.get(scope) || "issued");
    for (const tab of tabs) tab.onclick = () => selectSection(tab.dataset.invoiceTab);
  }
  const draw = (current, updateControls) => {
    const { bo, orders } = invoiceScope(current, store, ctx.workspace, kind);
    const view = outboundInvoiceView(orders, filters, today(), {
      finance: bo,
      transfers: current.transfers,
    });
    if (updateControls) {
      period.value = filters.period;
      root.querySelector("[data-invoice-dates]").hidden = period.value !== "custom";
      from.value = view.period.from;
      to.value = view.period.to;
      if (payment) payment.value = filters.payment;
      for (const control of [period, payment])
        control?.dispatchEvent(new Event("select-sync"));
      if (panel) {
        panel.querySelector("summary").innerHTML = invoiceFilterControl(filters);
        panel.open = Boolean(view.period.error);
      }
    }
    root.querySelector("[data-invoice-error]").textContent = view.period.error;
    const missing = root.querySelector("[data-invoice-missing-dates]");
    missing.hidden = !view.missingDates;
    missing.textContent = `${num(view.missingDates)} invoice belum memiliki tanggal terbit yang valid. Invoice tersebut hanya muncul pada Semua periode.`;
    const summary = root.querySelector("[data-invoice-summary]");
    if (summary)
      summary.innerHTML = bo
        ? compact
          ? wholesaleSummary(
              view,
              filters.payment,
              summary.querySelector("details")?.open,
            )
          : invoiceSummary(view)
        : "";
    if (compact) view.delivery = wholesaleDeliveries(orders, view.cancelled);
    for (const section of root.querySelectorAll("[data-invoice-table]")) {
      const group = section.dataset.invoiceTable;
      section.innerHTML = compact
        ? wholesaleGroup(current, view, bo, group)
        : invoiceSection(current, view, bo, group);
    }
  };
  const save = () => {
    filters = saveInvoiceFilters(ctx.getState(), store, ctx.workspace, filters);
    draw(ctx.getState(), true);
  };
  if (compact)
    bindLiveData(root, s, (fresh) => {
      if (
        !document.querySelector(
          'dialog[open][data-scan-queue-pending="true"] [data-wholesale-scan]',
        )
      )
        draw(fresh, false);
    });
  period.onchange = () => {
    root.querySelector("[data-invoice-dates]").hidden = period.value !== "custom";
    const range = invoicePeriod(
      { period: period.value, from: from.value || today(), to: to.value || today() },
      today(),
    );
    from.value = range.from;
    to.value = range.to;
  };
  from.onchange = to.onchange = () => {
    period.value = "custom";
    period.dispatchEvent(new Event("select-sync"));
  };
  root.querySelector("[data-invoice-apply]").onclick = () => {
    filters = {
      period: period.value,
      payment: payment?.value ?? "all",
      from: from.value,
      to: to.value,
    };
    save();
  };
  root.querySelector("[data-invoice-reset]").onclick = () => {
    filters = { period: "all", payment: "all", from: "", to: "" };
    save();
  };
  root.addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-outbound-open]");
    if (button)
      openOutbound(
        ctx.getState(),
        button.dataset.outboundOpen,
        ctx,
        button.hasAttribute("data-opening-preview"),
      );
  });
}
function batchLabel(s, lot) {
  return [
    lot.invoiceNo,
    name(s, "suppliers", lot.supplierId),
    lot.date,
    lot.id.slice(0, 8),
  ]
    .filter(Boolean)
    .join(" · ");
}
function batchCostInfo(lot) {
  if (!lot) return "";
  if (lot.available.qty != null)
    return `Modal/${e(lot.unit)} <b>${lot.unitCost == null ? "Belum tersedia" : money(lot.unitCost)}</b><br>Siap dikirim ${num(lot.available.qty)} ${e(lot.unit)}`;
  const { perKg, perPiece } = fruitBatchCosts(lot);
  const value = (cost) => (cost == null ? "Belum tersedia" : money(cost));
  return `Modal/kg <b>${value(perKg)}</b> · Modal rata-rata/butir <b>${value(perPiece)}</b><br>Siap dikirim ${num(lot.available.grams / 1000)} kg · ${num(lot.available.pieces)} butir`;
}
export function openOutboundForm(s, store, ctx, o, defaultKind = null) {
  if (!backOffice(s, ctx.workspace)) return;
  if (!(s.outboundBatchVersion >= 126)) {
    ctx.toast("Pasang SQL batch barang keluar 126 lalu muat ulang POS.", "error");
    return;
  }
  const locations = s.locations || s.stores;
  const branchStock =
    (s.branchStockVersion >= 132 || s.branchNoteVersion >= 135) &&
    (!o?.sourceId ||
      locations.find((place) => place.id === o.sourceId)?.locationType === "store");
  const bySku =
    branchStock && s.wholesaleApprovalVersion >= 164 && (!o || o.kind === "wholesale");
  const estimates =
    bySku &&
    s.wholesaleEstimateVersion >= 165 &&
    (!o || Object.hasOwn(o.rates[0] || {}, "estimateQty"));
  const wh = branchStock
      ? locations.find(
          (x) => x.locationType === "store" && x.id === (o?.sourceId || store),
        ) || locations.find((x) => x.locationType === "store")
      : locations.find(
          (x) => x.locationType === "warehouse" && x.id === (o?.sourceId || store),
        ) || locations.find((x) => x.locationType === "warehouse"),
    products = s.products.filter(
      (p) =>
        p.stockUnit === "kg_butir" ||
        (s.outboundBatchVersion >= 131 &&
          ["kg", "g", "ml", "pcs", "porsi"].includes(p.stockUnit) &&
          (estimates ||
            p.itemType !== "recipe" ||
            s.unitLots?.some(
              (l) => l.storeId === wh?.id && l.productId === p.id && l.qty > 0,
            ))),
    ),
    stores = locations.filter((x) => x.locationType === "store");
  if (!wh || !products.length) {
    ctx.toast(
      branchStock
        ? "Pilih cabang dengan stok siap jual terlebih dahulu."
        : "Lengkapi gudang dan master barang terlebih dahulu.",
      "neutral",
    );
    return;
  }
  let sourceId = o?.sourceId || wh.id;
  let batches = outboundBatches(s, sourceId, o?.id);
  const isFruit = (product) => product.stockUnit === "kg_butir";
  const newRow = (p) =>
    p
      ? {
          productId: p.id,
          sourceLotId: "",
          unit: isFruit(p) ? "kg" : p.stockUnit,
          price: "",
          ...(isFruit(p) ? {} : { kind: "unit", qty: "" }),
        }
      : { productId: "", unit: "", price: "" };
  const supportsWholesaleUnits = s.wholesaleUnitVersion >= 161;
  const formProducts =
    (o?.kind || defaultKind) === "wholesale" && !supportsWholesaleUnits
      ? products.filter(isFruit)
      : products;
  if (!formProducts.length) {
    ctx.toast("Belum ada produk buah untuk nota wholesale.", "error");
    return;
  }
  const initialProduct =
    formProducts.find((p) => batches.some((l) => l.productId === p.id)) ||
    formProducts[0];
  const key = o?.id || id(),
    rows = o
      ? bySku
        ? wholesaleRateRows(o.rates)
        : outboundRateRows(o)
      : [newRow(estimates ? null : initialProduct)];
  const d = ctx.modal(
    o
      ? "Edit dokumen & harga"
      : defaultKind === "wholesale"
        ? "Buat nota wholesale"
        : "Transaksi barang keluar",
    `<div class="form-grid">${
      branchStock
        ? field(
            "Cabang asal stok",
            `<select name="sourceId" required>${options(
              locations.filter((x) => x.locationType === "store"),
              sourceId,
            )}</select>`,
          )
        : ""
    }${branchStock ? '<input type="hidden" name="kind" value="wholesale">' : field("Jenis transaksi", `<select name="kind"><option value="transfer" ${(o?.kind || defaultKind) !== "wholesale" ? "selected" : ""}>Transfer ke toko Maniac Duren</option><option value="wholesale" ${(o?.kind || defaultKind) === "wholesale" ? "selected" : ""}>Penjualan wholesale</option></select>`)}${field("Toko tujuan", `<select name="targetId">${options(stores, o?.targetId)}</select>`)}${field("Nama pembeli", `<input name="buyerName" maxlength="150" value="${e(o?.buyer?.name || "")}">`)}${field("Telepon pembeli", `<input name="phone" maxlength="50" value="${e(o?.buyer?.phone || "")}">`)}${field("Alamat pembeli", `<textarea name="address" maxlength="500">${e(o?.buyer?.address || "")}</textarea>`)}${field("Pengantar / kendaraan", `<input name="carrier" maxlength="150" value="${e(o?.carrier || "")}" required>`)}${branchStock ? '<input type="hidden" name="paymentMode" value="pending">' : field("Pilihan pembayaran", `<select name="paymentMode"><option value="pending" ${o?.paymentMode !== "paid" ? "selected" : ""}>Gantung invoice / piutang</option><option value="paid" ${o?.paymentMode === "paid" ? "selected" : ""}>Bayar langsung saat invoice terbit</option></select>`)}</div><h3>${bySku ? "Produk dan harga jual" : "Batch dan harga transaksi"}</h3><div data-outbound-rates></div><button type="button" data-rate-add title="${bySku ? "Tambah produk" : "Tambah produk atau batch"}">Tambah</button>${field("Catatan", `<textarea name="note" maxlength="500">${e(o?.note || "")}</textarea>`)}<p class="muted">${estimates ? "Estimasi hanya panduan untuk toko. Berat hasil scan dan jumlah aktual yang disiapkan menentukan nilai invoice dan stok keluar." : bySku ? "Isi harga jual buah per kg. Cabang memindai setiap butir untuk menentukan berat dan batch. Setelah admin menyetujui, stok keluar dan invoice terbit." : "Pilih batch asal dan isi harga jual. Petugas menyiapkan barang sesuai dokumen."}</p>`,
  );
  d.classList.add("supply-modal");
  const f = d.querySelector("form"),
    list = d.querySelector("[data-outbound-rates]");
  const sourceSelect = f.elements.namedItem("sourceId");
  if (sourceSelect) sourceSelect.disabled = Boolean(o);
  const kind = () => {
    const wholesale = f.elements.kind.value === "wholesale";
    f.elements.targetId.closest("label").hidden = wholesale;
    f.elements.targetId.required = !wholesale;
    for (const k of ["buyerName", "phone", "address"])
      f.elements[k].closest("label").hidden = !wholesale;
    f.elements.buyerName.required = wholesale;
  };
  const visibleProducts = () =>
    f.elements.kind.value === "wholesale" && !supportsWholesaleUnits
      ? products.filter(isFruit)
      : products;
  f.elements.kind.onchange = () => {
    if (f.elements.kind.value === "wholesale" && !supportsWholesaleUnits) {
      const first = visibleProducts()[0];
      if (
        !first ||
        rows.some((r) => r.kind === "unit" && (r.sourceLotId || r.qty || r.price))
      ) {
        f.elements.kind.value = "transfer";
        ctx.toast(
          "Wholesale membutuhkan baris buah. Hapus baris nonbuah yang telah diisi.",
          "error",
        );
      } else {
        rows.forEach((r, i) => {
          if (r.kind === "unit") rows[i] = newRow(first);
        });
      }
    }
    kind();
    draw();
  };
  if (sourceSelect)
    sourceSelect.onchange = () => {
      sourceId = sourceSelect.value;
      batches = outboundBatches(ctx.getState(), sourceId, o?.id);
      rows.forEach((row) => {
        if (estimates) return;
        row.sourceLotId = "";
        row.qty = "";
        row.price = "";
      });
      draw();
    };
  kind();
  const availableFor = (productId, row) =>
    batches.filter(
      (l) =>
        l.productId === productId &&
        !rows.some(
          (other) =>
            other !== row &&
            (bySku ? other.productId === productId : other.sourceLotId === l.id),
        ),
    );
  const productsFor = (row) =>
    estimates
      ? visibleProducts().filter(
          (p) => !rows.some((other) => other !== row && other.productId === p.id),
        )
      : visibleProducts();
  const refreshBatches = () => {
    list.querySelectorAll("[data-rate-row]").forEach((el, index) => {
      const row = rows[index];
      const choices = availableFor(row.productId, row);
      if (bySku) {
        if (!row.productId) return;
        const qty = el.querySelector("[data-rate-qty]");
        const unitRow = row.kind === "unit";
        const costs = choices
          .map((l) => (unitRow ? l.unitCost : fruitBatchCosts(l).perKg))
          .filter((c) => c != null);
        const range = [
          ...new Set(costs.length ? [Math.min(...costs), Math.max(...costs)] : []),
        ]
          .map(money)
          .join(" – ");
        const amount = Number(
          choices
            .reduce(
              (n, l) =>
                n + (unitRow ? Number(l.available.qty) : l.available.grams / 1000),
              0,
            )
            .toFixed(6),
        );
        if (qty && !estimates) qty.max = amount;
        el.querySelector("[data-batch-cost]").textContent = choices.length
          ? `Modal/${row.unit} ${range || "belum tersedia"} · Tersedia ${num(amount)} ${row.unit}`
          : rows.some((other) => other !== row && other.productId === row.productId)
            ? "SKU sudah dipilih"
            : estimates
              ? `Tersedia 0 ${row.unit} · Estimasi tetap bisa disimpan`
              : "Stok cabang tidak tersedia";
        return;
      }
      const selected = choices.find((l) => l.id === row.sourceLotId);
      const select = el.querySelector("[data-rate-batch]");
      const hint = choices.length ? "Pilih batch asal" : "Tidak ada batch siap dikirim";
      select.innerHTML =
        `<option value="">${hint}</option>` +
        options(
          choices.map((l) => ({ id: l.id, name: batchLabel(s, l) })),
          selected?.id,
        );
      select.value = selected?.id || "";
      const info = el.querySelector("[data-batch-cost]");
      const quantity = el.querySelector("[data-rate-qty]");
      if (quantity) {
        quantity.max = selected?.available.qty ?? "";
        quantity.disabled = !selected;
      }
      if (row.sourceLotId && !selected) {
        const prior = (row.kind === "unit" ? s.unitLots : s.lots)?.find(
          (l) => l.id === row.sourceLotId,
        );
        info.textContent = `Batch ${prior ? batchLabel(s, prior) : row.sourceLotId} sudah tidak tersedia. Pilih batch lain atau hapus baris.`;
      } else {
        info.innerHTML = batchCostInfo(selected);
      }
    });
    d.querySelector("[data-rate-add]").disabled =
      rows.length >= 50 ||
      (estimates
        ? rows.some((r) => !r.productId) || !productsFor(null).length
        : !visibleProducts().some((p) => availableFor(p.id).length));
  };
  const estimateFields = (r) => {
    if (!r.productId) return "";
    const step = ["pcs", "porsi"].includes(r.unit) ? "1" : "0.000001";
    return (
      field(
        `Estimasi (${r.unit})`,
        `<input data-rate-qty data-rate-estimate type="number" min="${step}" step="${step}" placeholder="Opsional" value="${e(r.estimateQty)}">`,
      ) +
      field(
        `Harga jual per ${r.unit} (Rp.)`,
        `<input data-rate-price type="number" min="0.01" step="0.01" value="${e(r.price)}" required>`,
      )
    );
  };
  const draw = () => {
    list.innerHTML = rows
      .map(
        (r, i) =>
          `<div class="form-grid" data-rate-row="${i}">${field("Produk", `<select data-rate-product required>${estimates ? '<option value="">Ketik nama atau SKU</option>' : ""}${options(productsFor(r), r.productId)}</select>`)}${bySku ? "" : field(branchStock ? "Batch asal cabang" : "Batch asal gudang", "<select data-rate-batch required></select>")}<p class="muted" data-batch-cost aria-live="polite"></p>${estimates ? estimateFields(r) : `${r.kind === "unit" ? field("Jumlah kirim (" + r.unit + ")", `<input data-rate-qty type="number" min="${["pcs", "porsi"].includes(r.unit) ? "1" : "0.000001"}" step="${["pcs", "porsi"].includes(r.unit) ? "1" : "0.000001"}" value="${e(r.qty)}" required>`) : bySku ? "" : field("Satuan harga", `<select data-rate-unit><option value="kg" ${r.unit === "kg" ? "selected" : ""}>Per kg</option><option value="butir" ${r.unit === "butir" ? "selected" : ""}>Per butir</option></select>`)}${field(r.kind === "unit" ? "Harga per " + r.unit + " (Rp.)" : bySku ? "Harga jual per kg (Rp.)" : "Harga khusus (Rp.)", `<input data-rate-price type="number" min="0.01" step="0.01" value="${e(r.price)}" required>`)}`}${rows.length > 1 ? `<button type="button" data-rate-remove="${i}">Hapus</button>` : ""}</div>`,
      )
      .join("");
    refreshBatches();
    list.querySelectorAll("[data-rate-row]").forEach((el, index) => {
      const r = rows[index];
      const price = el.querySelector("[data-rate-price]");
      const qty = el.querySelector("[data-rate-qty]");
      if (qty)
        qty.oninput = () => {
          if (estimates) r.estimateQty = qty.value;
          else r.qty = qty.value;
        };
      const changeBatch = (lotId) => {
        if (qty) {
          r.qty = qty.value = "";
          const lot = batches.find((l) => l.id === lotId);
          if (lot && r.unit !== lot.unit) {
            Object.assign(r, { unit: lot.unit, sourceLotId: lotId, price: "" });
            draw();
            return;
          }
        }
        r.sourceLotId = lotId;
        r.price = price.value = "";
        refreshBatches();
      };
      el.querySelector("[data-rate-product]").onchange = (ev) => {
        rows[index] = newRow(products.find((p) => p.id === ev.target.value));
        draw();
      };
      const batch = el.querySelector("[data-rate-batch]");
      if (batch) batch.onchange = (ev) => changeBatch(ev.target.value);
      const unit = el.querySelector("[data-rate-unit]");
      if (unit)
        unit.onchange = (ev) => {
          r.unit = ev.target.value;
        };
      if (price)
        price.oninput = () => {
          r.price = price.value;
        };
    });
    list.querySelectorAll("[data-rate-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          rows.splice(Number(b.dataset.rateRemove), 1);
          draw();
        }),
    );
  };
  d.querySelector("[data-rate-add]").onclick = () => {
    if (rows.length < 50) {
      if (estimates) {
        rows.push(newRow(null));
        draw();
        const last = list.lastElementChild;
        queueMicrotask(() => last.querySelector("[data-sku-input]")?.focus());
        return;
      }
      const p = visibleProducts().find((p) => availableFor(p.id).length);
      if (!p) return;
      rows.push(newRow(p));
      draw();
    }
  };
  draw();
  submitSession(
    d,
    ctx,
    key,
    "outbound_save",
    (f) => ({
      orderId: key,
      expectedRevision: o?.revision,
      storeId: sourceId,
      kind: f.elements.kind.value,
      targetId: f.elements.kind.value === "transfer" ? f.elements.targetId.value : null,
      buyer: {
        name: f.elements.buyerName.value.trim(),
        phone: f.elements.phone.value.trim(),
        address: f.elements.address.value.trim(),
      },
      carrier: f.elements.carrier.value.trim(),
      note: f.elements.note.value.trim(),
      paymentMode: f.elements.paymentMode.value,
      rates: bySku
        ? wholesaleRates(rows, batches, products, estimates)
        : rows.map((r) => ({
            ...r,
            price: Number(r.price),
            ...(r.kind === "unit" ? { qty: Number(r.qty) } : {}),
          })),
    }),
    () => openOutbound(ctx.getState(), key, ctx),
  );
  bindRecovery(d, ctx, key, () => openOutbound(ctx.getState(), key, ctx));
  return d;
}
function paymentFields(amount, recipient = "") {
  return `${recipient}<div class="form-grid">${field("Tanggal pembayaran", `<input name="date" type="date" value="${today()}" max="${today()}" required>`)}${field("Metode", '<select name="method"><option value="transfer">Transfer bank</option><option value="cash">Tunai</option><option value="other">Lainnya</option></select>')}${field("Referensi / penerima", '<input name="reference" minlength="3" maxlength="200" required>')}</div>${amount ? field("Jumlah pembayaran (Rp.)", `<input name="amount" type="number" min="0.01" max="${amount}" step="0.01" value="${amount}" required>`) : ""}<label class="supply-check"><input type="checkbox" name="paymentConfirmed" required> Uang benar-benar sudah diterima.</label>`;
}
export function openOutbound(s, oid, ctx, automatic = false) {
  let o = s.outboundOrders?.find((x) => x.id === oid);
  if (!o) return;
  const bo = backOffice(s, ctx.workspace),
    key = o.id;
  const modern = branchWholesale(s, o);
  const canPack = modern
    ? canPrepareWholesale(s, ctx.workspace) && ctx.activeStoreId === o.sourceId
    : !bo;
  const showScanner = modern && canPack && o.status === "packing";
  const collectionNotice =
    o.collectionAccount === "branch"
      ? `<p class="muted" data-wholesale-recipient>Pembayaran diterima cabang <b>${e(name(s, "locations", o.collectionStoreId || o.sourceId))}</b> dan ikut setoran ke PT. Altara Rasa Nusantara. Piutang belum dibayar belum menjadi kewajiban setoran.</p>`
      : "";
  const d = sessionDialog(
      ctx,
      o.invoiceNo || "Penyiapan pengiriman",
      `<div data-shipment-heading></div>${showScanner ? wholesaleScanner() : ""}<div data-outbound-detail></div>`,
    ),
    body = d.querySelector("[data-outbound-detail]"),
    footer = d.querySelector(".modal-actions");
  d.classList.add("shipment-detail");
  let working = false,
    queue;
  const reopen = () => openOutbound(ctx.getState(), oid, ctx),
    recovery = bindRecovery(d, ctx, key, reopen);
  const orderPayload = (action, extra) => ({
    orderId: key,
    expectedRevision: o.revision,
    ...(showScanner &&
    s.access?.backoffice &&
    ["outbound_scan", "outbound_scan_remove", "outbound_ready"].includes(action)
      ? { packingStoreId: ctx.activeStoreId }
      : {}),
    ...extra,
  });
  const perform = async (action, extra = {}) => {
    if (working || queue?.status().pending) return false;
    working = true;
    try {
      await saveWorkflow(ctx.getState(), key, ctx, action, {
        id: id(),
        ...orderPayload(action, extra),
      });
      o = ctx.getState().outboundOrders.find((x) => x.id === oid);
      if (action === "outbound_scan_remove" && scanner) {
        scanner.clear();
        readyBarcodeInput(scanner.input);
      }
      d.dataset.dirty = "false";
      d.querySelector("#form-error").textContent = "";
      draw();
      return true;
    } catch (err) {
      d.querySelector("#form-error").textContent = err.message;
      recovery();
      return false;
    } finally {
      working = false;
      readyBarcodeInput(body.querySelector("[data-outbound-code]"));
    }
  };
  const scanner = showScanner
    ? bindWholesaleScanner(
        d,
        () => ctx.getState(),
        () => o,
        async (barcode) => {
          if (working || !queue || o.status !== "packing")
            throw Error("Tunggu proses nota selesai.");
          const pending = loadWorkflowPending(ctx.getState(), key);
          if (
            pending &&
            !queue.status().rows.some((row) => row.id === pending.payload.id)
          )
            throw Error("Periksa penyimpanan sebelumnya dahulu.");
          const captured = await queue.enqueue(barcode);
          void queue.flush();
          return captured;
        },
      )
    : null;
  const confirmForm = (action, title, html, extras) => {
    d.close();
    const next = ctx.modal(
      title,
      html,
      modern && action === "outbound_issue"
        ? "Setujui"
        : action === "outbound_ready"
          ? "Ajukan"
          : action === "outbound_cancel"
            ? "Batalkan"
            : "Simpan",
    );
    next.classList.add("supply-modal");
    const paymentMode = next.querySelector("[data-wholesale-payment-mode]"),
      paymentDetails = next.querySelector("[data-wholesale-payment-details]");
    if (paymentMode && paymentDetails) {
      const syncPaymentFields = () => {
        const enabled = paymentMode.value === "paid";
        paymentDetails.querySelectorAll("input,select,textarea").forEach((input) => {
          input.disabled = !enabled;
        });
      };
      paymentMode.onchange = syncPaymentFields;
      syncPaymentFields();
    }
    submitSession(next, ctx, key, action, (f) => orderPayload(action, extras(f)), reopen);
    bindRecovery(next, ctx, key, reopen);
  };
  const drawLabels = (packing) =>
    barcodeRows(
      body,
      o.items,
      (rows) =>
        recordTable(
          ["Barcode", "Produk", "Berat", ...(packing ? ["Aksi"] : [])],
          rows.map((i) => [
            `<code>${e(i.barcode)}</code>`,
            e(name(ctx.getState(), "products", i.productId)),
            `${num(i.grams / 1000)} kg`,
            ...(packing
              ? [
                  `<button type="button" aria-label="Hapus barcode ${e(i.barcode)}" data-outbound-remove="${e(i.barcode)}">Hapus</button>`,
                ]
              : []),
          ]),
        ),
      (box) => {
        const pending = !!queue?.status().pending;
        box.querySelectorAll("[data-outbound-remove]").forEach((button) => {
          button.disabled = pending;
          button.onclick = () =>
            perform("outbound_scan_remove", { barcode: button.dataset.outboundRemove });
        });
      },
      !!scanner,
    );
  const fruitActual = (productId) => {
    const matches = o.items.filter((i) => i.productId === productId);
    return (
      num(matches.length) +
      " butir · " +
      num(matches.reduce((n, i) => n + i.grams, 0) / 1000) +
      " kg"
    );
  };
  const draw = () => {
    const balance = outboundBalance(o),
      packing = canPack && o.status === "packing",
      canDispatch =
        modern || (s.branchStockVersion >= 132 && o.kind === "transfer") ? bo : !bo,
      units = o.rates.filter((r) => r.kind === "unit"),
      hasFruit = o.rates.some((r) => r.kind !== "unit");
    const transfer = ctx.getState().transfers?.find((t) => t.id === o.id);
    const stage = shipmentProgress(o.status, {
      transferStatus: transfer?.status,
      hasPacking: o.items.length,
      wholesale: o.kind === "wholesale",
    });
    if (scanner && !packing) {
      scanner.stop();
      scanner.root.hidden = true;
      queue?.syncSession?.(false);
    }
    const reviewed = modern && o.lines?.length > 0;
    const estimated = modern && Object.hasOwn(o.rates[0] || {}, "estimateQty");
    const estimatesByProduct = new Map(o.rates.map((r) => [r.productId, r.estimateQty]));
    const displayRows = reviewed ? o.lines : o.rates;
    d.querySelector("[data-shipment-heading]").innerHTML = shipmentHeading(
      o.kind === "transfer" ? "Rute kiriman" : "Pengiriman wholesale",
      progressBadge(
        stage,
        transfer?.status === "received" ? "Diterima toko" : statusLabel(s, o),
      ),
      [
        ["Dari", name(s, "locations", o.sourceId)],
        [
          o.kind === "transfer" ? "Ke" : "Pembeli",
          o.kind === "transfer" ? name(s, "locations", o.targetId) : o.buyer?.name,
        ],
        ["Pengirim", o.carrier],
        ["Tanggal", invoiceDate(o.issuedAt || o.createdAt)],
        ["Surat jalan", o.deliveryNo],
        ["Alasan pembatalan", o.cancelReason || transfer?.cancelReason],
      ],
    );
    const barcodesOpen = body.querySelector(".shipment-barcodes")?.open;
    body.innerHTML = `${packing && hasFruit && !modern ? `<section class="record-section incoming-inspection"><h3>Penyiapan barcode</h3><div class="supply-scan">${barcodeField('<input data-outbound-code aria-label="Scan barcode pengiriman" placeholder="Scan barcode buah" maxlength="26" autocomplete="off">')}<button type="button" data-outbound-add>Scan</button></div><p class="muted">Scan tersimpan otomatis. Dokumen ini dapat ditutup dan dilanjutkan dari daftar pengiriman.</p></section>` : ""}
      ${
        bo
          ? `<section class="record-section"><div class="record-section-title"><h3>Pembayaran</h3>${progressBadge(o.invoiceNo ? paymentStage(invoicePaymentStatus(o)) || "pending" : "pending", balance.label === "Pending payment" ? "Belum dibayar" : balance.label)}</div>
      ${
        o.total == null
          ? ""
          : recordFacts(
              [
                ["Total invoice", money(balance.total)],
                ["Sudah dibayar", money(balance.paid)],
                ["Sisa tagihan", money(balance.remaining)],
              ],
              { metrics: true },
            )
      }</section>`
          : ""
      }
      <section class="record-section"><h3>Rincian barang</h3>${recordTable(
        [
          "Produk",
          "Batch asal",
          ...(bo ? ["Harga jual"] : []),
          ...(bo && reviewed ? ["Subtotal"] : []),
        ],
        displayRows.map((r) => {
          const lot = (
            r.kind === "unit" ? ctx.getState().unitLots : ctx.getState().lots
          )?.find((l) => l.id === r.sourceLotId);
          const batch = lot
            ? batchLabel(ctx.getState(), lot)
            : r.sourceLotId ||
              (estimated && r.kind === "unit"
                ? "FIFO saat diajukan"
                : modern
                  ? "Sesuai scan cabang"
                  : "Mengikuti barcode (dokumen lama)");
          const qty =
            r.kind === "unit"
              ? r.qty == null
                ? "Belum disiapkan"
                : `${num(r.qty)} ${e(r.unit)}`
              : reviewed
                ? `${num(r.pieces)} butir · ${num(r.kg)} kg`
                : modern
                  ? `<span data-scan-product="${e(r.productId)}">${fruitActual(r.productId)}</span>`
                  : "";
          return [
            e(name(ctx.getState(), "products", r.productId)) +
              (estimatesByProduct.get(r.productId) != null && !reviewed
                ? `<small>Estimasi ${num(estimatesByProduct.get(r.productId))} ${e(r.unit)}</small>`
                : ""),
            `${e(batch)}${qty ? `<small>${estimated && (reviewed || r.kind !== "unit") ? "Aktual " : ""}${qty}</small>` : ""}`,
            ...(bo ? [`${money(r.price)} / ${e(r.unit)}`] : []),
            ...(bo && reviewed ? [money(r.total)] : []),
          ];
        }),
      )}<p><b data-outbound-total>${outboundContents(o)}</b></p></section>${
        hasFruit ? shipmentBarcodes(o.items.length, "", barcodesOpen) : ""
      }${
        bo && o.payments?.length
          ? `<h3>Riwayat pembayaran</h3>${recordTable(
              ["Tanggal", "Jumlah", "Metode / referensi", "Dicatat oleh"],
              o.payments.map((p) => [
                e(p.date),
                money(p.amount),
                `${e(p.method)} · ${e(p.reference)}`,
                e(p.actor),
              ]),
            )}`
          : ""
      }${o.note ? `<p>${e(o.note)}</p>` : ""}`;
    const actions = [];
    if (bo && (o.status === "packing" || (!modern && o.status === "ready")))
      actions.push(
        '<button type="button" data-outbound-edit title="Edit dokumen & harga">Edit</button>',
      );
    if (bo && ["packing", "ready", "approved"].includes(o.status) && !o.paid)
      actions.push(
        '<button type="button" class="danger" data-outbound-cancel title="Batalkan dokumen">Batalkan</button>',
      );
    if (bo && o.invoiceNo)
      actions.push(
        '<button type="button" data-outbound-print="invoice" title="Cetak invoice">Invoice</button>',
      );
    if (o.deliveryNo || o.invoiceNo)
      actions.push(
        `<button type="button" data-outbound-print="delivery" title="Cetak surat jalan">${bo && o.invoiceNo ? "Surat" : "Cetak"}</button>`,
      );
    if (bo && o.invoiceNo && balance.remaining > 0 && o.status !== "cancelled")
      actions.push(
        '<button type="button" data-outbound-pay title="Catat pembayaran">Bayar</button>',
      );
    if (bo && o.status === "ready")
      actions.push(
        `<button type="button" data-outbound-repack title="Buka kembali penyiapan agar cabang dapat mengubah isi nota">${modern ? "Edit" : "Kembalikan"}</button>`,
        `<button type="button" class="primary" data-outbound-issue title="${modern ? "Setujui penjualan dan keluarkan barang" : "Terbitkan invoice dan surat jalan"}">${modern ? "Setujui" : "Terbitkan"}</button>`,
      );
    if (packing)
      actions.push(
        `<button type="button" class="primary" data-outbound-ready title="${modern ? "Ajukan ke admin" : "Selesaikan penyiapan"}">${modern ? "Ajukan" : "Selesai"}</button>`,
      );
    if (canDispatch && o.status === "approved")
      actions.push(
        '<button type="button" class="primary" data-outbound-dispatch title="Konfirmasi barang dikirim">Kirim</button>',
      );
    footer.innerHTML = actions.join("");
    footer.hidden = !actions.length;
    const input = body.querySelector("[data-outbound-code]");
    prepareBarcodeInput(input);
    const scan = () => {
      if (input.value.trim()) perform("outbound_scan", { barcode: input.value.trim() });
    };
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        scan();
      }
    });
    body.querySelector("[data-outbound-add]")?.addEventListener("click", scan);
    drawLabels(packing);
    footer.querySelector("[data-outbound-ready]")?.addEventListener("click", async () => {
      if (working || queue?.status().pending) return;
      if (scanner?.input.value.trim()) {
        ctx.toast("Tambahkan atau kosongkan barcode terlebih dahulu.", "error");
        return;
      }
      if (
        modern &&
        o.rates.some(
          (r) => r.kind !== "unit" && !o.items.some((i) => i.productId === r.productId),
        )
      ) {
        ctx.toast("Scan setiap SKU buah pada nota sebelum mengajukan ke admin.", "error");
        return;
      }
      if (estimated && units.length) {
        confirmForm(
          "outbound_ready",
          "Jumlah aktual toko",
          units
            .map((r) => {
              const step = ["pcs", "porsi"].includes(r.unit) ? "1" : "0.000001";
              return field(
                `${name(s, "products", r.productId)} · Aktual (${r.unit})`,
                `<input type="number" data-actual-product="${e(r.productId)}" min="${step}" step="${step}" required value="${e(scanner?.countedFor(r.productId) || "")}" placeholder="Jumlah yang disiapkan">${r.estimateQty != null ? `<small class="muted">Estimasi ${num(r.estimateQty)} ${e(r.unit)}</small>` : ""}`,
              );
            })
            .join("") +
            '<p class="muted">Masukkan jumlah fisik. Batch dipilih otomatis sesuai stok FIFO.</p>',
          (form) => ({
            unitActuals: Object.fromEntries(
              Array.from(form.querySelectorAll("[data-actual-product]"), (el) => [
                el.dataset.actualProduct,
                el.value,
              ]),
            ),
          }),
        );
        return;
      }
      if (units.length) {
        confirmForm(
          "outbound_ready",
          "Periksa jumlah fisik",
          units
            .map((r) =>
              field(
                `${name(s, "products", r.productId)} · batch ${r.sourceLotId.slice(0, 8)} · ${num(r.qty)} ${r.unit}`,
                `<input type="number" data-packed-lot="${e(r.sourceLotId)}" value="${e(scanner?.counts.get(r.sourceLotId) ?? "")}" min="0.000001" step="any" required placeholder="Jumlah yang disiapkan">`,
              ),
            )
            .join(""),
          (f) => ({
            unitCounts: Object.fromEntries(
              Array.from(f.querySelectorAll("[data-packed-lot]"), (el) => [
                el.dataset.packedLot,
                el.value,
              ]),
            ),
          }),
        );
        return;
      }
      if (await confirmAction("Semua barcode untuk pengiriman ini sudah lengkap?"))
        perform("outbound_ready");
    });
    footer
      .querySelector("[data-outbound-dispatch]")
      ?.addEventListener("click", async () => {
        if (
          await confirmAction(
            `Barang sesuai dokumen dan sudah diserahkan? Stok ${o.kind === "wholesale" ? "cabang" : "gudang"} akan berkurang.`,
          )
        )
          perform("outbound_dispatch", { confirmed: true });
      });
    footer.querySelector("[data-outbound-edit]")?.addEventListener("click", () => {
      d.close();
      openOutboundForm(ctx.getState(), o.sourceId, ctx, o);
    });
    footer
      .querySelector("[data-outbound-repack]")
      ?.addEventListener("click", () => perform("outbound_repack"));
    footer.querySelector("[data-outbound-issue]")?.addEventListener("click", () => {
      const chooseWholesalePayment =
        (s.branchStockVersion >= 132 || s.branchNoteVersion >= 135) &&
        o.kind === "wholesale";
      confirmForm(
        "outbound_issue",
        modern ? "Setujui penjualan wholesale" : "Terbitkan invoice wholesale",
        `${modern ? `<p>${e(name(s, "locations", o.sourceId))} → ${e(o.buyer?.name)} · ${outboundContents(o)}</p><p>Total <b>${money(o.total)}</b>. Stok cabang langsung berkurang sesuai barang yang disiapkan. Invoice dan surat jalan terbit bersamaan.</p>` : `<p>Total ${money(o.total)}. Harga dan rincian barang akan dikunci.</p>`}${chooseWholesalePayment ? `${field("Pembayaran", '<select name="paymentMode" data-wholesale-payment-mode><option value="pending">Gantung invoice / piutang</option><option value="paid">Bayar langsung</option></select>')}<div data-wholesale-payment-details>${paymentFields(undefined, collectionNotice)}</div>` : o.paymentMode === "paid" ? paymentFields(undefined, collectionNotice) : "<p>Pembayaran ditangguhkan. Pelunasan dicatat terpisah setelah uang diterima.</p>"}`,
        (f) => {
          const mode = chooseWholesalePayment
            ? f.elements.paymentMode.value
            : o.paymentMode;
          return {
            ...(chooseWholesalePayment ? { paymentMode: mode } : {}),
            ...(modern ? { approveDispatch: true } : {}),
            ...(mode === "paid"
              ? {
                  date: f.elements.date.value,
                  method: f.elements.method.value,
                  reference: f.elements.reference.value,
                  paymentConfirmed: f.elements.paymentConfirmed.checked,
                }
              : {}),
          };
        },
      );
    });
    footer.querySelector("[data-outbound-pay]")?.addEventListener("click", () =>
      confirmForm(
        "outbound_payment",
        "Catat pembayaran invoice",
        paymentFields(balance.remaining, collectionNotice),
        (f) => ({
          amount: Number(f.elements.amount.value),
          date: f.elements.date.value,
          method: f.elements.method.value,
          reference: f.elements.reference.value,
          paymentConfirmed: f.elements.paymentConfirmed.checked,
        }),
      ),
    );
    footer
      .querySelector("[data-outbound-cancel]")
      ?.addEventListener("click", () =>
        confirmForm(
          "outbound_cancel",
          "Batalkan dokumen",
          field(
            "Alasan pembatalan",
            '<textarea name="reason" minlength="5" maxlength="500" required></textarea>',
          ),
          (f) => ({ reason: f.elements.reason.value.trim() }),
        ),
      );
    footer
      .querySelectorAll("[data-outbound-print]")
      .forEach((b) => (b.onclick = () => ctx.printOutbound(o, b.dataset.outboundPrint)));
  };
  draw();
  if (scanner) {
    const current = () => ctx.getState().outboundOrders.find((row) => row.id === key);
    const updateControls = ({ pending }) => {
      d.querySelectorAll("[data-outbound-ready],[data-outbound-remove]").forEach(
        (node) => {
          node.disabled = pending;
        },
      );
    };
    queue = bindScanQueue(d, ctx, {
      kind: "wholesale",
      documentId: key,
      automatic,
      reload: () => {
        o = current();
        draw();
      },
      prepare: (entry) => {
        const order = current();
        if (!order || order.status !== "packing" || order.sourceId !== ctx.activeStoreId)
          throw Error("Nota sudah tidak tersedia untuk scan.");
        return {
          id: entry.id,
          ...orderPayload("outbound_scan", {
            barcode: entry.code,
            expectedRevision: order.revision,
          }),
          dataEpoch: ctx.getState().dataEpoch,
        };
      },
      send: async (payload, scanCtx) => {
        const pending = loadWorkflowPending(ctx.getState(), key);
        if (pending && pending.payload.id !== payload.id)
          throw Error("Periksa penyimpanan nota sebelumnya dahulu.");
        await saveWorkflow(ctx.getState(), key, scanCtx, "outbound_scan", payload);
        const acknowledged = () => {
          const next = current();
          return (
            next?.revision > payload.expectedRevision &&
            next.items.some((i) => i.barcode === payload.barcode)
          );
        };
        if (!acknowledged()) {
          await ctx.refresh();
          if (!acknowledged())
            throw Error(
              "Periksa hasil scan di server lalu kirim ulang dengan ID yang sama.",
            );
        }
      },
      saved: (code) => {
        o = current();
        if (!o) return;
        d.dataset.dirty = String(!!scanner.input.value);
        d.querySelector("#form-error").textContent = "";
        if (o.status === "packing") {
          for (const node of body.querySelectorAll("[data-scan-product]"))
            node.textContent = fruitActual(node.dataset.scanProduct);
          body.querySelector("[data-outbound-total]").innerHTML = outboundContents(o);
          body.querySelector("[data-barcode-count]").textContent = num(o.items.length);
          drawLabels(true);
        } else draw();
        recovery();
        scanner.saved(code);
      },
      changed: updateControls,
    });
    scanner.root.append(d.querySelector("[data-scan-queue]"));
  }
  d.addEventListener("close", () => ctx.render());
  readyBarcodeInput(scanner?.input || body.querySelector("[data-outbound-code]"));
  return d;
}
