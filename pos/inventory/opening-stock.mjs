import { today } from "../sistem/core.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
import { parseTrackingBarcode } from "../perangkat/scale-label.mjs";

export const openingStockActions = new Set([
  "opening_stock_create",
  "opening_stock_create_many",
  "opening_stock_void",
  "opening_stock_supplier",
]);

export function openingStockAcknowledged(state, action, payload) {
  if (
    !(state?.openingStockVersion >= 144) ||
    !Array.isArray(state.openingStocks) ||
    (payload.dataEpoch && state.dataEpoch !== payload.dataEpoch)
  )
    return false;
  if (action === "opening_stock_create_many") {
    if (
      !(state.openingStockBatchVersion >= 147) ||
      !Array.isArray(payload.lines) ||
      payload.lines.length < 2
    )
      return false;
    const byId = new Map(state.openingStocks.map((r) => [r.id, r]));
    const ids = byId.get(payload.id)?.batchIds;
    if (
      !Array.isArray(ids) ||
      ids[0] !== payload.id ||
      new Set(ids).size !== ids.length ||
      ids.length !== payload.lines.length
    )
      return false;
    return ids.every((id, index) => {
      const r = byId.get(id);
      return (
        r?.storeId === payload.storeId &&
        r.productId === payload.lines[index].productId &&
        ["posted", "voided"].includes(r.status) &&
        Number.isInteger(r.revision) &&
        r.revision >= 1
      );
    });
  }
  if (action === "opening_stock_create")
    return state.openingStocks.some(
      (record) =>
        record.id === payload.id &&
        record.storeId === payload.storeId &&
        record.productId === payload.productId &&
        ["posted", "voided"].includes(record.status) &&
        Number.isInteger(record.revision) &&
        record.revision >= 1,
    );
  if (action === "opening_stock_supplier")
    return state.openingStocks.some(
      (record) =>
        record.id === payload.openingId &&
        record.supplierEdits?.some(
          (edit) => edit.id === payload.id && edit.supplierId === payload.supplierId,
        ),
    );
  if (action === "opening_stock_void")
    return state.openingStocks.some(
      (record) =>
        record.id === payload.openingId &&
        record.status === "voided" &&
        record.voidEventId === payload.id,
    );
  return false;
}

export const canOpeningStock = (s, workspace) =>
  Boolean(
    s.openingStockVersion >= 144 &&
    !s.stockDemo &&
    workspace === "backoffice" &&
    s.access?.backoffice &&
    s.access?.finance &&
    ["owner", "admin"].includes(s.me?.role),
  );

const units = new Set(["kg_butir", "kg", "g", "ml", "pcs", "porsi"]);
export const openingStockProducts = (s) =>
  (s.products || []).filter((p) => p.itemType !== "recipe" && units.has(p.stockUnit));

export const openingStockReference = (record) =>
  "SA-" + record.id.slice(0, 8).toUpperCase();

function amount(value, label, { positive = false, decimals = 6, max = 1000000000 } = {}) {
  if (value == null || typeof value === "boolean" || String(value).trim() === "")
    throw Error("Isi " + label.toLowerCase() + ".");
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (positive && n === 0) || n > max)
    throw Error(label + " tidak valid.");
  if (!Number.isInteger(sumProducts([[n, 10 ** decimals]])))
    throw Error(
      decimals === 0
        ? label + " harus bilangan bulat."
        : label + ` maksimal ${decimals} angka desimal.`,
    );
  return n;
}

export function openingStockBarcodes(s, productId, barcodes) {
  if (!Array.isArray(barcodes)) throw Error("Scan barcode setiap buah.");
  if (barcodes.length > 5000) throw Error("Maksimal 5.000 barcode dalam satu batch.");
  const product = openingStockProducts(s).find((p) => p.id === productId);
  if (!product || product.stockUnit !== "kg_butir")
    throw Error("Pilih SKU buah dengan satuan kg + butir.");
  const seen = new Set(),
    registered = new Set((s.fruitUnits || []).map((u) => u.barcode.slice(0, 16)));
  let grams = 0;
  for (const code of barcodes) {
    if (typeof code !== "string") throw Error("Barcode harus berupa teks lengkap.");
    const scale = parseTrackingBarcode(code);
    if (!scale) throw Error("Gunakan label tracking buah 26 digit berawalan 92.");
    if (seen.has(scale.identity)) throw Error("Barcode buah ini sudah ditambahkan.");
    if (registered.has(scale.identity))
      throw Error(
        "Barcode sudah tercatat dalam stok. Jangan masukkan buah yang sama lagi.",
      );
    const matches = (s.products || []).filter(
      (p) => String(p.barcode || "").trim() === scale.itemCode,
    );
    if (matches.length !== 1 || matches[0].id !== productId)
      throw Error(`Kode barang ${scale.itemCode} tidak cocok dengan SKU yang dipilih.`);
    seen.add(scale.identity);
    grams += scale.grams;
  }
  return { qty: grams / 1000, pieces: barcodes.length };
}

export function addOpeningStockBarcode(s, productId, barcodes, code) {
  const next = [...barcodes, code];
  openingStockBarcodes(s, productId, next);
  return next;
}

export function openingStockDraft(s, input) {
  const product = openingStockProducts(s).find((p) => p.id === input.productId);
  if (!product) throw Error("Pilih SKU stok yang tersedia.");
  if (!(s.stores || []).some((store) => store.id === input.storeId))
    throw Error("Pilih lokasi stok.");
  const date = String(input.date || "");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(new Date(date).valueOf()) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    date > today()
  )
    throw Error("Tanggal stok awal tidak valid atau melewati hari ini.");
  const supplierId = input.supplierId || null;
  if (supplierId && !(s.suppliers || []).some((supplier) => supplier.id === supplierId))
    throw Error("Supplier tidak tersedia.");
  const note = String(input.note || "").trim();
  if (note.length > 300) throw Error("Catatan maksimal 300 karakter.");
  const fruit = product.stockUnit === "kg_butir",
    costUnit = input.costUnit,
    allowed = fruit ? ["kg", "butir"] : [product.stockUnit];
  if (!allowed.includes(costUnit)) throw Error("Satuan harga modal tidak sesuai SKU.");
  const unitCost = amount(input.unitCost, "Harga modal", {
    decimals: 2,
    max: 999999999999,
  });
  const physical = fruit
    ? openingStockBarcodes(s, product.id, input.barcodes)
    : {
        qty: amount(input.qty, "Jumlah stok awal", {
          positive: true,
          decimals: ["pcs", "porsi"].includes(product.stockUnit) ? 0 : 6,
        }),
        pieces: null,
      };
  if (!(physical.qty > 0)) throw Error("Scan minimal satu barcode buah.");
  const basisQty = costUnit === "butir" ? physical.pieces : physical.qty,
    totalCost = Math.round(sumProducts([[unitCost, basisQty, 100]])) / 100;
  if (totalCost > 999999999999) throw Error("Total nilai stok awal terlalu besar.");
  return {
    product,
    ...physical,
    unit: fruit ? "kg" : product.stockUnit,
    totalCost,
    stockUnitCost: totalCost / physical.qty,
    payload: {
      storeId: input.storeId,
      date,
      productId: product.id,
      supplierId,
      costUnit,
      unitCost,
      ...(fruit ? { barcodes: [...input.barcodes] } : { qty: physical.qty }),
      note,
    },
  };
}
