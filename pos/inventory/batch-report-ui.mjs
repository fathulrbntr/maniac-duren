import { periodField, bindDateRange } from "../ui/date-filter-ui.mjs";
import { filterControlContent, recordFacts } from "../ui/workflow-ui.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { openFruitHistory } from "../perangkat/fruit-history-ui.mjs";
import { batchLocationRows } from "../sistem/warehouse-flow.mjs";
import { fruitStatus } from "../perangkat/scale-label.mjs";
import { batchProfit, batchProfitTotals, profitState } from "./batch-profit.mjs";
import { batchMetrics, batchStockCosts, formatPercent } from "./batch-metrics.mjs";
import { escape as e, num, money } from "../sistem/core.mjs";
import { batchOutputSummary, batchReports, filteredBatches } from "./batch-report.mjs";
import { rejectKinds } from "../reject/reject-flow.mjs";
const name = (s, k, id) => s[k]?.find((x) => x.id === id)?.name || "—";
const cost = (n) => (n == null ? "Belum diketahui" : money(n));
const states = {
  active: "Masih ada stok",
  closed: "Selesai",
  review: "Perlu pemeriksaan",
  scope: "Perlu cek outlet tujuan",
};
const sourceName = (s, lot) =>
  lot.kind === "opening" && !lot.supplierId
    ? "Stok awal"
    : name(s, "suppliers", lot.supplierId);
