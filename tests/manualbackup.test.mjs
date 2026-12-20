import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import {
  balance,
  addPayment,
  newRecord,
  manualEntry,
  totals,
  kg,
  thousandths,
  moneyInput,
  pieceCount,
  subtotal,
  backupFile,
  restoreFile,
  validateRecords,
  day,
} from "../web/manualbackup/records.mjs";
import { documentPdf } from "../web/manualbackup/documents-pdf.mjs";
import { openStore } from "../web/manualbackup/storage.mjs";

const date = "2026-12-19";
const invoice = {
  ...newRecord("invoice", [], date),
  customer: "Depot (Cikarang)",
  note: "",
  address: "Jababeka",
  items: [
    {
      name: "Black Thorn",
      unit: "kg",
      qty: thousandths("21,642"),
      price: moneyInput("170.000"),
    },
    { name: "Kotak", unit: "pcs", qty: thousandths("2"), price: 10000 },
  ],
  payments: [],
};
const payment = { amount: 1000000, date, method: "Tunai", note: "DP" };
const partial = addPayment(invoice, payment);
const paid = addPayment(partial, {
  ...payment,
  amount: 2699140,
  method: "Transfer",
  note: "Sisa",
});
const scale = {
  ...newRecord("scale", [], date),
  closed: false,
  rows: [manualEntry("1,125", 2), manualEntry("0.001", "1")],
};
const delivery = {
  ...newRecord("delivery", [], date),
  customer: invoice.customer,
  note: "",
  address: invoice.address,
  driver: "Edi",
  vehicle: "B 1234",
  reference: invoice.number,
  items: invoice.items.map(({ name, unit, qty }) => ({ name, unit, qty })),
};
const expense = { ...newRecord("expense", [], date), ...payment, category: "Bensin" };

