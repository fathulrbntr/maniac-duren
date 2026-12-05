import { money, num } from "../sistem/core.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";

export const lineGross = (line) => sumProducts([[line.qty ?? 0, line.price ?? 0]]);

export const discountRateLabel = (d) =>
  d.kind === "percent"
    ? num(d.value) + "%"
    : money(d.value) + (d.kind === "per_kg" ? "/kg" : "");

export const soldByKg = (product, line) =>
  product?.stockUnit === "kg" ||
  (product?.stockUnit === "kg_butir" && line.unit === "KG");

export const displayedUnitPrice = (line) =>
  line.lineDiscount?.kind === "per_kg"
    ? Math.max(0, sumProducts([[line.price], [-line.lineDiscount.value]]))
    : Number(line.price);

export function productDiscountAmount(line) {
  const d = line.lineDiscount;
  if (!d) return 0;
  if (d.kind === "per_kg")
    return sumProducts([[line.qty, Math.min(line.price, d.value)]]);
  const gross = lineGross(line);
  return Math.min(
    gross,
    d.kind === "percent" ? sumProducts([[gross, d.value, 0.01]]) : Number(d.value),
  );
}

export const lineNet = (line) =>
  sumProducts([[lineGross(line)], [-productDiscountAmount(line)]]);
export const netSubtotal = (lines) => sumProducts(lines.map((line) => [lineNet(line)]));
export const grossSubtotal = (lines) =>
  sumProducts(lines.map((line) => [line.qty, line.price]));

export function activeLineDiscount(state, line) {
  const chosen = line.lineDiscount;
  const d = state.discounts?.find(
    (entry) => entry.active && entry.id === chosen.id && entry.version === chosen.version,
  );
  if (!d || !(state.stockDemo || state.lineDiscountVersion >= 146))
    throw Error("Diskon produk berubah atau tidak aktif. Pilih ulang diskon.");
  if (d.kind === "per_kg") {
    if (
      !soldByKg(
        state.products.find((p) => p.id === line.productId),
        line,
      )
    )
      throw Error("Diskon per kg hanya berlaku untuk produk yang dijual per kg.");
    if (!(state.stockDemo || state.lineDiscountVersion >= 148) || chosen.basis !== "kg")
      throw Error("Muat ulang POS dan pilih kembali diskon per kg.");
  }
  return {
    id: d.id,
    version: d.version,
    name: d.name,
    kind: d.kind,
    value: Number(d.value),
    amount: productDiscountAmount({ ...line, lineDiscount: d }),
  };
}
