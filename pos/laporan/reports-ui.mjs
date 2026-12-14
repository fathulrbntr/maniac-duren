import { closeWorkspaceEditor } from "../ui/workspace-editor.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { periodOptions } from "../ui/date-filter-ui.mjs";
import { quickPeriods } from "../sistem/filter-dates.mjs";
import { filterControlContent } from "../ui/workflow-ui.mjs";
import {
  openReportReceipt,
  sourceExplorer,
  attachReportSources,
} from "./report-sources-ui.mjs";
import { recordTable, sessionDialog } from "../sistem/supply-session-ui.mjs";
import { expenseFields } from "../transaksi/store-expenses-ui.mjs";
import { escape as e, today, money, num, id } from "../sistem/core.mjs";
import {
  label,
  periodRange,
  salesReport,
  expenseReport,
  deliveryReport,
  stockReport,
  marginReport,
  reportSheets,
  batchReportSheets,
} from "./reports.mjs";
import { transferStatus } from "../sistem/warehouse-flow.mjs";
import {
  cashFlowSheets,
  cashSourceSheets,
  companyName,
  fundingNames,
  fundingOptions,
} from "../transaksi/cash-flow.mjs";
import {
  downloadWorkbook,
  printWindow,
  reportPrint,
  summaryPrint,
  summarySales,
  summaryStatement,
} from "./report-export.mjs";
import { batchReportPage, bindBatchReport } from "../inventory/batch-report-ui.mjs";
const options = (s) =>
  `<option value="">Semua toko</option>${s.stores.map((t) => `<option value="${e(t.id)}">${e(t.name)}</option>`).join("")}`;
const field = (label, body) =>
  `<label class="field"><span>${label}</span>${body}</label>`;
const reportDates = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const tabs = {
  summary: "Ringkasan",
  payments: "Pembayaran",
  products: "Per produk",
  stores: "Per toko",
  suppliers: "Supplier",
  stock: "Mutasi stok",
  deliveries: "Pengiriman",
  cashflow: "Arus kas",
  expenses: "Pengeluaran",
  margin: "HPP & Hasil",
  batches: "Batch supplier",
};
const reportIcons = {
  summary: "report",
  payments: "card",
  products: "catalog",
  stores: "store",
  suppliers: "members",
  stock: "box",
  batches: "stockTrace",
  deliveries: "truck",
  cashflow: "wallet",
  expenses: "receipt",
  margin: "trend",
};
const recordTitles = {
  summary: "Penjualan per tanggal",
  payments: "Metode pembayaran",
  products: "Produk terjual",
  stores: "Penjualan per toko",
  suppliers: "Penjualan per supplier",
  stock: "Saldo dan pergerakan",
  deliveries: "Daftar kiriman",
  expenses: "Daftar pengeluaran",
  margin: "Hasil per transaksi",
};
let reportScope = "";
let requestedScope = null;
let tab = "summary",
  filters = { ...periodRange("month", today()), store: "", period: "month" },
  page = 0;
const allowed = (s, t, workspace) =>
  t === "deliveries"
    ? s.warehouseVersion >= 107 &&
      !s.stockDemo &&
      !!(s.access?.trace || s.access?.reports)
    : t === "cashflow"
      ? workspace === "backoffice" &&
        s.access?.backoffice &&
        s.access?.finance &&
        !s.stockDemo
      : !s.access ||
        (["expenses", "margin"].includes(t)
          ? s.access.finance
          : t === "batches"
            ? s.access.trace || s.access.finance || s.access.waste
            : t === "stock"
              ? s.access.trace
              : s.access.reports);
export function selectReportTab(t, scope = null) {
  tab = t;
  page = 0;
  requestedScope = scope;
}
export function reportsPage(s, workspace) {
  if (!allowed(s, tab, workspace))
    tab = Object.keys(tabs).find((t) => allowed(s, t, workspace)) || "summary";
  const stores =
    tab === "cashflow" ? s.stores.filter((x) => x.locationType === "store") : s.stores;
  const groups = [
    ["Penjualan", ["summary", "payments", "products", "stores", "suppliers"]],
    ["Stok & pengiriman", ["stock", "batches", "deliveries"]],
    ["Keuangan", ["cashflow", "expenses", "margin"]],
  ]
    .map(([group, keys]) => [group, keys.filter((k) => allowed(s, k, workspace))])
    .filter(([, keys]) => keys.length);
  const nav = groups
    .map(
      ([group, keys]) =>
        `<div class="report-menu-group" role="group" aria-label="${group}"><h2>${group}</h2><div class="report-menu-options">${keys
          .map(
            (k) =>
              `<button type="button" data-report-tab="${k}" aria-pressed="${k === tab}" aria-controls="report-detail">${uiIcon(reportIcons[k])}<span>${tabs[k]}</span></button>`,
          )
          .join("")}</div></div>`,
    )
    .join("");
  const deliveryFields =
    tab === "deliveries"
      ? `<div class="report-delivery-filters filter-fields">${field(
          "Status kiriman",
          `<select id="report-delivery-status"><option value="">Semua status</option>${Object.entries(
            transferStatus,
          )
            .map(([value, title]) => `<option value="${value}">${e(title)}</option>`)
            .join("")}</select>`,
        )}</div>`
      : "";
  const filtersPanel = `<header id="report-filters" data-expanded="false">
    <div class="flat-report-heading">
      <h2 id="report-detail-title" tabindex="-1">${tabs[tab]}</h2>
      <div class="report-filter-selector" ${tab === "batches" ? "hidden" : ""}>
        ${tab === "deliveries" ? field("Cari kiriman", '<input type="search" id="report-delivery-query" placeholder="Nomor nota, surat jalan, atau cabang">') : ""}
        <button type="button" class="filter-trigger" id="report-filter-toggle" aria-describedby="report-filter-caption" aria-expanded="false" aria-controls="report-controls">${filterControlContent()}</button>
      </div>
      <span id="report-filter-caption" ${tab === "batches" ? "hidden" : ""}></span>
    </div>
    <div id="report-controls"><div class="report-filter-grid filter-fields">${field("Periode", `<select id="report-period">${periodOptions(filters.period, { all: { value: "all", label: "Sejak awal" }, calendar: true, dayKey: "day" })}</select>`)}${field("Toko", `<select id="report-store">${options({ stores })}</select>`)}${field("Dari tanggal", '<input id="report-from" type="date" required>')}${field("Sampai tanggal", '<input id="report-to" type="date" required>')}</div>${deliveryFields}<div class="toolbar report-filter-actions filter-actions"><button type="button" id="report-filter-reset">Reset</button><button type="button" class="primary" id="report-filter-apply">Terapkan</button></div><p id="report-error" class="error" role="alert"></p></div>
    <div class="report-panes" aria-label="Tampilan laporan" role="group" hidden>
      <button type="button" data-report-pane="results" aria-pressed="true" aria-controls="report-result" title="Hasil laporan">Hasil</button>
      <button type="button" data-report-pane="sources" aria-pressed="false" aria-controls="report-result" title="Dokumen sumber">Sumber</button>
    </div>
  </header>`;
  return `<div class="flat-report">
    <nav class="panel report-menu" aria-label="Jenis laporan">
      <button type="button" class="report-menu-toggle" aria-expanded="false" aria-controls="report-menu-groups">${uiIcon("list")}Laporan</button>
      <div id="report-menu-groups">${nav}</div></nav>
    <section class="panel report-detail" id="report-detail" aria-labelledby="report-detail-title">
      ${filtersPanel}
      <div id="report-result" data-report-kind="${tab}" aria-label="${tabs[tab]}"></div>
      <div class="flat-report-export"><button type="button" id="report-excel"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h10l4 4v14H5zM9 11h6M9 15h6M12 10v7"/></svg>Excel</button><button type="button" id="report-pdf"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/></svg>Cetak</button></div>
    </section></div>`;
}
const table = (headers, rows) =>
  rows.length
    ? recordTable(headers, rows)
    : '<div class="flat-empty" role="status"><strong>Belum ada data pada periode ini.</strong></div>';
