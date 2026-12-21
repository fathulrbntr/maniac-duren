import { parseScaleBarcode } from "../../pos/perangkat/barcode-scanner.mjs";
import { today } from "../../pos/sistem/core.mjs";
import { wasteOutputs } from "../../pos/reject/waste-products.mjs";
import { photoValue } from "../../pos/produk/product-details.mjs";

export const branches = ["Harapan Indah", "Jababeka"];
// Local suggestions only. Unlisted item codes do not require a stock record.
export const fruitNames = {
  "0001": "Durian Monthong",
  "0002": "Durian Bawor",
  "0003": "Durian Musang King Fresh",
  "0004": "Durian Petruk",
  "0006": "Durian Matahari",
  "0007": "Durian Musang King Nitrogen",
  "0010": "Durian Cumasi",
  "0012": "Durian Lokal Super",
  "0013": "Durian Lokal Mentega",
  "0014": "Durian Mimang",
  "0015": "Durian Super Tembaga",
  "0028": "Durian Black Thorn Fresh",
  "0029": "Durian Black Thorn Nitrogen",
  "0031": "Durian Lokal Premium",
  "0033": "Durian Masmuar",
};
export const proofNames = Object.fromEntries([
  ["reject", "buah reject"],
  ...wasteOutputs.map(({ key, label }) => [key, label]),
]);
export const kg = (grams) =>
  (grams / 1000).toLocaleString("id-ID", {
    maximumFractionDigits: 3,
  }) + " kg";

function check(ok, msg = "Data rekap tidak valid.") {
  if (!ok) throw Error(msg);
}
function field(value, name, min = 0, max = 100) {
  check(
    typeof value === "string" && value.trim().length >= min && value.length <= max,
    "Periksa isian " + name + ".",
  );
  return value.trim();
}
export function weight(value) {
  const input = String(value ?? "")
    .trim()
    .replace(",", ".");
  check(
    /^(?:\d{1,6}(?:\.\d{1,3})?|\.\d{1,3})$/.test(input),
    "Isi berat kg dengan maksimal 3 desimal.",
  );
  return Math.round(Number(input) * 1000);
}
export function readLabel(raw, manualGrams) {
  const barcode = field(raw, "barcode", 1, 80);
  check(!/[\x00-\x1f\x7f]/.test(barcode), "Barcode tidak valid.");
  const scale = parseScaleBarcode(barcode);
  if (scale) {
    check(
      manualGrams === undefined || scale.grams === manualGrams,
      "Berat berbeda dari label.",
    );
    const { itemCode, packedDate = "", identity, grams } = scale;
    // Weight-only EAN labels lack a per-fruit serial number.
    return {
      barcode,
      itemCode,
      packedDate,
      identity: identity ? "cas:" + identity : null,
      grams,
    };
  }
  if (manualGrams !== undefined)
    check(
      Number.isSafeInteger(manualGrams) && manualGrams > 0 && manualGrams <= 30000,
      "Isi berat buah di atas 0 sampai 30 kg.",
    );
  return {
    barcode,
    itemCode: "",
    packedDate: "",
    identity: "manual:" + barcode,
    grams: manualGrams,
  };
}
export function checkScan(label, fruit, used) {
  check(!used.has(label.identity), "Barcode sudah tersimpan di riwayat reject.");
  check(
    !label.identity || !fruit.some((item) => item.identity === label.identity),
    "Barcode sudah dipindai di proses ini.",
  );
  const first = fruit.find((item) => item.itemCode);
  check(
    !first || !label.itemCode || first.itemCode === label.itemCode,
    "Kode produk berbeda. Simpan proses ini dahulu.",
  );
}
export function outputValues(input) {
  const values = {};
  for (const { key, label, unit } of wasteOutputs) {
    const raw = String(input[key] ?? "").trim() || "0";
    if (unit === "kg") values[key] = weight(raw);
    else {
      check(/^\d{1,6}$/.test(raw), label + " harus dalam pcs utuh.");
      values[key] = Number(raw);
    }
  }
  return values;
}
// All weights, including Coral, are stored as whole grams.
export function calculation(fruit, outputs) {
  const grams = fruit.reduce((n, x) => n + x.grams, 0);
  const result = wasteOutputs.reduce(
    (n, { key, unit, weight }) => n + outputs[key] * (unit === "kg" ? 1 : weight * 1000),
    0,
  );
  return { pieces: fruit.length, grams, result, loss: grams - result };
}

