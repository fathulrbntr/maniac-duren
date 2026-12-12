import { sumProducts } from "../sistem/decimal-totals.mjs";

export const cashRoundingVersion = 153;
export const cashRoundingAvailable = (state) =>
  state.cashRoundingVersion >= cashRoundingVersion;

// Only a newly confirmed cash payment opts in. Replaying an older payload must
// retain its original amount even after the server advertises this capability.
export function cashPaymentTotals(state, payment, total) {
  const before = Number(total);
  if (!Number.isFinite(before) || before < 0) throw Error("Total tidak valid");
  if (!Object.hasOwn(payment, "cashDown500")) return { total: before };
  if (payment.cashDown500 !== true || payment.payment !== "Tunai")
    throw Error("Pembulatan Rp. 500,00 hanya untuk pembayaran tunai");
  if (!cashRoundingAvailable(state))
    throw Error("Pembaruan pembulatan tunai belum tersedia. Muat ulang POS.");
  const rounded = Math.floor(before / 500) * 500;
  return {
    total: rounded,
    cashRounding: sumProducts([[rounded], [-before]]),
    cashRoundingRule: "down500",
  };
}

export function cashRoundingFields(totals) {
  return totals.cashRoundingRule === "down500"
    ? {
        cash_rounding: totals.cashRounding,
        cash_rounding_rule: totals.cashRoundingRule,
      }
    : {};
}

// Reports read the recorded adjustment; they never reprice historical sales.
export function storedCashRounding(order) {
  const amount = Number(order?.cash_rounding ?? 0);
  return Number.isFinite(amount) && amount <= 0 ? amount : 0;
}
