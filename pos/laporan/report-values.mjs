// Only monetary columns get a currency format. Other numeric columns include
// stock quantities, transaction counts and ratios, sometimes on the same sheet.
const currencyHeaders = new Set([
  "Jumlah (Rp.)",
  "Nilai (Rp.)",
  "Penjualan bersih",
  "Penjualan",
  "Bruto tercatat",
  "Harga satuan",
  "Diskon tercatat",
  "Pembulatan",
  "Sebelum pembulatan",
  "Alokasi penjualan",
  "Nilai dibatalkan",
  "HPP tercatat",
  "Waste tercatat",
  "Stock opname (+kurang / −lebih)",
  "Operasional",
  "Hasil setelah biaya",
  "HPP",
  "Laba kotor",
  "Biaya satuan",
  "Nilai biaya",
  "Nominal",
  "Nilai invoice",
  "Jumlah dibayar",
  "Piutang",
  "Penjualan langsung",
  "Alokasi penjualan olahan",
  "Modal awal",
  "Modal per satuan produk",
  "Modal bagian batch",
  "Penjualan bersih bagian batch",
  "Modal terjual",
  "Laba rugi berjalan",
  "Modal stok tersisa",
  "Modal reject menunggu",
  "Estimasi omzet stok",
  "Estimasi laba rugi stok",
  "Estimasi hasil akhir batch",
  "Harga jual master per satuan",
  "Estimasi omzet bagian batch",
  "Estimasi laba rugi bagian batch",
]);

export function isReportMoney(sheet, row, column) {
  const header = sheet.headers[column];
  if (header === "Nilai") {
    return (
      sheet.name === "Perhitungan penjualan" ||
      (sheet.name === "Perlu diperiksa" && row[0].endsWith("(Rp.)"))
    );
  }
  return currencyHeaders.has(header);
}

export function reportCurrencyValue(sheet, row, column) {
  if (!isReportMoney(sheet, row, column)) return null;
  const raw = row[column];
  if (
    typeof raw !== "number" &&
    !(typeof raw === "string" && /^-?\d+(?:\.\d+)?$/.test(raw.trim()))
  )
    return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
