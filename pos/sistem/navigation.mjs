import { uiIcon } from "../ui/ui-icons.mjs";
import { companyName } from "../transaksi/cash-flow.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import { officeApprovalCounts, storePreparationCounts } from "./warehouse-workflow.mjs";
import { workspaceGroups } from "./workspaces.mjs";
export const homePageId = (id) =>
  ["dashboard", "backoffice", "storehome", "warehouse"].includes(id) ? "home" : id;
export const canonicalPageId = (id) => (id === "costPrices" ? "pricing" : homePageId(id));
export const pageTitles = {
  home: "Beranda",
  history: "Riwayat",
  backoffice: "Dashboard Back Office",
  warehouse: "Dashboard Gudang",
  storehome: "Dashboard Toko",
  transfers: "Pengiriman & Tagihan",
  transferPrep: "Transfer stok",
  wholesale: "Wholesale",
  receiving: "Penerimaan Kiriman",
  pricing: "Harga",
  officeInventory: "Inventory",
  stockOpname: "Stock Opname",
  costPrices: "Harga",
  legacyTransfers: "Dokumen distribusi lama",
  supplierNotes: "Nota Supplier",
  service: "Pelayanan Meja",
  cutting: "Tukang Potong",
  crm: "Member & Poin",
  payments: "Metode Pembayaran",
  shifts: "Shift Kasir",
  retailFunds: `Keuangan ${companyName}`,
  storeExpenses: "Pengeluaran Toko",
  devices: "Printer & Scanner",
  discounts: "Diskon & Persetujuan",
  dashboard: "Dashboard",
  orders: "Kasir / POS",
  kitchen: "Kitchen Display",
  products: "Master Barang",
  stock: "Stok & Penerimaan",
  losses: "Reject & Waste",
  waste: "Reject & Waste",
  batches: "Laporan Batch Supplier",
  recipes: "Master Resep",
  production: "Produksi & Persiapan",
  finance: "Petty Cash & Keuangan",
  trace: "Jejak Stok & Produksi",
  reports: "Laporan",
  documents: "Admin Dokumen",
  employees: "Karyawan & Akses",
  attendance: "Absensi",
  stores: "Cabang & Gudang",
  suppliers: "Supplier",
  guide: "Panduan",
  cashier: "Kasir buah cepat",
};
const pageIcons = {
  home: "home",
  history: "history",
  dashboard: "grid",
  backoffice: "grid",
  warehouse: "warehouse",
  storehome: "store",
  transfers: "truck",
  transferPrep: "truck",
  wholesale: "note",
  legacyTransfers: "truck",
  receiving: "download",
  pricing: "price",
  officeInventory: "box",
  stockOpname: "stockTrace",
  costPrices: "calculator",
  supplierNotes: "note",
  service: "food",
  cutting: "cutting",
  crm: "members",
  payments: "card",
  shifts: "shifts",
  retailFunds: "wallet",
  storeExpenses: "bills",
  devices: "printer",
  discounts: "percent",
  orders: "receipt",
  kitchen: "kitchen",
  products: "catalog",
  stock: "box",
  losses: "remove",
  waste: "recycle",
  batches: "box",
  recipes: "recipes",
  production: "production",
  finance: "wallet",
  trace: "stockTrace",
  reports: "report",
  documents: "documents",
  employees: "team",
  attendance: "calendar",
  stores: "store",
  suppliers: "truck",
  guide: "guide",
  cashier: "display",
  edit: "edit",
  master: "master",
};
export const pageIcon = (page) =>
  uiIcon(Object.hasOwn(pageIcons, page) ? pageIcons[page] : "master", "icon");