const stat = (name, value) =>
  `<div class="flat-metric"><small>${e(name)}</small><strong>${value}</strong></div>`;
const reportInfo = (html) =>
  `<details class="flat-report-info"><summary>Informasi perhitungan</summary><p>${html}</p></details>`;
export function bindReports(s, store, ctx) {
  const $ = (q) => document.querySelector(q),
    result = $("#report-result");
  const menuToggle = $(".report-menu-toggle");
  menuToggle.onclick = () => {
    menuToggle.setAttribute(
      "aria-expanded",
      String(menuToggle.getAttribute("aria-expanded") !== "true"),
    );
  };
  const panes = $(".report-panes");
  const showPane = (name) => {
    const sources = result.querySelector(".report-source-list");
    const selected = name === "sources" && sources ? "sources" : "results";
    result.dataset.pane = selected;
    panes.hidden = !sources;
    for (const button of panes.querySelectorAll("[data-report-pane]"))
      button.setAttribute("aria-pressed", String(button.dataset.reportPane === selected));
    if (sources && selected === "results")
      for (const detail of sources.querySelectorAll("details[open]")) detail.open = false;
  };
  for (const button of panes.querySelectorAll("[data-report-pane]")) {
    button.onclick = () => {
      showPane(button.dataset.reportPane);
      result.scrollTop = 0;
    };
  }
  const scope = (s.me?.id || "") + ":" + (ctx.workspace || "");
  if (scope !== reportScope) {
    filters.store = "";
    delete filters.query;
    delete filters.status;
  }
  reportScope = scope;
  if (requestedScope) {
    const { store: branch, from, to, period } = requestedScope;
    filters.store = branch || "";
    if (from && to)
      Object.assign(filters, {
        from,
        to,
        period: ["day", "month", "week", ...Object.keys(quickPeriods)].includes(period)
          ? period
          : "custom",
      });
    requestedScope = null;
  }
  if (
    filters.store &&
    !s.stores.some(
      (t) => t.id === filters.store && (tab !== "cashflow" || t.locationType === "store"),
    )
  )
    filters.store = "";
  const showCustomDates = () => {
    const custom = $("#report-period").value === "custom";
    for (const id of ["#report-from", "#report-to"])
      $(id).closest("label").hidden = !custom;
  };
  $("#report-period").value = filters.period;
  showCustomDates();
  $("#report-from").value = filters.from;
  $("#report-to").value = filters.to;
  const fixedLocation =
    store && s.warehouseVersion >= 107 && ["store", "warehouse"].includes(ctx.workspace);
  if (fixedLocation) {
    filters.store = store;
    $("#report-store").disabled = true;
    $("#report-store").closest("label").hidden = true;
  }
  $("#report-store").value = filters.store;
  if (tab === "deliveries") {
    $("#report-delivery-query").value = filters.query || "";
    $("#report-delivery-status").value = filters.status || "";
  }
  const filter = () => ({
    from: $("#report-from").value,
    to: $("#report-to").value,
    store: $("#report-store").value,
    period: $("#report-period").value,
    ...(tab === "deliveries"
      ? {
          query: $("#report-delivery-query").value.trim(),
          status: $("#report-delivery-status").value,
        }
      : {}),
  });
  const toggle = $("#report-filter-toggle");
  toggle.onclick = () => {
    const expanded = $("#report-filters").dataset.expanded !== "true";
    $("#report-filters").dataset.expanded = String(expanded);
    toggle.setAttribute("aria-expanded", String(expanded));
  };
  const valid = (f = filters) => {
    const ok =
      tab === "batches"
        ? !$("#batch-from")?.value ||
          !$("#batch-to")?.value ||
          $("#batch-from").value <= $("#batch-to").value
        : f.from && f.to && f.from <= f.to;
    const dateLabel =
      {
        ...quickPeriods,
        all: "Sejak awal",
        day: "Hari ini",
        week: "Minggu ini",
        month: "Bulan ini",
      }[f.period] ||
      (ok && f.from && f.to
        ? reportDates.formatRange(new Date(f.from), new Date(f.to))
        : "Rentang tanggal");
    $("#report-filter-caption").textContent = [
      dateLabel,
      f.store ? label(s, "stores", f.store) : "Semua toko",
      ...(tab === "deliveries" ? [f.query, transferStatus[f.status]] : []),
    ]
      .filter(Boolean)
      .join(" · ");
    const issue = $("#batch-range-error") || $("#report-error");
    issue.textContent = ok
      ? ""
      : "Isi periode yang valid: tanggal awal tidak boleh melewati akhir.";
    $("#report-excel").disabled = !ok;
    $("#report-pdf").disabled = !ok;
    return ok;
  };
  const applyBatchState = (update) => {
    if (update.state) {
      s = update.state;
      if (!allowed(s, "batches")) {
        document.querySelectorAll("dialog.reject-modal[open]").forEach((d) => d.close());
        ctx.render();
        return;
      }
    }
    $("#batch-results")?.dispatchEvent(
      new CustomEvent("batch-state", { detail: update }),
    );
  };
  let pendingState = null;
  let requestNumber = 0,
    activeSheets = null,
    flowSheets = null;
  const flushSync = () => {
    if (
      !pendingState ||
      !result.isConnected ||
      document.querySelector("dialog[open]") ||
      (result.contains(document.activeElement) &&
        document.activeElement.matches("input,select,textarea")) ||
      result.querySelector("details[open]")
    )
      return;
    s = pendingState;
    pendingState = null;
    draw(true);
  };
  result.addEventListener("focusout", () => setTimeout(flushSync, 0));
  result.addEventListener("toggle", flushSync, true);
  result.addEventListener("report-sync", (event) => {
    if (event.detail.state && !allowed(event.detail.state, tab, ctx.workspace)) {
      document
        .querySelectorAll("dialog.report-document[open], dialog.reject-modal[open]")
        .forEach((d) => d.close());
      ctx.render();
      return;
    }
    if (tab === "batches") applyBatchState(event.detail);
    else if (event.detail.state) {
      pendingState = event.detail.state;
      flushSync();
    }
  });
  const retailLink =
    s.pettyCashVersion >= 130 &&
    ctx.workspace === "backoffice" &&
    s.access?.backoffice &&
    s.access?.finance
      ? `<button type="button" data-view="retailFunds">Keuangan</button>`
      : "";
  const drawFlow = async (selected, ticket, background) => {
    if (!background || !flowSheets)
      $("#report-excel").disabled = $("#report-pdf").disabled = true;
    if (!(s.cashFlowVersion >= 127)) {
      result.innerHTML =
        '<p data-feedback="error">Pasang SQL arus kas 127 lalu muat ulang POS.</p>';
      return;
    }
    if (!background || !flowSheets)
      result.innerHTML = '<p data-feedback="neutral">Memuat arus kas…</p>';
    try {
      const report = await ctx.rpc("pos_cash_flow_read", {
        filters: { ...selected, sources: true },
      });
      if (!result.isConnected || ticket !== requestNumber || tab !== "cashflow") return;
      if (
        background &&
        (result.querySelector("details[open]") || document.querySelector("dialog[open]"))
      ) {
        pendingState = s;
        return;
      }
      const sourceSheets = cashSourceSheets(report, s.stores);
      const nextSheets = [
        ...cashFlowSheets(report, selected.store, selected.from, selected.to),
        ...sourceSheets,
      ];
      if (
        background &&
        flowSheets &&
        JSON.stringify(flowSheets) === JSON.stringify(nextSheets)
      )
        return;
      flowSheets = nextSheets;
      const [shop, retail] = flowSheets;
      const wholesale = flowSheets.find((x) => x.name === "Wholesale cabang");
      const distribution = flowSheets.find((x) => x.name === "PT Distribusi (Gudang)");
      const invoices = flowSheets.find((x) => x.name === "Tagihan PT Distribusi");
      const review = flowSheets.find((x) => x.name === "Perlu diperiksa");
      const sheetTable = (sheet) =>
        table(
          ["Komponen", "Nilai"],
          sheet.rows.map(([label, value]) => [
            e(label),
            label.includes("jumlah transaksi") ? num(value) : money(value),
          ]),
        );
      const panel = (sheet, extra = "") =>
        `<section class="panel"><h3>${e(sheet.name)}</h3>${sheetTable(sheet)}${extra}</section>`;
      const invoiceTable = invoices
        ? `<h4>Tagihan dan invoice</h4>${sheetTable(invoices)}`
        : "";
      result.innerHTML =
        `<div class="cash-flow-grid">${panel(shop)}${panel(retail)}${wholesale ? panel(wholesale) : ""}${distribution ? panel(distribution, invoiceTable) : ""}</div>` +
        (review ? panel(review) : "") +
        (report.turnoverDepositVersion >= 138
          ? `<p class="muted">Saldo setoran cabang adalah omzet tunai dan nontunai setelah pengembalian dana${report.wholesaleDepositVersion >= 162 ? ", ditambah pembayaran wholesale yang sudah diterima cabang" : ""}, dikurangi setoran ke ${companyName}. Saldo positif masih harus disetor. Petty cash dan biaya operasional dicatat terpisah.</p>`
          : report.branchStockVersion >= 132
            ? '<p class="muted">Pembayaran nota dan ongkir supplier cabang mengikuti tanggal pembayaran. Mutasi antarcabang hanya memindahkan persediaan.</p>'
            : `<p class="muted">Uang kas toko mengikuti transaksi tunai tercatat sejak awal riwayat POS. Uang awal kembalian tidak termasuk. Penjualan nontunai mengikuti pembayaran di kasir. Setoran dan pembayaran nota antarpihak ditampilkan di kedua pihak. Tagihan menjadi arus kas saat dibayar.</p>`) +
        (selected.store && !report.branchStockVersion
          ? '<p class="muted">Filter cabang menampilkan dana terkait toko terpilih. Pilih semua toko untuk melihat wholesale dan pembayaran supplier.</p>'
          : "") +
        (review
          ? '<p class="notice" data-feedback="error">Saldo hanya mencakup transaksi yang dapat dialokasikan. Lengkapi sumber dana melalui Laporan → Pengeluaran dan periksa tanggal refund yang belum tersedia.</p>'
          : "") +
        (retailLink ||
          '<button type="button" id="flow-expense" title="Pengeluaran">Tambah</button>');
      if (!Array.isArray(report.sources))
        result.insertAdjacentHTML(
          "beforeend",
          '<p class="muted">Rincian dokumen arus kas belum tersedia dari server.</p>',
        );
      attachReportSources(result, sourceSheets);
      showPane(result.dataset.pane);
      ctx.bindNavigation?.(result);
      $("#flow-expense")?.addEventListener("click", () =>
        expenseDialog(s, selected.store || store, ctx),
      );
      $("#report-excel").disabled = $("#report-pdf").disabled = false;
    } catch (error) {
      if (result.isConnected && ticket === requestNumber && tab === "cashflow") {
        flowSheets = null;
        result.innerHTML = `<p data-feedback="error">Arus kas belum dapat dimuat. ${e(error.message)}</p>`;
        showPane("results");
      }
      return false;
    }
  };
  const draw = (background = false) => {
    requestNumber++;
    if (!background) {
      flowSheets = null;
      showPane("results");
      panes.hidden = true;
    }
    activeSheets = null;
    if (!valid()) {
      result.innerHTML = "";
      return;
    }
    if (tab === "cashflow") {
      return drawFlow(filters, requestNumber, background);
    }
    if (tab === "batches") {
      result.innerHTML = batchReportPage(
        s,
        fixedLocation
          ? store
          : filters.store || (ctx.workspace === "backoffice" ? "" : store),
        fixedLocation,
      );
      const batchPeriod = result.querySelector("[data-range-preset]");
      batchPeriod.value = filters.period === "day" ? "today" : filters.period;
      if (!batchPeriod.value) batchPeriod.value = "custom";
      $("#batch-from").value = filters.period === "all" ? "" : filters.from;
      $("#batch-to").value = filters.period === "all" ? "" : filters.to;
      $("#batch-from").addEventListener("change", valid);
      $("#batch-to").addEventListener("change", valid);
      bindBatchReport(s, store, ctx, (selected) => {
        const period = selected.period === "today" ? "day" : selected.period;
        // An unfinished custom range in the batch filter is local to that report.
        if (
          period === "custom" &&
          (!selected.from || !selected.to || selected.from > selected.to)
        )
          return;
        filters = {
          ...filters,
          store: selected.store,
          period,
          from: selected.from || "0001-01-01",
          to: selected.to || today(),
        };
      });
      return;
    }
    const a = ["summary", "payments", "products", "stores", "suppliers"].includes(tab)
      ? salesReport(s, filters, { traceSuppliers: tab === "suppliers" })
      : null;
    const x = tab === "expenses" ? expenseReport(s, filters) : null;
    const st = tab === "stock" ? stockReport(s, filters) : null;
    const margin = tab === "margin" ? marginReport(s, filters) : null;
    const shipment = tab === "deliveries" ? deliveryReport(s, filters) : null;
    activeSheets = shipment
      ? [shipment.sheet, ...shipment.sources]
      : reportSheets(s, filters, tab, { sales: a, stock: st, expenses: x, margin });
    const receipts = new Map((a?.tx || []).map((t) => [t.id, t]));
    const openReceipt = (id) => {
      const t = receipts.get(id);
      if (t) openReportReceipt(ctx, s, t);
    };
    const sources = activeSheets.filter((sheet) =>
      [
        "Dokumen penjualan",
        "Item penjualan",
        "Asal penjualan supplier",
        "Pembatalan penjualan",
        "Jejak stok",
        "Barang dikirim",
        "Barcode kiriman",
        "Biaya pembentuk hasil",
        "Pemakaian pembentuk HPP",
        "Bukti pengeluaran",
        "Dasar HPP",
        "Dasar koreksi stok",
      ].includes(sheet.name),
    );
    let drill = null;
    let rows = [],
      headers = [],
      intro = "",
      calculationNote = "";
    if (tab === "summary") {
      const [cashier, wholesale] = activeSheets.find(
        (sheet) => sheet.name === "Penjualan per kanal",
      ).rows;
      intro =
        summaryStatement(activeSheets, true) ||
        `<section class="report-sales-summary"><div class="flat-report-hero"><small>Penjualan bersih</small><strong>${money(a.total)}</strong></div>
        <div class="flat-metrics">${stat("Kasir", money(cashier[2]))}${stat("Wholesale terkirim", money(wholesale[2]))}${stat("Transaksi", num(a.tx.length))}</div>
        </section>`;
      intro += `<details class="report-summary-sales"><summary>Rincian penjualan</summary>${summarySales(activeSheets)}</details>`;
      const calculation = activeSheets.find(
        (sheet) => sheet.name === "Perhitungan penjualan",
      );
      calculationNote = `<details class="flat-report-info"><summary>Cara menghitung penjualan bersih</summary>
        ${table(
          calculation.headers,
          calculation.rows.map(([key, value]) => [e(key), money(value)]),
        )}
        <p>Penjualan mengikuti tanggal transaksi asal setelah pembatalan. Invoice wholesale masuk saat dikirim. Pembayarannya tercatat di Arus kas saat diterima.</p></details>`;
      headers = ["Tanggal", "Transaksi", "Penjualan bersih"];
      rows = a.days
        .slice()
        .reverse()
        .map((r) => [
          `<button class="report-day" type="button" data-sales-day="${e(r.date)}" aria-label="Lihat transaksi ${e(r.date)}">${e(reportDates.format(new Date(r.date)))}</button>`,
          num(r.count),
          money(r.total),
        ]);
    }
    if (tab === "payments") {
      headers = ["Metode pembayaran", "Transaksi", "Penjualan bersih"];
      rows = a.payments.map((r) => [e(r.name), num(r.count), money(r.total)]);
      intro = `<div class="flat-metrics">${stat("Penjualan bersih", money(a.total))}</div>${reportInfo("Setelah diskon; transaksi batal/refund dikeluarkan dari periode penjualan asal. Nominal ini bukan saldo pencairan penyedia pembayaran.")}`;
    }
    if (tab === "products") {
      headers = ["Produk", "Satuan", "Jumlah", "Kg aktual", "Butir", "Penjualan bersih"];
      rows = a.products.map((r) => [
        e(r.name),
        e(r.unit),
        num(r.qty),
        num(r.kg),
        num(r.pieces),
        money(r.revenue),
      ]);
    }
    if (tab === "stores") {
      headers = ["Toko", "Transaksi", "Penjualan bersih"];
      rows = a.stores.map((r) => [e(r.name), num(r.count), money(r.total)]);
      intro = `<div class="flat-metrics">${stat("Penjualan bersih", money(a.total))}</div>`;
    }
    if (tab === "suppliers") {
      headers = ["Supplier", "Metode", "Penjualan bersih"];
      rows = a.suppliers.map((r) => [e(r.name), e(r.method), money(r.revenue)]);
      intro =
        '<p class="muted">Produk campuran dialokasikan menurut modal bahan. Nilai tanpa asal/modal lengkap tetap dicatat sebagai Belum terpetakan; tidak diasumsikan milik supplier tertentu.</p>';
    }
    if (tab === "stock") {
      headers = [
        "Produk / toko",
        "Satuan",
        "Awal*",
        "Datang",
        "Terjual / bahan",
        "Reject ditandai**",
        "Waste",
        "Transfer +",
        "Transfer −",
        "Produksi / koreksi",
        "Akhir*",
        "Sekarang",
        "Reject sekarang",
      ];
      rows = st.rows.map((r) => [
        `${e(r.name)}<small>${e(r.store)}</small>`,
        e(r.unit),
        ...[
          r.opening,
          r.incoming,
          r.sold,
          r.rejected,
          r.loss,
          r.transferIn,
          r.transferOut,
          r.other,
          r.closing,
          r.current,
          r.rejectCurrent,
        ].map(num),
      ]);
      intro = `${reportInfo("* Stok awal/akhir dihitung mundur dari stok sekarang dan jurnal. ** Reject ditandai dihitung sekali, dikurangi pembatalan pada periode ini. Pemakaian reject untuk olahan tidak dihitung ulang. Reject dapat berasal dari stok awal; nilai negatif menunjukkan pembatalan dari periode sebelumnya. Terjual/bahan mengikuti tanggal barang dipakai.")}${st.rejectUnclassified ? `<p class="notice" data-feedback="error">${st.rejectUnclassified} baris reject belum terpetakan. Angka reject belum lengkap; periksa jejak stok.</p>` : ""}${st.incomplete ? '<p class="notice" data-feedback="error">Ada stok dengan riwayat sebelum jurnal. Cocokkan saldo awal dengan stock opname; riwayat lama tidak dianggap lengkap.</p>' : ""}`;
    }
    if (tab === "deliveries") {
      const { sheet, counts } = shipment;
      headers = sheet.headers;
      rows = sheet.rows.map((row) => row.map((cell) => e(cell || "—")));
      intro = `<div class="flat-metrics">${stat("Dalam perjalanan", num(counts.in_transit))}${stat("Diterima lengkap", num(counts.received))}${stat("Dibatalkan", num(counts.cancelled))}</div>${reportInfo("Periode mengikuti tanggal barang dikirim (WIB). Cabang terpilih mencakup kiriman masuk dan keluar.")}`;
    }
    if (tab === "margin") {
      const m = margin;
      headers = [
        "Tanggal",
        "Produk",
        "Penjualan",
        "HPP",
        "Laba kotor",
        "Struk / invoice",
      ];
      rows = m.rows.map((r) => [
        e(r.date),
        e(r.name),
        money(r.revenue),
        r.cost == null ? "Belum diketahui" : money(r.cost),
        r.cost == null ? "Belum diketahui" : money(r.revenue - r.cost),
        e("#" + String(r.transactionId).slice(0, 8)) +
          (r.lotIds ? `<small>${e(r.lotIds)}</small>` : ""),
      ]);
      intro = `<div class="flat-metrics">${stat("Hasil setelah biaya", m.unknown ? "Belum lengkap" : money(m.result))}${stat("HPP tercatat", money(m.cogs))}${stat("Waste tercatat", money(m.loss))}${stat("Stock opname", m.adjustment == null ? "Belum lengkap" : money(m.adjustment))}${stat("Operasional", m.operating == null ? "Belum lengkap" : money(m.operating))}</div>${reportInfo("Penjualan − HPP − waste − stock opname − operasional. Stock opname positif mengurangi hasil karena stok kurang; nilai negatif menambah hasil karena stok ditemukan kembali. Pembelian tidak dikurangkan lagi karena modal dicatat sebagai HPP ketika terjual. Hanya biaya yang tercatat; belum merupakan laba bersih akuntansi.")}${m.unknown ? '<p class="notice">Periksa rincian HPP, biaya operasional, stock opname dan tanggal pencatatan waste. Pesanan yang masih di dapur bisa menunggu pencatatan pemakaian bahan.</p>' : ""}`;
    }
    if (tab === "expenses") {
      headers = [
        "Tanggal / toko",
        "Kategori",
        "Keterangan",
        "Nominal",
        "Referensi",
        "Aksi",
      ];
      rows = x.rows.map((r) => [
        `${e(r.date)}<small>${e(label(s, "stores", r.storeId))}</small>`,
        e(r.category) +
          (r.kind === "expense" && s.cashFlowVersion >= 127
            ? `<small>${e(fundingNames[r.funding] || "Sumber dana belum dipilih")}</small>`
            : ""),
        e(r.description),
        r.amount == null ? "Belum diketahui" : money(r.amount),
        e(r.reference || r.id || "—"),
        r.kind === "expense"
          ? s.pettyCashVersion >= 130 && ctx.workspace !== "backoffice"
            ? ""
            : `${s.cashFlowVersion >= 127 && !s.stockDemo && !r.funding ? `<button type="button" data-expense-funding="${e(r.id)}" title="Tentukan sumber dana">Pendanaan</button>` : ""}<button data-expense-void="${e(r.id)}" class="small danger">Batalkan</button>`
          : "Dari penerimaan",
      ]);
      intro = `<div class="header-row">${reportInfo("Biaya pembelian termasuk ongkir + pengeluaran operasional. HPP, waste, PO, invoice, dan transfer tidak dihitung ulang. Laporan mengikuti tanggal biaya dicatat.")}${retailLink || ``}</div><div class="flat-metrics">${stat("Total pengeluaran", x.unknown ? "Belum lengkap" : money(x.total))}${stat("Pembelian tercatat", money(x.purchases))}${stat("Operasional", money(x.operating))}</div>${x.unknown ? `<p class="notice" data-feedback="error">${x.unknown} penerimaan belum memiliki modal.</p>` : ""}`;
    }
    if (a?.rounding && tab !== "summary")
      intro += `<div class="flat-metrics">${stat("Pembulatan tunai", money(a.rounding))}</div>${reportInfo("Pembulatan tersimpan sudah termasuk dalam penjualan bersih dan alokasi produk. Terpisah dari diskon promosi dan selisih kas.")}`;
    // A group opens only the source rows that contributed to that number.
    const sheetNamed = (name) => activeSheets.find((sheet) => sheet.name === name);
    const groupSources = {
      payments: ["Dokumen penjualan", "Pembayaran", a?.payments],
      stores: ["Dokumen penjualan", "Toko", a?.stores],
      products: ["Item penjualan", "Produk", a?.products],
      suppliers: ["Asal penjualan supplier", "Supplier", a?.suppliers],
      stock: ["Jejak stok", "Produk", st?.rows],
      deliveries: ["Barang dikirim", "Surat jalan", shipment?.sheet.rows],
      expenses: ["Pengeluaran", "ID sumber", x?.rows],
      margin: ["Margin produk", "ID transaksi", margin?.rows],
    };
    if (groupSources[tab]) {
      const [name, column, groups] = groupSources[tab],
        sheet = sheetNamed(name);
      drill = (index) => {
        const group = groups[index];
        const key =
          tab === "deliveries"
            ? group[1]
            : tab === "expenses"
              ? group.id
              : tab === "margin"
                ? group.transactionId
                : group.name;
        const matches = sheet.rows.filter(
          (row) =>
            row[sheet.headers.indexOf(column)] === key &&
            (tab !== "products" ||
              row[sheet.headers.indexOf("ID produk")] === (group.id || "")) &&
            (tab !== "stores" || receipts.get(row[1])?.storeId === group.id) &&
            (tab !== "suppliers" ||
              row[sheet.headers.indexOf("ID supplier")] === (group.supplierId || "")) &&
            (tab !== "products" ||
              String(row[sheet.headers.indexOf("Satuan")]).toLowerCase() ===
                String(group.unit).toLowerCase()) &&
            (tab !== "stock" ||
              (row[sheet.headers.indexOf("ID toko")] === group.storeId &&
                row[sheet.headers.indexOf("ID produk")] === group.productId &&
                row[sheet.headers.indexOf("Satuan")] === group.unit)) &&
            (tab !== "suppliers" ||
              row[sheet.headers.indexOf("Metode")] === group.method),
        );
        openSources(String(key || name), { ...sheet, rows: matches });
      };
      rows.forEach((row, i) => {
        row[0] = `<button type="button" class="report-ref" data-source-group="${i}">${row[0]}</button>`;
      });
    }
    const openSources = (name, sheet) => {
      const d = sessionDialog(
        ctx,
        name,
        '<div class="report-source-body" data-drill></div>',
      );
      d.classList.add("report-document");
      d.querySelector(".modal-actions")?.remove();
      d.addEventListener("close", () => setTimeout(flushSync, 0), { once: true });
      sourceExplorer(
        d.querySelector("[data-drill]"),
        sheet,
        receipts.size ? openReceipt : null,
      );
    };
    const max = Math.max(0, Math.ceil(rows.length / 50) - 1);
    page = Math.min(page, max);
    const renderTable = table;
    result.innerHTML = `${intro}<section class="flat-report-records" data-columns="${headers.length}"><h3>${recordTitles[tab]}</h3>${renderTable(headers, rows.slice(page * 50, page * 50 + 50))}<div class="report-pages" ${max === 0 ? "hidden" : ""}><button id="r-prev" ${page === 0 ? "disabled" : ""}>Sebelumnya</button><span>${rows.length} baris · ${page + 1}/${max + 1}</span><button id="r-next" ${page >= max ? "disabled" : ""}>Berikutnya</button></div></section>${calculationNote}${tab === "expenses" && !(s.pettyCashVersion >= 130 && ctx.workspace !== "backoffice") ? `<footer class="page-action-row"><button id="add-expense" class="primary" ${s.reportsAdminVersion >= 71 && !s.stockDemo ? "" : "disabled"} title="Pengeluaran">Tambah</button></footer>` : ""}`;
    for (const button of result.querySelectorAll("[data-expense-group]")) {
      button.onclick = () => {
        const sheet = sheetNamed("Bukti pengeluaran");
        const group = button.dataset.expenseGroup;
        openSources(group, {
          ...sheet,
          rows: sheet.rows.filter((row) => row[2] === group),
        });
      };
    }
    for (const info of result.querySelectorAll(".flat-report-info"))
      result.querySelector(".flat-report-records").after(info);
    $("#r-prev").onclick = () => {
      page--;
      draw();
    };
    $("#r-next").onclick = () => {
      page++;
      draw();
    };
    attachReportSources(result, sources, receipts.size ? openReceipt : null);
    showPane(result.dataset.pane);
    result.querySelectorAll("[data-source-group]").forEach((button) => {
      button.onclick = () => drill(Number(button.dataset.sourceGroup));
    });
    result.querySelectorAll("[data-sales-day]").forEach((button) => {
      button.onclick = () => {
        const day = button.dataset.salesDay;
        const sheet = sheetNamed("Dokumen penjualan");
        openSources("Transaksi " + day, {
          ...sheet,
          rows: sheet.rows.filter((r) => r[0] === day),
        });
      };
    });
    if (retailLink && tab === "expenses") ctx.bindNavigation?.(result);
    $("#add-expense")?.addEventListener("click", () =>
      expenseDialog(s, filters.store || store, ctx),
    );
    result.querySelectorAll("[data-expense-funding]").forEach((button) => {
      button.onclick = () => {
        const row = x.rows.find((r) => r.id === button.dataset.expenseFunding);
        const dialog = ctx.modal(
          "Sumber dana pengeluaran",
          `<p>${e(row.description)} · ${money(row.amount)}</p>` +
            field(
              "Dibayar oleh",
              `<select name="funding" required>${payerOptions(s, row.storeId)}</select>`,
            ),
        );
        const request = id();
        dialog.querySelector("form").onsubmit = async (ev) => {
          ev.preventDefault();
          if (
            await ctx.mutate("expense_funding", {
              id: request,
              expenseId: row.id,
              storeId: row.storeId,
              funding: ev.currentTarget.elements.funding.value,
            })
          ) {
            dialog.close();
            ctx.render();
          }
        };
      };
    });
    result.querySelectorAll("[data-expense-void]").forEach(
      (b) =>
        (b.onclick = () => {
          const row = x.rows.find((r) => r.id === b.dataset.expenseVoid),
            d = ctx.modal(
              "Batalkan pengeluaran",
              field(
                "Alasan",
                '<textarea name="reason" required minlength="3" maxlength="500"></textarea>',
              ),
              "Batalkan",
            );
          d.querySelector("form").onsubmit = async (ev) => {
            ev.preventDefault();
            if (
              await ctx.mutate("expense_void", {
                id: id(),
                expenseId: row.id,
                storeId: row.storeId,
                reason: d.querySelector("textarea").value,
              })
            ) {
              d.close();
              ctx.render();
            }
          };
        }),
    );
  };
  let reportSelection = 0;
  const changeTab = async (target) => {
    const selection = ++reportSelection;
    if (!allowed(s, target, ctx.workspace) || !(await closeWorkspaceEditor())) return;
    if (!result.isConnected || selection !== reportSelection) return;
    menuToggle.setAttribute("aria-expanded", "false");
    const menuScroll = document.querySelector(".report-menu").scrollTop;
    if (target !== tab) {
      selectReportTab(target);
      ctx.render();
    }
    const menu = document.querySelector(".report-menu");
    const detail = document.querySelector("#report-detail");
    if (!menu || !detail) return;
    if (menu.getBoundingClientRect().bottom <= detail.getBoundingClientRect().top) {
      const title = detail.querySelector("#report-detail-title");
      title.focus({ preventScroll: true });
      menu.scrollIntoView({ block: "start" });
    } else {
      menu.scrollTop = menuScroll;
      menu.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  };
  document.querySelectorAll("[data-report-tab]").forEach((button) => {
    button.onclick = () => changeTab(button.dataset.reportTab);
  });
  $("#report-period").onchange = () => {
    showCustomDates();
    if ($("#report-period").value !== "custom") {
      const f =
        $("#report-period").value === "all"
          ? { from: "0001-01-01", to: today() }
          : periodRange($("#report-period").value, today());
      $("#report-from").value = f.from;
      $("#report-to").value = f.to;
    }
  };
  for (const k of ["from", "to"])
    $("#report-" + k).onchange = () => {
      $("#report-period").value = "custom";
    };
  const apply = async () => {
    const next = filter();
    if (!next.from || !next.to || next.from > next.to) {
      $("#report-error").textContent =
        "Isi periode yang valid: tanggal awal tidak boleh melewati akhir.";
      return;
    }
    if (!(await closeWorkspaceEditor()) || !result.isConnected) return;
    filters = next;
    page = 0;
    draw();
    if (toggle.getAttribute("aria-expanded") === "true") {
      toggle.click();
      toggle.focus({ preventScroll: true });
    }
  };
  if (tab === "deliveries") {
    $("#report-delivery-query").oninput = (event) => {
      filters.query = event.target.value.trim();
      page = 0;
      draw();
    };
  }
  $("#report-filter-apply").onclick = apply;
  $("#report-filter-reset").onclick = () => {
    const dates = periodRange("month", today());
    $("#report-period").value = "month";
    showCustomDates();
    $("#report-period").dispatchEvent(new Event("select-sync"));
    $("#report-from").value = dates.from;
    $("#report-to").value = dates.to;
    $("#report-store").value = fixedLocation ? store : "";
    $("#report-store").dispatchEvent(new Event("select-sync"));
    if (tab === "deliveries") {
      $("#report-delivery-query").value = "";
      $("#report-delivery-status").value = "";
    }
    apply();
  };
  ctx.onPageRefresh?.(() => {
    pendingState = null;
    s = ctx.getState();
    if (tab === "batches") return applyBatchState({ state: s });
    return draw();
  });
  const exportFilters = () =>
    tab === "batches"
      ? {
          from: $("#batch-from").value,
          to: $("#batch-to").value,
          store: $("#batch-outlet").value,
          supplier: $("#batch-supplier").value,
          status: $("#batch-status").value,
          query: $("#batch-search").value.trim(),
        }
      : filters;
  const exportSheets = (f) => {
    if (tab === "cashflow")
      return [
        ...flowSheets,
        {
          name: "Keterangan",
          headers: ["Filter", "Pilihan"],
          rows: [
            [
              "Periode",
              f.period === "all" ? "Sejak awal sampai " + f.to : f.from + " — " + f.to,
            ],
            ["Toko", f.store ? label(s, "stores", f.store) : "Semua toko"],
          ],
        },
      ];
    if (tab === "batches") return batchReportSheets(s, f);
    if (tab === "deliveries")
      return [
        ...activeSheets,
        {
          name: "Filter pengiriman",
          headers: ["Filter", "Pilihan"],
          rows: [
            [
              "Tanggal kirim (WIB)",
              f.period === "all" ? "Sejak awal sampai " + f.to : f.from + " — " + f.to,
            ],
            [
              "Lokasi asal atau tujuan",
              f.store ? label(s, "stores", f.store) : "Semua lokasi",
            ],
            ["Status saat ini", transferStatus[f.status] || "Semua status"],
            ["Pencarian", f.query || "Semua kiriman"],
          ],
        },
      ];
    return activeSheets;
  };
  $("#report-excel").onclick = () => {
    if ((tab !== "cashflow" || flowSheets) && valid()) {
      const f = exportFilters();
      downloadWorkbook(
        exportSheets(f),
        [
          "Laporan",
          tabs[tab],
          f.store ? label(s, "stores", f.store) : "Semua-toko",
          f.period === "all" ? "Sejak-awal" : f.from,
          f.to,
        ]
          .filter(Boolean)
          .join("-"),
      );
    }
  };
  // Open synchronously to keep mobile popup blockers from swallowing the print action.
  $("#report-pdf").onclick = () => {
    if ((tab !== "cashflow" || flowSheets) && valid()) {
      try {
        const f = exportFilters();
        const h = f.store
            ? s.stores.find((t) => t.id === f.store)
            : { name: "MANIAC DUREN · SEMUA TOKO" },
          sheets = exportSheets(f);
        printWindow(
          "Laporan Maniac Duren",
          (tab === "summary" ? summaryPrint : reportPrint)(
            sheets,
            h,
            tab === "batches"
              ? `Jejak sepanjang umur batch · penerimaan ${f.from || "sejak awal"} hingga ${f.to || "sekarang"}`
              : tabs[tab] +
                  " · " +
                  (f.period === "all"
                    ? "Sejak awal sampai " + reportDates.format(new Date(f.to))
                    : reportDates.formatRange(new Date(f.from), new Date(f.to))),
          ),
          tab !== "summary",
        );
      } catch (err) {
        ctx.toast(err.message, "error");
      }
    }
  };
  draw();
}
function payerOptions(s, store) {
  const warehouse = s.stores.find((st) => st.id === store)?.locationType === "warehouse";
  return (
    '<option value="">Pilih sumber dana</option>' +
    fundingOptions(warehouse)
      .map((k) => `<option value="${k}">${e(fundingNames[k])}</option>`)
      .join("")
  );
}
export function expenseDialog(s, store, ctx, retailOnly = false) {
  const modern = s.pettyCashVersion >= 130;
  const locations =
    retailOnly || s.branchStockVersion >= 132
      ? s.stores.filter((t) => t.locationType === "store")
      : s.stores;
  if (!locations.length)
    return ctx.toast("Belum ada toko untuk biaya operasional.", "error");
  if (!locations.some((t) => t.id === store))
    store = ctx.workspace === "backoffice" ? "" : locations[0].id;
  const funding = (key) => {
    if (!modern) return payerOptions(s, key);
    return locations.find((t) => t.id === key)?.locationType === "warehouse"
      ? '<option value="distribution">PT Distribusi</option>'
      : `<option value="retail">Saldo ${companyName} · ${money(s.retailBalance)}</option>`;
  };
  const d = ctx.modal(
    "Pengeluaran operasional",
    `<p>Pembelian stok dicatat lewat penerimaan/pembelian barang. Jangan masukkan kembali di sini.</p>${expenseFields(`${field("Tanggal", `<input type="date" name="date" value="${today()}" max="${today()}" required>`)}${field("Toko", `<select name="storeId" required>${!store ? '<option value="">Pilih cabang</option>' : ""}${locations.map((t) => `<option value="${e(t.id)}" ${t.id === store ? "selected" : ""}>${e(t.name)}</option>`).join("")}</select>`)}${s.cashFlowVersion >= 127 ? field("Dibayar oleh", `<select name="funding" required>${funding(store)}</select>`) : ""}`)}`,
  );
  const form = d.querySelector("form");
  if (form.elements.funding) {
    const sync = () => {
      form.elements.funding.innerHTML = funding(form.elements.storeId.value);
    };
    form.elements.storeId.onchange = sync;
    sync();
  }
  const requestId = id();
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    const p = Object.fromEntries(new FormData(ev.currentTarget));
    if (
      await ctx.mutate("expense_save", { ...p, id: requestId, amount: Number(p.amount) })
    ) {
      d.close();
      ctx.render();
    }
  };
}
