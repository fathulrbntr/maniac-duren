import { test } from "node:test";
import assert from "node:assert/strict";
import { wholesaleScan } from "../pos/barang-keluar/wholesale-scan.mjs";
import { outboundInventory } from "../pos/sistem/warehouse-workflow.mjs";

const products = [
  { id: "fruit", stockUnit: "kg_butir", barcode: "0013" },
  { id: "pack", stockUnit: "pcs", barcode: "0034", sku: "DURPAS" },
  { id: "loose", stockUnit: "kg", barcode: "0015" },
];
const codes = ["92010312260000010013002000", "92010312260000020013003000"];
function fixture() {
  return {
    outboundBatchVersion: 131,
    lots: ["a", "b"].map((id) => ({
      id,
      productId: "fruit",
      storeId: "store",
      quality: "ready",
      kg: 4,
      pieces: 1,
    })),
    fruitUnits: codes.map((barcode, i) => ({
      barcode,
      productId: "fruit",
      lotId: i ? "b" : "a",
      storeId: "store",
      status: "available",
      grams: i ? 3000 : 2000,
    })),
    unitLots: [
      {
        id: "later",
        date: "2026-12-02",
        productId: "pack",
        storeId: "store",
        unit: "pcs",
        qty: 3,
      },
      {
        id: "oldest",
        date: "2026-12-01",
        productId: "pack",
        storeId: "store",
        unit: "pcs",
        qty: 1,
      },
      {
        id: "weighed",
        date: "2026-12-01",
        productId: "loose",
        storeId: "store",
        unit: "kg",
        qty: 5,
      },
    ],
  };
}

test("wholesale tracks exact labels across batches and rejects duplicates, wrong branches, holds and changed weights", () => {
  const s = fixture();
  const read = (code, store = "store", seen = new Set()) =>
    wholesaleScan(code, outboundInventory(s, store), products, [], seen);
  assert.equal(read(codes[1]).scan.sourceLotId, "b");
  assert.equal(read(codes[0]).scan.sourceLotId, "a");
  assert.throws(() => read(codes[0], "store", new Set(codes)), /sudah ada/);
  assert.throws(() => read(codes[1], "other"), /tidak tersedia/);
  assert.throws(() => read("0013"), /26 digit/);
  s.fruitUnits[1].grams = 2999;
  assert.throws(() => read(codes[1]), /berat/);
  s.fruitUnits[0].status = "sold";
  assert.throws(() => read(codes[0]), /tidak tersedia/);
  s.fruitUnits[0].status = "available";
  s.branchNotes = [
    { id: "transfer", status: "packing", items: [{ barcode: codes[0] }], lines: [] },
  ];
  assert.throws(() => read(codes[0]), /tidak tersedia/);
  s.branchNotes = [];
  s.outboundOrders = [{ id: "other", status: "ready", items: [{ barcode: codes[0] }] }];
  assert.throws(() => read(codes[0]), /tidak tersedia/);
});

test("packaged goods use the oldest available batch, respect the stock limit, and never guess loose weight", () => {
  const s = fixture();
  const rows = [];
  const scan = (code) =>
    wholesaleScan(code, outboundInventory(s, "store"), products, rows, new Set());
  assert.equal(scan("0034").lot.id, "oldest");
  rows.push({ sourceLotId: "oldest", qty: 1 });
  assert.equal(scan("DURPAS").lot.id, "later");
  rows.push({ sourceLotId: "later", qty: 2 });
  assert.equal(scan("0034").qty, 3);
  rows[1].qty = 3;
  assert.throws(() => scan("0034"), /tidak mencukupi/);
  assert.equal(scan("0015").qty, "");
  rows.push({ sourceLotId: "weighed", qty: "" });
  assert.throws(() => scan("0015"), /jumlah kirim/);
});