const stateLabel = (r) => (r.openingVoided ? "Stok awal dibatalkan" : states[r.status]);
const table = (heads, rows) =>
  `<div class="table-wrap"><table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${heads.length}" class="empty">Belum ada data.</td></tr>`}</tbody></table></div>`;
function locationTable(s, lot) {
  if (!s.warehouseVersion) return "";
  const rows = batchLocationRows(s, lot.id),
    tracked = rows.reduce((n, r) => n + r.kg, 0);
  return `<h3>Posisi buah menurut barcode asal</h3><p class="muted">Satu buah berada pada satu lokasi dan status. Reject yang sudah diolah ditampilkan sebagai Diolah; rincian hasilnya ada pada stok turunan.</p>${table(
    ["Lokasi / rute", "Status saat ini", "Berat label", "Butir"],
    rows.map(
      (r) =>
        `<tr><td>${e(r.place)}</td><td>${e(fruitStatus[r.status] || r.status)}</td><td>${num(r.kg)} kg</td><td>${num(r.pieces)}</td></tr>`,
    ),
  )}${Math.abs(tracked - lot.receivedKg) > 0.0001 ? `<p class="notice" data-feedback="error">${num(Math.max(0, lot.receivedKg - tracked))} kg dari penerimaan belum memiliki identitas barcode pada cakupan data ini. Stok historis perlu diperiksa admin.</p>` : ""}`;
}
function fruitTable(s, lot) {
  const units = (s.fruitUnits || []).filter((u) => u.receiptLotId === lot.id);
  if (!units.length) return "";
  return `<h3>Jejak per buah</h3><p class="muted">${units.length} label tercatat pada penerimaan ini. Status mengikuti penjualan, reject, dan transfer.</p>${table(
    ["Barcode", "Berat label", "Status", "Outlet saat ini", "Riwayat"],
    units.map(
      (u) =>
        `<tr><td><code>${e(u.barcode)}</code></td><td>${num(u.grams / 1000)} kg</td><td>${e(fruitStatus[u.status] || u.status)}</td><td>${e(name(s, "stores", u.storeId))}</td><td><button type="button" data-fruit-history="${e(u.barcode)}" title="Telusuri buah">Telusuri</button></td></tr>`,
    ),
  )}`;
}
function batchRatioHTML(r) {
  const m = batchMetrics(r),
    kg = (v) => (v == null ? "Berat belum diketahui" : num(v) + " kg");
  return `<section class="batch-ratios" aria-label="Rasio berat batch"><div class="batch-ratio-heading"><h3>Rasio berat batch</h3><span>Dasar: ${e(kg(m.baseKg))} aktual diterima</span></div><div class="batch-ratio-grid">${m.rows.map((row) => `<article class="batch-ratio-card" data-batch-ratio="${row.key}"><span>${e(row.label)}</span><strong>${e(formatPercent(row.percent))}</strong><b>${e(kg(row.kg))}</b><small>${e(row.hint)}</small></article>`).join("")}</div><p class="muted">Persentase memakai berat, bukan jumlah butir. Indikator saling beririsan: reject dapat masuk pengolahan; hasil dan kulit adalah rincian dari buah yang diolah. Jangan menjumlahkan seluruh persentase.</p>${m.processedKg > 0 ? `<p class="batch-yield">Dari ${num(m.processedKg)} kg buah diolah: <b>${formatPercent(m.yieldPercent)} hasil</b> · <b>${formatPercent(m.skinPercent)} kulit / sisa</b>.</p>` : ""}${m.coralKg > 0 ? `<p class="batch-yield">Pengolahan Coral lanjutan (${num(m.coralKg)} kg): <b>${formatPercent(m.fleshPercent)} daging</b> · <b>${formatPercent(m.seedPercent)} biji / sisa</b>. Perhitungan terpisah dari tahap buah.</p>` : ""}${r.scopeIncomplete ? '<p class="notice" data-feedback="error">Cakupan outlet belum lengkap; rasio mengikuti riwayat yang dapat diakses.</p>' : ""}</section>`;
}
function batchStockTable(s, r, finance) {
  return table(
    [
      "Produk / outlet",
      "Lot",
      "Sisa fisik",
      ...(finance ? ["Modal / satuan produk", "Modal bagian batch"] : []),
    ],
    r.stock.map((stock) => {
      const { lot, mixed } = stock,
        c = batchStockCosts(r, stock);
      return `<tr><td>${e(name(s, "products", lot.productId))}<small>${e(lot.locationLabel || name(s, "stores", lot.storeId))}${mixed ? " · Campuran beberapa batch" : ""}</small></td><td>${e(lot.id.slice(0, 8))}${lot.quality === "reject" ? "<small>Reject menunggu</small>" : ""}</td><td>${num(lot.kg ?? lot.qty)} ${e(lot.kg !== undefined ? "kg / " + lot.pieces + " butir" : lot.unit)}</td>${finance ? `<td data-batch-unit-cost="${e(lot.id)}">${cost(c.unitCost)}${c.unitCost != null ? " / " + e(c.unit) : ""}</td><td>${cost(c.batchCost)}</td>` : ""}</tr>`;
    }),
  );
}
const resultValue = (n) =>
  `<span class="batch-profit-value ${n == null ? "" : n > 0 ? "positive" : n < 0 ? "negative" : ""}">${n == null ? "Belum lengkap" : e(money(n))}<small>${e(profitState(n))}</small></span>`;
const profitCard = (key, label, value, hint, signed = false) =>
  `<article class="batch-profit-card" data-batch-profit="${key}"><span>${e(label)}</span><strong>${signed ? resultValue(value) : cost(value)}</strong><small>${e(hint)}</small></article>`;
function profitHTML(s, r) {
  const p = batchProfit(s, r);
  return `<section class="batch-profit" aria-label="Laba rugi batch"><div class="batch-ratio-heading"><h3>Laba / rugi batch berjalan</h3><span data-batch-sync></span></div><div class="batch-profit-grid">${profitCard("realized", "Laba / rugi berjalan", p.realized, "Penjualan bersih − modal terjual − waste − penyesuaian opname.", true)}${profitCard("loss", "Kerugian waste tercatat", p.loss, "Barang yang benar-benar dibuang, termasuk void tanpa pengembalian stok.")}${p.adjustment !== 0 ? profitCard("adjustment", "Penyesuaian stock opname", p.adjustment, "Positif mengurangi hasil; negatif memulihkan modal barang yang ditemukan.") : ""}${profitCard("capital", "Modal stok tersisa", p.capital, "Masih tersimpan dalam buah dan hasil olahan.")}${profitCard("reject", "Modal reject menunggu", p.rejectCapital, "Bagian dari modal stok tersisa; belum menjadi kerugian.")}${profitCard("stock", "Estimasi laba / rugi stok tersisa", p.stockProfit, "Jika stok saat ini terjual pada harga master.", true)}${profitCard("projected", "Estimasi hasil akhir batch", p.projected, "Laba/rugi berjalan + estimasi laba/rugi stok.", true)}</div><p class="muted">Sepanjang umur batch, setelah diskon dan pembatalan tercatat. Stok tersisa tidak langsung dianggap rugi. Kulit/susut pengolahan sudah masuk modal hasil olahan, tidak dipotong dua kali. Belum termasuk biaya operasional.</p>${p.issues.length ? `<p class="notice" data-feedback="error">Laba/rugi belum lengkap: ${e(p.issues.join(" "))}</p>` : ""}${p.missingPrices ? `<p class="notice" data-feedback="error">Estimasi belum lengkap: ${p.missingPrices} lot belum dapat dinilai. Lihat alasan pada rincian estimasi stok.</p>` : ""}</section>`;
}
function projectionHTML(s, r) {
  const p = batchProfit(s, r);
  return `<h3>Estimasi penjualan stok tersisa</h3><p class="muted">Buah memakai harga master per kg; olahan memakai harga per satuan stok. Tanpa diskon, biaya operasional, atau susut di masa depan. Produk campuran dialokasikan menurut porsi modal batch. Estimasi ini belum merupakan penjualan atau keuntungan aktual.</p>${table(
    [
      "Produk / lot",
      "Harga jual master",
      "Estimasi omzet bagian batch",
      "Estimasi laba / rugi bagian batch",
    ],
    p.stocks.map(
      (x) =>
        `<tr><td>${e(name(s, "products", x.lot.productId))}<small>${e(x.lot.id.slice(0, 8))} · ${num(x.quantity)} ${e(x.unit)}</small>${x.reason ? `<small>${e(x.reason)}</small>` : ""}</td><td>${cost(x.price)}${x.price != null ? " / " + e(x.unit) : ""}</td><td>${cost(x.revenue)}</td><td>${resultValue(x.profit)}</td></tr>`,
    ),
  )}`;
}
export function batchReportPage(s, store = "", fixedLocation = false) {
  return `<section class="reject-workspace flat-batch"><div class="list-filter-bar"><label class="filter-field"><span>Cari batch</span><input id="batch-search" type="search" placeholder="Cari buah atau catatan nota…" aria-label="Cari batch"></label><details class="flat-batch-filter"><summary class="filter-trigger" aria-label="Filter laporan">${filterControlContent()}</summary><div class="flat-batch-controls filter-fields"><label class="filter-field" ${fixedLocation ? "hidden" : ""}><span>Outlet</span><select id="batch-outlet" aria-label="Outlet" ${fixedLocation ? "disabled" : ""}><option value="">Semua outlet</option>${s.stores.map((st) => `<option value="${e(st.id)}" ${st.id === store ? "selected" : ""}>${e(st.name)}</option>`).join("")}</select></label><label class="filter-field"><span>Supplier</span><select id="batch-supplier" aria-label="Supplier"><option value="">Semua supplier</option>${s.suppliers.map((p) => `<option value="${e(p.id)}">${e(p.name)}</option>`).join("")}</select></label><label class="filter-field"><span>Status batch</span><select id="batch-status" aria-label="Status batch"><option value="">Semua status</option>${Object.entries(
    states,
  )
    .map(([k, v]) => `<option value="${k}">${v}</option>`)
    .join(
      "",
    )}</select></label>${periodField("all", { calendar: true, all: { value: "all", label: "Semua tanggal" } })}<label class="filter-field"><span>Dari</span><input id="batch-from" type="date"></label><label class="filter-field"><span>Sampai</span><input id="batch-to" type="date"></label></div></details></div><p id="batch-range-error" role="alert" class="error"></p><p class="batch-sync muted" data-batch-sync role="status"></p><div id="batch-profit-summary"></div><div id="batch-results"></div><div class="reject-pagination"><button type="button" id="batch-prev">Sebelumnya</button><span id="batch-count"></span><button type="button" id="batch-next">Berikutnya</button></div></section>`;
}
export function bindBatchReport(s, store, ctx, onFilters) {
  let reports = batchReports(s),
    finance = !s.access || s.access.finance,
    page = 0,
    openDialog = null,
    openId = "",
    detailMarkup = "";
  const host = document.querySelector("#batch-results");
  const periodControl = host.closest(".flat-batch").querySelector("[data-range-preset]");
  bindProductFilter(document.querySelector("#batch-search"), () => {
    const ids = new Set(reports.map((r) => r.root.productId));
    return s.products.filter((p) => ids.has(p.id));
  });
  let syncText = ctx.demo
    ? "Mode demo · data simulasi"
    : "Menunggu sinkronisasi · otomatis setiap 5 detik";
  const syncLabels = () =>
    document
      .querySelectorAll("[data-batch-sync]")
      .forEach((el) => (el.textContent = syncText));
  const render = () => {
    const outlet = document.querySelector("#batch-outlet").value,
      supplier = document.querySelector("#batch-supplier").value,
      status = document.querySelector("#batch-status").value,
      from = document.querySelector("#batch-from").value,
      to = document.querySelector("#batch-to").value,
      q = document.querySelector("#batch-search").value.trim().toLowerCase();
    const selected = { store: outlet, supplier, status, from, to, query: q };
    const rows = filteredBatches(reports, s, selected);
    onFilters?.({ ...selected, period: periodControl.value });
    page = Math.min(page, Math.max(0, Math.ceil(rows.length / 25) - 1));
    document.querySelector("#batch-results").innerHTML = table(
      [
        "Batch / buah",
        "Supplier / nota",
        "Buah siap / reject",
        ...(finance ? ["Laba / rugi berjalan"] : []),
        "Status",
        "Detail",
      ],
      rows
        .slice(page * 25, page * 25 + 25)
        .map(
          (r) =>
            `<tr><td><b>${e(name(s, "products", r.root.productId))}</b><small>${e(r.root.date)} · ${e(r.root.id.slice(0, 8))}</small></td><td>${e(sourceName(s, r.root))}<small>${e(r.root.note || "—")}</small></td><td>${num(r.readyKg)} kg siap<small>${num(r.transitKg || 0)} kg dalam perjalanan · ${num(r.rejectKg)} kg reject menunggu · ${num(r.processedKg)} kg diolah · ${r.stock.filter((x) => x.lot.qty !== undefined).length} lot olahan tersisa</small></td>${finance ? `<td>${resultValue(batchProfit(s, r).realized)}</td>` : ""}<td><span class="batch-state">${stateLabel(r)}</span></td><td><button type="button" data-batch-detail="${e(r.root.id)}">Telusuri</button></td></tr>`,
        ),
    );
    // Label each existing cell for the responsive record layout, preserving action handlers.
    const batchTable = host.querySelector("table");
    if (batchTable) {
      batchTable.classList.add("record-table");
      const labels = [...batchTable.querySelectorAll("thead th")].map(
        (th) => th.textContent,
      );
      for (const tr of batchTable.querySelectorAll("tbody tr")) {
        [...tr.cells].forEach((td, index) => {
          if (td.colSpan > 1) return;
          const label = document.createElement("span");
          label.className = "record-label";
          label.setAttribute("aria-hidden", "true");
          label.textContent = labels[index] || "";
          td.prepend(label);
        });
      }
    }
    const total = finance ? batchProfitTotals(s, rows) : null;
    document.querySelector("#batch-profit-summary").innerHTML = finance
      ? `<section class="batch-profit" aria-label="Ringkasan laba rugi"><h3>Hasil ${rows.length} batch sesuai filter</h3><div class="batch-profit-grid summary">${profitCard("total-realized", "Laba / rugi berjalan", total.realized, "Akumulasi batch yang ditampilkan.", true)}${profitCard("total-loss", "Kerugian waste", total.loss, "Waste yang sudah tercatat.")}${total.adjustment !== 0 ? profitCard("total-adjustment", "Penyesuaian stock opname", total.adjustment, "Selisih modal stok; negatif berarti pemulihan.") : ""}${profitCard("total-capital", "Modal stok tersisa", total.capital, "Buah dan produk turunannya.")}${profitCard("total-projected", "Estimasi hasil akhir", total.projected, "Jika seluruh stok terjual pada harga master.", true)}</div><p class="muted">Tanggal menyaring penerimaan; nilai mengikuti seluruh umur batch dan outlet terkait yang dapat diakses. Belum termasuk operasional.${total.incomplete ? " " + total.incomplete + " batch belum lengkap." : ""}${total.projectionIncomplete ? " Estimasi " + total.projectionIncomplete + " batch belum lengkap." : ""}</p></section>`
      : "";
    syncLabels();
    document.querySelector("#batch-count").textContent =
      `${rows.length} batch · halaman ${page + 1}`;
    document.querySelector("#batch-prev").disabled = page === 0;
    document.querySelector("#batch-next").disabled = (page + 1) * 25 >= rows.length;
    document
      .querySelectorAll("[data-batch-detail]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            detail(reports.find((r) => r.root.id === b.dataset.batchDetail))),
      );
  };
  function detailBody(r) {
    const l = r.root;
    const openingNotice = r.openingVoided
      ? '<p class="muted">Stok awal dibatalkan. Jumlah input dan barcode tetap tersimpan pada riwayat; stok dan modal aktif dari input ini sudah nol.</p>'
      : '<p class="muted">Stok awal tercatat sebagai modal barang. Dokumen ini tidak menambah pembelian atau utang supplier.</p>';
    const received = `${num(l.receivedKg)} kg / ${l.receivedPieces} butir`,
      recordRows = r.records
        .slice()
        .sort((a, b) => (b.createdAt || b.date).localeCompare(a.createdAt || a.date))
        .map(
          (x) =>
            `<tr><td>${e(x.date)}<small>${e(x.processedBy || "Belum tercatat")}</small></td><td>${e(rejectKinds[x.kind] || "Olahan lama")}${x.voided ? "<small>Dibatalkan</small>" : ""}</td><td>${num(x.kg ?? x.qty)} ${e(x.unit || "kg")}${x.pieces ? `<small>${num(x.pieces)} butir</small>` : ""}</td><td>${x.outputKg != null ? num(x.outputKg) + " kg" : "—"}<small>${e(batchOutputSummary(x))}</small></td><td>${x.lossKg != null ? num(x.lossKg) + " kg" : "—"}</td><td>${e(x.reason)}</td></tr>`,
        );
    return `<div class="batch-detail"><section class="record-section"><div class="record-section-title"><h3>${e(name(s, "products", l.productId))}</h3><span class="batch-state">${stateLabel(r)}</span></div>
      ${recordFacts([
        ["Asal", sourceName(s, l)],
        ["Lokasi", name(s, "stores", l.storeId)],
        ["Tanggal masuk", l.date],
        ["Nota / catatan", l.note],
      ])}
      ${finance ? profitHTML(s, r) : ""}</section>
      <section class="record-section"><h3>Pergerakan buah</h3>${recordFacts(
        [
          [l.kind === "opening" ? "Input stok awal" : "Aktual penerimaan", received],
          ["Buah terjual", `${num(r.soldKg)} kg / ${num(r.soldPieces)} butir`],
          ["Reject dicatat", `${num(r.markedKg)} kg / ${num(r.markedPieces)} butir`],
        ],
        { metrics: true },
      )}
      ${recordFacts([
        [
          "Buah diolah",
          `${num(r.processedKg)} kg · kulit dan sisa proses ${num(r.firstLossKg)} kg`,
        ],
        [
          "Coral diolah",
          `${num(r.coralKg)} kg → daging ${num(r.fleshKg)} kg · biji dan sisa ${num(r.secondLossKg)} kg`,
        ],
        ["Pesanan belum diserahkan", r.pendingOrders.size],
      ])}</section>${locationTable(s, l)}${fruitTable(s, l)}${batchRatioHTML(r)}${l.kind === "opening" ? openingNotice : l.expectedKg != null || l.expectedPieces != null ? `<p>Nota: ${l.expectedKg != null ? num(l.expectedKg) + " kg" : "—"} / ${l.expectedPieces ?? "—"} butir<br>Selisih nota − aktual: ${l.expectedKg != null ? num(l.expectedKg - l.receivedKg) + " kg" : "—"} / ${l.expectedPieces != null ? l.expectedPieces - l.receivedPieces : "—"} butir</p>` : '<p class="muted">Jumlah kg / butir menurut nota belum tersedia pada penerimaan ini. Selisih nota tidak diasumsikan nol.</p>'}${r.status === "scope" ? '<p class="notice" data-feedback="error">Ada asal atau tujuan batch di luar akses akun. Status selesai perlu diperiksa oleh owner.</p>' : ""}${Math.abs(r.untraced) > 1e-5 ? '<p class="notice" data-feedback="error">Ada pergerakan yang belum dapat direkonsiliasi dari riwayat yang tersedia. Batch belum dinyatakan selesai.</p>' : ""}<h3>Stok fisik yang masih terhubung</h3><p class="muted">Jumlah mengikuti satuan barang. Produk campuran ditampilkan sebagai stok yang mengandung bahan batch ini; jumlahnya tidak boleh dijumlahkan antar laporan batch.</p>${finance ? '<p class="muted">Modal satuan adalah biaya seluruh produk per kg/pcs sesuai satuannya. Untuk produk campuran, biaya ini mencakup semua bahan; modal bagian batch hanya kontribusi batch asal. Modal olahan sudah menyerap kulit/susut proses, belum termasuk biaya operasional.</p>' : ""}${batchStockTable(s, r, finance)}${
        finance
          ? `<h3>Modal dan penjualan</h3>${table(
              ["Keterangan", "Nilai"],
              [
                [
                  l.kind === "opening"
                    ? "Modal saat input stok awal"
                    : "Harga barang masuk",
                  l.purchaseCost,
                ],
                ["Ongkir", l.shippingCost],
                ["Total modal batch", r.totalCost],
                ["Penjualan buah langsung", r.fruitRevenue],
                ["Alokasi omzet olahan", r.revenueIncomplete ? null : r.allocatedRevenue],
                ["Modal batch yang terjual", r.cogs],
                ["Kerugian barang dibuang", r.lossCost],
                ["Penyesuaian stock opname", r.adjustmentCost],
                ["Modal batch yang masih tersimpan", r.remainingCost],
                [
                  "Laba / rugi berjalan (setelah waste dan opname)",
                  batchProfit(s, r).realized,
                ],
              ].map(([k, v]) => `<tr><td>${k}</td><td>${cost(v)}</td></tr>`),
            )}<p class="muted">Omzet olahan dialokasikan menurut bagian modal batch terhadap seluruh modal bahan item. Transaksi tanpa biaya lengkap / biaya nol belum dialokasikan. Belum termasuk biaya operasional.</p>${projectionHTML(s, r)}`
          : ""
      }<h3>Riwayat reject dan pengolahan</h3>${table(["Tanggal / pengolah", "Proses", "Bahan", "Hasil olahan", "Sisa", "Alasan"], recordRows)}<h3>Pergerakan stok</h3>${table(
        ["Tanggal", "Kegiatan", "Produk / lot", "Perubahan"],
        r.journal.map((j) => {
          const event = s.events?.find((v) => v.id === j.event_id);
          return `<tr><td>${e(event?.business_date || "—")}</td><td>${e({ reject_mark: "Catat reject", reject_process: "Olah reject", reject_coral: "Olah Coral", reject_loss: "Waste", reject_void: "Pembatalan", receipt: "Penerimaan", opening_stock_create: "Stok awal", opening_stock_void: "Pembatalan stok awal", produce: "Produksi", stock_opname_approve: "Stock opname", order_create: "Penjualan", order_start: "Pemakaian kitchen", order_void: "Void", movement: "Transfer / pemakaian" }[event?.action] || event?.action || "—")}</td><td>${e(name(s, "products", j.product_id))}<small>${e(j.lot_id.slice(0, 8))}</small></td><td>${j.qty > 0 ? "+" : ""}${num(j.qty)} ${e(j.unit)}${j.pieces ? " / " + j.pieces + " butir" : ""}</td></tr>`;
        }),
      )}</div>`;
  }
  function detail(r) {
    detailMarkup = detailBody(r);
    const d = ctx.modal("Jejak batch " + r.root.id.slice(0, 8), detailMarkup, "Tutup");
    openDialog = d;
    openId = r.root.id;
    d.addEventListener("click", async (ev) => {
      const b = ev.target.closest("[data-fruit-history]");
      if (!b) return;
      b.disabled = true;
      try {
        await openFruitHistory(s, b.dataset.fruitHistory, ctx);
      } catch (err) {
        ctx.toast(err.message, "error");
      } finally {
        b.disabled = false;
      }
    });
    d.classList.add("reject-modal");
    d.querySelector("form").onsubmit = (ev) => {
      ev.preventDefault();
      d.close();
    };
    d.addEventListener("close", () => {
      if (openDialog === d) {
        openDialog = null;
        openId = "";
      }
    });
    syncLabels();
  }
  host.addEventListener("batch-state", (event) => {
    const update = event.detail;
    if (update.error) {
      syncText =
        "Koneksi terputus · menampilkan data terakhir. Mencoba lagi setiap 5 detik.";
      syncLabels();
      return;
    }
    s = update.state;
    reports = batchReports(s);
    finance = !s.access || s.access.finance;
    syncText = ctx.demo
      ? "Mode demo · data simulasi"
      : "Diperbarui " +
        new Date().toLocaleTimeString("id-ID") +
        " · otomatis setiap 5 detik";
    render();
    if (openDialog?.open) {
      const r = reports.find((r) => r.root.id === openId);
      if (!r) {
        openDialog.close();
        return;
      }
      const scroll = openDialog.scrollTop,
        body = openDialog.querySelector(".batch-detail"),
        html = detailBody(r);
      if (detailMarkup !== html) {
        body.outerHTML = html;
        detailMarkup = html;
      }
      openDialog.scrollTop = scroll;
      syncLabels();
    }
  });
  const dates = host.closest(".flat-batch");
  bindDateRange(
    dates.querySelector("[data-range-preset]"),
    dates.querySelector("#batch-from"),
    dates.querySelector("#batch-to"),
    () =>
      dates
        .querySelector("#batch-to")
        .dispatchEvent(new Event("change", { bubbles: true })),
  );
  for (const k of ["outlet", "supplier", "status", "from", "to", "search"])
    document
      .querySelector("#batch-" + k)
      .addEventListener(k === "search" ? "input" : "change", () => {
        page = 0;
        render();
      });
  document.querySelector("#batch-prev").onclick = () => {
    page--;
    render();
  };
  document.querySelector("#batch-next").onclick = () => {
    page++;
    render();
  };
  render();
}
