export const titles = {
  scale: "Timbangan",
  invoice: "Invoice",
  delivery: "Surat jalan",
  expense: "Pengeluaran",
};
export const methods = ["Tunai", "Transfer", "QRIS", "Debit", "Lainnya"];
export const units = [
  "kg",
  "butir",
  "pcs",
  "pack",
  "dus",
  "porsi",
  "g",
  "liter",
  "ml",
  "unit",
];
const prefix = { scale: "TB", invoice: "INV", delivery: "SJ", expense: "PG" };
const dateFormat = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Jakarta",
});
export const dateLabel = (date) => dateFormat.format(new Date(date));
export const day = (time = Date.now()) =>
  new Date(time + 7 * 3600000).toISOString().slice(0, 10);
export const rupiah = (n) => "Rp. " + n.toLocaleString("id-ID") + ",00";
export const kg = (grams) =>
  (grams / 1000).toLocaleString("id-ID", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
export const quantity = (item) =>
  (item.unit === "kg" ? kg(item.qty) : (item.qty / 1000).toLocaleString("id-ID")) +
  " " +
  item.unit;

function check(
  ok,
  message = "Data tidak valid. Periksa kembali isian atau file cadangan.",
) {
  if (!ok) throw Error(message);
}
function integer(n, min = 1) {
  check(
    Number.isSafeInteger(n) && n >= min,
    "Periksa jumlah dan nominal. Gunakan angka yang valid.",
  );
  return n;
}
function string(s, limit, required = false) {
  check(
    typeof s === "string" && s.length <= limit && (!required || s.trim()),
    "Lengkapi data dan periksa panjang teks.",
  );
  return s.trim();
}
function validDay(s) {
  check(
    typeof s === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    "Tanggal tidak valid.",
  );
}
export function moneyInput(raw) {
  const value = String(raw).trim();
  check(
    /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,00)?$/.test(value),
    "Masukkan rupiah bulat, misalnya 75.000.",
  );
  return integer(Number(value.replace(/,00$/, "").replaceAll(".", "")));
}
// Quantities are stored as thousandths. A scale reading is the combined weight.
export function thousandths(raw) {
  const value = String(raw).trim().replace(",", ".");
  check(
    /^\d*(?:\.\d{1,3})?$/.test(value) && Number(value) > 0,
    "Isi kuantitas positif dengan maksimal 3 desimal, misalnya 2,350.",
  );
  const [whole, decimals = ""] = value.split(".");
  return integer(Number(whole + decimals.padEnd(3, "0")));
}
export const isWeight = (unit) => unit === "kg" || unit === "g";
export function pieceCount(count) {
  check(
    /^\d{1,9}$/.test(String(count).trim()) && Number(count) > 0,
    "Jumlah butir harus berupa bilangan bulat positif.",
  );
  return Number(count);
}
export function manualEntry(weight, count, name = "", timestamp = Date.now()) {
  return {
    grams: thousandths(weight),
    pieces: pieceCount(count),
    name: string(name, 80),
    timestamp,
  };
}
export function totals(rows) {
  let grams = 0,
    pieces = 0;
  for (const entry of rows) {
    grams += integer(entry.grams);
    pieces += integer(entry.pieces);
  }
  return { grams: integer(grams, 0), pieces: integer(pieces, 0) };
}
// Round once per line to a whole rupiah, including exact half-rupiah cases.
export function subtotal(item) {
  return integer(
    Number((BigInt(integer(item.qty)) * BigInt(integer(item.price)) + 500n) / 1000n),
    0,
  );
}
export function balance(doc) {
  const total = integer(doc.items.reduce((sum, item) => sum + subtotal(item), 0));
  const paid = integer(
    doc.payments.reduce((sum, row) => sum + integer(row.amount), 0),
    0,
  );
  const due = total - paid;
  check(due >= 0, "Pembayaran melebihi total invoice. Periksa sisa tagihan.");
  return { total, paid, due, status: !due ? "Lunas" : paid ? "Sebagian" : "Belum bayar" };
}
export function addPayment(doc, payment) {
  const { due } = balance(doc);
  check(due > 0, "Invoice sudah lunas.");
  check(
    integer(payment.amount) <= due,
    "Pembayaran melebihi sisa tagihan " + rupiah(due) + ".",
  );
  const updated = { ...doc, payments: [...doc.payments, payment] };
  validateRecord(updated);
  return updated;
}
export function newRecord(kind, records, date = day()) {
  const stem = prefix[kind] + "-" + date.replaceAll("-", "") + "-";
  const used = new Set(records.map((r) => r.number.toUpperCase()));
  let index = 1;
  while (used.has(stem + String(index).padStart(3, "0"))) index++;
  return {
    id: crypto.randomUUID(),
    number: stem + String(index).padStart(3, "0"),
    date,
    kind,
  };
}
function validatePayment(row) {
  validDay(row.date);
  integer(row.amount);
  check(methods.includes(row.method));
  string(row.note, 300);
}
export function validateRecord(r) {
  check(r && Object.hasOwn(titles, r.kind) && typeof r.kind === "string");
  check(typeof r.id === "string" && /^[a-f0-9-]{36}$/.test(r.id));
  check(string(r.number, 40, true) === r.number);
  validDay(r.date);
  if (r.kind === "scale") {
    check(Array.isArray(r.rows) && r.rows.length && typeof r.closed === "boolean");
    for (const row of r.rows) {
      check(Number.isFinite(new Date(integer(row.timestamp)).getTime()));
      check(row.grams <= 999999999999 && row.pieces <= 999999999);
      string(row.name, 80);
    }
    totals(r.rows);
    return;
  }
  string(r.note, 300, r.kind === "expense");
  if (r.kind === "expense") {
    check(
      !Object.hasOwn(r, "items") &&
        !Object.hasOwn(r, "customer") &&
        !Object.hasOwn(r, "address"),
    );
    string(r.category, 60, true);
    validatePayment(r);
    return;
  }
  string(r.customer, 100, true);
  string(r.address, 240);
  check(Array.isArray(r.items) && r.items.length, "Tambah setidaknya satu barang.");
  for (const item of r.items) {
    string(item.name, 80, true);
    check(integer(item.qty) <= 999999999999, "Kuantitas terlalu besar.");
    check(units.includes(item.unit));
    if (["butir", "pcs", "pack", "dus", "porsi", "unit"].includes(item.unit))
      check(
        item.qty % 1000 === 0,
        "Jumlah " + item.unit + " harus berupa bilangan bulat.",
      );
    if (r.kind === "invoice") {
      integer(item.price);
      if (Object.hasOwn(item, "pieces")) {
        check(isWeight(item.unit) && typeof item.pieces === "number");
        pieceCount(item.pieces);
      }
    }
  }
  if (r.kind === "delivery") {
    string(r.address, 240, true);
    string(r.driver, 80);
    string(r.vehicle, 40);
    string(r.reference, 40);
  } else {
    check(Array.isArray(r.payments));
    r.payments.forEach(validatePayment);
    balance(r);
  }
}
export function validateRecords(records) {
  check(Array.isArray(records));
  const ids = new Set(),
    numbers = new Set();
  let active = 0;
  for (const r of records) {
    validateRecord(r);
    check(!ids.has(r.id));
    check(
      !numbers.has(r.number.toUpperCase()),
      "Nomor dokumen sudah digunakan. Pilih nomor lain.",
    );
    ids.add(r.id);
    numbers.add(r.number.toUpperCase());
    if (r.kind === "scale" && !r.closed) active++;
  }
  check(active <= 1);
  return records;
}
export function backupFile(records) {
  return JSON.stringify({
    format: "md-manualbackup",
    version: 1,
    createdAt: new Date().toISOString(),
    records: validateRecords(records),
  });
}
export function restoreFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("File JSON tidak terbaca.");
  }
  check(
    data?.format === "md-manualbackup" && data.version === 1,
    "Gunakan file cadangan Manual Backup versi 1.",
  );
  return validateRecords(data.records);
}
