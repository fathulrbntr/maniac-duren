import { uiIcon } from "./ui-icons.mjs";
import { escape as e, money, num, today } from "../sistem/core.mjs";
import { pageIcon, visibleSections } from "../sistem/navigation.mjs";
import { serviceOrders } from "../cashier/order-stock.mjs";
import { outstandingBranchCash, canReadDeposits } from "../transaksi/cash-deposits.mjs";
import { accountProfile } from "../sistem/account-profile.mjs";
import { companyName } from "../transaksi/cash-flow.mjs";
import { branchSupplierPayable } from "../barang-masuk/supplier-notes.mjs";
import { depositButtons } from "../transaksi/cash-deposits-ui.mjs";
import { transactions, cashierTransactions } from "../laporan/reports.mjs";
import { dashboardRange, salesTimeline } from "../laporan/dashboard-data.mjs";
import {
  dashboardLocation,
  dashboardStorePicker,
  salesPlot,
  bindSalesChart,
} from "../laporan/dashboard-ui.mjs";
import { pendingWorkItems } from "../sistem/warehouse-workflow.mjs";
import { bindLiveData } from "../sistem/live-data.mjs";

const preferred = {
  backoffice: [
    "supplierNotes",
    "transfers",
    "wholesale",
    "officeInventory",
    "products",
    "pricing",
    "retailFunds",
    "employees",
  ],
  warehouse: [
    "supplierNotes",
    "transfers",
    "stock",
    "waste",
    "reports",
    "attendance",
    "devices",
  ],
  store: ["orders", "receiving", "stock", "waste", "kitchen", "attendance"],
};
const shortLabels = {
  orders: "Kasir",
  products: "Master barang",
  officeInventory: "Stok cabang",
  supplierNotes: "Nota supplier",
  transfers: "Transfer stok",
  employees: "Karyawan",
  pricing: "Harga jual",
  retailFunds: "Keuangan PT",
  stock: "Stok",
  receiving: "Terima kiriman",
  waste: "Reject",
  kitchen: "Dapur",
};
const arrow = uiIcon("next", "home-arrow");
const dateFormat = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "Asia/Jakarta",
});
const tile = (id, label) =>
  `<button type="button" class="home-tile" data-view="${e(id)}">${pageIcon(id)}<span>${e(label)}</span></button>`;

function balanceText(amount) {
  return amount == null || amount === "" || !Number.isFinite(Number(amount))
    ? "Belum tersedia"
    : money(amount);
}
function maskedAmount(amount, hidden) {
  return `<span data-home-amount ${hidden ? "hidden" : ""}>${e(balanceText(amount))}</span><span data-home-mask ${hidden ? "" : "hidden"}>••••</span>`;
}
function taskCard([view, label, count, documents]) {
  const body = `${pageIcon(view)}<strong>${num(count)}</strong><span>${e(label)}</span>${arrow}`;
  const group = `data-home-task-group="${e(view)}" data-home-task-key="${e(view + ":" + label)}"`;
  if (!documents)
    return `<button type="button" data-view="${e(view)}" data-home-task ${group} class="home-work-card" data-progress="pending">${body}</button>`;
  const action =
    view === "supplierNotes"
      ? "note-open"
      : documents[0]?.kind === "wholesale"
        ? "outbound-open"
        : "branch-note";
  if (documents.length === 1)
    return `<button type="button" data-${action}="${e(documents[0].id)}" ${group} class="home-work-card" data-progress="pending">${body}</button>`;
  return `<details class="home-work-documents" ${group}><summary class="home-work-card" data-progress="pending">${body}</summary><ul>${documents.map((doc) => `<li><button type="button" data-${action}="${e(doc.id)}">${e(doc.invoiceNo || doc.number || doc.buyer?.name || "Wholesale")}<small>${e(doc.origin?.name || doc.date || (doc.kind === "wholesale" ? doc.id.slice(0, 8) : ""))}${doc.destination ? " → " + e(doc.destination.name) : ""}</small></button></li>`).join("")}</ul></details>`;
}

