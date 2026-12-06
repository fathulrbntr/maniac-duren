import { catalogCodeProduct } from "../perangkat/barcode-scanner.mjs";
import { parseTrackingBarcode } from "../perangkat/scale-label.mjs";

// The full tracking label identifies one physical fruit. A master barcode alone
// can select a stocked nonfruit SKU, but must never stand in for a fruit label.
export function wholesaleScan(code, stock, products, rows, seen) {
  const label = parseTrackingBarcode(code);
  if (label) {
    if (seen.has(code)) throw Error("Barcode buah sudah ada di nota ini.");
    const fruit = stock.fruitByBarcode.get(code);
    if (!fruit) throw Error("Buah tidak tersedia di cabang asal atau sudah dipesan.");
    const lot = stock.batches.find((l) => l.id === fruit.lotId);
    const product = products.find((p) => p.id === fruit.productId);
    if (
      !lot ||
      !product ||
      product.stockUnit !== "kg_butir" ||
      lot.productId !== product.id ||
      Number(fruit.grams) !== label.grams
    )
      throw Error("Produk, batch, atau berat label tidak sesuai stok.");
    return {
      product,
      lot,
      scan: {
        barcode: code,
        productId: product.id,
        sourceLotId: lot.id,
        grams: label.grams,
      },
    };
  }
  const product = catalogCodeProduct(products, code);
  if (!product) throw Error("Barcode tidak terdaftar. Scan label lengkap barang.");
  if (product.stockUnit === "kg_butir")
    throw Error("Scan label buah 26 digit agar batch dan berat sesuai.");
  const counted = ["pcs", "porsi"].includes(product.stockUnit);
  // outboundInventory already orders batches by FIFO and excludes reservations.
  for (const lot of stock.batches) {
    if (
      lot.productId !== product.id ||
      lot.unit !== product.stockUnit ||
      !(lot.available.qty > 0)
    )
      continue;
    const row = rows.find((r) => r.sourceLotId === lot.id);
    const qty = Number(row?.qty || 0);
    if (counted && qty + 1 <= lot.available.qty) return { product, lot, qty: qty + 1 };
    if (!counted && qty < lot.available.qty) {
      if (row) throw Error("Produk sudah ada. Isi jumlah kirim pada barisnya.");
      return { product, lot, qty: "" };
    }
  }
  throw Error("Stok produk di cabang asal tidak mencukupi.");
}