function validDate(value) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function validateRecord(doc) {
  check(typeof doc?.id === "string" && /^[a-f0-9-]{36}$/i.test(doc.id));
  check(Number.isSafeInteger(doc.created) && doc.created > 0);
  check(!doc.voided || (Number.isSafeInteger(doc.voided) && doc.voided > 0));
  check(branches.includes(doc.branch), "Pilih cabang.");
  const date = field(doc.date, "tanggal", 10, 10);
  check(
    validDate(date) && date <= today(),
    "Tanggal reject tidak valid atau melebihi hari ini.",
  );
  const receivedDate = field(doc.receivedDate ?? "", "tanggal buah masuk", 0, 10);
  check(!receivedDate || validDate(receivedDate), "Tanggal buah masuk tidak valid.");
  check(receivedDate <= date, "Tanggal buah masuk tidak boleh setelah tanggal reject.");
  const processor = field(doc.processor, "nama pengolah", 1);
  check(
    Array.isArray(doc.fruit) && doc.fruit.length,
    "Scan buah reject terlebih dahulu.",
  );
  const fruit = [],
    identities = new Set();
  let itemCode = "";
  for (const entry of doc.fruit) {
    check(Number.isSafeInteger(entry?.grams));
    const label = readLabel(entry.barcode, entry.grams);
    check(!identities.has(label.identity), "Barcode ganda.");
    check(
      !itemCode || !label.itemCode || itemCode === label.itemCode,
      "Kode produk berbeda.",
    );
    itemCode ||= label.itemCode;
    if (label.identity) identities.add(label.identity);
    fruit.push(label);
  }
  const product = field(doc.product, "nama produk", 1);
  const supplier = field(doc.supplier, "supplier");
  // Keep legacy references as text. A label's packing date is not a receipt date.
  const batch = field(doc.batch ?? "", "batch");
  const outputs = {};
  for (const { key, unit } of wasteOutputs) {
    const n = doc.outputs?.[key];
    check(
      Number.isSafeInteger(n) && n >= 0 && n <= (unit === "kg" ? 999999999 : 999999),
      "Jumlah hasil tidak valid.",
    );
    outputs[key] = n;
  }
  const totals = calculation(fruit, outputs);
  check(totals.loss >= 0, "Berat hasil olahan melebihi berat buah.");
  const reason = field(doc.reason, "keterangan buah reject (3–300 karakter)", 3, 300);
  const photos = {};
  for (const [key, name] of Object.entries(proofNames)) {
    if (key !== "reject" && !outputs[key]) continue;
    photos[key] = photoValue(doc.photos?.[key]);
    check(photos[key], "Tambahkan foto " + name + ".");
  }
  const record = {
    id: doc.id,
    created: doc.created,
    voided: doc.voided || 0,
    branch: doc.branch,
    date,
    processor,
    product,
    supplier,
    receivedDate,
    ...(batch ? { batch } : {}),
    reason,
    fruit,
    outputs,
    ...totals,
    keys: doc.voided ? [] : [...identities],
  };
  return { record, photos };
}
export function readBackup(data) {
  check(
    data?.type === "md-rejectrecord" &&
      data.version === 1 &&
      Array.isArray(data.entries) &&
      data.entries.length,
    "Pilih cadangan Reject manual yang berisi riwayat.",
  );
  const ids = new Set(),
    keys = new Set();
  return data.entries.map((entry) => {
    const result = validateRecord(entry);
    check(!ids.has(result.record.id), "Catatan ganda dalam cadangan.");
    ids.add(result.record.id);
    for (const key of result.record.keys) {
      check(!keys.has(key), "Barcode ganda dalam cadangan.");
      keys.add(key);
    }
    return result;
  });
}
const normalized = (value) => (value || "").trim().replace(/\s+/g, " ").toLowerCase();
export function filterChoices(records, key) {
  const names = new Map();
  for (const record of records) {
    const value = normalized(record[key]);
    if (value && !names.has(value)) names.set(value, record[key].trim());
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, "id", { numeric: true }));
}
function matchName(records, key, query) {
  const target = normalized(query);
  if (!target) return () => true;
  // An existing name is an exact selection, even when it prefixes another name.
  if (records.some((r) => normalized(r[key]) === target))
    return (r) => normalized(r[key]) === target;
  const words = target.split(" ");
  return (r) => {
    const name = normalized(r[key]);
    return words.every((word) => name.includes(word));
  };
}
function inPeriod(value, from, to) {
  if (!from && !to) return true;
  return !!value && (!from || value >= from) && (!to || value <= to);
}
export function filterRecords(records, filter, search = "") {
  const supplier = matchName(records, "supplier", filter.supplier);
  const product = matchName(records, "product", filter.product);
  const words = search.trim().toLowerCase().split(/\s+/);
  return records.filter((r) => {
    if (
      (filter.branch && r.branch !== filter.branch) ||
      !supplier(r) ||
      !product(r) ||
      !inPeriod(r.receivedDate, filter.receivedFrom, filter.receivedTo) ||
      !inPeriod(r.date, filter.from, filter.to)
    )
      return false;
    if (!search.trim()) return true;
    const text = [
      r.product,
      r.supplier,
      r.receivedDate,
      r.batch,
      r.processor,
      r.reason,
      r.branch,
      ...r.fruit.map((x) => x.barcode),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
export function summary(rows) {
  const totals = {
    pieces: 0,
    grams: 0,
    result: 0,
    loss: 0,
    durpas500: 0,
    durpas1000: 0,
    coral: 0,
  };
  for (const r of rows) {
    if (r.voided) continue;
    for (const key of Object.keys(totals)) totals[key] += r.outputs[key] ?? r[key];
  }
  return totals;
}
export function reportSheets(rows) {
  const active = rows.filter((r) => !r.voided),
    totals = summary(active);
  const headers = [
    "Butir",
    "Reject (kg)",
    "Durpas 500 gr (pcs)",
    "Durpas 1 kg (pcs)",
    "Coral (kg)",
    "Hasil (kg)",
    "Kulit dan sisa (kg)",
    "Hasil (%)",
  ];
  const values = (r) => [
    r.pieces,
    r.grams / 1000,
    r.durpas500,
    r.durpas1000,
    r.coral / 1000,
    r.result / 1000,
    r.loss / 1000,
    r.grams ? Math.round((10000 * r.result) / r.grams) / 100 : 0,
  ];
  const common = [
    "Tanggal reject",
    "Cabang",
    "Produk",
    "Supplier",
    "Tanggal buah masuk",
    "Pengolah",
  ];
  const fields = (r) => [
    r.date,
    r.branch,
    r.product,
    r.supplier,
    r.receivedDate || "",
    r.processor,
  ];
  const hasLegacy = active.some((r) => r.batch);
  const legacyHeader = hasLegacy ? ["Batch lama"] : [];
  const legacyValue = (r) => (hasLegacy ? [r.batch || ""] : []);
  return [
    {
      name: "Ringkasan",
      headers: ["Proses", ...headers],
      rows: [[active.length, ...values(totals)]],
    },
    {
      name: "Rekap reject",
      headers: [...common, ...headers, "Keterangan", "ID proses", ...legacyHeader],
      rows: active.map((r) => [
        ...fields(r),
        ...values({ ...r, ...r.outputs }),
        r.reason,
        r.id,
        ...legacyValue(r),
      ]),
    },
    {
      name: "Barcode",
      headers: [
        ...common,
        "Barcode",
        "Kode produk",
        "Tanggal timbang",
        "Berat (kg)",
        "ID proses",
        ...legacyHeader,
      ],
      rows: active.flatMap((r) =>
        r.fruit.map((x) => [
          ...fields(r),
          x.barcode,
          x.itemCode,
          x.packedDate,
          x.grams / 1000,
          r.id,
          ...legacyValue(r),
        ]),
      ),
    },
  ];
}