const trendPeriods = [
  ["day", "Hari ini"],
  ["last7", "7 hari"],
  ["last30", "30 hari"],
];
function homeTrend(tx, range, period, personal, hidden) {
  const total = tx.reduce((sum, row) => sum + row.total, 0);
  const timeline = salesTimeline(tx, range);
  const interval = timeline.hourly
    ? "Per 4 jam · WIB"
    : timeline.step === 1
      ? "Per hari"
      : `Per ${timeline.step} hari`;
  return `<section class="home-panel home-trend" aria-labelledby="home-trend-heading" ${hidden ? "hidden" : ""}>
    <div class="home-trend-head"><h2 id="home-trend-heading">${personal ? "Penjualan saya" : "Tren penjualan"}</h2>
      <div role="group" aria-label="Periode penjualan" class="home-trend-periods">${trendPeriods.map(([key, label]) => `<button type="button" data-home-period="${key}" aria-pressed="${period === key}">${label}</button>`).join("")}</div>
    </div>
    <div data-home-trend-content data-interval="${period}" data-through="${range.to}">
      <div class="home-trend-figures"><strong>${money(total)}</strong><span>${num(tx.length)} transaksi · ${interval}</span></div>
      ${salesPlot({ tx, timeline })}
    </div>
  </section>`;
}
export function homePage(s, store, access, titles, locations, hidden, period = "last7") {
  const space = access.workspace;
  const central = space === "backoffice";
  const pages = visibleSections(access)
    .flatMap((group) => group.pages)
    .filter((id) => id !== "home");
  const has = (id) => pages.includes(id);
  const menu = [...new Set([...(preferred[space] || preferred.store), ...pages])].filter(
    has,
  );
  const label = (id) =>
    id === "supplierNotes" && space === "store"
      ? titles[id]
      : shortLabels[id] || titles[id];
  const salesView =
    space === "warehouse"
      ? ""
      : has("reports") && access.reports
        ? "reports"
        : has("orders") && space === "store"
          ? "orders"
          : "";
  const actions = (central ? [] : ["orders", "stock", "attendance"])
    .filter(has)
    .slice(0, 1);
  const scopeStore = dashboardLocation(s, store, space);
  const scopedLocations = locations.filter((st) => !scopeStore || st.id === scopeStore);
  const place =
    locations.find((row) => row.id === scopeStore)?.name ||
    (!scopeStore && (central || !space) ? "Semua cabang" : "Lokasi belum tersedia");
  const queues = pendingWorkItems(s, store, space).filter(([view]) => has(view));
  if (s.me?.role === "owner" && has("discounts"))
    queues.unshift([
      "discounts",
      "Permintaan void",
      (s.cashierApprovals || []).filter(
        (row) =>
          row.kind === "void" &&
          ["pending", "approved"].includes(row.status) &&
          new Date(row.expires_at) > new Date() &&
          scopedLocations.some((location) => location.id === row.store_id),
      ).length,
    ]);
  const orders = serviceOrders(s, store);
  if (has("kitchen"))
    queues.push([
      "kitchen",
      "Pesanan dapur",
      orders.filter((o) => ["queued", "preparing"].includes(o.status)).length,
    ]);
  if (has("service"))
    queues.push([
      "service",
      "Pesanan siap diantar",
      orders.filter((o) => o.status === "ready").length,
    ]);

  const day = today();
  const showCompany = central && !!access.finance;
  const showCash =
    showCompany || (!central && space !== "warehouse" && canReadDeposits(s) && !!store);
  const cash = showCash ? outstandingBranchCash(s, scopedLocations) : null;
  let heading = "Lokasi aktif",
    value = place,
    detail = central
      ? "Back Office"
      : space === "warehouse"
        ? "Operasional gudang"
        : "Operasional toko";
  if (cash) {
    const amount = showCompany ? s.retailBalance : cash.branches[0]?.pending;
    heading = showCompany ? "Saldo perusahaan" : "Omzet cabang belum disetor";
    value = balanceText(amount);
    detail = showCompany
      ? `Dana tersedia di ${companyName} setelah pengeluaran.`
      : amount < 0
        ? "Periksa selisih pada riwayat setoran."
        : "Penjualan tunai dan nontunai setelah pengembalian dana, dikurangi setoran ke PT.";
  } else if (queues.some(([, , count]) => count > 0)) {
    const [, task, count] = queues.find(([, , amount]) => amount > 0);
    heading = task;
    value = num(count);
    detail = place;
  } else if (space === "store" && access.cut) {
    heading = "Buah siap diperiksa";
    value =
      num(
        (s.fruitUnits || []).filter(
          (unit) => unit.storeId === store && unit.status === "available",
        ).length,
      ) + " butir";
    detail = place;
  } else if (queues.length) {
    heading = "Tugas menunggu";
    value = "0";
    detail = place;
  }
  const deposits = cash ? depositButtons(s, central ? "" : store) : "";
  const owed =
    showCompany &&
    cash.branches.filter((row) => row.pending != null && row.pending !== 0);
  const depositRows = owed?.length
    ? `<section class="home-panel home-deposits"><h3>Belum disetor per cabang</h3><dl>${owed.map((row) => `<div><dt>${e(row.name)}${row.pending < 0 ? "<small>Periksa selisih setoran</small>" : ""}</dt><dd>${maskedAmount(row.pending, hidden)}</dd></div>`).join("")}</dl></section>`
    : "";
  const queueCards = queues
    .filter(([, , count]) => count > 0)
    .map(taskCard)
    .join("");
  const ownSales = salesView === "orders";
  const visibleLocations = new Set(scopedLocations.map((st) => st.id));
  const range = dashboardRange(period, {}, day);
  const sales = salesView
    ? (ownSales ? cashierTransactions(s, store) : transactions(s)).filter(
        (t) => visibleLocations.has(t.storeId) && t.date >= range.from && t.date <= day,
      )
    : [];
  const revenue = salesView
    ? sales.reduce((sum, t) => (t.date === day ? sum + t.total : sum), 0)
    : s.cashDepositToday === day
      ? cash?.salesToday
      : null;
  const figures = [];
  if (showCompany)
    figures.push(
      ["Belum disetor", cash.total],
      ["Tagihan supplier", branchSupplierPayable(s, scopedLocations)],
    );
  if (salesView || showCash)
    figures.push([
      ownSales && !access.reports ? "Omzet saya hari ini" : "Omzet hari ini",
      revenue,
      salesView,
    ]);
  const visible = menu.slice(0, 8);
  const extra = menu.slice(visible.length);
  const toggle = extra.length
    ? '<button type="button" class="home-menu-toggle" data-home-more aria-expanded="false" aria-controls="home-extra" title="Semua menu">Menu</button>'
    : "";
  return `<div class="home-page" data-report-store="${e(scopeStore)}" data-report-from="${day}" data-report-to="${day}" data-report-period="day">
    <section class="home-hero" aria-labelledby="home-headline"><div class="home-hero-meta">${accountProfile(s)}<div class="home-context"><span>${pageIcon("stores")}${e(place)}</span><time datetime="${day}">${e(dateFormat.format(new Date(day + "T12:00:00Z")))}</time></div></div>
      <div class="home-hero-body" ${value.length > 12 ? "data-long-value" : ""}><div class="home-summary"><h2 id="home-headline">${e(heading)}</h2><div class="home-value-row"><strong class="home-value" ${showCash && hidden ? "hidden" : ""}>${e(value)}</strong>${showCash ? `<strong class="home-mask" ${hidden ? "" : "hidden"} aria-label="Saldo disembunyikan">••••</strong><button type="button" data-home-eye aria-label="${hidden ? "Tampilkan saldo" : "Sembunyikan saldo"}" aria-pressed="${hidden}">${uiIcon(hidden ? "eyeOff" : "eye")}</button>` : ""}</div><p>${e(detail)}</p></div>
      ${
        actions.length
          ? `<div class="home-hero-actions">${actions
              .map(
                (id) =>
                  `<button type="button" data-view="${e(id)}">${pageIcon(id)}${e(label(id))}</button>`,
              )
              .join("")}</div>`
          : ""
      }</div>
      ${figures.length ? `<dl class="home-financials" aria-label="Ringkasan hari ini">${figures.map(([label, amount, target]) => `<div data-home-figure="${e(label)}"><dt>${target ? `<span class="home-figure-label" id="home-sales-label">${e(label)}${arrow}</span><button type="button" class="home-figure-link" data-home-sales data-view="${target}" ${target === "orders" ? "data-open-transactions" : 'data-open-report="summary"'} aria-labelledby="home-sales-label"></button>` : e(label)}</dt><dd>${maskedAmount(amount, hidden && showCash)}</dd></div>`).join("")}</dl>` : ""}

    </section>
    <div class="home-body"><section class="home-panel home-shortcuts" aria-labelledby="home-shortcuts"><div class="home-shortcuts-head"><h2 id="home-shortcuts">Akses cepat</h2>${toggle}</div><div class="home-grid">${visible.map((id) => tile(id, label(id))).join("")}</div>${
      extra.length
        ? `<div class="home-grid home-extra" id="home-extra" hidden>${extra
            .map((id) => tile(id, label(id)))
            .join("")}</div>`
        : ""
    }</section>
    <div class="home-scope">${locations.length ? dashboardStorePicker(s, store, space, locations) : ""}</div>
    ${salesView ? homeTrend(sales, range, period, ownSales && !access.reports, hidden && showCash) : ""}
    <section class="home-work" aria-labelledby="home-work" ${queueCards || depositRows ? "" : "hidden"}><h2 id="home-work">Perlu ditindaklanjuti</h2>
      <div class="home-work-grid" ${queueCards ? "" : "hidden"}>${queueCards}</div>
      ${depositRows}
    </section>
    ${deposits}
    </div></div>`;
}

