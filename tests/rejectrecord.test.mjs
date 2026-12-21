import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import "fake-indexeddb/auto";
import {
  calculation,
  checkScan,
  filterChoices,
  filterRecords,
  fruitNames,
  outputValues,
  readBackup,
  readLabel,
  reportSheets,
  summary,
  validateRecord,
  weight,
} from "../web/rejectrecord/records.mjs";
import { openStorage } from "../web/rejectrecord/storage.mjs";

const a = "92010101250000110001001450",
  b = "92010101250000120001002000";
const proof =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
function example() {
  return {
    id: randomUUID(),
    created: Date.now(),
    date: "2025-01-02",
    branch: "Harapan Indah",
    processor: "Uji",
    product: fruitNames["0001"],
    supplier: "Contoh",
    receivedDate: "2025-01-01",
    reason: "Terlalu matang",
    fruit: [readLabel(a), readLabel(b)],
    outputs: outputValues({ durpas500: 1, durpas1000: 1, coral: "0,125" }),
    photos: { reject: proof, durpas500: proof, durpas1000: proof, coral: proof },
  };
}

test("Label tanpa stok dibaca sebagai teks dengan satuan gram", () => {
  const first = readLabel(a);
  assert.equal(first.itemCode, "0001");
  assert.equal(first.grams, 1450);
  assert.equal(first.packedDate, "2025-01-01");
  assert.equal(readLabel("000123", weight("2,173")).barcode, "000123");
  assert.equal(readLabel("92010101250000129999002000").itemCode, "9999");
  assert.throws(() => readLabel("9201"), /26 digit/);
  assert.throws(() => readLabel(a, 1451), /Berat berbeda/);
  assert.throws(() => readLabel("Manual", 0));
  assert.throws(() => weight("1,2345"));
  assert.throws(() => readLabel("2100010010007"), /digit pemeriksa/);
  const legacy = readLabel("2100010010001");
  assert.equal(legacy.grams, 1000);
  assert.equal(legacy.identity, null);
});
test("Tolak label serial ganda, beda jenis, berat berlebih dan hasil tanpa bukti", () => {
  const doc = example(),
    one = doc.fruit[0];
  assert.throws(
    () => checkScan(readLabel(a.slice(0, -1) + "1"), doc.fruit, new Set()),
    /dipindai/,
  );
  assert.throws(() => checkScan(one, [], new Set([one.identity])), /riwayat/);
  assert.throws(
    () => checkScan(readLabel("92010101250000130002002500"), doc.fruit, new Set()),
    /berbeda/,
  );
  assert.throws(() => validateRecord({ ...doc, fruit: [one, one] }), /ganda/);
  assert.throws(() => validateRecord({ ...doc, photos: { reject: proof } }), /Durpas/);
  assert.throws(() => validateRecord({ ...doc, reason: "  " }), /keterangan/);
  assert.throws(
    () => validateRecord({ ...doc, outputs: outputValues({ durpas1000: 4 }) }),
    /melebihi/,
  );
  assert.throws(() => outputValues({ durpas500: "1.5" }), /pcs utuh/);
  const waste = validateRecord({
    ...doc,
    outputs: outputValues({}),
    photos: { reject: proof },
  });
  assert.equal(waste.record.loss, 3450);
});
test("Rekap dan lembar barcode memakai hasil filter, tanpa catatan batal", () => {
  const doc = example(),
    { record } = validateRecord(doc);
  assert.deepEqual(calculation(doc.fruit, doc.outputs), {
    pieces: 2,
    grams: 3450,
    result: 1625,
    loss: 1825,
  });
  const list = [record, { ...record, voided: 1 }];
  assert.equal(filterRecords(list, { branch: "Jababeka" }).length, 0);
  assert.equal(filterRecords(list, { from: "2025-01-03" }).length, 0);
  assert.equal(filterRecords(list, { to: "2025-01-02" }, "uji monthong " + a).length, 2);
  assert.equal(summary(list).grams, 3450);
  const [total, details, labels] = reportSheets(list);
  assert.deepEqual(total.rows[0].slice(0, 8), [1, 2, 3.45, 1, 1, 0.125, 1.625, 1.825]);
  assert.equal(details.rows.length, 1);
  assert.deepEqual(
    labels.rows.map((r) => r[6]),
    [a, b],
  );
});
test("Simpan antartab, batalkan, pulihkan, dan gagalkan impor konflik secara atomik", async () => {
  const db = await openStorage(),
    tab = await openStorage(),
    entry = validateRecord(example());
  const results = await Promise.allSettled([
    db.add(entry),
    tab.add(validateRecord(example())),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  const [saved] = await db.list();
  const backup = await db.backup();
  assert.equal((await tab.photos(saved.id)).coral, proof);
  assert.equal(await db.restore(readBackup(backup)), 0);
  assert.throws(() => readBackup({ ...backup, type: "lain" }));
  const bad = structuredClone(backup);
  bad.entries[0].fruit[0].grams = 3;
  assert.throws(() => readBackup(bad));
  const fresh = validateRecord({ ...example(), fruit: [readLabel("0000", 3000)] });
  await assert.rejects(tab.restore([fresh, validateRecord(example())]), /Barcode/);
  assert.equal((await db.list()).length, 1);
  await db.cancel(saved.id);
  assert.equal(await tab.restore(readBackup(backup)), 0);
  assert.equal(summary(await db.list()).pieces, 0);
  await tab.add(validateRecord(example()));
  assert.equal(summary(await db.list()).pieces, 2);
});

test("Tanggal masuk terpisah dari tanggal reject, tanggal timbang dan referensi lama", () => {
  const doc = example();
  doc.receivedDate = doc.date;
  const { record } = validateRecord(doc);
  assert.equal(record.receivedDate, "2025-01-02");
  assert.equal(record.fruit[0].packedDate, "2025-01-01");
  assert.throws(
    () => validateRecord({ ...doc, receivedDate: "2025-01-03" }),
    /setelah tanggal reject/,
  );
  assert.throws(
    () => validateRecord({ ...doc, receivedDate: "2024-02-31" }),
    /tidak valid/,
  );
  assert.equal(validateRecord({ ...doc, receivedDate: "" }).record.receivedDate, "");
  const old = { ...doc, receivedDate: undefined, batch: "A-01" };
  const [legacy] = readBackup({ type: "md-rejectrecord", version: 1, entries: [old] });
  assert.equal(legacy.record.receivedDate, "");
  assert.equal(legacy.record.batch, "A-01");
  assert.equal(filterRecords([record], {}, "2025-01-02").length, 1);
  for (const sheet of reportSheets([record, legacy.record]).slice(1)) {
    assert.equal(sheet.headers[4], "Tanggal buah masuk");
    assert.equal(sheet.rows[0][4], doc.receivedDate);
    assert.equal(sheet.rows.at(-1)[4], "");
    assert.equal(sheet.rows.at(-1).at(-1), "A-01");
  }
});

test("Filter laporan memisahkan supplier, jenis durian dan dua periode tanggal", () => {
  const { record } = validateRecord(example());
  const rows = [
    record,
    { ...record, supplier: "Contoh Jaya" },
    { ...record, supplier: "contoh", product: "Durian Monthong Premium" },
    { ...record, product: "Durian Musang King Fresh" },
    { ...record, receivedDate: "2024-12-31" },
    { ...record, receivedDate: undefined, batch: "A-01" },
    { ...record, date: "2025-01-03" },
    { ...record, branch: "Jababeka" },
    { ...record, supplier: "" },
  ];
  assert.deepEqual(filterChoices(rows, "supplier"), ["Contoh", "Contoh Jaya"]);
  assert.deepEqual(filterChoices(rows, "product"), [
    "Durian Monthong",
    "Durian Monthong Premium",
    "Durian Musang King Fresh",
  ]);
  assert.equal(filterRecords(rows, { supplier: "  CONTOH " }).length, 7);
  assert.equal(filterRecords(rows, { product: "king musang" }).length, 1);
  assert.equal(filterRecords(rows, { receivedTo: "2024-12-31" }).length, 1);
  assert.equal(filterRecords(rows, { receivedFrom: "2025-01-01" }).length, 7);
  assert.equal(filterRecords(rows, { receivedFrom: "2025-01-02" }).length, 0);
  assert.equal(filterRecords(rows, {}).length, 9);
  const combined = {
    supplier: "Contoh",
    product: "Durian Monthong",
    branch: "Harapan Indah",
    receivedFrom: "2025-01-01",
    receivedTo: "2025-01-01",
    from: "2025-01-02",
    to: "2025-01-02",
  };
  const filtered = filterRecords(rows, combined, "uji");
  assert.deepEqual(filtered, [record]);
  assert.equal(filterRecords(rows, combined, "tidak ada").length, 0);
  const [totals, details, codes] = reportSheets(filtered);
  assert.equal(totals.rows[0][0], 1);
  assert.equal(details.rows.length, 1);
  assert.equal(codes.rows.length, record.fruit.length);
});