test("berat gabungan sampai satu gram, jumlah harus bulat, tanpa input label", () => {
  assert.deepEqual(totals(scale.rows), { grams: 1126, pieces: 3 });
  assert.equal(kg(1126), "1,126");
  for (const bad of [
    "",
    "0",
    "-1",
    "2.4567",
    "1,2.5",
    "1e3",
    "92010101260000010007001234",
  ])
    assert.throws(() => manualEntry(bad, 1));
  for (const bad of [0, -1, 2.5, "", "2100030011743"])
    assert.throws(() => manualEntry("1,5", bad));
  assert.equal(day(Date.parse("2026-12-18T17:10:00Z")), date);
});
test("nominal Indonesia dan pembulatan tepat per baris", () => {
  assert.equal(subtotal(invoice.items[0]), 3679140);
  assert.equal(subtotal({ qty: 1, price: 1500 }), 2);
  assert.equal(moneyInput("75.000,00"), 75000);
  for (const bad of ["1.5", "-900", "0", "3,2", "1e6", Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => moneyInput(bad));
});
test("butir opsional tersimpan di invoice dan PDF tanpa mengubah nilai tagihan", async () => {
  const weighed = {
    ...invoice,
    items: [{ ...invoice.items[0], pieces: pieceCount("12") }, invoice.items[1]],
  };
  const [restored] = restoreFile(backupFile([addPayment(weighed, payment)]));
  assert.deepEqual(restored.items, weighed.items);
  assert.deepEqual(balance(restored), balance(partial));
  const pdf = await documentPdf(restored).text();
  for (const value of ["(Butir)", "(12)", "21,642 kg", "Rp. 3.679.140,00"])
    assert.ok(pdf.includes(value));
  assert.doesNotMatch(await documentPdf(invoice).text(), /\(Butir\)/);
});
test("jumlah butir tambahan hanya untuk berat dan harus bulat positif", () => {
  const item = { ...invoice.items[0], pieces: 12, unit: "g" };
  const validate = (line) => validateRecords([{ ...invoice, items: [line] }]);
  validate(item);
  for (const pieces of [0, -1, 1.5, 1000000000, "12", null])
    assert.throws(() => validate({ ...item, pieces }));
  for (const value of ["0", "2,5", "-1", "1e3", "1000000000"])
    assert.throws(() => pieceCount(value), /butir/);
  assert.throws(() => validate({ ...item, unit: "butir", qty: 2000 }));
});
test("belum bayar, sebagian, lunas, lalu tolak pembayaran ganda dan kelebihan", () => {
  assert.equal(balance(invoice).status, "Belum bayar");
  assert.deepEqual(balance(partial), {
    total: 3699140,
    paid: 1000000,
    due: 2699140,
    status: "Sebagian",
  });
  assert.deepEqual(balance(paid), {
    total: 3699140,
    paid: 3699140,
    due: 0,
    status: "Lunas",
  });
  assert.equal(paid.payments.length, 2);
  assert.equal(invoice.payments.length, 0);
  assert.throws(() => addPayment(paid, payment), /lunas/);
  for (const amount of [-10, 0, 0.5, 2699141])
    assert.throws(() => addPayment(partial, { ...payment, amount }));
  assert.throws(
    () => validateRecords([{ ...paid, items: invoice.items.slice(1) }]),
    /melebihi/,
  );
});
test("ekspor dan pemulihan memvalidasi empat jenis dokumen, nomor, tanggal, nominal", () => {
  const docs = [scale, paid, delivery, expense];
  assert.deepEqual(restoreFile(backupFile(docs)), docs);
  assert.equal(newRecord("invoice", docs, date).number, "INV-20261219-002");
  for (const record of [
    { ...scale, id: crypto.randomUUID(), number: "TB-2" },
    { ...invoice, id: crypto.randomUUID() },
    { ...expense, id: crypto.randomUUID(), number: "pg-20261219-001" },
  ])
    assert.throws(() => validateRecords([...docs, record]));
  const file = JSON.parse(backupFile(docs));
  for (const invalid of [
    { ...file, version: 2 },
    { ...file, records: [{ ...paid, date: "2026-02-31" }] },
    { ...file, records: [{ ...invoice, items: [] }] },
    { ...file, records: [{ ...paid, payments: [{ ...payment, amount: -1 }] }] },
    { ...file, records: [{ ...expense, amount: "34" }] },
  ])
    assert.throws(() => restoreFile(JSON.stringify(invalid)));
  assert.throws(() => restoreFile("invalid"));
});
test("dua tab tidak dapat saling menimpa, pembayaran tetap ada sesudah dibuka kembali", async () => {
  const a = await openStore(),
    b = await openStore();
  await a.save([partial]);
  assert.deepEqual(await b.snapshot(), [partial]);
  await assert.rejects(() => b.save([invoice]), /tab lain/);
  const c = await openStore();
  assert.deepEqual(c.records, [partial]);
  await c.save([paid]);
  assert.deepEqual((await openStore()).records, [paid]);
});
test("PDF A4 memuat data manual dan pelunasan, tanpa harga di surat jalan", async () => {
  for (const r of [scale, paid, delivery, expense]) {
    const pdf = documentPdf(r);
    assert.equal(pdf.type, "application/pdf");
    const s = await pdf.text();
    assert.ok(s.startsWith("%PDF-1.4"));
    assert.ok(s.includes(r.number));
    const offset = Number(s.match(/startxref\n(\d+)/)[1]);
    assert.equal(s.slice(offset, offset + 4), "xref");
    if (r === delivery) {
      assert.doesNotMatch(s, /Rp\./);
      assert.match(s, /Pengirim/);
    }
    if (r === paid)
      for (const value of ["Lunas", "Rp. 0,00", "Tunai", "Transfer", "Rp. 3.699.140,00"])
        assert.ok(s.includes(value));
    if (r === scale) {
      assert.match(s, /1,126 kg/);
      assert.doesNotMatch(s, /barcode/i);
    }
  }
});
test("rincian timbang panjang dilanjutkan tanpa entri ganda", async () => {
  const rows = Array.from({ length: 61 }, (_, i) =>
    manualEntry("1,001", 1, "Buah-" + i + "-"),
  );
  const pdf = await documentPdf({ ...scale, rows }).text();
  assert.match(pdf, /Halaman 1 dari 3/);
  assert.match(pdf, /Halaman 3 dari 3/);
  assert.equal(pdf.split("Buah-60-").length, 2);
  assert.match(pdf, /61,061 kg/);
});