// Refresh only data-owned regions. A task being used with the keyboard keeps its
// controls until focus leaves; new data never replaces a picker, menu or dialog.
export function bindHomeLiveData(root, state, { content, bindActions, setPeriod }) {
  if (!root) return;
  const work = root.querySelector(".home-work"),
    grid = work.querySelector(".home-work-grid");
  let currentTasks = grid.innerHTML,
    pendingTasks = null,
    latest = state;
  const trend = root.querySelector(".home-trend");
  let trendMarkup = trend?.querySelector("[data-home-trend-content]")?.innerHTML;
  const drawTrend = (next) => {
    const panel = trend?.querySelector("[data-home-trend-content]");
    const fresh = next.querySelector("[data-home-trend-content]");
    if (!panel || !fresh) return;
    const sameRange =
      panel.dataset.interval === fresh.dataset.interval &&
      panel.dataset.through === fresh.dataset.through;
    if (sameRange && trendMarkup === fresh.innerHTML) return;
    trendMarkup = fresh.innerHTML;
    const selected =
      sameRange && panel.querySelector('[data-dash-bar][aria-pressed="true"]');
    const focused =
      panel.contains(document.activeElement) && document.activeElement.dataset.dashBar;
    panel.replaceWith(fresh);
    bindSalesChart(fresh, selected?.dataset?.dashBar);
    if (focused)
      fresh.querySelector(`[data-dash-bar="${focused}"]`)?.focus({ preventScroll: true });
  };
  if (trend) {
    bindSalesChart(trend);
    const buttons = trend.querySelectorAll("[data-home-period]");
    for (const button of buttons)
      button.onclick = () => {
        if (button.getAttribute("aria-pressed") === "true") return;
        setPeriod(button.dataset.homePeriod);
        for (const option of buttons)
          option.setAttribute("aria-pressed", String(option === button));
        const next = document.createElement("div");
        next.innerHTML = content(latest);
        drawTrend(next);
      };
  }
  const visibility = () => {
    grid.hidden = !grid.children.length;
    work.hidden = grid.hidden && !work.querySelector(".home-deposits");
  };
  const tasks = (markup) => {
    pendingTasks = null;
    if (markup === currentTasks) return;
    if (grid.contains(document.activeElement)) {
      pendingTasks = markup;
      return;
    }
    const expanded = new Set(
      [...grid.querySelectorAll("details[data-home-task-key]")]
        .filter((node) => node.open)
        .map((node) => node.dataset.homeTaskKey),
    );
    grid.innerHTML = markup;
    currentTasks = markup;
    grid.querySelectorAll("details[data-home-task-key]").forEach((node) => {
      node.open = expanded.has(node.dataset.homeTaskKey);
    });
    visibility();
    bindActions(latest);
  };
  bindLiveData(root, state, (fresh) => {
    latest = fresh;
    const next = document.createElement("div");
    next.innerHTML = content(fresh);
    drawTrend(next);
    for (const selector of ["#home-headline", ".home-value", ".home-summary > p"])
      root.querySelector(selector).textContent = next.querySelector(selector).textContent;
    root
      .querySelector(".home-hero-body")
      .toggleAttribute(
        "data-long-value",
        next.querySelector(".home-hero-body").hasAttribute("data-long-value"),
      );
    const figures = new Map(
      [...next.querySelectorAll("[data-home-figure]")].map((node) => [
        node.dataset.homeFigure,
        node.querySelector("[data-home-amount]").textContent,
      ]),
    );
    root.querySelectorAll("[data-home-figure]").forEach((node) => {
      if (figures.has(node.dataset.homeFigure))
        node.querySelector("[data-home-amount]").textContent = figures.get(
          node.dataset.homeFigure,
        );
    });
    // Rebuild complete name/value pairs together, so removing a settled branch
    // cannot attach another branch's balance to its old label.
    const deposits = work.querySelector(".home-deposits"),
      nextDeposits = next.querySelector(".home-deposits");
    if (nextDeposits) {
      if (deposits) deposits.replaceWith(nextDeposits);
      else work.append(nextDeposits);
    } else deposits?.remove();
    const nextRoot = next.querySelector(".home-page");
    for (const key of ["reportFrom", "reportTo", "reportPeriod"])
      root.dataset[key] = nextRoot.dataset[key];
    tasks(next.querySelector(".home-work-grid").innerHTML);
    visibility();
  });
  grid.addEventListener("focusout", (event) => {
    if (grid.contains(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (pendingTasks !== null && root.isConnected) tasks(pendingTasks);
    });
  });
}

