import { escape as e, money, num } from "../sistem/core.mjs";
import { dailySettlement } from "./settlement.mjs";
import { readDeviceSettings } from "../perangkat/device-settings.mjs";
import { printReceipt } from "../perangkat/receipt-printer.mjs";
import { receiptHeader, cachedStoreLogo } from "../pengaturan/store-profile.mjs";

const stamp = (value) =>
  new Date(value).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " WIB";
const pair = (label, value, strong = false) =>
  `<tr${strong ? ' class="receipt-grand-total"' : ""}><th scope="row">${e(label)}</th><td>${e(value)}</td></tr>`;

export function settlementReceiptHTML(report) {
  const profile = { ...report.store, logo: cachedStoreLogo(report.store) };
  return `<div class="receipt-print">${receiptHeader(profile)}
    <h3>REKAP PENJUALAN KASIR${report.provisional ? " · SEMENTARA" : ""}</h3>
    ${report.demo ? "<p>DEMO · BUKAN LAPORAN NYATA</p>" : ""}
    <p class="receipt-meta">${e(report.date)} · ${e(report.cashier)}<br>Rekap sampai ${e(stamp(report.asOf))}</p>
    <p>${e(report.sourceLabel)}. Penjualan grosir tidak termasuk.</p>
    ${!report.refreshed ? "<p>Data terakhir di perangkat. Belum diperbarui dari pusat.</p>" : ""}
    ${report.pendingCount ? `<p>${report.pendingCount} transaksi (${money(report.pendingTotal)}) masih menunggu sinkronisasi dan sudah termasuk rekap ini.</p>` : ""}
    <table class="receipt-bill"><thead><tr><th>Produk / jumlah</th><th>Penjualan</th></tr></thead><tbody>${report.products.map((row) => `<tr><td><strong>${e(row.name)}</strong><span class="receipt-item-detail">${num(row.qty)} ${e(row.unit)}${row.pieces ? ` · ${num(row.pieces)} butir` : ""}${row.kg && row.unit !== "kg" ? ` · ${num(row.kg)} kg` : ""}</span></td><td>${money(row.revenue)}</td></tr>`).join("") || '<tr><td colspan="2">Belum ada produk terjual.</td></tr>'}</tbody>
    <tbody class="receipt-totals">${pair("Transaksi lunas", String(report.count))}${pair("Jenis produk terjual", String(report.productCount))}${report.units.map((row) => pair(`Total ${row.unit}`, num(row.qty))).join("")}${report.fruitPieces ? pair("Total buah", `${num(report.fruitPieces)} butir · ${num(report.fruitKg)} kg`) : ""}${pair("Penjualan sebelum diskon", money(report.gross))}${report.discounts ? pair("Diskon", "−" + money(report.discounts)) : ""}${report.rounding ? pair("Pembulatan", money(report.rounding)) : ""}${pair("Penjualan bersih", money(report.total), true)}</tbody></table>
    <p><strong>Metode pembayaran</strong></p><table class="receipt-bill"><tbody>${report.payments.map((row) => pair(`${row.name} (${row.count})`, money(row.total))).join("") || pair("Total", money(0))}</tbody></table>
    ${report.voidCount ? `<p>Void dari transaksi tanggal ini: ${report.voidCount} transaksi · ${money(report.voidTotal)}. Tidak termasuk penjualan bersih.</p>` : ""}
    <p>Rekap penjualan berdasarkan tanggal transaksi. Kas aktual dan selisih kas dicatat saat tutup kasir.</p>
  </div>`;
}

export function showDailySettlement(ctx, storeId) {
  const original = ctx.getState(),
    identity = [
      original.me?.id,
      original.me?.userId,
      original.dataEpoch,
      original.stockDemo?.sessionId,
    ];
  const current = () => {
    const state = ctx.getState();
    return [
      state.me?.id,
      state.me?.userId,
      state.dataEpoch,
      state.stockDemo?.sessionId,
    ].every((value, index) => value === identity[index]);
  };
  let report;
  try {
    report = dailySettlement(original, storeId);
  } catch (error) {
    ctx.toast(error.message);
    return;
  }
  const d = ctx.modal(
    "Rekap penjualan kasir hari ini",
    `<p class="muted">Cetak rekap produk dan pembayaran kasir untuk ${e(report.store.name)}. Shift tetap terbuka.</p><p data-settlement-status role="status"></p><div data-settlement-preview>${settlementReceiptHTML(report)}</div><div class="toolbar"><button type="button" data-settlement-refresh>Perbarui rekap</button><button type="button" data-settlement-print>Cetak settlement</button></div>`,
    "Tutup",
  );
  d.classList.add("receipt-dialog", "cashier-receipt-dialog", "settlement-dialog");
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    d.close();
  };
  const refreshButton = d.querySelector("[data-settlement-refresh]"),
    printButton = d.querySelector("[data-settlement-print]"),
    status = d.querySelector("[data-settlement-status]");
  let loading = false,
    printing = false;
  const update = async () => {
    if (loading || printing || !d.open || !current()) return;
    loading = true;
    refreshButton.disabled = printButton.disabled = true;
    status.textContent = "Memuat rekap terbaru…";
    let refreshed = !!original.stockDemo,
      warning = "";
    try {
      if (ctx.refresh) {
        let latest = await ctx.refresh();
        // A checkout confirmation can supersede a read that was already in flight.
        if (latest === false && d.open && current() && !original.stockDemo)
          latest = await ctx.refresh();
        refreshed = latest === true || !!original.stockDemo;
      }
      if (!d.open || !current()) return;
      if (!refreshed)
        warning = "Data belum terkonfirmasi terbaru. Rekap ditandai sementara.";
    } catch (error) {
      warning = error.message;
    }
    try {
      if (!d.open || !current()) return;
      report = dailySettlement(ctx.getState(), storeId, { refreshed });
      d.querySelector("[data-settlement-preview]").innerHTML =
        settlementReceiptHTML(report);
      status.textContent = warning || `Rekap sampai ${stamp(report.asOf)}.`;
    } catch (error) {
      report = null;
      status.textContent = error.message;
      printButton.disabled = true;
      return;
    } finally {
      loading = false;
      if (d.open && current()) {
        refreshButton.disabled = false;
        printButton.disabled = !report;
      }
    }
  };
  refreshButton.onclick = update;
  printButton.onclick = async () => {
    if (loading || printing || !report || !d.open || !current()) return;
    printing = true;
    refreshButton.disabled = printButton.disabled = true;
    try {
      const settings = readDeviceSettings();
      await printReceipt(d.querySelector(".receipt-print"), {
        ...settings,
        printer: { ...settings.printer, copies: 1, footer: "" },
      });
      if (d.open && current()) status.textContent = "Settlement dikirim ke proses cetak.";
    } catch (error) {
      if (d.open && current()) status.textContent = error.message;
    } finally {
      printing = false;
      if (d.open && current()) refreshButton.disabled = printButton.disabled = false;
    }
  };
  void update();
  return d;
}
