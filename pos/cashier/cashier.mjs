import { grossSubtotal, netSubtotal, activeLineDiscount } from "./line-discounts.mjs";
import { pricesForBranch } from "../produk/branch-prices.mjs";
import { isPaymentLabel } from "../pengaturan/payment-methods.mjs";
import { today } from "../sistem/core.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
import { cashPaymentTotals } from "./cash-rounding.mjs";
export const isOwner = (s) => s.me?.role === "owner";
// A decision is acknowledged only when the same owner operation has committed.
// An approved flag alone is not proof that the transaction was voided.
export function voidDecisionAcknowledged(s, payload) {
  const approval = (s.cashierApprovals || []).find(
    (row) => row.id === payload.approvalId && row.kind === "void",
  );
  if (
    !isOwner(s) ||
    !approval ||
    approval.decided_by !== s.me.id ||
    approval.details?.decisionEventId !== payload.id
  )
    return false;
  if (payload.decision === "rejected") return approval.status === "rejected";
  if (payload.decision !== "approved" || approval.status !== "used") return false;
  const order = (s.orders || []).find((row) => row.id === approval.details.orderId);
  const meta = order?.void_meta;
  return !!(
    order?.status === "cancelled" &&
    order.payment_status !== "paid" &&
    meta?.approvalId === approval.id &&
    meta.decisionEventId === payload.id &&
    meta.by === s.me.id &&
    meta.eventId &&
    meta.eventId === approval.used_by &&
    (!Object.hasOwn(payload, "returnStock") ||
      (meta.returnStock === payload.returnStock &&
        approval.details.returnStock === payload.returnStock))
  );
}
export function voidStockCorrectionAcknowledged(s, payload) {
  if (!isOwner(s)) return false;
  const order = (s.orders || []).find((row) => row.id === payload.orderId);
  const candidates = [
    s.voidStockCorrection,
    ...(order?.void_meta?.stockCorrections || []),
  ];
  return candidates.some(
    (entry) =>
      entry?.eventId === payload.id &&
      entry.orderId === payload.orderId &&
      entry.voidEventId === payload.voidEventId &&
      entry.by === s.me.id &&
      entry.revision === payload.expectedRevision + 1 &&
      entry.returnStock === payload.returnStock,
  );
}
export const tableLabel = (value) => (value ? "Meja " + value : "Tanpa meja / takeaway");
export const stable = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
const positive = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw Error("Jumlah / harga harus lebih dari 0");
  return n;
};
export function cashierQuote(s, p) {
  s = pricesForBranch(s, p.storeId);
  if (!Array.isArray(p.lines) || !p.lines.length || p.lines.length > 100)
    throw Error("Isi pesanan, maksimal 100 baris");
  const tableNo = p.tableNo == null || p.tableNo === "" ? null : Number(p.tableNo);
  if (tableNo !== null && (!Number.isInteger(tableNo) || tableNo < 1 || tableNo > 50))
    throw Error("Nomor meja tidak valid");
  const note = String(p.note || "");
  if (note.length > 300) throw Error("Catatan maksimal 300 karakter");
  const lines = p.lines.map((l) => {
    const product = s.products.find((x) => x.id === l.productId);
    if (!product || ["raw", "prep"].includes(product.itemType))
      throw Error("Produk tidak dapat dijual");
    let out, price;
    if (product.stockUnit === "kg_butir") {
      if (!["KG", "BUTIR"].includes(l.unit)) throw Error("Cara jual buah tidak valid");
      const kg = positive(l.kg),
        pieces = positive(l.pieces);
      if (!Number.isInteger(pieces)) throw Error("Jumlah butir harus bulat");
      price = Number(l.unit === "KG" ? product.priceKg : product.pricePiece);
      out = {
        productId: product.id,
        lotId: l.lotId,
        unit: l.unit,
        qty: l.unit === "KG" ? kg : pieces,
        kg,
        pieces,
        price,
      };
    } else {
      const qty = positive(l.qty);
      if (["pcs", "porsi"].includes(product.stockUnit) && !Number.isInteger(qty))
        throw Error("Jumlah harus bulat");
      price = Number(product.salePrice);
      out = {
        productId: product.id,
        qty,
        price,
        recipeVersion:
          product.itemType === "recipe"
            ? (s.recipes.find((r) => r.outputId === product.id)?.version ?? null)
            : null,
      };
    }
    if (!Number.isFinite(price) || price <= 0 || Number(l.price) !== price)
      throw Error(
        s.branchPricingVersion >= 123
          ? "Harga jual cabang berubah. Perbarui kasir dan masukkan kembali produk."
          : "Harga mengikuti master. Gunakan diskon dengan persetujuan owner",
      );
    if (l.lineDiscount) {
      out.lineDiscount = activeLineDiscount(s, { ...out, lineDiscount: l.lineDiscount });
      if (l.barcode) out.barcode = l.barcode;
    }
    return out;
  });
  return {
    storeId: p.storeId,
    date: p.date || today(),
    tableNo,
    note,
    lines,
    subtotal: netSubtotal(lines),
    ...(lines.some((line) => line.lineDiscount)
      ? { grossSubtotal: grossSubtotal(lines) }
      : {}),
  };
}
export function validateDiscountPolicy(discount) {
  const v = Number(discount?.value);
  if (
    !discount?.active ||
    !["percent", "amount", "per_kg"].includes(discount.kind) ||
    !Number.isFinite(v) ||
    v <= 0 ||
    (discount.kind === "percent" && v > 100)
  )
    throw Error("Diskon berubah atau tidak aktif");
  return v;
}
export function discountAmount(discount, subtotal) {
  const v = validateDiscountPolicy(discount);
  if (discount.kind === "per_kg") throw Error("Pilih diskon per kg pada baris produk.");
  return Math.min(
    subtotal,
    discount.kind === "percent" ? sumProducts([[subtotal, v, 0.01]]) : v,
  );
}
export const sameQuote = (a, b) => stable(a) === stable(b);
export function findDiscountApproval(s, quote, discountId) {
  return (s.cashierApprovals || [])
    .filter(
      (a) =>
        a.kind === "discount" &&
        a.requested_by === s.me?.id &&
        a.details.discountId === discountId &&
        sameQuote(a.details.quote, quote) &&
        new Date(a.expires_at) > new Date() &&
        a.status !== "used",
    )
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}
export function checkoutTotals(s, p) {
  const quote = cashierQuote(s, p);
  let discount = null,
    amount = 0;
  if (p.discountApprovalId) {
    const a = (s.cashierApprovals || []).find((a) => a.id === p.discountApprovalId);
    if (
      !a ||
      a.kind !== "discount" ||
      a.status !== "approved" ||
      a.requested_by !== s.me?.id ||
      new Date(a.expires_at) <= new Date() ||
      !sameQuote(a.details.quote, quote)
    )
      throw Error("Diskon belum disetujui owner, kedaluwarsa, atau pesanan berubah");
    const d = (s.discounts || []).find(
      (d) => d.id === a.details.discountId && d.version === a.details.version,
    );
    amount = discountAmount(d, quote.subtotal);
    discount = {
      ...a.details,
      approvalId: a.id,
      approvedBy: a.decided_by,
      approvedName: a.decided_name,
    };
    delete discount.quote;
  } else if (p.discountId || Number(p.discountAmount))
    throw Error("Diskon perlu persetujuan owner");
  const gross = quote.grossSubtotal ?? quote.subtotal;
  return {
    quote,
    subtotal: gross,
    discount,
    discountAmount: sumProducts([[gross], [-quote.subtotal], [amount]]),
    ...cashPaymentTotals(s, p, sumProducts([[quote.subtotal], [-amount]])),
  };
}
export function validPayment(p, total) {
  const paid = Number(p.paid);
  if (!isPaymentLabel(p.payment) || !Number.isFinite(paid) || paid < total)
    throw Error("Pembayaran belum sesuai total");
  if (p.payment !== "Tunai" && paid !== total)
    throw Error("Pembayaran non-tunai harus sesuai total");
  return paid;
}