export function bindHome({ setHidden }) {
  const root = document.querySelector(".home-page");
  if (!root) return;
  const more = root.querySelector("[data-home-more]");
  if (more)
    more.onclick = () => {
      const extra = root.querySelector("#home-extra");
      extra.hidden = !extra.hidden;
      more.setAttribute("aria-expanded", String(!extra.hidden));
      more.textContent = extra.hidden ? "Menu" : "Ringkas";
      more.title = extra.hidden ? "Semua menu" : "Ringkas menu";
    };
  const eye = root.querySelector("[data-home-eye]");
  if (eye)
    eye.onclick = () => {
      const hide = eye.getAttribute("aria-pressed") !== "true";
      eye.setAttribute("aria-pressed", String(hide));
      eye.innerHTML = uiIcon(hide ? "eyeOff" : "eye");
      root.querySelector(".home-value").hidden = hide;
      root.querySelector(".home-mask").hidden = !hide;
      eye.setAttribute("aria-label", hide ? "Tampilkan saldo" : "Sembunyikan saldo");
      for (const el of root.querySelectorAll("[data-home-amount]")) el.hidden = hide;
      for (const el of root.querySelectorAll("[data-home-mask]")) el.hidden = !hide;
      const trend = root.querySelector(".home-trend");
      if (trend) trend.hidden = hide;
      setHidden(hide);
    };
}
