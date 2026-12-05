import { today } from "../sistem/core.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
import { transactions } from "../laporan/reports.mjs";

const sum = (values) => sumProducts(values.map((value) => [value]));
const amount = (value) => Number(value) || 0;
const unitName = (value) => String(value || "pcs").toLowerCase();
const unique = (rows) => [...new Map(rows.map((row) => [row.id, row])).values()];
const paidDirectSale = (row) =>
  [row.paymentStatus, row.payment_status, row.status].every(
    (status) => !status || status === "paid",
  );

export function canReadSettlement(state, storeId) {
  return (
    state.stores?.some((store) => store.id === storeId) &&
    (!state.access ||
      (state.me?.id &&
        (state.me.role === "owner" ||
          state.access.sell ||
          state.access.reports ||
          state.access.finance)))
  );
}

// Sales-by-business-date is a read-only report. Printing it never closes a
// shift, posts a sale, refunds a payment, or changes the settlement at an EDC.
export function dailySettlement(
  state,
  storeId,
  { date = today(), asOf = new Date().toISOString(), refreshed = false } = {},
) {
  if (!canReadSettlement(state, storeId)) throw Error("Akses settlement tidak tersedia.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(asOf)))
    throw Error("Tanggal settlement tidak valid.");
  const allCashiers =
    !state.access ||
    state.me?.role === "owner" ||
    !!(state.access.reports || state.access.finance);
  const visible = (row) => allCashiers || row.cashierId === state.me?.id;
  // The server only exposes legacy direct sales to report readers. Wholesale
  // invoices use the same sales array, but belong to the separate invoice report.
  const directSales =
    !state.access || state.me?.role === "owner" || !!state.access.reports;
  const orders = unique((state.orders || []).filter((row) => row.store_id === storeId));
  const orderIds = new Set(orders.map((row) => row.id));
  const sales = unique(
    (directSales ? state.sales || [] : []).filter(
      (row) =>
        row.storeId === storeId &&
        !orderIds.has(row.id) &&
        row.sourceType !== "wholesale" &&
        paidDirectSale(row),
    ),
  );
  const source = {
    ...state,
    orders: orders.filter(visible),
    sales: sales.filter(visible),
  };
  const rows = transactions(source).filter((row) => row.date === date);
  const products = new Map(),
    payments = new Map(),
    units = new Map();
  let gross = 0,
    pendingCount = 0;
  const pendingAmounts = [];
  for (const row of rows) {
    gross = sum([
      gross,
      row.order?.subtotal ?? sum(row.lines.map((line) => amount(line.total))),
    ]);
    if (row.order?.localSync && row.order.localSync !== "synced") {
      pendingCount++;
      pendingAmounts.push(row.total);
    }
    const method = row.payment || "Belum tercatat";
    const payment = payments.get(method) || { name: method, count: 0, total: 0 };
    payment.count++;
    payment.total = sum([payment.total, row.total]);
    payments.set(method, payment);
    for (const line of row.lines) {
      const unit = unitName(line.unit),
        key = `${line.productId}|${unit}`;
      const product = products.get(key) || {
        id: line.productId,
        name: line.name,
        unit,
        qty: 0,
        kg: 0,
        pieces: 0,
        revenue: 0,
      };
      product.qty = sum([product.qty, amount(line.qty)]);
      product.kg = sum([product.kg, amount(line.kg)]);
      product.pieces = sum([product.pieces, amount(line.pieces)]);
      product.revenue = sum([product.revenue, amount(line.revenue)]);
      products.set(key, product);
      units.set(unit, sum([units.get(unit) || 0, amount(line.qty)]));
    }
  }
  const voided = [
    ...source.orders.filter(
      (row) =>
        row.status === "cancelled" &&
        row.payment_status === "refunded" &&
        (row.paid_date || row.business_date) === date,
    ),
    ...source.sales.filter((row) => row.voided && row.date === date),
  ];
  const total = sum(rows.map((row) => row.total)),
    rounding = sum(rows.map((row) => row.rounding));
  return {
    date,
    asOf,
    store: state.stores.find((store) => store.id === storeId),
    cashier: allCashiers ? "Semua kasir" : state.me?.name || "Kasir saya",
    sourceLabel: directSales
      ? "Transaksi kasir dan penjualan langsung"
      : "Transaksi kasir",
    demo: !!state.stockDemo,
    provisional: !refreshed || pendingCount > 0,
    refreshed,
    pendingCount,
    pendingTotal: sum(pendingAmounts),
    count: rows.length,
    productCount: new Set([...products.values()].map((product) => product.id)).size,
    products: [...products.values()].sort(
      (a, b) => a.name.localeCompare(b.name, "id") || a.unit.localeCompare(b.unit),
    ),
    units: [...units]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([unit, qty]) => ({
        unit,
        qty,
      })),
    fruitKg: sum([...products.values()].map((product) => product.kg)),
    fruitPieces: sum([...products.values()].map((product) => product.pieces)),
    payments: [...payments.values()].sort((a, b) => a.name.localeCompare(b.name)),
    gross,
    discounts: sum([gross, rounding, -total]),
    rounding,
    total,
    voidCount: voided.length,
    voidTotal: sum(voided.map((row) => amount(row.total))),
  };
}
