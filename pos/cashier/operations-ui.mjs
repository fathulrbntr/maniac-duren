import { filterDisclosure } from "../ui/workflow-ui.mjs";
import { periodField, bindDateRange } from "../ui/date-filter-ui.mjs";
import { barcodeField } from "../ui/barcode-field.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import {
  grossSubtotal,
  netSubtotal,
  lineNet,
  productDiscountAmount,
  displayedUnitPrice,
  discountRateLabel,
  soldByKg,
} from "./line-discounts.mjs";
import { progressBadge } from "../ui/progress-ui.mjs";
import { productPhoto } from "../produk/product-photos.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { cashierName } from "./cashier-shifts.mjs";
import { itemTypes } from "../produk/catalog.mjs";
import {
  cashierFields,
  bindCheckout,
  discountsPage,
  bindDiscounts,
  voidDialog,
  showVoidRecord,
  showReceipt,
  payExistingOrder,
} from "./cashier-ui.mjs";
import { devicesPage, bindDevices } from "../perangkat/devices-ui.mjs";
import { readDeviceSettings } from "../perangkat/device-settings.mjs";
import { pricesForBranch } from "../produk/branch-prices.mjs";
import { barcodeProduct, bindBarcodeInput } from "../perangkat/barcode-scanner.mjs";
import { orderVoidHistory, voidStatus } from "./order-void-history.mjs";
import { tableLabel } from "./cashier.mjs";
import { posMenuEntries, updatePosCards, posVariantDialog } from "./pos-menu.mjs";
import {
  posCategoryTabs,
  posProductCards,
  posCategoryDialog,
  posCategoryManager,
} from "../produk/pos-categories-ui.mjs";
import { menuCatalogChanged, posProductStatus } from "../produk/pos-categories.mjs";
import { employeesPage, bindEmployees } from "../karyawan/employees-ui.mjs";
import { checkOrder, needsKitchen } from "./order-stock.mjs";
import { fruitSaleLine } from "../inventory/fruit-stock.mjs";
import { fruitSaleDialog } from "./fruit-sale-dialog.mjs";
import { orderMargins } from "../transaksi/finance.mjs";
import { cashierTransactions } from "../laporan/reports.mjs";
import { escape as e, id, today, num, money, receiptCode } from "../sistem/core.mjs";
export const opsPages = [
  "devices",
  "discounts",
  "salesreport",
  "orders",
  "kitchen",
  "trace",
  "finance",
  "employees",
  "attendance",
  "guide",
];
const isPaid = (o) =>
  o.payment_status === "paid" || (!o.payment_status && o.status === "paid");
const paymentLabel = (o) =>
  o.payment_status === "refunded" ? "Dikembalikan" : isPaid(o) ? "Lunas" : "Belum bayar";
const orderProgress = (o) =>
  ({
    queued: "pending",
    preparing: "active",
    ready: "active",
    paid: "done",
    cancelled: "cancelled",
  })[o.status] || "pending";
const orderLabel = (o) =>
  ({
    queued: isPaid(o) ? "Antre" : "Menunggu bayar",
    preparing: "Dibuat",
    ready: "Siap",
    paid: "Selesai",
    cancelled: "Dibatalkan",
  })[o.status] || o.status;
const actions = {
  store_save: "Ubah data toko & header struk",
  receipt: "Terima buah",
  unit_receipt: "Terima bahan / produk",
  sort: "Sortir buah",
  recover: "Olah reject menjadi bahan",
  produce: "Produksi bahan",
  reject_mark: "Catat reject",
  reject_process: "Olah reject",
  reject_coral: "Olah Coral",
  reject_loss: "Waste",
  reject_void: "Batalkan reject / waste",
  waste_process: "Olah reject",
  inventory_loss: "Waste / penyusutan",
  sale: "Jual buah",
  order_create: "Buat pesanan",
  order_start: "Mulai buat pesanan",
  order_ready: "Pesanan siap",
  order_pay: "Bayar pesanan",
  order_complete: "Pesanan diserahkan",
  order_direct: "Selesaikan produk siap jual",
  order_cancel: "Batalkan pesanan",
  order_void: "Void pesanan",
  discount_save: "Atur diskon",
  cashier_approval_request: "Minta persetujuan",
  cashier_approval_decide: "Keputusan owner",
  movement: "Transfer",
  void: "Batalkan penjualan",
  production_void: "Batalkan produksi",
  waste_void: "Batalkan olahan",
  employee_save: "Ubah karyawan",
  attendance_in: "Absen masuk",
  attendance_out: "Absen pulang",
};
const field = (label, html) => `<label class="field">${label}${html}</label>`;
const input = (name, type = "text", extra = "") =>
  `<input name="${name}" type="${type}" ${extra}>`;
const opts = (rows, value = "") =>
  rows
    .map(
      (x) =>
        `<option value="${e(x.id)}" ${x.id === value ? "selected" : ""}>${e(x.name)}</option>`,
    )
    .join("");
