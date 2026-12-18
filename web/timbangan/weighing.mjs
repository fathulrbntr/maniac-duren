import { parseScaleBarcode } from "../../pos/perangkat/barcode-scanner.mjs";

const kgFormat = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
export const kg = (grams) => kgFormat.format(grams / 1000);

export function labelEntry(value, timestamp = Date.now()) {
  const barcode = String(value).trim();
  const label = parseScaleBarcode(barcode);
  if (!label)
    throw Error("Gunakan label 92 (26 digit) atau 21 (13 digit) yang memuat berat.");
  return {
    barcode,
    identity: label.identity,
    itemCode: label.itemCode,
    grams: label.grams,
    pieces: 1,
    timestamp,
  };
}

export function manualEntry(weight, count, timestamp = Date.now()) {
  const value = String(weight).trim().replace(",", ".");
  const pieces = Number(count);
  if ([value, String(count).trim()].some((s) => /^(?:21\d{11}|92\d{24})$/.test(s)))
    throw Error("Gunakan Scan barcode untuk membaca label timbangan.");
  if (!/^(?:\d+)?(?:\.\d{1,3})?$/.test(value) || !(Number(value) > 0))
    throw Error("Isi berat dalam kg, maksimal 3 angka desimal. Contoh 2,350.");
  const grams = Math.round(Number(value) * 1000);
  if (!Number.isSafeInteger(grams)) throw Error("Berat terlalu besar.");
  if (!/^\d+$/.test(String(count).trim()) || !Number.isSafeInteger(pieces) || pieces < 1)
    throw Error("Jumlah butir harus berupa bilangan bulat positif.");
  return { grams, pieces, timestamp };
}

// The first 16 digits identify a CAS tracking label, even if the weight changes.
// Legacy EAN-13 labels only describe the product and weight, so repeats can be real.
export function duplicateLabel(rows, entry) {
  if (entry.identity && rows.some((row) => row.identity === entry.identity))
    throw Error("Label ini sudah ditimbang. Total tidak berubah.");
  return (
    !!entry.barcode && !entry.identity && rows.some((r) => r.barcode === entry.barcode)
  );
}

export function totals(rows) {
  let grams = 0;
  let pieces = 0;
  for (const entry of rows) {
    grams += entry.grams;
    pieces += entry.pieces;
  }
  if (!Number.isSafeInteger(grams) || !Number.isSafeInteger(pieces))
    throw Error("Total terlalu besar. Periksa angka yang dimasukkan.");
  return { grams, pieces };
}
