import assert from "node:assert/strict";
import { test } from "node:test";
import { weighingPdf } from "../web/timbangan/weighing-pdf.mjs";
import {
  duplicateLabel,
  kg,
  labelEntry,
  manualEntry,
  totals,
} from "../web/timbangan/weighing.mjs";

const tracking = "92010101260000010007001234";

test("timbang tanpa data produk atau stok, pertahankan nol di depan", () => {
  const first = labelEntry(tracking + "\r\n");
  const second = labelEntry("92010101260000020007001766");
  assert.equal(first.itemCode, "0007");
  assert.equal(first.barcode, tracking);
  assert.equal(first.grams, 1234);
  assert.equal(duplicateLabel([first], second), false);
  assert.deepEqual(totals([first, second]), { grams: 3000, pieces: 2 });
  assert.equal(kg(first.grams + second.grams), "3,000");
});

test("satu identitas label tracking hanya boleh ditimbang sekali per sesi", () => {
  const first = labelEntry(tracking);
  assert.throws(() => duplicateLabel([first], first), /sudah ditimbang/);
  const changed = labelEntry(tracking.slice(0, 16) + "0008002432");
  assert.throws(() => duplicateLabel([first], changed), /sudah ditimbang/);
  assert.equal(duplicateLabel([], first), false);
});

test("label lama divalidasi dan pengulangan harus dikonfirmasi", () => {
  const old = labelEntry("2100030011743");
  assert.equal(old.itemCode, "0003");
  assert.equal(old.grams, 1174);
  assert.equal(duplicateLabel([], old), false);
  assert.equal(duplicateLabel([old], old), true);
  assert.throws(() => labelEntry("2100030011744"), /pemeriksa/);
});

test("kode produk, tanggal tidak sah, nol, dan label terpotong ditolak", () => {
  for (const code of [
    "0007",
    "9201",
    "92013102260000010007001234",
    "92010101260000010007000000",
    "92010101260000010007030001",
  ])
    assert.throws(() => labelEntry(code));
});

test("berat manual adalah berat gabungan, akurat hingga satu gram", () => {
  const entries = [manualEntry("1,125", 2), manualEntry("0.001", "1")];
  assert.deepEqual(totals(entries), { grams: 1126, pieces: 3 });
  assert.deepEqual(totals([entries[0], labelEntry(tracking)]), {
    grams: 2359,
    pieces: 3,
  });
  assert.equal(duplicateLabel(entries, entries[0]), false);
  for (const bad of ["", "0", "-1", "2.4567", "1,2.5", "1e3", "2100030011743", tracking])
    assert.throws(() => manualEntry(bad, 1));
  for (const bad of [0, -1, 2.5, "", "2100030011743", tracking])
    assert.throws(() => manualEntry("1,5", bad));
});

test("PDF mempertahankan kode lengkap dan total untuk scan serta input manual", async () => {
  assert.throws(() => weighingPdf([]), /Belum ada/);
  const file = weighingPdf([labelEntry(tracking), manualEntry("1,006", 3)]);
  assert.equal(file.type, "application/pdf");
  const pdf = await file.text();
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.ok(pdf.includes("(" + tracking + ")"));
  for (const value of ["0007", "Manual", "2,240 kg", "4", "1,234", "1,006"])
    assert.ok(pdf.includes("(" + value + ") Tj"));
  const offset = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(offset, offset + 4), "xref");
});

test("PDF melanjutkan rincian ke halaman berikut tanpa mengulang label", async () => {
  const rows = Array.from({ length: 24 }, () => manualEntry("1", 1));
  const full = await weighingPdf(rows).text();
  assert.match(full, /Halaman 1 dari 1/);
  const longer = await weighingPdf([...rows, labelEntry(tracking)]).text();
  assert.match(longer, /Halaman 1 dari 2/);
  assert.match(longer, /Halaman 2 dari 2/);
  assert.ok(longer.indexOf(tracking) > longer.indexOf("Halaman 1 dari 2"));
  assert.equal(longer.split(tracking).length, 2);
  assert.equal(longer.match(/25,234 kg/g).length, 2);
});
