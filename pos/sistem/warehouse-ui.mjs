import { barcodeField } from "../ui/barcode-field.mjs";
import { hasWarehouseDocuments } from "./workspaces.mjs";
import { filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { serviceOrders } from "../cashier/order-stock.mjs";
import {
  bindBranchNotes,
  branchNotesWorkspace,
  openBranchEstimate,
} from "../barang-keluar/branch-notes-ui.mjs";
import { pageActions, recordTable, table, workflowList } from "./supply-session-ui.mjs";
import { openBranchDispatch } from "../barang-keluar/branch-dispatch-ui.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";
import { dashboardPage } from "../laporan/dashboard-ui.mjs";
import { branchPricingPage, bindBranchPricing } from "../produk/branch-prices-ui.mjs";
import { locationFruitStock } from "../laporan/dashboard-data.mjs";
import {
  normalizeBarcode,
  prepareBarcodeInput,
  readyBarcodeInput,
} from "../perangkat/barcode-scanner.mjs";
import { progressBadge, progressButton } from "../ui/progress-ui.mjs";
import { bindScanQueue } from "../barang-masuk/scan-queue-ui.mjs";
import { bindLiveData, dispatchLiveData } from "./live-data.mjs";
import {
  workflowReady,
  backOffice,
  receiptProgress,
  shipmentProgress,
} from "./warehouse-workflow.mjs";
import {
  receivingPage,
  openReceivingSession,
  officeNoteOverview,
  bindNoteSummary,
  bindReceivingLive,
} from "../barang-masuk/receiving-session-ui.mjs";
import {
  outboundPage,
  bindOutboundPage,
  openOutboundForm,
} from "../barang-keluar/outbound-ui.mjs";
import { escape as e, id, today, num, money } from "./core.mjs";
import {
  warehouseEnabled,
  warehouseId,
  location,
  transferStatus,
  scanForDispatch,
  scanForReceipt,
  transferPreview,
  transferDocument,
} from "./warehouse-flow.mjs";
import {
  bindNoteProofField,
  noteProofField,
} from "../barang-masuk/supplier-note-proof.mjs";
import { notePaymentCell, openSupplierNote } from "../barang-masuk/supplier-notes-ui.mjs";
import { openWeighingReceipt } from "../barang-masuk/receipt-weighing.mjs";
const field = (label, html) => `<label class="field">${e(label)}${html}</label>`;
const name = (s, key, v) => s[key]?.find((x) => x.id === v)?.name || "—";
const opts = (xs, value = "") =>
  xs
    .map(
      (x) =>
        `<option value="${e(x.id)}" ${x.id === value ? "selected" : ""}>${e(x.name)}</option>`,
    )
    .join("");
const stat = (label, value, hint = "") =>
  `<article class="supply-stat"><span>${e(label)}</span><strong>${e(value)}</strong><small>${e(hint)}</small></article>`;
const action = (view, label, description, report = "") =>
  `<button type="button" class="supply-task" data-view="${view}" ${report ? `data-open-report="${report}"` : ""}><span>${e(label)}</span><small>${e(description)}</small>${uiIcon("upRight", "supply-task-arrow")}</button>`;
function transferStage(t, incoming) {
  if (incoming && t.status === "in_transit" && !t.items.some((i) => i.scannedAt))
    return "pending";
  return shipmentProgress(t.status);
}
function transferBadge(t, incoming, stage = transferStage(t, incoming)) {
  const label =
    incoming && t.status === "in_transit"
      ? stage === "pending"
        ? "Menunggu pemeriksaan"
        : "Sedang diperiksa"
      : transferStatus[t.status];
  return progressBadge(stage, label);
}
export const warehouseNotice = (s) =>
  s.stockDemo
    ? '<div class="notice">Mode demo POS belum mendukung pengiriman gudang. Keluar dari demo untuk operasional gudang.</div>'
    : s.warehouseVersion < 107
      ? '<div class="notice">Pembaruan gudang belum terpasang. Admin perlu memasang SQL 107 sebelum fitur ini digunakan.</div>'
      : "";
function locationStockTable(s, store) {
  const weight = (kg, pieces) =>
    `<td>${num(kg)} kg<small>${num(pieces)} butir</small></td>`;
  const rows = locationFruitStock(s)
    .filter((row) => !store || row.location.id === store)
    .filter(
      (r) =>
        !(s.branchStockVersion >= 132) ||
        r.location.locationType !== "warehouse" ||
        r.readyPieces ||
        r.rejectPieces ||
        r.soldPieces,
    )
    .map(
      (r) => `<tr>
    <th scope="row"><b>${e(r.location.name)}</b><small>${r.location.locationType === "warehouse" ? "Gudang pusat" : "Toko"}</small></th>
    ${weight(r.readyKg, r.readyPieces)}${weight(r.soldKg, r.soldPieces)}${weight(r.rejectKg, r.rejectPieces)}
    <td>${num(r.durpas500)} pcs</td><td>${num(r.durpas1000)} pcs</td><td>${num(r.coral)} kg</td><td>${num(r.skinKg)} kg</td>
  </tr>`,
    );
  return `<section class="panel location-stock"><h3 id="location-stock-heading">Stok buah per lokasi</h3>
    <div class="table-wrap"><table aria-labelledby="location-stock-heading" aria-describedby="location-stock-help">
    <colgroup span="4"></colgroup><colgroup span="4"></colgroup>
    <thead><tr><th rowspan="2" scope="col">Lokasi</th><th rowspan="2" scope="col">Siap</th><th rowspan="2" scope="col">Terjual</th><th rowspan="2" scope="col">Reject belum diolah</th><th colspan="4" scope="colgroup">Hasil pengolahan reject</th></tr>
    <tr><th scope="col">Durpas 500 g</th><th scope="col">Durpas 1 kg</th><th scope="col">Coral</th><th scope="col">Kulit terbuang (est.)</th></tr></thead>
    <tbody>${rows.join("") || '<tr><td colspan="8" class="empty">Belum ada lokasi.</td></tr>'}</tbody></table></div>
    <p id="location-stock-help" class="muted">Siap dan reject belum diolah menunjukkan stok saat ini. Terjual dan hasil pengolahan adalah total sejak pencatatan di tiap lokasi. Estimasi kulit mencakup kulit dan sisa proses, dihitung dari berat buah dikurangi hasil Durpas dan Coral.</p></section>`;
}
function storeStockActions(access, compact = false) {
  const link = compact
    ? (view, label) => `<button type="button" data-view="${e(view)}">${e(label)}</button>`
    : action;
  return [
    access?.sell &&
      link(
        "orders",
        "Penjualan toko",
        "Scan barang siap jual dari stok toko, lalu proses pembayaran.",
      ),
    access?.waste &&
      link(
        "waste",
        "Catat atau olah reject",
        "Pilih batch toko dan scan buah yang tidak layak. Olah sekarang atau simpan untuk diolah nanti.",
      ),
  ]
    .filter(Boolean)
    .join("");
}

function supplyTasks(s, space) {
  const access = s.access || {};
  if (s.branchStockVersion >= 132 && space === "store") {
    return [
      access.stock &&
        action(
          "supplierNotes",
          "Terima dari supplier",
          "Pilih nota untuk cabang ini, lalu timbang dan scan barang.",
        ),
      access.receive &&
        action(
          "receiving",
          "Terima dari cabang",
          "Scan ulang setiap buah dan periksa jumlah barang satuan.",
        ),
      access.stock &&
        s.branchNoteVersion >= 135 &&
        action(
          "transferPrep",
          "Siapkan transfer",
          "Buka nota Back Office, siapkan barang, lalu konfirmasi pengiriman.",
        ),
      storeStockActions(access),
      access.kitchen && action("kitchen", "Kitchen", "Pesanan yang perlu disiapkan."),
      access.serve && action("service", "Pelayanan meja", "Antar pesanan yang siap."),
      access.cut &&
        action("cutting", "Pemeriksaan buah", "Periksa buah untuk pelanggan."),
    ]
      .filter(Boolean)
      .join("");
  }
  if (space === "backoffice") {
    return [
      action(
        "supplierNotes",
        "Buka nota supplier",
        s.branchStockVersion >= 132
          ? "Pilih cabang penerima, lalu isi barang dan ongkir."
          : "Isi barang, modal dan ongkir untuk penerimaan gudang.",
      ),
      action(
        "transfers",
        s.branchStockVersion >= 132 ? "Transfer Stok" : "Transfer toko & wholesale",
        s.branchNoteVersion >= 135
          ? "Minta toko menyiapkan barang dan setujui hasil aktualnya."
          : s.branchStockVersion >= 132
            ? "Pilih lokasi asal dan cabang tujuan untuk menerbitkan surat jalan."
            : "Kelola dokumen pengiriman ke toko dan penjualan grosir.",
      ),
      workflowReady(s)
        ? action(
            "pricing",
            "Harga",
            "Lihat harga jual cabang dan modal batch setiap barang.",
          )
        : action("pricing", "Harga transfer", "Atur harga distribusi ke toko."),
      action("products", "Master barang", "Kelola produk, varian dan harga dasar."),
      (access.trace || access.finance) &&
        (access.reports || access.trace) &&
        action(
          "reports",
          "Laporan batch supplier",
          "Telusuri posisi stok dan hasil olahan.",
          "batches",
        ),
    ]
      .filter(Boolean)
      .join("");
  }
  if (space === "warehouse" && s.branchStockVersion >= 132) {
    return [
      access.stock &&
        s.receiptPlans?.some(
          (p) => p.storeId === warehouseId(s) && p.receiving?.status !== "completed",
        ) &&
        action(
          "supplierNotes",
          "Selesaikan penerimaan lama",
          "Periksa nota gudang yang masih terbuka.",
        ),
      (access.dispatch || access.backoffice) &&
        hasWarehouseDocuments(s) &&
        action("transfers", "Dokumen distribusi lama", "Buka dokumen yang sudah dibuat."),
    ]
      .filter(Boolean)
      .join("");
  }
  if (space === "warehouse") {
    return [
      (access.stock || access.backoffice) &&
        action(
          "supplierNotes",
          "Terima barang supplier",
          "Buka nota admin, timbang dan scan barang yang diterima.",
        ),
      (access.dispatch || access.backoffice) &&
        action(
          "transfers",
          "Siapkan transfer & wholesale",
          "Scan barang sesuai dokumen pengiriman.",
        ),
      access.waste &&
        action(
          "waste",
          "Catat atau olah reject gudang",
          "Pilih batch gudang dan catat buah yang perlu dipisahkan.",
        ),
      (access.stock || access.produce || access.receive) &&
        action("stock", "Stok gudang", "Periksa saldo per produk dan batch."),
    ]
      .filter(Boolean)
      .join("");
  }
  return [
    access.receive &&
      action(
        "receiving",
        "Terima kiriman",
        "Buka surat jalan, scan kiriman dan konfirmasi barang masuk toko.",
      ),
    storeStockActions(access),
    access.serve && action("service", "Waitress", "Meja, pesanan siap dan pengantaran."),
    access.kitchen && action("kitchen", "Kitchen", "Proses menu setelah pembayaran."),
    access.cut &&
      action(
        "cutting",
        "Tukang potong",
        "Scan buah dan catat pemeriksaan untuk meja pelanggan.",
      ),
  ]
    .filter(Boolean)
    .join("");
}

function storeReceiptStats(s, store, pending) {
  const stock = locationFruitStock(s).find((row) => row.location.id === store);
  return (
    stat(
      "Kiriman dalam perjalanan",
      String(pending.filter((t) => t.targetId === store).length),
      "Menunggu penerimaan lengkap",
    ) +
    stat(
      "Buah siap jual",
      num(stock?.readyKg || 0) + " kg",
      num(stock?.readyPieces || 0) + " butir di toko",
    ) +
    stat(
      "Buah reject",
      num(stock?.rejectKg || 0) + " kg",
      num(stock?.rejectPieces || 0) + " butir menunggu penanganan",
    )
  );
}

export function supplyHome(s, store, space) {
  const dashboard = space === "warehouse" ? "" : dashboardPage(s, store, space, true);
  const ts = (s.transfers || []).filter(
      (t) =>
        (space === "backoffice" && !store) ||
        t.sourceId === store ||
        t.targetId === store,
    ),
    active = ts.filter((t) => t.status === "in_transit"),
    due = ts
      .filter((t) => t.status !== "cancelled")
      .reduce((n, t) => n + t.total - t.paid, 0);
  const title =
    space === "backoffice"
      ? "Back office"
      : space === "warehouse"
        ? s.branchStockVersion >= 132
          ? "Gudang lama"
          : "Gudang pusat"
        : "Operasional toko";
  const operational = space === "store" && !s.access?.receive && !s.access?.backoffice;
  const orders = serviceOrders(s, store);
  const stats = operational
    ? s.access?.cut
      ? stat(
          "Buah tersedia",
          num(
            (s.fruitUnits || []).filter(
              (u) => u.storeId === store && u.status === "available",
            ).length,
          ) + " butir",
          "Barcode siap diperiksa",
        ) +
        stat(
          "Reject di toko",
          num(
            s.lots
              .filter((l) => l.storeId === store && l.quality === "reject")
              .reduce((n, l) => n + l.kg, 0),
          ) + " kg",
          "Menunggu penanganan",
        ) +
        stat(
          "Pemeriksaan buah",
          String((s.cutChecks || []).filter((c) => c.storeId === store).length),
          "7 hari terakhir",
        )
      : stat("Pesanan aktif", String(orders.length), "Pesanan yang sudah dibayar") +
        stat(
          "Sedang dibuat",
          String(orders.filter((o) => o.status === "preparing").length),
          "Diproses kitchen",
        ) +
        stat(
          "Siap diantar",
          String(orders.filter((o) => o.status === "ready").length),
          "Menunggu pelayanan meja",
        )
    : space === "store"
      ? storeReceiptStats(s, store, active)
      : stat("Dalam perjalanan", String(active.length), "Menunggu penerimaan lengkap") +
        stat(
          "Buah di lokasi",
          num(
            s.lots
              .filter((l) => (space === "backoffice" && !store) || l.storeId === store)
              .reduce((n, l) => n + l.kg, 0),
          ) + " kg",
          "Siap pakai dan reject terpisah di stok",
        ) +
        (!workflowReady(s) || space === "backoffice"
          ? stat("Tagihan tersisa", money(due), "Invoice aktif dikurangi pembayaran")
          : stat(
              "Penyiapan barang",
              String(
                (s.outboundOrders || []).filter((o) => o.status === "packing").length,
              ),
              "Dokumen menunggu scan",
            ));
  const tasks = supplyTasks(s, space);
  const taskGuide = tasks
    ? `<details class="home-task-guide"><summary>Panduan tugas</summary><div class="supply-task-grid">${tasks}</div></details>`
    : "";
  if (s.pettyCashVersion >= 130) {
    const central = space === "backoffice";
    const petty =
      (space === "store" && s.access?.sell) || (central && s.access?.finance && store);
    const balance = petty
      ? stat(
          "Saldo petty cash",
          money(s.pettyBalances?.[store] || 0),
          location(s, store)?.name || "Dana pengeluaran toko",
        )
      : "";
    const heading = dashboard
      ? "<h2>Operasional saat ini</h2>"
      : `<div class="header-row"><h2>${central ? "Operasional pusat" : space === "warehouse" ? "Operasional gudang" : e(location(s, store)?.name || "Operasional toko")}</h2><button data-supply-refresh>Perbarui</button></div>`;
    const metrics =
      balance +
      (dashboard && (central || s.access?.sell || s.access?.reports) ? "" : stats);
    return `${dashboard}<section class="supply-workspace dash-operations">${warehouseNotice(s)}${heading}${metrics ? `<div class="supply-stats">${metrics}</div>` : ""}${taskGuide}${central ? locationStockTable(s, store) : ""}${!operational ? `<section class="panel"><h3>Kiriman yang belum diterima</h3>${transferTable(active.slice(0, 8), central && !(s.branchStockVersion >= 132), central)}</section>` : ""}</section>`;
  }
  const desc =
    space === "backoffice"
      ? "Buka nota supplier, siapkan dokumen transfer atau wholesale, dan atur harga jual tiap cabang."
      : space === "warehouse"
        ? "Terima barang berdasarkan nota supplier. Siapkan transfer toko atau wholesale, dan catat reject gudang."
        : "Setelah kiriman diterima, jual barang yang layak. Catat reject dari batch toko saat ditemukan.";
  return `${dashboard}<section class="supply-workspace dash-operations">${warehouseNotice(s)}${dashboard ? "<h2>Operasional saat ini</h2>" : `<div class="supply-hero"><div><span class="supply-eyebrow">MANIAC DUREN / ${e(space === "backoffice" ? "ADMINISTRASI" : space === "warehouse" ? "DISTRIBUSI" : "PELAYANAN")}</span><h2>${title}</h2><p>${desc}</p></div><button type="button" data-supply-refresh>Perbarui</button></div>`}${taskGuide}<div class="supply-stats">${stats}</div>${
    space === "backoffice" ? locationStockTable(s, store) : ""
  }${operational ? "" : `<section class="panel"><h3>Kiriman yang belum diterima</h3>${transferTable(active.slice(0, 8), !workflowReady(s) || space === "backoffice")}</section>`}</section>`;
}
function transferTable(rows, finance = true, showOrigin = false, incoming = false) {
  return workflowList(
    rows.map((t) => {
      const progress = transferStage(t, incoming);
      return {
        progress,
        title: t.deliveryNo,
        detail:
          (incoming
            ? `Dari ${t.origin?.name || "—"}`
            : [showOrigin && t.origin?.name, t.destination.name]
                .filter(Boolean)
                .join(" → ")) + (finance ? " · Sisa " + money(t.total - t.paid) : ""),
        badge:
          t.previewNoteId && t.status === "approved"
            ? progressBadge(progress, "Siap dikirim")
            : transferBadge(t, incoming, progress),
        action: progressButton(
          progress,
          t.previewNoteId ? "branch-note" : "transfer",
          t.previewNoteId || t.id,
          `surat jalan ${t.deliveryNo}`,
        ),
      };
    }),
  );
}
function shipmentList(branch, incoming, notes) {
  const filter = `<details class="page-filter"><summary class="filter-trigger" aria-label="Filter kiriman">${filterControlContent()}</summary><form class="supply-filters panel filter-fields" role="search" aria-label="Filter kiriman" data-transfer-controls><label class="filter-field">Cari kiriman<input type="search" data-transfer-search placeholder="${branch ? "Cari surat jalan atau cabang…" : "Cari nomor surat jalan, invoice, atau toko…"}" aria-label="Cari kiriman"></label><label class="filter-field">Status kiriman<select data-transfer-filter aria-label="Status kiriman"><option value="">Semua status</option>${Object.entries(
    notes
      ? {
          approved: "Siap dikirim",
          in_transit: transferStatus.in_transit,
          received: transferStatus.received,
        }
      : transferStatus,
  )
    .map(
      ([k, v]) =>
        `<option value="${k}" ${incoming && k === "in_transit" ? "selected" : ""}>${v}</option>`,
    )
    .join(
      "",
    )}</select></label><div class="filter-actions"><button type="button" data-transfer-reset>Reset filter</button></div></form></details>`;
  if (incoming)
    return `<section class="panel receipt-list-panel incoming-list">
    <header class="note-heading"><h2>Kiriman masuk</h2><button type="button" data-supply-refresh>Perbarui</button></header>
    ${filter}<div data-transfer-list></div></section>`;
  return (
    filter +
    (notes
      ? '<section class="panel note-list-panel"><h3>Surat jalan transfer</h3><div data-transfer-list></div></section>'
      : '<section class="panel" data-transfer-list></section>')
  );
}
export function branchPreparationPage(s, store) {
  return branchNotesWorkspace(s, store, "store", false, shipmentList(true, false, true));
}

export function transfersPage(s, store, incoming = false, space) {
  const branch =
    s.branchStockVersion >= 132 &&
    (incoming || space === "backoffice" || space === "store");
  if (!branch && workflowReady(s) && !incoming)
    return s.branchStockVersion >= 132
      ? outboundPage(s, store, space, "legacy", false)
      : outboundPage(s, store, space);
  if (!branch && space === "backoffice" && !store) store = warehouseId(s);
  const staged = !incoming && space === "backoffice" && s.branchNoteVersion >= 135;
  const canSend =
    warehouseEnabled(s) &&
    !incoming &&
    (branch
      ? s.access?.backoffice && space === "backoffice" && (s.stores || []).length > 0
      : s.access?.dispatch && location(s, store)?.locationType === "warehouse");
  const afterReceipt =
    incoming &&
    (s.transfers || []).some((t) => t.targetId === store && t.status === "received")
      ? storeStockActions(s.access, true)
      : "";
  const shipments = shipmentList(branch, incoming, staged);
  if (incoming)
    return `<section class="supply-workspace incoming-workspace">${warehouseNotice(s)}${shipments}${afterReceipt ? `<section class="incoming-shortcuts"><h3>Setelah diterima</h3><div class="supply-task-grid">${afterReceipt}</div></section>` : ""}</section>`;
  if (staged) return branchNotesWorkspace(s, store, space, canSend, shipments);
  const refresh = '<button type="button" data-supply-refresh>Perbarui</button>';
  const actions = canSend
    ? pageActions(
        '<button type="button" class="primary" data-transfer-new>+ Buat pengiriman</button>',
        refresh,
        "Tindakan transfer lainnya",
      )
    : refresh;
  return `<section class="supply-workspace">${warehouseNotice(s)}<header class="note-heading" data-transfer-heading><h2>${branch ? "Kirim ke cabang" : "Pengiriman & tagihan"}</h2>${actions}</header><p class="transfer-instructions">${branch ? "Surat jalan seluruh cabang" : "Setiap kiriman memiliki invoice, surat jalan, dan jejak barcode."}</p>${shipments}</section>`;
}
export function pricingPage(s, store, workspace = "backoffice") {
  if (workflowReady(s) || s.branchPricingVersion >= 123 || s.branchStockVersion >= 132)
    return branchPricingPage(s, store, workspace);
  return `<section class="supply-workspace">${warehouseNotice(s)}<div class="supply-hero"><div><span class="supply-eyebrow">BACK OFFICE</span><h2>Harga transfer ke toko</h2><p>Harga ini terpisah dari modal batch dan harga jual pelanggan. Invoice yang sudah terbit tetap memakai harga saat dikirim.</p></div><button type="button" data-view="products">Master harga jual</button></div><section class="panel">${table(
    ["Produk", "Harga transfer", "Satuan", "Aksi"],
    s.products
      .filter((p) => p.itemType !== "recipe")
      .map((p) => {
        const r = s.transferPrices?.find((x) => x.productId === p.id);
        return `<tr><td><b>${e(p.name)}</b><small>${e(p.sku)}</small></td><td>${r ? money(r.price) : '<span class="error">Belum diatur</span>'}</td><td>${e(r?.unit || p.stockUnit)}</td><td><button type="button" data-transfer-price="${e(p.id)}" ${warehouseEnabled(s) ? "" : "disabled"}>Atur harga</button></td></tr>`;
      }),
  )}</section></section>`;
}
export function supplierNotesPage(s, store, space) {
  if (workflowReady(s)) return receivingPage(s, store, space);
  const wh = warehouseId(s),
    plans = (s.receiptPlans || []).filter(
      (p) =>
        p.storeId === (location(s, store)?.locationType === "warehouse" ? store : wh),
    );
  const receiveAction = (p) =>
    !p.receivedId
      ? `<button type="button" data-note-receive="${e(p.id)}" ${warehouseEnabled(s) ? "" : "disabled"}>Scan penerimaan</button>`
      : "";
  return `<section class="supply-workspace">${warehouseNotice(s)}<div class="supply-hero"><div><span class="supply-eyebrow">PENERIMAAN SUPPLIER</span><h2>Nota barang masuk gudang</h2><p>Admin mengisi harga nota dan ongkir. Petugas gudang memilih nota lalu scan seluruh buah.</p></div><div class="toolbar"><button type="button" data-supply-refresh>Perbarui</button>${s.access?.backoffice ? `<button type="button" data-legacy-labels>Registrasi barcode stok lama</button><button type="button" class="primary" data-note-new ${warehouseEnabled(s) ? "" : "disabled"}>+ Nota supplier</button>` : ""}</div></div>${
    backOffice(s, space) && !s.stockDemo
      ? officeNoteOverview(s, plans, store, space, receiveAction)
      : `<section class="panel">${table(
          [
            "Nota / supplier",
            "Tanggal",
            "Pembayaran nota",
            "Pembayaran ongkir",
            "Penerimaan",
            "Aksi",
          ],
          plans.map((p) => {
            const progress = receiptProgress(p);
            return `<tr data-progress="${progress}"><td><b>${e(p.invoiceNo)}</b><small>${e(name(s, "suppliers", p.supplierId))}</small></td><td>${e(p.date)}</td><td>${notePaymentCell(p, "invoice")}</td><td>${notePaymentCell(p, "shipping")}</td><td>${progressBadge(progress)}</td><td>${progressButton(progress, "note-open", p.id, `nota ${p.invoiceNo}`)}${receiveAction(p)}</td></tr>`;
          }),
        )}</section>`
  }</section>`;
}
function savingForm(d, callback) {
  let saving = false;
  const f = d.querySelector("form");
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    if (saving || !f.reportValidity()) return;
    saving = true;
    const b = f.querySelector("[type=submit]");
    const initiallyDisabled = b.disabled;
    b.disabled = true;
    try {
      await callback(f);
    } catch (err) {
      d.querySelector("#form-error").textContent = err.message;
    } finally {
      saving = false;
      if (b.isConnected) b.disabled = initiallyDisabled;
    }
  };
}
function safeContext(s, ctx) {
  if (!warehouseEnabled(s)) {
    ctx.toast(
      s.stockDemo
        ? "Keluar dari mode demo untuk operasional gudang."
        : "Pembaruan database gudang 107 belum terpasang.",
    );
    return false;
  }
  return true;
}
export function openDispatch(s, store, ctx) {
  if (!safeContext(s, ctx)) return;
  const branch = s.branchStockVersion >= 132;
  if (branch) {
    if (ctx.workspace !== "backoffice" || !s.access?.backoffice) {
      ctx.toast("Transfer stok hanya dapat dibuat di Back Office.");
      return;
    }
    return s.branchNoteVersion >= 135
      ? openBranchEstimate(s, ctx)
      : openBranchDispatch(s, ctx);
  }
  const source = location(s, store);
  if (source?.locationType !== "warehouse") {
    ctx.toast("Pilih gudang pusat sebagai lokasi aktif.");
    return;
  }
  const targets = (s.locations || s.stores).filter(
      (x) => x.locationType === "store" && x.id !== store,
    ),
    codes = [],
    units = [];
  const d = ctx.modal(
    "Buat pengiriman toko",
    `<div class="supply-step"><b>1</b><span>Pilih tujuan dan pengantar</span></div><div class="form-grid">${field("Toko tujuan", `<select name="toStoreId" required><option value="">Pilih toko</option>${opts(targets)}</select>`)}${field("Pengantar / kendaraan", '<input name="carrier" maxlength="150" required placeholder="Nama pengantar, plat kendaraan">')}</div><div class="supply-step"><b>2</b><span>Scan barang yang dikirim</span></div><div class="supply-scan">${barcodeField('<input data-dispatch-scan autocomplete="off" spellcheck="false" maxlength="26" placeholder="Scan barcode buah" aria-label="Scan barcode kirim">')}<button type="button" data-dispatch-add>Tambah barcode</button></div><p data-scan-message role="status"></p><div data-dispatch-codes></div><details><summary>Tambahkan bahan / produk satuan</summary><div class="form-grid">${field(
      "Lot barang",
      `<select data-unit-lot><option value="">Pilih lot</option>${(s.unitLots || [])
        .filter((l) => l.storeId === store && l.qty > 0)
        .map(
          (l) =>
            `<option value="${e(l.id)}">${e(name(s, "products", l.productId))} · ${num(l.qty)} ${e(l.unit)} · ${e(l.id.slice(0, 8))}</option>`,
        )
        .join("")}</select>`,
    )}${field("Jumlah", '<input data-unit-qty type="number" min="0.001" step="any">')}</div><button type="button" data-unit-add>Tambah barang</button></details><div class="supply-step"><b>3</b><span>Periksa invoice dan kirim</span></div><div data-dispatch-summary></div>${field("Catatan", '<textarea name="note" maxlength="500" rows="2"></textarea>')}<p class="notice">Stok asal berkurang saat dikirim. Stok tujuan bertambah setelah diterima.</p>`,
    "Terbitkan invoice & kirim",
  );
  d.classList.add("supply-modal");
  const request = id(),
    input = d.querySelector("[data-dispatch-scan]"),
    message = d.querySelector("[data-scan-message]");
  prepareBarcodeInput(input);
  const draw = () => {
    d.querySelector("[data-dispatch-codes]").innerHTML =
      `<div class="supply-scan-list">${codes
        .map(
          (code, i) =>
            `<div><code>${e(code)}</code><button type="button" data-remove-code="${i}" aria-label="Hapus barcode ${e(code)}">Hapus</button></div>`,
        )
        .reverse()
        .join("")}</div>`;
    const lines = transferPreview(s, codes, units);
    d.querySelector("[data-dispatch-summary]").innerHTML =
      table(
        ["Barang", "Jumlah", "Tagihan", ""],
        lines.map(
          (x) =>
            `<tr><td>${e(x.productName)}</td><td>${x.kg !== undefined ? num(x.kg) + " kg / " + x.pieces + " butir" : num(x.qty) + " " + e(x.unit)}</td><td>${money(x.total)}</td><td>${x.kg === undefined ? `<button type="button" data-remove-unit="${e(x.sourceLotId)}">Hapus</button>` : ""}</td></tr>`,
        ),
      ) +
      `<p class="supply-total">Estimasi tagihan <b>${money(lines.reduce((n, l) => n + l.total, 0))}</b></p>`;
    d.querySelector("[type=submit]").disabled = !lines.length;
    d.querySelectorAll("[data-remove-unit]").forEach(
      (b) =>
        (b.onclick = () => {
          units.splice(
            units.findIndex((x) => x.lotId === b.dataset.removeUnit),
            1,
          );
          draw();
        }),
    );
    d.querySelectorAll("[data-remove-code]").forEach(
      (b) =>
        (b.onclick = () => {
          codes.splice(Number(b.dataset.removeCode), 1);
          draw();
        }),
    );
  };
  const scan = () => {
    try {
      const code = input.value.trim();
      scanForDispatch(s, store, code, codes);
      codes.push(code);
      input.value = "";
      message.textContent = `${codes.length} buah tercatat`;
      message.className = "positive";
      draw();
    } catch (err) {
      message.textContent = err.message;
      message.className = "error";
    }
    readyBarcodeInput(input);
  };
  input.onkeydown = (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      scan();
    }
  };
  d.querySelector("[data-dispatch-add]").onclick = scan;
  d.querySelector("[data-unit-add]").onclick = () => {
    try {
      const lotId = d.querySelector("[data-unit-lot]").value,
        qty = Number(d.querySelector("[data-unit-qty]").value),
        l = s.unitLots.find((x) => x.id === lotId);
      if (
        !l ||
        qty <= 0 ||
        qty > l.qty ||
        !Number.isFinite(qty) ||
        (["pcs", "porsi"].includes(l.unit) && !Number.isInteger(qty))
      )
        throw Error("Jumlah bahan tidak valid.");
      transferPreview(s, [], [{ lotId, qty }]);
      const prior = units.find((x) => x.lotId === lotId);
      if (prior) prior.qty = qty;
      else units.push({ lotId, qty });
      draw();
      message.textContent =
        "Jumlah bahan disimpan. Tambahkan lot yang sama untuk mengganti jumlah.";
    } catch (err) {
      message.textContent = err.message;
    }
  };
  savingForm(d, async (f) => {
    if (!codes.length && !units.length) throw Error("Scan barang terlebih dahulu.");
    if (
      !(await confirmAction(
        "Terbitkan invoice dan surat jalan? Barang yang dipilih akan keluar dari stok gudang.",
      ))
    )
      return;
    await ctx.mutate(
      "transfer_dispatch",
      {
        id: request,
        storeId: store,
        toStoreId: f.elements.toStoreId.value,
        carrier: f.elements.carrier.value.trim(),
        note: f.elements.note.value.trim(),
        barcodes: [...codes],
        units: structuredClone(units),
      },
      { throwOnError: true },
    );
    d.close();
    ctx.render();
    ctx.toast("Kiriman diterbitkan. Buka detail untuk cetak invoice dan surat jalan.");
  });
  draw();
  input.focus();
  return d;
}
export function openWarehouseReceipt(s, store, ctx) {
  if (!safeContext(s, ctx)) return;
  if (s.supplierStockVersion >= 122 && backOffice(s, ctx.workspace))
    return noteDialog(s, ctx);
  const plans = (s.receiptPlans || []).filter(
    (x) =>
      x.storeId === store &&
      (workflowReady(s) ? x.receiving?.status !== "completed" : !x.receivedId),
  );
  if (!plans.length) {
    ctx.toast(
      "Belum ada nota supplier untuk lokasi ini. Back Office dapat membuka nota terlebih dahulu.",
    );
    return;
  }
  const d = ctx.modal(
    "Pilih nota supplier",
    field(
      "Nomor nota",
      `<select name="plan">${plans.map((x) => `<option value="${e(x.id)}">${e(x.invoiceNo)} · ${e(name(s, "suppliers", x.supplierId))}</option>`).join("")}</select>`,
    ),
    "Buka penerimaan",
  );
  d.querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    const plan = plans.find((p) => p.id === ev.currentTarget.elements.plan.value);
    d.close();
    if (workflowReady(s)) openReceivingSession(s, plan.id, ctx);
    else openWeighingReceipt(s, store, { ...ctx, plan });
  };
  return d;
}
function openTransfer(s, t, ctx, receiving, automatic = false) {
  const internal = s.branchStockVersion >= 132 && t.invoiceNo === null;
  const finance = !internal && (!workflowReady(s) || backOffice(s, ctx.workspace));
  let canReceive = receiving && s.access?.receive && t.status === "in_transit";
  const expectedPieces = t.lines.reduce(
    (sum, l) => sum + (l.kind === "fruit" ? Number(l.pieces) : 0),
    0,
  );
  const matched = () => t.items.filter((i) => i.scannedAt).length;
  const allScanned = () =>
    matched() === expectedPieces && t.items.length === expectedPieces;
  const progress = () => matched() + " / " + expectedPieces;
  const scanField = canReceive && expectedPieces > 0;
  const goods = finance
    ? recordTable(
        ["Barang / batch", "Jumlah", "Harga transfer", "Total"],
        t.lines.map((l) => [
          `${e(l.productName)}<small>${e(l.supplierName || "—")} · ${e(l.sourceLotId.slice(0, 8))}</small>`,
          l.kind === "fruit"
            ? `${num(l.kg)} kg / ${num(l.pieces)} butir`
            : `${num(l.qty)} ${e(l.unit)}`,
          `${money(l.price)} / ${e(l.unit)}`,
          money(l.total),
        ]),
      )
    : t.lines
        .map(
          (l) =>
            `<div class="clean-shipment-item"><div><strong>${e(l.productName)}</strong><small>${e(l.supplierName || "—")} · ${e(l.sourceLotId.slice(0, 8))}</small></div><div><strong>${l.kind === "fruit" ? num(l.kg) + " kg" : num(l.qty) + " " + e(l.unit)}</strong>${l.kind === "fruit" ? `<small>${num(l.pieces)} butir</small>` : ""}</div></div>`,
        )
        .join("");
  const goodsSection = receiving
    ? `<section class="record-section incoming-batches"><h3>Barang per batch</h3>${goods || '<p class="empty">Belum ada barang.</p>'}</section>`
    : finance
      ? goods
      : `<section class="clean-detail-items"><h3>Barang / batch</h3>${goods}</section>`;
  const printButtons = `${finance ? '<button type="button" data-print-invoice>Cetak invoice</button>' : ""}<button type="button" data-print-delivery>Cetak surat jalan</button>`;
  const units =
    canReceive && t.lines.some((l) => l.kind === "unit")
      ? `<section class="record-section" data-receive-entry><h3>Jumlah barang satuan</h3>${t.lines
          .filter((l) => l.kind === "unit")
          .map((l) =>
            field(
              `${l.productName} · batch ${l.sourceLotId.slice(0, 8)} · dikirim ${num(l.qty)} ${l.unit}`,
              `<input type="number" min="0" step="any" data-receive-unit="${e(l.sourceLotId)}" required placeholder="Jumlah fisik diterima">`,
            ),
          )
          .join("")}</section>`
      : "";
  const heading = receiving
    ? `<section class="record-section"><div class="record-section-title"><h3>Rute kiriman</h3><span data-transfer-stage>${transferBadge(t, true)}</span></div>${recordFacts(
        [
          ["Dari", t.origin.name],
          ["Ke", t.destination.name],
          ["Pengirim", t.carrier],
          ["Invoice", internal ? null : t.invoiceNo],
        ],
      )}</section>`
    : `<div class="supply-detail-head"><div><h3>${e(t.origin.name)} → ${e(t.destination.name)}</h3><p>${internal ? "Mutasi antarcabang" : e(t.invoiceNo)} · ${e(t.carrier)}</p></div><span data-transfer-stage>${transferBadge(t, receiving)}</span></div><div class="toolbar">${printButtons}</div><div class="supply-stats">${finance ? stat("Total tagihan", money(t.total)) + stat("Sisa tagihan", money(t.total - t.paid)) : ""}${expectedPieces && (t.status === "in_transit" || matched()) ? `<article class="supply-stat"><span>Barcode cocok</span><strong data-receive-progress>${progress()}</strong></article>` : ""}</div>`;
  const inspection =
    receiving && expectedPieces > 0 && (t.status === "in_transit" || matched())
      ? `<section class="record-section incoming-inspection" data-receive-inspection>
      <div class="record-section-title"><h3>Pemeriksaan barcode</h3><strong data-receive-progress>${progress()}</strong></div>
      <progress data-receive-meter aria-label="Barcode cocok" max="${expectedPieces}" value="${matched()}"></progress>
      ${scanField ? `<div class="supply-scan" data-receive-entry>${barcodeField('<input data-receive-code data-scan-queue-input autocomplete="off" spellcheck="false" placeholder="Scan barcode buah" aria-label="Scan barcode penerimaan">')}<button type="button" data-receive-add data-scan-queue-add>Scan</button></div><p data-receive-message role="status"></p>` : ""}
    </section>`
      : "";
  const d = ctx.modal(
    e(t.deliveryNo),
    `${heading}${
      receiving && finance
        ? recordFacts(
            [
              ["Total tagihan", money(t.total)],
              ["Sisa tagihan", money(t.total - t.paid)],
            ],
            { metrics: true },
          )
        : ""
    }${inspection}
    ${goodsSection}${units}
    <div data-receive-list>${t.items.length ? receiptItems(t, !receiving) : ""}</div>
    ${canReceive ? '<label class="supply-check" data-receive-entry><input type="checkbox" name="confirmed" required> Semua barang sudah diperiksa dan sesuai surat jalan.</label>' : ""}
    ${(finance || internal) && s.access?.backoffice && t.status !== "cancelled" ? `<div class="toolbar">${!internal && t.paid < t.total && !(s.outboundOrders || []).some((o) => o.id === t.id) ? '<button type="button" data-transfer-payment>Catat pembayaran</button>' : ""}${t.status === "in_transit" && t.paid === 0 && matched() === 0 ? '<button type="button" data-transfer-cancel>Batalkan kiriman</button>' : ""}</div>` : ""}${t.note ? `<p>${e(t.note)}</p>` : ""}`,
    canReceive ? "Selesaikan penerimaan" : "Tutup",
  );
  d.classList.add("supply-modal");
  if (receiving) {
    d.classList.add("incoming-shipment");
    const footer = d.querySelector(".modal-actions");
    if (d.hasAttribute("data-record-detail")) footer.querySelector(".close")?.remove();
    footer.insertAdjacentHTML("afterbegin", printButtons);
  } else {
    d.classList.add("detail-dialog", "transfer-detail-dialog", "clean-detail-dialog");
    const heading = d.querySelector(".supply-detail-head");
    heading.className = "clean-detail-heading";
    const route = heading.querySelector("h3");
    const meta = heading.querySelector("p");
    const title = document.createElement("strong");
    title.textContent = route.textContent;
    const subtitle = document.createElement("small");
    subtitle.textContent = meta.textContent;
    heading.firstElementChild.replaceWith(title, subtitle);
    const summary = d.querySelector("[data-receive-list] summary");
    if (summary)
      summary.insertAdjacentHTML(
        "afterbegin",
        '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45"><path d="M4 5v14M8 5v14M12 5v14M15 5v14M20 5v14"/></svg>',
      );
    const footer = d.querySelector(".modal-actions");
    const printDelivery = d.querySelector("[data-print-delivery]");
    const printInvoice = d.querySelector("[data-print-invoice]");
    const printToolbar = printDelivery.closest(".toolbar");
    if (printInvoice) footer.prepend(printInvoice);
    printDelivery.insertAdjacentHTML(
      "afterbegin",
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.45"><path d="M6 9V3h12v6M6 17H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z"/></svg>',
    );
    footer.prepend(printDelivery);
    printToolbar.remove();
  }
  const print = (type) => {
    const win = window.open("", "_blank");
    if (!win) {
      ctx.toast("Izinkan pop-up untuk mencetak.");
      return;
    }
    win.opener = null;
    win.document.write(transferDocument(t, type));
    win.document.close();
  };
  d.querySelector("[data-print-invoice]")?.addEventListener("click", () =>
    print("invoice"),
  );
  d.querySelector("[data-print-delivery]").onclick = () => print("delivery");
  const submit = d.querySelector('[type="submit"]');
  if (canReceive) submit.disabled = !allScanned();
  let scanQueue;
  const updateReceiveControls = ({ pending = false } = scanQueue?.status() || {}) => {
    submit.disabled = pending || (canReceive && !allScanned());
    submit.textContent = canReceive ? "Selesaikan penerimaan" : "Tutup";
    if (receiving) {
      submit.toggleAttribute("data-record-dismiss", !canReceive);
      d.toggleAttribute("data-receive-finished", !canReceive);
    }
    d.querySelectorAll(
      '[data-receive-unit],[name="confirmed"],[data-transfer-cancel]',
    ).forEach((node) => {
      node.disabled = pending || !canReceive;
    });
    d.querySelectorAll("[data-receive-code],[data-receive-add]").forEach((node) => {
      node.disabled = !canReceive;
    });
  };
  const updateReceipt = (fresh) => {
    const current = fresh.transfers.find((row) => row.id === t.id);
    if (!current) return;
    t = current;
    canReceive = receiving && fresh.access?.receive && t.status === "in_transit";
    d.querySelector("[data-transfer-stage]").innerHTML = transferBadge(t, receiving);
    const list = d.querySelector("[data-receive-list]");
    const rows = list.querySelector("[data-receive-rows]");
    // Preserve the expanded details and its focused summary while refreshing
    // only barcode statuses. Quantity fields and confirmation stay untouched.
    if (rows) rows.innerHTML = receiptItemTable(t);
    else if (t.items.length) list.innerHTML = receiptItems(t, !receiving);
    const progressLabel = d.querySelector("[data-receive-progress]");
    if (progressLabel) progressLabel.textContent = progress();
    const meter = d.querySelector("[data-receive-meter]");
    if (meter) meter.value = matched();
    if (matched() || t.status !== "in_transit")
      d.querySelector("[data-transfer-cancel]")?.remove();
    updateReceiveControls();
  };
  if (canReceive)
    bindLiveData(d, s, (fresh) => {
      if (d.open) updateReceipt(fresh);
    });
  if (scanField) {
    const input = d.querySelector("[data-receive-code]"),
      msg = d.querySelector("[data-receive-message]");
    const tid = t.id;
    scanQueue = bindScanQueue(d, ctx, {
      automatic,
      kind: "transfer",
      documentId: tid,
      prepare: (entry) => {
        const state = ctx.getState();
        const current = state.transfers.find((row) => row.id === tid);
        if (!current || current.status !== "in_transit")
          throw Error("Kiriman tidak lagi dalam perjalanan. Periksa status penerimaan.");
        return {
          id: entry.id,
          transferId: tid,
          deliveryNo: current.deliveryNo,
          barcodes: [entry.code],
          ...(state.dataEpoch ? { dataEpoch: state.dataEpoch } : {}),
        };
      },
      send: async (payload) => {
        await ctx.mutate("transfer_scan", payload, { throwOnError: true });
        const acknowledged = () =>
          ctx
            .getState()
            .transfers.find((row) => row.id === tid)
            ?.items.some((row) => row.barcode === payload.barcodes[0] && row.scannedAt);
        if (!acknowledged()) {
          await ctx.refresh();
          if (!acknowledged())
            throw Error(
              "Scan sudah dikonfirmasi, tetapi data kiriman belum terbaru. Perbarui status lalu kirim ulang antrean yang sama.",
            );
        }
      },
      saved: () => {
        updateReceipt(ctx.getState());
        msg.textContent = progress() + " barcode cocok";
        msg.className = "positive";
        d.dataset.dirty = String(
          [...d.querySelectorAll("[data-receive-unit]")].some(
            (node) => node.value !== "",
          ) || d.querySelector('[name="confirmed"]').checked,
        );
      },
      changed: updateReceiveControls,
    });
    d.querySelector("[data-receive-inspection]").append(
      d.querySelector("[data-scan-queue]"),
    );
    prepareBarcodeInput(input);
    const add = async () => {
      const raw = input.value;
      if (!raw.trim()) return;
      try {
        const current = ctx.getState().transfers.find((row) => row.id === tid) || t;
        const code = scanForReceipt(current, normalizeBarcode(raw));
        const captured = await scanQueue.enqueue(code);
        if (input.value === raw) input.value = "";
        if (!input.value) readyBarcodeInput(input);
        msg.className = "muted";
        msg.textContent = captured.duplicate
          ? `Barcode ${code} sudah ada dalam antrean.`
          : `Barcode ${code} masuk antrean.`;
        await scanQueue.flush();
      } catch (error) {
        msg.textContent = error.message;
        msg.className = "error";
        readyBarcodeInput(input);
      }
    };
    input.addEventListener("keydown", (event) => {
      if (["Enter", "Tab"].includes(event.key) && !event.repeat) {
        event.preventDefault();
        return add();
      }
    });
    d.querySelector("[data-receive-add]").onclick = add;
    readyBarcodeInput(input);
  }
  const request = id();
  savingForm(d, async (f) => {
    updateReceipt(ctx.getState());
    if (!canReceive) {
      d.close();
      return;
    }
    if (scanQueue?.status().pending)
      throw Error("Tunggu seluruh antrean scan dikonfirmasi server.");
    if (d.querySelector("[data-receive-code]")?.value.trim())
      throw Error(
        "Barcode di kolom scan belum masuk antrean. Tekan Enter atau Scan, atau kosongkan kolom sebelum menyelesaikan penerimaan.",
      );
    if (!allScanned())
      throw Error("Masih ada barcode belum dipindai. Stok toko belum bertambah.");
    const units = [...d.querySelectorAll("[data-receive-unit]")].map((x) => ({
      lotId: x.dataset.receiveUnit,
      qty: Number(x.value),
    }));
    // Branch databases on 132–135 also require counts per lot. Every item here
    // already has a persisted destination scan.
    const fruitCounts = {};
    if (internal) {
      for (const item of t.items)
        fruitCounts[item.sourceLotId] = (fruitCounts[item.sourceLotId] || 0) + 1;
    }
    await ctx.mutate(
      "transfer_receive",
      {
        id: request,
        transferId: t.id,
        deliveryNo: t.deliveryNo,
        confirmed: f.elements.confirmed.checked,
        ...(internal ? { fruitCounts } : {}),
        units,
      },
      { throwOnError: true },
    );
    d.close();
    ctx.render();
    ctx.toast("Penerimaan lengkap. Seluruh barang masuk stok toko.");
  });
  d.querySelector("[data-transfer-payment]")?.addEventListener("click", () => {
    const m = ctx.modal(
      "Pembayaran " + t.invoiceNo,
      field(
        "Jumlah dibayar (Rp)",
        `<input name="amount" type="number" min="0.01" max="${t.total - t.paid}" step="0.01" required>`,
      ) +
        field(
          "Referensi pembayaran",
          '<input name="reference" minlength="3" maxlength="150" required>',
        ),
    );
    const eid = id();
    savingForm(m, async (f) => {
      await ctx.mutate(
        "transfer_payment",
        {
          id: eid,
          transferId: t.id,
          amount: Number(f.elements.amount.value),
          reference: f.elements.reference.value,
        },
        { throwOnError: true },
      );
      m.close();
      d.close();
      ctx.render();
    });
  });
  d.querySelector("[data-transfer-cancel]")?.addEventListener("click", () => {
    const m = ctx.modal(
      "Batalkan kiriman",
      field(
        "Alasan pembatalan",
        '<textarea name="reason" minlength="5" maxlength="500" required></textarea>',
      ) +
        '<label class="supply-check"><input type="checkbox" name="returned" required> Seluruh barang telah kembali secara fisik ke lokasi asal.</label>',
      "Batalkan & kembalikan stok",
    );
    const eid = id();
    savingForm(m, async (f) => {
      await ctx.mutate(
        "transfer_cancel",
        {
          id: eid,
          transferId: t.id,
          reason: f.elements.reason.value,
          returnedToWarehouse: f.elements.returned.checked,
        },
        { throwOnError: true },
      );
      m.close();
      d.close();
      ctx.render();
    });
  });
  return d;
}
function receiptItems(t, expand) {
  return `<details ${expand && t.status === "in_transit" ? "open" : ""}><summary>Daftar barcode (${t.items.length})</summary><div data-receive-rows>${receiptItemTable(t)}</div></details>`;
}
function receiptItemTable(t) {
  return recordTable(
    ["Barcode", "Berat", "Pemeriksaan"],
    t.items.map((i) => {
      const progress =
        t.status === "cancelled"
          ? "cancelled"
          : i.scannedAt || t.status === "received"
            ? "done"
            : "pending";
      const label =
        t.status === "cancelled"
          ? "Dibatalkan"
          : i.scannedAt
            ? "Cocok"
            : t.status === "received"
              ? "Diterima · tanpa rekaman scan"
              : "Belum dipindai";
      return {
        progress,
        cells: [
          `<code>${e(i.barcode)}</code>`,
          `${num(i.grams / 1000)} kg`,
          progressBadge(progress, label),
        ],
      };
    }),
  );
}
function noteDialog(s, ctx) {
  const autoNumber = s.supplierNoteProofVersion >= 137 && !s.stockDemo;
  const branch = s.branchStockVersion >= 132;
  const branches = (s.locations || s.stores).filter((l) => l.locationType === "store");
  const wh = warehouseId(s),
    products = s.products.filter(
      (p) =>
        p.stockUnit === "kg_butir" ||
        (s.supplierStockVersion >= 122 &&
          !s.stockDemo &&
          p.itemType !== "recipe" &&
          ["kg", "g", "ml", "pcs", "porsi"].includes(p.stockUnit)),
    ),
    rows = [{ productId: "", purchaseCost: "" }];
  if ((branch ? !branches.length : !wh) || !products.length) {
    ctx.toast(
      branch
        ? "Tambahkan cabang dan produk terlebih dahulu."
        : "Lengkapi gudang dan produk terlebih dahulu.",
    );
    return;
  }
  const d = ctx.modal(
    branch ? "Buka nota supplier untuk cabang" : "Nota supplier ke gudang",
    `${branch ? field("Cabang penerima", `<select name="receivingBranch" required><option value="">Pilih cabang penerima</option>${opts(branches)}</select>`) : `<p><b>${e(location(s, wh)?.name)}</b></p>`}<div class="form-grid">${field("Supplier", `<select name="supplierId" required>${opts(s.suppliers)}</select>`)}${field("Nomor nota supplier", autoNumber ? '<input value="Otomatis saat disimpan" readonly>' : '<input name="invoiceNo" maxlength="100" required>')}${field("Tanggal penerimaan", `<input name="date" type="date" value="${today()}" max="${today()}" required>`)}${field("Ongkir bersama (Rp)", '<input name="shippingCost" type="number" min="0" step="any" value="0" required>')}</div>${autoNumber ? noteProofField : ""}<div data-note-lines></div><button type="button" data-note-add>+ Tambah produk</button><p class="muted">Modal batch dihitung dari nilai barang dan bagian ongkir, dibagi jumlah aktual yang diterima.</p>`,
  );
  d.classList.add("supply-modal");
  const getProof = autoNumber ? bindNoteProofField(d) : null;
  const list = d.querySelector("[data-note-lines]");
  const unitOf = (r) => products.find((p) => p.id === r.productId)?.stockUnit;
  const draw = () => {
    list.innerHTML = rows
      .map(
        (r, i) =>
          `<div class="form-grid" data-note-line="${i}">${field("Produk", `<select data-note-product required><option value="">Ketik nama atau SKU</option>${opts(products, r.productId)}</select>`)}${field("Total harga produk di nota (Rp)", `<input data-note-cost type="number" min="0.01" step="any" value="${e(r.purchaseCost)}" required>`)}${!r.productId ? "" : unitOf(r) !== "kg_butir" ? field(`Jumlah pada nota (${e(unitOf(r))})`, `<input data-note-qty type="number" min="${["pcs", "porsi"].includes(unitOf(r)) ? 1 : 0.000001}" step="${["pcs", "porsi"].includes(unitOf(r)) ? 1 : 0.000001}" value="${e(r.expectedQty || "")}" required>`) : workflowReady(s) ? field("Berat pada nota (kg)", `<input data-note-kg type="number" min="0.001" max="9000000" step="0.001" value="${e(r.expectedKg || "")}" required>`) + field("Butir pada nota", `<input data-note-pieces type="number" min="1" max="9000000" step="1" value="${e(r.expectedPieces || "")}" required>`) : ""}${rows.length > 1 ? `<button type="button" data-note-remove="${i}">Hapus</button>` : ""}</div>`,
      )
      .join("");
    list.querySelectorAll("[data-note-line]").forEach((el) => {
      const r = rows[Number(el.dataset.noteLine)];
      el.querySelector("[data-note-product]").onchange = (ev) => {
        r.productId = ev.target.value;
        delete r.expectedQty;
        delete r.expectedKg;
        delete r.expectedPieces;
        draw();
      };
      el.querySelector("[data-note-qty]")?.addEventListener(
        "input",
        (ev) => (r.expectedQty = ev.target.value),
      );
      el.querySelector("[data-note-cost]").oninput = (ev) =>
        (r.purchaseCost = ev.target.value);
      el.querySelector("[data-note-kg]")?.addEventListener(
        "input",
        (ev) => (r.expectedKg = ev.target.value),
      );
      el.querySelector("[data-note-pieces]")?.addEventListener(
        "input",
        (ev) => (r.expectedPieces = ev.target.value),
      );
    });
    list.querySelectorAll("[data-note-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          rows.splice(Number(b.dataset.noteRemove), 1);
          draw();
        }),
    );
  };
  d.querySelector("[data-note-add]").onclick = () => {
    if (rows.length >= 50) return;
    rows.push({ productId: "", purchaseCost: "" });
    draw();
  };
  const request = id();
  savingForm(d, async (f) => {
    if (rows.some((r) => !r.productId)) throw Error("Pilih produk pada setiap baris.");
    if (new Set(rows.map((r) => r.productId)).size !== rows.length)
      throw Error("Produk tidak boleh terduplikasi.");
    const numberAndProof = autoNumber
      ? await getProof()
      : { invoiceNo: f.elements.invoiceNo.value.trim() };
    if (d.open === false) return;
    await ctx.mutate(
      "receipt_plan_save",
      {
        id: request,
        storeId: branch ? f.elements.receivingBranch.value : wh,
        supplierId: f.elements.supplierId.value,
        ...numberAndProof,
        date: f.elements.date.value,
        shippingCost: Number(f.elements.shippingCost.value),
        lines: rows.map((r) => ({ ...r, purchaseCost: Number(r.purchaseCost) })),
      },
      { throwOnError: true },
    );
    d.close();
    ctx.render();
    const saved =
      autoNumber && ctx.getState?.().receiptPlans?.find((p) => p.id === request);
    if (saved) ctx.toast(`Nota ${saved.invoiceNo} tersimpan.`);
  });
  draw();
  return d;
}
export function servicePage(s, store) {
  const orders = serviceOrders(s, store);
  return `<section class="supply-workspace"><div class="supply-hero"><div><span class="supply-eyebrow">TOKO / PELAYANAN</span><h2>Pelayanan meja</h2><p>Pantau pesanan lunas, cek nomor meja, lalu tandai selesai setelah diantar.</p></div><button type="button" data-supply-refresh>Perbarui</button></div><div class="supply-task-grid">${
    orders
      .map((o) => {
        const progress = o.status === "queued" ? "pending" : "active";
        return `<article class="panel supply-order" data-progress="${progress}">${progressBadge(progress, { queued: "Menunggu kitchen", preparing: "Sedang dibuat", ready: "Siap diantar" }[o.status])}<h3><button type="button" class="record-title" data-summary-open="${e(o.id)}">Meja ${e(o.table_no || o.tableNo || "—")}</button></h3><p>${e(o.note || "")}</p><ul>${o.lines.map((l) => `<li>${e(name(s, "products", l.productId))} × ${num(l.qty)}</li>`).join("")}</ul>${o.status === "ready" ? `<button type="button" class="progress-open" data-service-complete="${e(o.id)}" title="Tandai pesanan sudah diantar">Selesai</button>` : ""}</article>`;
      })
      .join("") || '<div class="panel empty">Belum ada pesanan untuk diantar.</div>'
  }</div></section>`;
}
export function cuttingPage(s, store) {
  const checks = (s.cutChecks || []).filter((c) => c.storeId === store);
  return `<section class="supply-workspace"><div class="supply-hero"><div><span class="supply-eyebrow">TOKO / TUKANG POTONG</span><h2>Pemeriksaan buah</h2><p>Scan buah yang dipilih pelanggan. Buah yang tidak layak dicatat melalui Reject & Waste.</p></div><button type="button" data-view="waste">Reject & Waste</button></div><section class="panel"><form data-cut-form data-page-editor="Periksa buah"><div class="form-grid">${field("Barcode buah", barcodeField('<input name="barcode" placeholder="Scan barcode buah" maxlength="26" autocomplete="off" required>'))}${field("Nomor meja / pesanan", '<input name="tableNo" maxlength="30" required>')}${field("Catatan", '<input name="note" maxlength="300">')}</div><p class="muted">Pencatatan pemeriksaan tidak mengurangi stok. Kasir memindai barcode saat pembayaran.</p><p data-cut-error class="error"></p><button type="submit" class="primary">Simpan</button></form></section><section class="panel" data-preview-table="Pemeriksaan buah"><h3>Pemeriksaan 7 hari terakhir</h3>${table(
    ["Barcode", "Meja", "Catatan", "Petugas"],
    checks.map(
      (c) =>
        `<tr><td><code>${e(c.barcode)}</code></td><td>${e(c.tableNo)}</td><td>${e(c.note)}</td><td>${e(c.actor)}</td></tr>`,
    ),
  )}</section></section>`;
}
export function bindSupply(s, store, view, ctx) {
  const receivingList =
    view === "supplierNotes" && document.querySelector("[data-supplier-receipts]");
  if (view === "supplierNotes") bindNoteSummary(ctx);
  if (
    view === "pricing" &&
    (workflowReady(s) || s.branchPricingVersion >= 123 || s.branchStockVersion >= 132)
  )
    return bindBranchPricing(ctx);
  ctx = {
    ...ctx,
    printOutbound: (o, type) => {
      if (type === "invoice" && !backOffice(s, ctx.workspace)) return;
      const win = window.open("", "_blank");
      if (!win) return ctx.toast("Izinkan pop-up untuk mencetak.");
      win.opener = null;
      win.document.write(transferDocument(o, type));
      win.document.close();
    },
  };
  const bindSessionButtons = () =>
    document.querySelectorAll("[data-session-open]").forEach(
      (b) =>
        (b.onclick = () =>
          openReceivingSession(ctx.getState(), b.dataset.sessionOpen, ctx, false, {
            automatic: b.hasAttribute("data-opening-preview"),
          })),
    );
  bindSessionButtons();
  bindBranchNotes(s, store, ctx);
  bindOutboundPage(s, store, ctx);
  document
    .querySelectorAll("[data-outbound-new]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        openOutboundForm(
          ctx.getState(),
          store,
          ctx,
          undefined,
          button.dataset.outboundNew || null,
        ),
      ),
    );
  document.querySelectorAll("[data-supply-refresh]").forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          if ((await ctx.refresh()) === false || !b.isConnected) return;
          if (receivingList) dispatchLiveData(ctx.getState());
          else ctx.render();
        } catch (err) {
          ctx.toast(err.message);
        }
      }),
  );
  const incoming = view === "receiving";
  const rows = () =>
    (s.transfers || []).filter((t) =>
      incoming
        ? t.targetId === store
        : (s.access?.backoffice && ctx.workspace !== "store") || t.sourceId === store,
    );
  const list = document.querySelector("[data-transfer-list]");
  if (list) {
    const controls = document.querySelector("[data-transfer-controls]");
    const noteWorkspace = list.closest("[data-branch-workspace]");
    const statusInput = controls.querySelector("[data-transfer-filter]");
    const draw = () => {
      const status = statusInput.value;
      const q = document
        .querySelector("[data-transfer-search]")
        .value.trim()
        .toLowerCase();
      let documents = rows();
      if (noteWorkspace) {
        const wholesaleIds = new Set(
          (s.outboundOrders || []).filter((o) => o.kind === "wholesale").map((o) => o.id),
        );
        documents = documents.filter((t) => !wholesaleIds.has(t.id));
        const issued = new Set(documents.map((t) => t.deliveryNo));
        const office = backOffice(s, ctx.workspace);
        const awaitingDispatch = (s.branchNotes || []).filter(
          (n) =>
            (office || n.sourceId === store) &&
            n.deliveryNo &&
            !issued.has(n.deliveryNo) &&
            n.status !== "cancelled" &&
            n.transferStatus !== "cancelled",
        );
        documents = documents
          .filter((t) => t.deliveryNo && t.status !== "cancelled")
          .concat(
            awaitingDispatch.map((n) => ({
              ...n,
              previewNoteId: n.id,
              status: n.transferStatus || n.status,
            })),
          );
      }
      const filtered = documents.filter(
        (t) =>
          (!status || t.status === status) &&
          (!q ||
            [t.invoiceNo, t.deliveryNo, t.destination.name, t.origin.name]
              .join(" ")
              .toLowerCase()
              .includes(q)),
      );
      list.innerHTML =
        incoming && !filtered.length
          ? `<p class="empty">${q ? "Tidak ada kiriman yang cocok dengan pencarian." : status === "in_transit" ? "Belum ada kiriman dalam perjalanan." : "Belum ada kiriman untuk ditampilkan."}</p>`
          : transferTable(
              filtered,
              !(s.branchStockVersion >= 132) &&
                (!workflowReady(s) || backOffice(s, ctx.workspace)),
              !incoming && backOffice(s, ctx.workspace),
              incoming,
            );
    };
    document.querySelector("[data-transfer-search]").oninput = draw;
    statusInput.onchange = draw;
    controls.onsubmit = (event) => event.preventDefault();
    controls.querySelector("[data-transfer-reset]").onclick = () => {
      controls.querySelector("[data-transfer-search]").value = "";
      statusInput.value = "";
      statusInput.dispatchEvent(new Event("select-sync"));
      draw();
    };
    draw();
    bindLiveData(list, s, (fresh) => {
      s = fresh;
      draw();
    });
  }
  document.querySelector(".supply-workspace")?.addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-transfer]");
    if (b) {
      const current = ctx.getState();
      const t = current.transfers.find((t) => t.id === b.dataset.transfer);
      if (!t) return;
      openTransfer(
        current,
        t,
        ctx,
        (incoming || (ctx.workspace !== "backoffice" && t.targetId === store)) &&
          t.targetId === store,
        b.hasAttribute("data-opening-preview"),
      );
    }
  });
  document
    .querySelector("[data-transfer-new]")
    ?.addEventListener("click", () =>
      openDispatch(
        ctx.getState(),
        !store && !(s.branchStockVersion >= 132) ? warehouseId(s) : store,
        ctx,
      ),
    );
  document.querySelectorAll("[data-transfer-price]").forEach(
    (b) =>
      (b.onclick = () => {
        const p = s.products.find((p) => p.id === b.dataset.transferPrice),
          r = s.transferPrices?.find((x) => x.productId === p.id),
          units = p.stockUnit === "kg_butir" ? ["kg", "butir"] : [p.stockUnit];
        const d = ctx.modal(
          "Harga transfer · " + p.name,
          field(
            "Satuan",
            `<select name="unit">${units.map((u) => `<option ${u === r?.unit ? "selected" : ""}>${e(u)}</option>`).join("")}</select>`,
          ) +
            field(
              "Harga transfer ke toko (Rp)",
              `<input name="price" type="number" min="0.01" step="0.01" value="${r?.price || ""}" required>`,
            ),
        );
        const request = id();
        savingForm(d, async (f) => {
          await ctx.mutate(
            "transfer_price_save",
            {
              id: request,
              productId: p.id,
              unit: f.elements.unit.value,
              price: Number(f.elements.price.value),
            },
            { throwOnError: true },
          );
          d.close();
          ctx.render();
        });
      }),
  );
  document.querySelector("[data-legacy-labels]")?.addEventListener("click", () => {
    const lots = s.lots.filter((l) => {
      const tracked = (s.fruitUnits || []).filter(
        (u) => u.lotId === l.id && ["available", "reject"].includes(u.status),
      );
      return (
        l.kg > tracked.reduce((n, u) => n + u.grams / 1000, 0) + 0.0001 &&
        ["ready", "reject"].includes(l.quality)
      );
    });
    if (!lots.length) return ctx.toast("Tidak ada sisa stok lama tanpa barcode.");
    const d = ctx.modal(
      "Registrasi barcode stok lama",
      field(
        "Batch yang diperiksa",
        `<select name="lotId">${lots.map((l) => `<option value="${e(l.id)}">${e(name(s, "stores", l.storeId))} · ${e(name(s, "products", l.productId))} · ${e(name(s, "suppliers", l.supplierId))} · ${e(l.id.slice(0, 8))}</option>`).join("")}</select>`,
      ) +
        field(
          "Scan seluruh label, satu barcode per baris",
          barcodeField(
            '<textarea name="codes" rows="1" required placeholder="Scan lalu Enter"></textarea>',
          ),
        ) +
        field(
          "Alasan / hasil pemeriksaan fisik",
          '<textarea name="reason" minlength="10" maxlength="500" required></textarea>',
        ) +
        '<p class="notice">Khusus stok lama. Total berat dan butir harus tepat sama dengan stok belum berlabel. Barcode milik batch lain ditolak. Tidak menambah stok.</p>',
    );
    const eid = id();
    savingForm(d, async (f) => {
      await ctx.mutate(
        "legacy_labels_register",
        {
          id: eid,
          lotId: f.elements.lotId.value,
          barcodes: f.elements.codes.value.trim().split(/\s+/),
          reason: f.elements.reason.value,
        },
        { throwOnError: true },
      );
      d.close();
      ctx.render();
    });
  });
  document
    .querySelector("[data-note-new]")
    ?.addEventListener("click", () => noteDialog(s, ctx));
  const bindNoteButtons = () => {
    const noteList = document.querySelector(".note-list-panel");
    if (view === "supplierNotes" && noteList)
      noteList.onclick = (event) => {
        if (!event.target.closest("button"))
          event.target.closest("tr")?.querySelector(".note-row-open")?.click();
      };
    document.querySelectorAll("[data-note-open]").forEach((b) => {
      b.onclick = () => {
        const current = ctx.getState?.() || s;
        const plan =
          current.receiptPlans.find((p) => p.id === b.dataset.noteOpen) ||
          (backOffice(current, ctx.workspace) &&
            current.cancelledReceiptPlans?.find((p) => p.id === b.dataset.noteOpen));
        if (plan) {
          if (workflowReady(current) && !backOffice(current, ctx.workspace))
            openReceivingSession(current, plan.id, ctx);
          else openSupplierNote(current, plan, ctx);
        }
      };
    });
  };
  bindNoteButtons();
  if (view === "supplierNotes" && workflowReady(s))
    bindReceivingLive(s, store, ctx.workspace, () => {
      bindSessionButtons();
      bindNoteButtons();
    });
  document.querySelectorAll("[data-note-receive]").forEach(
    (b) =>
      (b.onclick = () => {
        const plan = s.receiptPlans.find((x) => x.id === b.dataset.noteReceive);
        if (workflowReady(s)) openReceivingSession(ctx.getState(), plan.id, ctx);
        else openWeighingReceipt(s, plan.storeId, { ...ctx, plan });
      }),
  );
  document.querySelectorAll("[data-service-complete]").forEach((b) => {
    const request = id();
    b.onclick = async () => {
      b.disabled = true;
      try {
        await ctx.mutate(
          "service_complete",
          { id: request, orderId: b.dataset.serviceComplete },
          { throwOnError: true },
        );
        ctx.render();
      } catch (err) {
        ctx.toast(err.message);
        b.disabled = false;
      }
    };
  });
  const f = document.querySelector("[data-cut-form]");
  if (f) {
    prepareBarcodeInput(f.elements.barcode);
    const request = id();
    let busy = false;
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      if (busy) return;
      busy = true;
      try {
        await ctx.mutate(
          "fruit_cut_check",
          { id: request, storeId: store, ...Object.fromEntries(new FormData(f)) },
          { throwOnError: true },
        );
        ctx.render();
        readyBarcodeInput(document.querySelector("[data-cut-form] [name=barcode]"));
      } catch (err) {
        readyBarcodeInput(f.elements.barcode);
        f.querySelector("[data-cut-error]").textContent = err.message;
      } finally {
        busy = false;
      }
    };
  }
}