// Sidebar grouping only. Existing page IDs, permissions and transaction flow are unchanged.
export const sections = [
  { id: "utama", label: "Ringkasan", pages: ["home", "history"] },
  {
    id: "inventory",
    label: "01 · Gudang & Penerimaan",
    pages: ["stock", "stockOpname", "products", "suppliers"],
  },
  {
    id: "pelayanan",
    label: "02 · Pelayanan & Kasir",
    pages: ["shifts", "orders", "storeExpenses"],
  },
  { id: "kitchen", label: "03 · Kitchen", pages: ["kitchen", "production", "recipes"] },
  {
    id: "laporan",
    label: "04 · Laporan & Administrasi",
    pages: ["reports", "documents"],
  },
  { id: "potong", label: "Tukang Potong", pages: ["waste"] },
  {
    id: "manajemen",
    label: "Pengelolaan",
    pages: ["crm", "discounts", "employees", "stores"],
  },
  { id: "pengaturan", label: "Pengaturan", pages: ["payments", "devices"] },
  { id: "bantuan", label: "Karyawan & Panduan", pages: ["attendance", "guide"] },
];
export function visibleSections(access) {
  if (access?.workspace)
    return [
      ...workspaceGroups(access),
      { id: "history", label: "Riwayat", pages: ["history"], standalone: true },
    ];
  const allowed = access
    ? {
        home: true,
        history: true,
        crm: access.crmAdmin,
        payments: access.cashierOwner,
        devices: access.cashierOwner || access.sell || access.master,
        discounts: access.cashierOwner,
        orders: access.sell,
        storeExpenses: access.sell && access.cashierExpenses,
        kitchen: access.kitchen || access.sell,
        shifts: access.sell || access.reports || access.finance,
        stock: access.stock || access.produce,
        stockOpname: access.stockOpname && (access.stock || access.backoffice),
        production: access.produce,
        waste: access.waste,
        losses: access.waste,
        batches: access.trace || access.finance || access.waste,
        reports: access.reports || access.finance || access.trace || access.waste,
        documents: !access.pettyCash && (access.finance || access.stock),
        finance: access.finance,
        trace: access.trace,
        employees: access.employees,
        attendance: access.attendance,
        products: access.master,
        recipes: access.master,
        stores: access.master,
        suppliers: access.master,
        guide: true,
      }
    : null;
  return sections
    .map((section) => ({
      ...section,
      pages: section.pages.filter((key) => !allowed || allowed[key]),
    }))
    .filter((section) => section.pages.length);
}
const notificationPages = {
  store: ["transferPrep", "wholesale"],
  backoffice: ["transfers", "wholesale", "retailFunds", "stockOpname"],
};

function paintBadge(badge, count, action) {
  const control = badge.parentNode;
  const label = control.querySelector("span").textContent;
  const value = count > 99 ? "99+" : String(count);
  if (badge.textContent !== value) badge.textContent = value;
  badge.hidden = count === 0;
  const description = count ? `${label}, ${count} ${action}` : label;
  if (control.getAttribute("aria-label") !== description)
    control.setAttribute("aria-label", description);
}

export function updateNavigationBadges(nav, state, store) {
  if (!nav?.querySelector(".nav-count")) return;
  const office = nav.dataset.workspaceNav === "backoffice";
  const counts = office
    ? officeApprovalCounts(state)
    : storePreparationCounts(state, store);
  const action = office ? "pengajuan menunggu persetujuan" : "nota perlu disiapkan";
  for (const group of nav.querySelectorAll("[data-nav-group]")) {
    const summary = group.querySelector(".nav-heading .nav-count");
    if (!summary) continue;
    let total = 0;
    for (const badge of group.querySelectorAll(".nav-item .nav-count")) {
      const count = counts[badge.parentNode.dataset.view] || 0;
      total += count;
      paintBadge(badge, count, action);
    }
    paintBadge(summary, total, action);
  }
}

export function navigation(title, view, icon, access, closedGroups = {}) {
  const pages = notificationPages[access?.workspace] || [];
  const kind = access?.workspace === "backoffice" ? "approval" : "preparation";
  const badge = (key) =>
    `<b class="nav-count" data-${kind}-count="${key}" aria-hidden="true" hidden></b>`;
  return visibleSections(access)
    .map((section) => {
      const items = section.pages
        .map(
          (key) =>
            `<button type="button" data-view="${key}" title="${title[key]}" aria-label="${title[key]}" class="nav-item ${view === key ? "active" : ""}" ${view === key ? 'aria-current="page"' : ""}>${icon(key)}<span>${title[key]}</span>${pages.includes(key) ? badge(key) : ""}</button>`,
        )
        .join("");
      if (section.standalone) return `<div class="nav-section">${items}</div>`;
      const open = section.pages.includes(view) || !closedGroups[section.id];
      return `<details class="nav-section" data-nav-group="${section.id}" ${open ? "open" : ""}><summary class="nav-heading"><span>${section.label}</span>${section.pages.some((key) => pages.includes(key)) ? badge("total") : ""}${uiIcon("next")}</summary><div class="nav-items">${items}</div></details>`;
    })
    .join("");
}
export function hasUnsavedForm() {
  return !!document.querySelector('main form[data-dirty="true"]');
}
export function confirmLeave() {
  return confirmAction("Isian belum disimpan. Tinggalkan halaman ini?");
}
export function trackForms() {
  document
    .querySelectorAll(
      "main form:not(#filters):not(#catalog-filter):not([data-shift-filters]):not([role=search])",
    )
    .forEach((form) => {
      form.addEventListener("input", () => (form.dataset.dirty = "true"));
      form.addEventListener("change", () => (form.dataset.dirty = "true"));
    });
}
