import { sumProducts } from "./decimal-totals.mjs";

export const lineGross = (line) => sumProducts([[line.qty ?? 0, line.price ?? 0]]);

// A fixed promotion is applied once to this cart line, including a single fruit label.
export function productDiscountAmount(line) {
  const d = line.lineDiscount;
  if (!d) return 0;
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
  return {
    id: d.id,
    version: d.version,
    name: d.name,
    kind: d.kind,
    value: Number(d.value),
    amount: productDiscountAmount({ ...line, lineDiscount: d }),
  };
}