const table = (heads, rows) =>
  `<div class="table-wrap"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${heads.length}" class="empty">Belum ada data.</td></tr>`}</tbody></table></div>`;
const header = (name, description, buttons = "") =>
  `<div class="intro"><div><h2>${name}</h2><p class="muted">${description}</p></div><div class="toolbar">${buttons}<button id="ops-refresh">Perbarui</button></div></div>`;
const fruitSupplier = (s, supplierId) =>
  supplierId ? nm(s, "suppliers", supplierId) : "Stok awal tanpa supplier";
const nm = (s, key, value) =>
  s[key]?.find((x) => x.id === value)?.name ||
  (key === "employees" ? s.people?.find((x) => x.id === value)?.name : null) ||
  value?.slice(0, 8) ||
  "—";
const button = (label, action, value, cls = "") =>
  `<button class="small ${cls}" data-op="${action}" data-id="${e(value)}">${label}</button>`;
const cost = (n) => (n == null ? "Belum diketahui" : money(n));
const allowed = (s, p) => !s.access || s.access[p];
let draft = [];
let orderTabScope = "",
  orderTab = "cashier";
function currentOrderTab(s, store) {
  const scope = JSON.stringify([s.me?.userId || s.me?.id || "", store]);
  if (scope !== orderTabScope) {
    orderTabScope = scope;
    orderTab = "cashier";
  }
  if (orderTab === "cashier" && !allowed(s, "sell")) orderTab = "transactions";
  return orderTab;
}
function transactionOrders(s, store) {
  const priority = { ready: 0, preparing: 1, queued: 2, paid: 3, cancelled: 4 };
  return (s.orders || [])
    .filter((o) => o.store_id === store && o.status !== "cancelled")
    .sort(
      (a, b) =>
        (priority[a.status] ?? 5) - (priority[b.status] ?? 5) ||
        (b.created_at || b.business_date || "").localeCompare(
          a.created_at || a.business_date || "",
        ),
    );
}

function transactionActions(s, order) {
  if (!allowed(s, "sell")) return "";
  if (!isPaid(order)) return button("Bayar sekarang", "pay", order.id, "primary");
  if (needsKitchen(order))
    return order.status === "ready"
      ? button("Selesai", "order_complete", order.id, "primary")
      : "";
  return ["queued", "preparing", "ready"].includes(order.status)
    ? button("Selesai", "order_direct", order.id, "primary")
    : "";
}
function orderQueue(s, orders) {
  return `<section class="panel order-queue"><div class="header-row"><h3>Transaksi</h3><span class="order-queue-count">${num(orders.length)} transaksi</span></div><div class="order-transactions">${
    orders
      .map((o) => {
        const actions = transactionActions(s, o);
        return `<div class="order-transaction" data-progress="${orderProgress(o)}"><button type="button" class="order-transaction-open" data-op="order_receipt" data-id="${e(o.id)}" aria-label="Buka detail dan struk pesanan ${e(receiptCode(o.id))}"><span class="order-transaction-copy"><strong>#${e(receiptCode(o.id))}<span>${e(tableLabel(o.table_no))}</span></strong><span class="order-transaction-meta">${e(o.business_date)} · ${e(paymentLabel(o))}${o.payment ? " · " + e(o.payment) : ""}<span>Kasir: ${e(cashierName(o))}</span></span></span><span class="order-transaction-value"><strong>${money(o.total)}</strong>${progressBadge(orderProgress(o), orderLabel(o))}</span></button>${actions ? `<div class="order-transaction-actions">${actions}</div>` : ""}</div>`;
      })
      .join("") || '<p class="empty">Belum ada transaksi di cabang ini.</p>'
  }</div></section>`;
}
function voidQueue(entries) {
  return `<section class="panel order-queue"><div class="header-row"><h3>Void</h3><span class="order-queue-count">${num(entries.length)} transaksi</span></div><div class="order-transactions">${
    entries
      .map(({ orderId, order, request }) => {
        const status = voidStatus(order, request);
        return `<div class="order-transaction"><button type="button" class="order-transaction-open" data-op="void_record" data-id="${e(orderId)}"><span class="order-transaction-copy"><strong>#${e(receiptCode(orderId))}</strong><span class="order-transaction-meta">${e(request?.created_at?.slice(0, 10) || order?.business_date || "")} · ${e(request?.details.reason || order?.void_meta?.reason || "Void transaksi")}</span></span><span class="order-transaction-value"><strong>${money(order?.total ?? request?.details.total ?? 0)}</strong>${progressBadge(status === "Menunggu owner" ? "pending" : status === "Disetujui" ? "active" : "cancelled", status)}</span></button></div>`;
      })
      .join("") ||
    '<p class="empty">Belum ada permintaan atau transaksi void di cabang ini.</p>'
  }</div></section>`;
}
function orderWorkspace(s, store, cashier) {
  const selected = currentOrderTab(s, store),
    orders = transactionOrders(s, store);
  const tabs = [
    ...(allowed(s, "sell") ? [["cashier", "Kasir"]] : []),
    ["transactions", "Transaksi"],
    ["void", "Void"],
  ];
  return `<section class="order-workspace"><div class="order-page-head"><div class="order-page-tabs segmented-control" role="tablist" aria-label="Halaman POS">${tabs
    .map(
      ([key, label]) =>
        `<button type="button" id="order-tab-${key}" role="tab" data-order-tab="${key}" aria-controls="order-panel-${key}" aria-selected="${selected === key}" tabindex="${selected === key ? 0 : -1}"><span>${label}</span>${key === "transactions" ? `<span class="order-tab-count" data-order-count>${num(orders.length)}</span>` : ""}</button>`,
    )
    .join(
      "",
    )}</div></div>${cashier ? `<div id="order-panel-cashier" class="order-page-panel" role="tabpanel" aria-labelledby="order-tab-cashier" ${selected !== "cashier" ? "hidden" : ""}>${cashier}</div>` : ""}<div id="order-panel-transactions" class="order-page-panel" role="tabpanel" aria-labelledby="order-tab-transactions" ${selected !== "transactions" ? "hidden" : ""}>${orderQueue(s, orders)}</div><div id="order-panel-void" class="order-page-panel" role="tabpanel" aria-labelledby="order-tab-void" ${selected !== "void" ? "hidden" : ""}>${voidQueue(orderVoidHistory(s, store))}</div></section>`;
}
function bindOrderTabs(s, store) {
  const root = document.querySelector(".order-workspace"),
    tabs = root?.querySelector(".order-page-tabs");
  if (!tabs) return;
  const buttons = [...tabs.querySelectorAll("[data-order-tab]")];
  const select = (key) => {
    const chosen = buttons.find((b) => b.dataset.orderTab === key);
    if (!chosen) return;
    orderTab = key;
    for (const button of buttons) {
      const selected = button === chosen;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      root.querySelector("#" + button.getAttribute("aria-controls")).hidden = !selected;
    }
  };
  for (const button of buttons) {
    button.onclick = () => {
      select(button.dataset.orderTab);
      tabs.scrollIntoView?.({ block: "nearest" });
    };
    button.onkeydown = (event) => {
      const index = buttons.indexOf(button);
      const next = {
        ArrowRight: (index + 1) % buttons.length,
        ArrowLeft: (index + buttons.length - 1) % buttons.length,
        Home: 0,
        End: buttons.length - 1,
      }[event.key];
      if (next == null) return;
      event.preventDefault();
      buttons[next].focus({ preventScroll: true });
      buttons[next].click();
    };
  }
  select(currentOrderTab(s, store));
}
const emptyCart = `<div class="order-empty">${uiIcon("bag")}<b>Pesanan masih kosong</b><small>Scan barcode atau pilih produk<br>untuk mulai melayani pelanggan.</small></div>`;
function countCartItems(s) {
  return draft.reduce((count, line) => {
    const unit = s.products.find((p) => p.id === line.productId)?.stockUnit;
    return count + (line.pieces ?? (["pcs", "porsi"].includes(unit) ? line.qty : 1));
  }, 0);
}
function cartDiscountPicker(s, line, index, name, product) {
  if (!(s.stockDemo || s.lineDiscountVersion >= 146)) return "";
  const promos = (s.discounts || []).filter(
    (d) => d.active && (d.kind !== "per_kg" || soldByKg(product, line)),
  );
  const chosen = line.lineDiscount;
  const stale =
    chosen && !promos.some((d) => d.id === chosen.id && d.version === chosen.version);
  return `<select class="order-line-promo" data-line-discount="${index}" aria-label="Diskon untuk ${e(name)}, baris ${index + 1}" ${!promos.length && !chosen ? "disabled" : ""}>
    <option value="">${chosen ? "Tanpa diskon" : promos.length ? "Pilih diskon" : "Belum ada diskon aktif"}</option>
    ${stale ? '<option value="stale" selected disabled>Pilih ulang diskon</option>' : ""}
    ${promos.map((d) => `<option value="${e(d.id)}" ${!stale && chosen?.id === d.id ? "selected" : ""}>${e(d.name)} · ${discountRateLabel(d)}</option>`).join("")}
  </select>`;
}
function cartLines(s) {
  return (
    draft
      .map((x, i) => {
        const p = s.products.find((p) => p.id === x.productId);
        const fruit = p?.stockUnit === "kg_butir";
        const unit = fruit ? (x.unit === "KG" ? "kg" : "butir") : p?.stockUnit || "pcs";
        const name = nm(s, "products", x.productId),
          photo = productPhoto(p);
        const amount = productDiscountAmount(x);
        return `<article class="order-cart-line">
          <div class="order-cart-photo">${photo ? `<img src="${e(photo)}" alt="" loading="lazy" decoding="async">` : uiIcon("bag")}</div>
          <div class="order-cart-copy"><strong>${e(name)}</strong><span>${num(x.qty)} ${e(unit)} × ${money(displayedUnitPrice(x))}${x.lineDiscount?.kind === "per_kg" ? "/kg" : ""}</span></div>
          <div class="order-line-amount"><b>${money(lineNet(x))}</b>${amount ? `<small>−${money(amount)}</small>` : ""}</div>
          <div class="order-cart-actions">${cartDiscountPicker(s, x, i, name, p)}
            ${!fruit ? `<div class="order-qty"><button type="button" data-draft-qty="${i}" data-delta="-1" aria-label="Kurangi jumlah ${e(name)}">−</button><span aria-label="Jumlah ${e(name)}">${num(x.qty)}</span><button type="button" data-draft-qty="${i}" data-delta="1" aria-label="Tambah jumlah ${e(name)}">+</button></div>` : ""}
            <button type="button" class="order-remove" data-remove-line="${i}" aria-label="Hapus ${e(name)}" title="Hapus item">${uiIcon("remove")}</button>
          </div>
          ${fruit ? `<details class="order-item-trace"><summary>Detail label buah</summary><small>${num(x.kg)} kg · ${x.pieces} butir · ${e(fruitSupplier(s, x.supplierId))} · ${e((x.lotId || "").slice(0, 8))}${x.barcode ? `<br>${e(x.barcode)}` : ""}</small></details>` : ""}
        </article>`;
      })
      .join("") || emptyCart
  );
}
export function opsPage(view, s, store, salesFrom) {
  if (view === "orders") s = pricesForBranch(s, store);
  if (view === "devices") return devicesPage(s);
  if (["employees", "attendance"].includes(view)) return employeesPage(view, s, store);
  const note = !s.opsVersion
    ? '<div class="notice">Fitur operasional baru memerlukan SQL versi 009 dan login. Demo lama hanya menampilkan struktur; tombol simpan baru tidak mengubah data demo.</div>'
    : "";
  let html = "";
  if (view === "guide")
    html =
      header("Urutan pendataan", "Gunakan alur yang sama di setiap cabang.") +
      `<section class="panel"><ol class="flow-guide"><li><b>Data karyawan dan cabang</b><p>Tentukan siapa yang menerima, membuat, menjual, serta cabang yang boleh diakses.</p></li><li><b>Supplier, produk, bahan, dan resep</b><p>Buah: kg + butir. ${e(itemTypes.raw)}: g/ml/kg/pcs. ${e(itemTypes.prep)}: bahan hasil kitchen. ${e(itemTypes.recipe)}: menu dengan resep, satuan porsi. ${e(itemTypes.direct)}: produk supplier atau kemasan siap jual. ${e(itemTypes.finished)}: produk hasil olahan, termasuk Durpas dan Coral.</p></li><li><b>Barang datang</b><p>Catat supplier, jumlah, total modal dan kedaluwarsa. Akun penerima terekam otomatis. Penerimaan buah langsung siap jual setelah penurunan selesai.</p></li><li><b>Persiapan kitchen</b><p>Catat reject agar terpisah dari stok kasir. Olah reject menjadi Durpas/Coral, lalu gunakan Olah Coral untuk menimbang daging bersih. Produksi bahan dipakai untuk cendol, jelly, dan ketan. Modal mengikuti hasil.</p></li><li><b>Pesanan & kitchen</b><p>Kasir menerima pembayaran dan membuat satu pesanan buah/dessert/produk supplier. Buah dan produk siap jual langsung selesai serta dipotong stoknya saat bayar. Hanya ${e(itemTypes.recipe)} masuk kitchen; stok bahan resep dipotong saat Mulai buat. Bayar di kasir → Antre → Dibuat → Siap → Diserahkan. Pesanan antre mencadangkan bahan. Stok fisik dipotong saat kitchen mulai membuat; pembatalan antre melepaskan cadangan.</p></li><li><b>Waste, absensi, dan pemeriksaan</b><p>Catat bahan basi/salah buat dan penyusutan berat. Cocokkan stok fisik dengan Jejak stok. Periksa biaya yang belum diketahui sebelum membaca laba kotor.</p></li></ol></section>`;
  if (view === "discounts") html = discountsPage(s);
  if (view === "kitchen") html = kitchenPage(s, store);
  if (view === "orders") {
    const draftTotal = grossSubtotal(draft);
    const itemCount = countCartItems(s);
    const scannerEnabled = readDeviceSettings().scanner.enabled;
    const cashier = allowed(s, "sell")
      ? `<div class="order-screen"><section class="panel order-catalog" aria-label="Katalog produk"><div class="order-catalog-tools"><label class="order-search">${uiIcon("search")}<span class="sr-only">Cari produk atau SKU</span><input id="order-search" type="search" placeholder="Cari produk atau SKU" autocomplete="off"></label><div class="order-barcode-entry">${barcodeField(`<input aria-label="Scan barcode produk" id="order-scan" type="text" maxlength="256" autocomplete="off" spellcheck="false" placeholder="Scan barcode produk" ${scannerEnabled ? "" : "disabled"}>`)}<button type="button" id="order-scan-add" ${scannerEnabled ? "" : "disabled"}>Tambah</button></div><p id="order-scan-status" role="status">${scannerEnabled ? "" : "Scanner nonaktif. Aktifkan melalui Printer & Scanner."}</p></div><div class="order-menu-toolbar"><div class="order-categories segmented-control" role="group" aria-label="Kategori menu">${posCategoryTabs(s)}</div>${allowed(s, "master") ? `<details class="order-menu-settings"><summary aria-label="Pengaturan kategori" title="Pengaturan kategori">${uiIcon("settings")}</summary><div class="order-category-actions"><button type="button" id="add-pos-category">Tambah kategori</button><button type="button" id="manage-pos-categories">Kelola kategori & produk</button></div></details>` : ""}</div><div id="order-products" class="order-product-grid" role="region" aria-label="Daftar produk" tabindex="0">${posProductCards(s, store, draft)}</div><p id="order-no-results" class="empty" hidden>Menu tidak ditemukan. Coba kata kunci lain.</p></section><aside class="panel order-summary"><div class="order-summary-head"><div><h3>Pesanan saat ini</h3><span class="order-count" id="order-item-count">${num(itemCount)} item</span></div><button id="customer-display-open" type="button" class="order-display-button" title="Layar pelanggan wireless" aria-label="Buka layar pelanggan wireless">${uiIcon("display")}</button></div><div class="order-summary-scroll"><div id="order-draft" class="order-cart-items">${cartLines(s)}</div><details class="order-options"><summary>Meja, member & diskon ${uiIcon("settings")}</summary><div>${cashierFields(s)}</div></details></div><div class="order-checkout-footer"><div class="order-bill"><div><span>Subtotal</span><b id="order-subtotal">${money(draftTotal)}</b></div><div><span>Diskon</span><b id="order-discount-amount">${money(0)}</b></div><div class="order-total-row"><span>Total pembayaran</span><strong id="order-total">${money(draftTotal)}</strong></div></div><button class="primary full order-save" id="save-order" ${draft.length ? "" : "disabled"}>${s.stockDemo ? "Uji pembayaran" : "Bayar sekarang"} · ${money(draftTotal)}</button><p id="order-stock-message" class="order-payment-hint" aria-live="polite"></p><p id="checkout-block-reason" class="order-payment-hint" role="status" hidden></p></div></aside></div>`
      : "";
    html = orderWorkspace(s, store, cashier);
  }
  if (view === "salesreport")
    html =
      header(
        "Penjualan",
        allowed(s, "reports")
          ? "Riwayat transaksi lunas di cabang aktif."
          : "Riwayat transaksi lunas yang Anda layani di cabang aktif.",
      ) +
      `<section class="panel">${filterDisclosure(`<div class="filter-fields filter-row">${periodField(salesFrom ? "today" : "monthToDate", { monthToDate: true })}${field("Dari", input("reportFrom", "date", `id="sales-from" value="${salesFrom || today().slice(0, 8) + "01"}"`))}${field("Sampai", input("reportTo", "date", `id="sales-to" value="${today()}"`))}</div>`)}<div id="sales-result" data-preview-table="Detail penjualan"></div></section>`;
  if (view === "trace")
    html =
      header(
        "Jejak stok",
        "Pilih penerimaan atau hasil untuk melihat pergerakan dan asal bahan lintas proses.",
      ) +
      `<section class="panel">${field("Telusuri lot / penerimaan", `<select id="trace-lot"><option value="">Semua pergerakan</option>${opts([...s.lots, ...s.unitLots].filter((l) => l.storeId === store).map((l) => ({ id: l.id, name: `${nm(s, "products", l.productId)} · ${l.date} · ${l.id.slice(0, 8)}` })))}</select>`)}<div id="trace-result"></div></section>`;
  if (view === "finance")
    html =
      header(
        "Biaya & laba kotor",
        "Biaya bahan aktual. Belum termasuk gaji, sewa, listrik, pajak dan biaya operasional lain.",
      ) +
      `<section class="panel">${filterDisclosure(`<div class="form-grid">${periodField("monthToDate", { monthToDate: true })}${field("Dari", input("financeFrom", "date", `id="finance-from" value="${today().slice(0, 8)}01"`))}${field("Sampai", input("financeTo", "date", `id="finance-to" value="${today()}"`))}${field("Supplier buah", `<select id="finance-supplier"><option value="">Semua supplier</option>${opts(s.suppliers)}</select>`)}</div>`)}<div id="finance-result"></div></section>`;
  return note + html;
}
export function bindOps(view, s, store, ctx) {
  if (view === "orders") {
    const base = s,
      getState = ctx.getState;
    ctx = { ...ctx, getState: () => pricesForBranch(getState?.() || base, store) };
    s = ctx.getState();
  }
  if (view === "devices") return bindDevices(s, store, ctx);
  if (["employees", "attendance"].includes(view))
    return bindEmployees(view, s, store, ctx);
  if (!opsPages.includes(view)) return;
  if (view === "discounts") {
    bindDiscounts(ctx);
    return;
  }
  document.querySelector("#ops-refresh")?.addEventListener("click", async () => {
    try {
      await ctx.refresh();
      ctx.render();
    } catch (err) {
      ctx.toast(err.message);
    }
  });
  const save = async (action, p) => {
    if (!s.opsVersion) {
      ctx.toast("Hubungkan database versi 009 untuk fitur ini.");
      return false;
    }
    return ctx.mutate(action, {
      id: id(),
      storeId: store,
      date: today(),
      ...p,
    });
  };
  const bindActions = (root) => {
    root.querySelectorAll("[data-op]").forEach(
      (b) =>
        (b.onclick = async () => {
          const key = b.dataset.id,
            op = b.dataset.op;
          if (op === "pay") {
            payExistingOrder(ctx, store, key);
          } else if (op === "cancel") {
            voidDialog(ctx, store, key);
          } else if (op === "order_receipt") {
            showReceipt(
              ctx,
              key,
              false,
              view === "orders" ? { transaction: true } : undefined,
            );
          } else if (op === "void_record") {
            showVoidRecord(ctx, store, key);
          } else if (
            [
              "order_start",
              "order_ready",
              "order_complete",
              "order_direct",
              "attendance_in",
              "attendance_out",
            ].includes(op)
          ) {
            if (await save(op, key ? { orderId: key } : {})) ctx.render();
          }
        }),
    );
  };
  bindActions(document);
  if (view === "orders") bindOrderTabs(s, store);
  if (view === "orders" && document.querySelector("#order-products")) {
    const categoryContext = () => ({
      ...ctx,
      state: s,
      render: (updated) => {
        s = ctx.getState?.() || updated || s;
        refreshCatalog();
        showDraft();
        variantDialog?.refresh();
      },
    });
    document
      .querySelector("#add-pos-category")
      ?.addEventListener("click", () => posCategoryDialog(categoryContext()));
    document
      .querySelector("#manage-pos-categories")
      ?.addEventListener("click", () => posCategoryManager(categoryContext()));
    const container = document.querySelector("#order-draft");
    const totalNode = document.querySelector("#order-total");
    const countNode = document.querySelector("#order-item-count");
    const saveButton = document.querySelector("#save-order");
    let activeCategory = "all",
      variantDialog = null,
      fruitDialog = null,
      updateCheckout = () => {};
    const productGrid = document.querySelector("#order-products");
    const updateCards = () => {
      const visible = updatePosCards(
        document,
        s,
        store,
        draft,
        activeCategory,
        document.querySelector("#order-search")?.value || "",
      );
      document.querySelector("#order-no-results").hidden =
        visible > 0 || !!productGrid.querySelector(".empty");
    };
    let previousCart;
    const showDraft = () => {
      const total = netSubtotal(draft),
        count = countCartItems(s),
        html = cartLines(s);
      if (html !== previousCart) {
        container.innerHTML = html;
        previousCart = html;
      }
      totalNode.textContent = money(total);
      countNode.textContent = `${num(count)} item`;
      const stock = checkOrder(s, store, draft, today());
      saveButton.disabled = !draft.length || !stock.ok;
      document.querySelector("#order-stock-message").textContent = stock.ok
        ? ""
        : stock.reason;
      updateCards();
      saveButton.textContent = `${s.stockDemo ? "Uji pembayaran" : "Bayar sekarang"} · ${money(total)}`;
      updateCheckout();
    };
    const addDraftLine = (x) => {
      const stock = checkOrder(s, store, [...draft, x], today());
      if (!stock.ok) return stock;
      const p = s.products.find((p) => p.id === x.productId);
      if (p?.stockUnit !== "kg_butir") {
        const match = draft.find(
          (line) =>
            line.productId === x.productId &&
            line.price === x.price &&
            !line.lineDiscount,
        );
        if (match) match.qty += x.qty;
        else draft.push(x);
      } else draft.push(x);
      showDraft();
      return stock;
    };
    showDraft();
    document.querySelector("#order-products").addEventListener("stock-refresh", (ev) => {
      const next = pricesForBranch(ev.detail, store);
      const changed = menuCatalogChanged(s, next);
      s = next;
      if (changed) refreshCatalog();
      showDraft();
      variantDialog?.refresh();
      const orders = transactionOrders(s, store);
      for (const [key, html] of [
        ["transactions", orderQueue(s, orders)],
        ["void", voidQueue(orderVoidHistory(s, store))],
      ]) {
        const panel = document.querySelector("#order-panel-" + key);
        panel.innerHTML = html;
        bindActions(panel);
      }
      const count = document.querySelector("[data-order-count]");
      if (count) count.textContent = num(orders.length);
    });
    const scanInput = document.querySelector("#order-scan");
    const scanStatus = document.querySelector("#order-scan-status");
    const scanProduct = (raw, settings) => {
      s = ctx.getState();
      return barcodeProduct(s, raw, settings);
    };
    const addScannedFruit = (scan) => {
      const line = fruitSaleLine(s, store, scan);
      const stock = addDraftLine(line);
      if (!stock.ok) throw Error(stock.reason);
      scanStatus.textContent = `Ditambahkan: ${scan.product.name} · ${num(line.kg)} kg · 1 butir · ${fruitSupplier(s, line.supplierId)}.`;
    };
    const openFruit = (name, products) => {
      if (fruitDialog?.hasAttribute("open")) return false;
      fruitDialog = fruitSaleDialog({
        name,
        products,
        scanProduct,
        modal: ctx.modal,
        onScan: addScannedFruit,
        onClose: (added) => {
          if (!added) scanStatus.textContent = "Penambahan buah dibatalkan.";
          if (scanInput && !scanInput.disabled) scanInput.focus();
        },
      });
      return true;
    };
    const selectProduct = (p) => {
      const status = posProductStatus(s, store, p, draft, today());
      if (!status.ok) {
        ctx.toast(status.reason);
        return false;
      }
      if (p.stockUnit === "kg_butir") return openFruit(p.name, [p]);
      const result = addDraftLine({
        productId: p.id,
        qty: 1,
        price: Number(p.salePrice),
      });
      if (!result.ok) ctx.toast(result.reason);
      return result.ok;
    };
    if (scanInput) {
      const scan = bindBarcodeInput(scanInput, {
        onScan: (raw, settings) => {
          if (document.querySelector("dialog[open]"))
            throw Error("Tutup pop-up sebelum scan produk berikutnya.");
          const scanned = scanProduct(raw, settings);
          const { product, scale } = scanned;
          if (scale) {
            addScannedFruit(scanned);
          } else if (product.stockUnit === "kg_butir") {
            openFruit(product.name, [product]);
            scanStatus.textContent = `Scan label pada ${product.name}.`;
          } else {
            if (!selectProduct(product)) {
              scanStatus.textContent =
                "Belum ditambahkan. Periksa ketersediaan stok dan harga produk.";
              return false;
            }
            scanStatus.textContent = `Ditambahkan: ${product.name} × 1 ${product.stockUnit || "pcs"}.`;
            scanInput.focus();
          }
        },
        onError: (message) => (scanStatus.textContent = message),
      });
      document.querySelector("#order-scan-add").onclick = scan;
    }
    document.querySelector("#order-products")?.addEventListener("click", (ev) => {
      const card = ev.target.closest("[data-menu-key]");
      if (
        !card ||
        card.disabled ||
        card.hidden ||
        variantDialog?.dialog.hasAttribute("open") ||
        fruitDialog?.hasAttribute("open")
      )
        return;
      const entry = posMenuEntries(s, activeCategory).find(
        (x) => x.key === card.dataset.menuKey,
      );
      if (!entry) return;
      if (entry.products.every((p) => p.stockUnit === "kg_butir")) {
        openFruit(entry.name, entry.products);
        return;
      }
      if (!entry.hasVariants) {
        selectProduct(entry.products[0]);
        return;
      }
      variantDialog = posVariantDialog({
        key: entry.key,
        category: activeCategory,
        getState: () => s,
        getDraft: () => draft,
        store,
        modal: ctx.modal,
        onConfirm: selectProduct,
      });
    });
    bindProductFilter(document.querySelector("#order-search"), () =>
      posMenuEntries(s, activeCategory).flatMap((entry) => entry.products),
    );
    const filterProducts = () => {
      updateCards();
      productGrid.scrollTop = 0;
    };
    document.querySelector("#order-search")?.addEventListener("input", filterProducts);
    const selectCategory = (key) => {
      activeCategory = key;
      document.querySelectorAll("[data-order-category]").forEach((item) => {
        const selected = item.dataset.orderCategory === key;
        item.classList.toggle("selected", selected);
        item.setAttribute("aria-pressed", String(selected));
      });
      updateCards();
    };
    document.querySelector(".order-categories")?.addEventListener("click", (ev) => {
      const button = ev.target.closest("[data-order-category]");
      if (!button || button.dataset.orderCategory === activeCategory) return;
      selectCategory(button.dataset.orderCategory);
      productGrid.scrollTop = 0;
    });
    function refreshCatalog() {
      document.querySelector(".order-categories").innerHTML = posCategoryTabs(s);
      document.querySelector("#order-products").innerHTML = posProductCards(
        s,
        store,
        draft,
      );
      if (
        ![...document.querySelectorAll("[data-order-category]")].some(
          (b) => b.dataset.orderCategory === activeCategory,
        )
      )
        activeCategory = "all";
      selectCategory(activeCategory);
    }
    container.addEventListener("change", (ev) => {
      const picker = ev.target.closest("[data-line-discount]");
      if (!picker) return;
      const line = draft[Number(picker.dataset.lineDiscount)];
      if (!line) return;
      const discount = s.discounts?.find((d) => d.active && d.id === picker.value);
      if (picker.value && !discount) return;
      if (discount) {
        const { id, version, name, kind, value } = discount;
        line.lineDiscount = {
          id,
          version,
          name,
          kind,
          value,
          ...(kind === "per_kg" ? { basis: "kg" } : {}),
        };
      } else delete line.lineDiscount;
      const index = picker.dataset.lineDiscount;
      showDraft();
      container
        .querySelector(`[data-line-discount="${index}"]`)
        ?.focus({ preventScroll: true });
    });
    container.addEventListener("click", (ev) => {
      const remove = ev.target.closest("[data-remove-line]");
      if (remove) {
        draft.splice(Number(remove.dataset.removeLine), 1);
        showDraft();
        return;
      }
      const change = ev.target.closest("[data-draft-qty]");
      if (change) {
        const index = Number(change.dataset.draftQty);
        const candidate = draft.map((x, i) =>
          i === index
            ? { ...x, qty: Math.max(1, x.qty + Number(change.dataset.delta)) }
            : x,
        );
        const stock = checkOrder(s, store, candidate, today());
        if (Number(change.dataset.delta) > 0 && !stock.ok) {
          ctx.toast(stock.reason);
          return;
        }
        draft = candidate;
        showDraft();
      }
    });
    updateCheckout = bindCheckout(
      { ...ctx, getState: () => ctx.getState?.() || s },
      store,
      () => draft,
      () => {
        draft = [];
      },
    );
    const checkout = saveButton.onclick;
    saveButton.onclick = (ev) => {
      if (fruitDialog?.hasAttribute("open")) {
        ctx.toast("Selesaikan atau tutup pop-up buah sebelum pembayaran.");
        return;
      }
      return checkout?.(ev);
    };
  }
  if (view === "trace") {
    const renderTrace = () => {
      const key = document.querySelector("#trace-lot").value;
      const ancestry = new Set(key ? [key] : []);
      let changed = true;
      while (changed) {
        changed = false;
        for (const row of s.journal || []) {
          if (row.qty > 0 && ancestry.has(row.lot_id))
            for (const parent of s.journal.filter(
              (p) => p.event_id === row.event_id && p.qty < 0,
            )) {
              if (!ancestry.has(parent.lot_id)) {
                ancestry.add(parent.lot_id);
                changed = true;
              }
            }
        }
        for (const l of s.lots) {
          if (ancestry.has(l.id) && l.sourceLotId && !ancestry.has(l.sourceLotId)) {
            ancestry.add(l.sourceLotId);
            changed = true;
          }
        }
      }
      const rows = (s.journal || []).filter(
        (x) => x.store_id === store && (!key || ancestry.has(x.lot_id)),
      );
      document.querySelector("#trace-result").innerHTML =
        (key
          ? `<p>Menampilkan lot terpilih beserta ${Math.max(0, ancestry.size - 1)} lot asalnya. Penerimaan sebelum upgrade mungkin belum mempunyai jurnal.</p>`
          : "") +
        table(
          ["Waktu / kegiatan", "Produk / lot", "Supplier", "Perubahan stok", "Pelaksana"],
          rows.map((x) => {
            const ev = s.events.find((v) => v.id === x.event_id);
            return `<tr><td>${e(ev?.business_date)}<small>${e(actions[ev?.action] || ev?.action)}</small></td><td>${e(nm(s, "products", x.product_id))}<small>${e(x.lot_id.slice(0, 8))}</small></td><td>${e(nm(s, "suppliers", x.supplier_id))}</td><td>${x.qty > 0 ? "+" : ""}${num(x.qty)} ${e(x.unit)}${x.pieces ? ` / ${num(x.pieces)} butir` : ""}</td><td>${e(nm(s, "employees", ev?.employee_id))}</td></tr>`;
          }),
        );
    };
    document.querySelector("#trace-lot").onchange = renderTrace;
    renderTrace();
  }
  if (view === "salesreport") {
    const sales = cashierTransactions(s, store).sort((a, b) =>
      b.date.localeCompare(a.date),
    );
    const draw = () => {
      const from = document.querySelector("#sales-from").value,
        to = document.querySelector("#sales-to").value;
      const rows = sales.filter((o) => o.date >= from && o.date <= to);
      document.querySelector("#sales-result").innerHTML =
        `<div class="stats"><div class="stat"><small>Omzet</small><strong>${money(rows.reduce((a, x) => a + x.total, 0))}</strong></div><div class="stat"><small>Transaksi lunas</small><strong>${rows.length}</strong></div></div>${table(
          ["Tanggal / struk", "Item", "Pembayaran", "Total"],
          rows.map(
            (o) =>
              `<tr data-record-id="${e(o.id)}"><td><b>#${e(receiptCode(o.id))}</b><small>${e(o.date)}</small></td><td>${o.lines.map((l) => `${e(l.name)} × ${num(l.qty)} ${e(l.unit)}`).join("<br>")}</td><td>${e(o.payment)}</td><td>${money(o.total)}</td></tr>`,
          ),
        )}`;
    };
    bindDateRange(document.querySelector("#sales-from").closest(".filter-fields").querySelector("[data-range-preset]"), document.querySelector("#sales-from"), document.querySelector("#sales-to"), draw);
    document.querySelector("#sales-from").onchange = draw;
    document.querySelector("#sales-to").onchange = draw;
    draw();
  }
  if (view === "finance") {
    const renderFinance = () => {
      const from = document.querySelector("#finance-from").value,
        to = document.querySelector("#finance-to").value,
        supplier = document.querySelector("#finance-supplier").value;
      const rows = (s.money || []).filter((x) => {
        const ev = s.events.find((e) => e.id === x.event_id);
        return (
          x.store_id === store && ev?.business_date >= from && ev?.business_date <= to
        );
      });
      const unknown = rows.filter((x) => x.cost == null).length,
        rev = rows.reduce((a, x) => a + +x.revenue, 0),
        cogs = rows
          .filter((x) => ["sale", "reversal"].includes(x.category))
          .reduce((a, x) => a + +(x.cost || 0), 0),
        loss = rows
          .filter((x) => x.category === "loss")
          .reduce((a, x) => a + +(x.cost || 0), 0);
      const paidOrders = (s.orders || []).filter(
        (o) =>
          isPaid(o) && o.store_id === store && o.paid_date >= from && o.paid_date <= to,
      );
      const margins = orderMargins(s, paidOrders),
        recovered = margins.filter((m) => m.recovered);
      const allocated = new Map();
      for (const m of margins) {
        const known = m.cost != null && m.sources.every((x) => x.cost != null),
          base = m.sources.reduce((a, x) => a + (x.cost || 0), 0);
        if (!known || base <= 0) continue;
        for (const src of m.sources) {
          const row = allocated.get(src.supplierId) || { revenue: 0, cost: 0 };
          row.revenue += (m.revenue * src.cost) / base;
          row.cost += src.cost;
          allocated.set(src.supplierId, row);
        }
      }

      const fruitRows = (s.sales || [])
        .filter((x) => !x.voided && x.storeId === store && x.date >= from && x.date <= to)
        .flatMap((x) => x.lines)
        .concat(
          (s.orders || [])
            .filter(
              (o) =>
                isPaid(o) &&
                o.store_id === store &&
                o.paid_date >= from &&
                o.paid_date <= to,
            )
            .flatMap((o) =>
              o.lines
                .filter((l) => l.itemType === "fruit")
                .map((l) => ({
                  ...l,
                  total: lineNet(l) * (o.total / (netSubtotal(o.lines) || 1)),
                  supplierId: s.lots.find((x) => x.id === l.lotId)?.supplierId,
                })),
            ),
        );
      document.querySelector("#finance-result").innerHTML =
        `${unknown ? `<div class="notice">${unknown} transaksi memiliki biaya belum diketahui. Laba belum dapat dinyatakan lengkap; biaya lama tidak diasumsikan nol.</div>` : ""}<div class="stats"><div class="stat"><small>Omzet tercatat sejak upgrade</small><strong>${money(rev)}</strong></div><div class="stat"><small>Biaya barang terjual</small><strong>${money(cogs)}</strong></div><div class="stat"><small>Waste / penyusutan</small><strong>${money(loss)}</strong></div><div class="stat"><small>Laba kotor setelah waste</small><strong>${unknown ? "Belum lengkap" : money(rev - cogs - loss)}</strong></div></div><h3>Penjualan buah per supplier</h3>${table(
          ["Supplier", "Kg / butir", "Omzet"],
          s.suppliers
            .filter((x) => !supplier || x.id === supplier)
            .map((x) => {
              const r = fruitRows.filter((l) => l.supplierId === x.id);
              return `<tr><td>${e(x.name)}</td><td>${num(r.reduce((a, l) => a + +l.kg, 0))} kg / ${r.reduce((a, l) => a + +l.pieces, 0)} butir</td><td>${money(r.reduce((a, l) => a + +l.total, 0))}</td></tr>`;
            }),
        )}<h3>Produk terjual yang memakai hasil olahan reject</h3><p class="muted">Termasuk pemakaian melalui resep bertingkat. Laba per item mencakup seluruh bahan item tersebut.</p>${table(
          ["Produk / pesanan", "Omzet", "Biaya bahan", "Laba kotor item"],
          recovered.map(
            (o) =>
              `<tr><td>${e(o.name)}<small>${e(receiptCode(o.orderId))}</small></td><td>${money(o.revenue)}</td><td>${cost(o.cost)}</td><td>${cost(o.profit)}</td></tr>`,
          ),
        )}<h3>Alokasi penjualan pesanan menurut supplier bahan</h3><p class="muted">Untuk produk campuran, omzet dialokasikan menurut proporsi modal bahan. Ini alokasi analitis, bukan penjualan langsung buah. Item tanpa modal lengkap atau modal nol tidak dialokasikan.</p>${table(
          ["Supplier", "Alokasi omzet", "Modal bahan", "Selisih"],
          [...allocated]
            .filter(([key]) => !supplier || key === supplier)
            .map(
              ([key, x]) =>
                `<tr><td>${e(nm(s, "suppliers", key))}</td><td>${money(x.revenue)}</td><td>${money(x.cost)}</td><td>${money(x.revenue - x.cost)}</td></tr>`,
            ),
        )}<h3>Rincian biaya & pendapatan</h3>${table(
          ["Kegiatan", "Pendapatan", "Biaya"],
          rows.map(
            (x) =>
              `<tr><td>${e(x.note)}</td><td>${money(x.revenue)}</td><td>${cost(x.cost)}</td></tr>`,
          ),
        )}<p class="muted">Modal buah reject yang diolah dipindahkan ke hasil menurut berat hasil. Selisih kulit/biji belum dianggap kerugian rupiah tersendiri agar modal tidak dihitung dua kali.</p>`;
    };
    bindDateRange(document.querySelector("#finance-from").closest(".form-grid").querySelector("[data-range-preset]"), document.querySelector("#finance-from"), document.querySelector("#finance-to"), renderFinance);
    for (const k of ["finance-from", "finance-to", "finance-supplier"])
      document.getElementById(k).onchange = renderFinance;
    renderFinance();
  }
}
export function clearOrderDraft() {
  draft = [];
  orderTabScope = "";
  orderTab = "cashier";
}
export function hasOrderDraft() {
  return draft.length > 0;
}

function kitchenPage(s, store) {
  const orders = (s.orders || [])
    .filter(
      (o) =>
        o.store_id === store &&
        isPaid(o) &&
        needsKitchen(o) &&
        ["queued", "preparing", "ready"].includes(o.status),
    )
    .sort((a, b) =>
      (a.created_at || a.business_date).localeCompare(b.created_at || b.business_date),
    );
  return (
    header(
      "Antrean Kitchen",
      `Hanya ${itemTypes.recipe} yang sudah lunas masuk antrean. Tekan Diproses saat mulai membuat pesanan, lalu Selesai saat siap diantar.`,
      '<button id="kitchen-sound" type="button">Aktifkan suara</button>',
    ) +
    `<div class="kitchen-status" id="kitchen-sync" role="status">${s.stockDemo ? "Mode demo · hanya di tab ini" : "Pembaruan otomatis setiap 5 detik"} · ${orders.filter((o) => o.status === "queued").length} pesanan menunggu</div><div class="kitchen-board">${[
      ["queued", "Pesanan baru"],
      ["preparing", "Sedang dibuat"],
      ["ready", "Siap diantar"],
    ]
      .map(
        ([status, label]) =>
          `<section class="kitchen-lane" data-status="${status}"><h3>${label}<span>${orders.filter((o) => o.status === status).length}</span></h3><div data-list-rows="kitchen">${
            orders
              .filter((o) => o.status === status)
              .map(
                (o) =>
                  `<article class="kitchen-ticket" data-progress="${status === "ready" ? "done" : orderProgress(o)}"><div class="header-row"><b><button type="button" class="record-title" data-summary-open="${e(o.id)}">#${e(receiptCode(o.id))}</button></b><span class="muted">${e(o.business_date)}</span></div><p><b>${e(tableLabel(o.table_no))}</b></p>${o.note ? `<p class="kitchen-note"><small>Catatan</small>${e(o.note)}</p>` : ""}<ul>${o.lines
                    .filter((l) => l.itemType === "recipe")
                    .map(
                      (l) =>
                        `<li><strong>${num(l.qty)} ${e(l.unit)}</strong><span>${e(l.name)}</span>${l.kg ? `<small>${num(l.kg)} kg aktual · ${l.pieces} butir</small>` : ""}</li>`,
                    )
                    .join(
                      "",
                    )}</ul>${status === "queued" && (allowed(s, "kitchen") || !o.lines.some((l) => l.itemType === "recipe")) ? button("Diproses", "order_start", o.id, "primary full") : ""}${status === "preparing" && (allowed(s, "kitchen") || !o.lines.some((l) => l.itemType === "recipe")) ? button("Selesai", "order_ready", o.id, "primary full") : ""}${status === "ready" ? '<p class="muted">Siap disajikan / diserahkan</p>' : ""}</article>`,
              )
              .join("") || '<p class="empty">Belum ada pesanan</p>'
          }</div></section>`,
      )
      .join("")}</div>`
  );
}
