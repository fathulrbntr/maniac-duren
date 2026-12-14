import { parseTrackingBarcode } from "./scale-label.mjs";
import { posVisible } from "../produk/pos-categories.mjs";
import { readDeviceSettings, validateDeviceSettings } from "./device-settings.mjs";

export function normalizeBarcode(raw, settings = readDeviceSettings()) {
  const scanner = validateDeviceSettings(settings).scanner;
  if (!scanner.enabled)
    throw Error("Barcode scanner dinonaktifkan di Pengaturan perangkat.");
  let code = String(raw ?? "")
    .replace(/[\r\n\t]+$/g, "")
    .trim();
  if (!code || code.length > 256 || /[\x00-\x1f\x7f]/.test(code))
    throw Error("Barcode kosong atau tidak valid.");
  if (scanner.prefix) {
    if (!code.startsWith(scanner.prefix))
      throw Error("Awalan barcode tidak sesuai pengaturan scanner.");
    code = code.slice(scanner.prefix.length);
  }
  if (scanner.suffix) {
    if (!code.endsWith(scanner.suffix))
      throw Error("Akhiran barcode tidak sesuai pengaturan scanner.");
    code = code.slice(0, -scanner.suffix.length);
  }
  if (!code || code.length > 80) throw Error("Kode produk harus berisi 1–80 karakter.");
  return code; // Keep leading zeroes; barcode is an identifier, never a number.
}
export function catalogCodeProduct(products, code) {
  let matches = products.filter((p) => String(p.barcode || "").trim() === code);
  if (!matches.length)
    matches = products.filter(
      (p) =>
        String(p.sku || "")
          .trim()
          .toLowerCase() === code.toLowerCase(),
    );
  if (matches.length > 1)
    throw Error(
      "Kode dipakai lebih dari satu produk. Perbaiki barcode/SKU di Master Barang.",
    );
  return matches[0];
}
export function barcodeProduct(state, raw, settings = readDeviceSettings()) {
  const code = normalizeBarcode(raw, settings);
  const products = state.products || [];
  const scale = parseScaleBarcode(code);
  if (scale) {
    // A received tracking label keeps its original product identity even when
    // the scale's current Item Code mapping is later changed. Sale validation
    // still enforces outlet, availability, lot and weight in scale-label.mjs / SQL.
    const tracked = scale.tracking && state.fruitUnits?.find((u) => u.barcode === code);
    // CAS I means Item Code. Match the four-digit master barcode exactly;
    // never infer a product from its name, SKU, PLU number or printed price.
    const matches = tracked
      ? products.filter((p) => p.id === tracked.productId)
      : products.filter((p) => String(p.barcode || "").trim() === scale.itemCode);
    if (matches.length > 1)
      throw Error(
        `Kode timbangan ${scale.itemCode} dipakai lebih dari satu produk. Perbaiki Barcode di Master Barang.`,
      );
    if (!matches.length)
      throw Error(
        `Kode timbangan ${scale.itemCode} belum terdaftar. Isi Barcode produk di Master Barang dengan ${scale.itemCode}.`,
      );
    const product = matches[0];
    if (!posVisible(product) || product.stockUnit !== "kg_butir")
      throw Error(
        "Kode timbangan harus terhubung ke buah dengan satuan stok Kg + butir.",
      );
    if (!Number.isFinite(Number(product.priceKg)) || !(Number(product.priceKg) > 0))
      throw Error(
        state.branchPricingVersion >= 123
          ? "Harga jual per kg belum tersedia untuk cabang ini."
          : "Harga jual per kg belum valid. Periksa Master Barang dan samakan dengan timbangan.",
      );
    return { code, product, scale };
  }
  const match = catalogCodeProduct(products, code);
  if (!match) {
    if (/^14\d{11}$/.test(code))
      throw Error(
        "Label timbangan lama berawalan 14 belum didukung. Cetak ulang dengan format POS KG berawalan 21.",
      );
    throw Error("Barcode/SKU belum terdaftar di Master Barang.");
  }
  if (!posVisible(match)) throw Error("Produk ini adalah bahan dan tidak dijual di POS.");
  return { code, product: match };
}
// Confirmed CAS CL5200-30B format: 21 + IIII + WWWWWW + C.
// Six weight digits are grams; the final digit is the EAN-13 checksum.
export function parseScaleBarcode(code) {
  const tracking = parseTrackingBarcode(code);
  if (tracking) return tracking;
  if (!/^21\d{11}$/.test(code)) return null;
  const sum = [...code.slice(0, 12)].reduce(
    (n, digit, i) => n + Number(digit) * (i % 2 ? 3 : 1),
    0,
  );
  if ((10 - (sum % 10)) % 10 !== Number(code[12]))
    throw Error(
      "Barcode timbangan tidak valid (digit pemeriksa). Scan ulang label lengkap 13 digit.",
    );
  const grams = Number(code.slice(6, 12));
  if (grams <= 0 || grams > 30000)
    throw Error(
      "Berat label harus lebih dari 0 dan maksimal 30 kg untuk CAS CL5200-30B.",
    );
  return { itemCode: code.slice(2, 6), grams, kg: grams / 1000 };
}
// Select the previous label at its terminator, even after a failed scan.
// Keep the value intact for validation/retry; the next scanner keystrokes replace it.
export function prepareBarcodeInput(input) {
  if (!input || input.dataset?.barcodeReplace) return;
  if (input.dataset) input.dataset.barcodeReplace = "true";
  input.addEventListener("focus", () => input.select?.());
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
      if (["Enter", "Tab"].includes(event.key)) input.select?.();
    },
    true,
  );
}
export function readyBarcodeInput(input) {
  if (!input || input.isConnected === false || input.disabled) return;
  // A scan can open a fruit-sale dialog. Do not take focus away from that dialog.
  const activeDialog = input.ownerDocument?.activeElement?.closest?.("dialog[open]");
  if (activeDialog && activeDialog !== input.closest?.("dialog[open]")) return;
  input.focus();
  input.select?.();
}
// A scanner can submit the next label while the previous local write still
// holds a Web Lock. Only the latest attempt may restore a rejected input.
const latestCapture = new WeakMap();
export async function captureQueuedBarcode(input, accept) {
  const raw = input.value;
  const attempt = Symbol();
  latestCapture.set(input, attempt);
  input.value = "";
  readyBarcodeInput(input);
  try {
    return await accept(raw);
  } catch (error) {
    if (latestCapture.get(input) === attempt && !input.value) {
      input.value = raw;
      readyBarcodeInput(input);
    }
    throw error;
  }
}
// Listen only on the scan field. Typing notes, prices or passwords elsewhere
// must never add a product or trigger a payment.
export function bindBarcodeInput(
  input,
  { getSettings = readDeviceSettings, onScan, onError, queued = false },
) {
  prepareBarcodeInput(input);
  let busy = false;
  const scan = async () => {
    if (queued) {
      if (!input.value.trim()) return;
      return captureQueuedBarcode(input, (raw) => {
        const settings = getSettings();
        normalizeBarcode(raw, settings);
        return onScan(raw, settings);
      }).catch((error) => onError(error.message));
    }
    if (busy) return;
    busy = true;
    const scanned = input.value;
    input.select?.();
    try {
      const settings = getSettings();
      normalizeBarcode(scanned, settings);
      if ((await onScan(scanned, settings)) !== false && input.value === scanned)
        input.value = "";
      else {
        input.focus();
        input.select?.();
      }
    } catch (error) {
      onError(error.message);
      input.focus();
      input.select?.();
    } finally {
      busy = false;
      readyBarcodeInput(input);
    }
  };
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (!["Enter", "Tab"].includes(event.key)) return;
    let settings;
    try {
      settings = getSettings();
    } catch (error) {
      event.preventDefault();
      onError(error.message);
      return;
    }
    if (event.key !== settings.scanner.terminator) return;
    event.preventDefault();
    if (!event.repeat) return scan();
  });
  return scan;
}
