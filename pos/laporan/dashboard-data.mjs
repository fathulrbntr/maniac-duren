// Read-only dashboard summaries use the same paid transactions as Laporan.
import { today } from "../sistem/core.mjs";
import { salesReport, periodRange, transactions } from "./reports.mjs";
import { posCategories, inPosCategory } from "../produk/pos-categories.mjs";
const number = (v) => Number(v) || 0;
const dayMs = 86400000;
const shift = (day, days) =>
  new Date(Date.parse(day + "T00:00:00Z") + days * dayMs).toISOString().slice(0, 10);
export function validDashboardDates(from, to) {
  const valid = (d) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d || "") &&
    Number.isFinite(Date.parse(d + "T00:00:00Z")) &&
    new Date(d + "T00:00:00Z").toISOString().slice(0, 10) === d;
  return valid(from) && valid(to) && from <= to && to <= today();
}
export function dashboardRange(period, custom = {}, day = today()) {
  if (period === "custom" && validDashboardDates(custom.from, custom.to))
    return { from: custom.from, to: custom.to };
  if (["yesterday", "last7", "last30"].includes(period)) return periodRange(period, day);
  if (["week", "month"].includes(period)) return { ...periodRange(period, day), to: day };
  return { from: day, to: day };
}
export function dashboardTabs(s, workspace) {
  const a = s.access,
    can = (...keys) => !a || keys.some((k) => a[k]);
  return [
    [
      "transactions",
      "Penjualan",
      can("reports") || (workspace === "store" && can("sell")),
    ],
    [
      "stock",
      "Stok",
      can("stock", "trace", "produce") ||
        (workspace === "store" && can("viewStock", "receive")),
    ],
    ["suppliers", "Supplier", can("reports")],
    ["reject", "Reject", can("waste", "trace", "finance")],
    [
      "customers",
      "Customer",
      workspace !== "store" && can("finance") && !(s.pettyCashVersion >= 130),
    ],
  ].filter((x) => x[2]);
}
export const transactionStamp = (t) =>
  t.order?.paid_at ||
  t.paid_at ||
  t.order?.created_at ||
  t.created_at ||
  t.createdAt ||
  "";
export function salesTimeline(tx, range) {
  const hourly = range.from === range.to,
    days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / dayMs) + 1,
    step = Math.max(1, Math.ceil(days / 12));
  const bins = hourly
    ? Array.from({ length: 6 }, (_, i) => ({
        label: String(i * 4).padStart(2, "0"),
        detail: `${String(i * 4).padStart(2, "0")}:00–${String(i * 4 + 3).padStart(2, "0")}:59 WIB`,
        total: 0,
        count: 0,
      }))
    : Array.from({ length: Math.ceil(days / step) }, (_, i) => {
        const from = shift(range.from, i * step),
          to = shift(range.from, Math.min(days - 1, (i + 1) * step - 1));
        return {
          from,
          to,
          label: from.slice(8) + "/" + from.slice(5, 7),
          detail: from === to ? from : from + " – " + to,
          total: 0,
          count: 0,
        };
      });
  const unknown = { total: 0, count: 0 };
  for (const t of tx) {
    let index;
    if (hourly) {
      const stamp = transactionStamp(t);
      if (stamp && Number.isFinite(Date.parse(stamp))) {
        const dt = new Date(Date.parse(stamp) + 7 * 3600000);
        if (dt.toISOString().slice(0, 10) === t.date)
          index = Math.floor(dt.getUTCHours() / 4);
      }
    } else
      index = Math.floor((Date.parse(t.date) - Date.parse(range.from)) / dayMs / step);
    const bucket = bins[index] || unknown;
    bucket.total += t.total;
    bucket.count++;
  }
  return { bins, unknown, hourly, step };
}
export function dashboardSales(s, f) {
  // Restrict even an all-store filter to the outlets returned for this account.
  const allowed = new Set(s.stores.map((x) => x.id));
  const source = {
    ...s,
    orders: (s.orders || []).filter((x) => allowed.has(x.store_id)),
    sales: (s.sales || []).filter((x) => allowed.has(x.storeId)),
  };
  const report = salesReport(source, f),
    paymentMap = new Map(
      ["Tunai", "QRIS", "Transfer"].map((name) => [name, { name, total: 0, count: 0 }]),
    );
  const products = new Map(),
    catalog = new Map(s.products.map((x) => [x.id, x]));
  for (const t of report.tx) {
    const name = String(t.payment || "Belum tercatat").trim() || "Belum tercatat",
      p = paymentMap.get(name) || { name, total: 0, count: 0 };
    p.total += t.total;
    p.count++;
    paymentMap.set(name, p);
  }
  for (const r of report.products) {
    const p = products.get(r.id) || {
      id: r.id,
      name: r.name,
      product: catalog.get(r.id),
      revenue: 0,
      units: new Map(),
    };
    p.revenue += r.revenue;
    p.units.set(r.unit, (p.units.get(r.unit) || 0) + r.qty);
    products.set(r.id, p);
  }
  const suppliers = new Map();
  for (const r of report.suppliers) {
    const key = r.supplierId
        ? "supplier:" + r.supplierId
        : r.openingStock
          ? "opening"
          : "unknown",
      row = suppliers.get(key) || {
        id: r.supplierId || "",
        openingStock: r.openingStock,
        name: r.name,
        revenue: 0,
        methods: new Set(),
      };
    row.revenue += r.revenue;
    row.methods.add(r.method);
    suppliers.set(key, row);
  }
  return {
    ...report,
    payments: [...paymentMap.values()],
    topProducts: [...products.values()]
      .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name))
      .slice(0, 5),
    supplierRows: [...suppliers.values()].sort((a, b) => b.revenue - a.revenue),
    timeline: salesTimeline(report.tx, f),
  };
}
export const stockCategoryButtons = [
  ["all", "Semua"],
  ["buah", "Buah"],
  ["durpas", "Durpas"],
  ["coral", "Coral"],
  ["makanan", "Makanan"],
  ["minuman", "Minuman"],
  ["dessert", "Dessert"],
];
export const stockSortOptions = {
  ready: "Tersedia dulu",
  az: "Nama A–Z",
  za: "Nama Z–A",
  "qty-desc": "Stok terbanyak",
  "qty-asc": "Stok tersedikit",
};
const stockCategoryKey = (name) => {
  const key = String(name || "")
    .trim()
    .toLocaleLowerCase("id-ID");
  return key === "makan" ? "makanan" : key;
};
export function filterDashboardStock(
  s,
  summary,
  { category = "all", sort = "ready" } = {},
) {
  if (!stockCategoryButtons.some(([key]) => key === category)) category = "all";
  if (!Object.hasOwn(stockSortOptions, sort)) sort = "ready";
  const ids = posCategories(s)
    .filter((c) => stockCategoryKey(c.name) === category)
    .map((c) => c.id);
  const rows = summary.rows.filter(
    (r) => category === "all" || ids.some((id) => inPosCategory(s, r.product, id)),
  );
  const byName = (a, b) =>
    a.name.localeCompare(b.name, "id", { numeric: true, sensitivity: "base" }) ||
    String(a.id).localeCompare(String(b.id));
  const unitOrder = ["kg", "g", "ml", "pcs", "porsi"];
  const byUnit = (a, b) => {
    const rank = (u) => (unitOrder.includes(u) ? unitOrder.indexOf(u) : unitOrder.length);
    return rank(a.unit) - rank(b.unit) || a.unit.localeCompare(b.unit, "id");
  };
  rows.sort((a, b) =>
    sort === "az"
      ? byName(a, b)
      : sort === "za"
        ? -byName(a, b)
        : sort === "ready"
          ? Number(b.qty > 0) - Number(a.qty > 0) || byName(a, b)
          : byUnit(a, b) ||
            (sort === "qty-desc" ? b.qty - a.qty : a.qty - b.qty) ||
            byName(a, b),
  );
  const units = new Map();
  for (const row of rows) units.set(row.unit, (units.get(row.unit) || 0) + row.qty);
  return { rows, units, category, sort };
}
export function dashboardStock(s, store) {
  const allowed = new Set(s.stores.map((x) => x.id)),
    rows = new Map(
      s.products
        .filter((p) => p.itemType !== "recipe")
        .map((p) => [
          p.id,
          {
            id: p.id,
            name: p.name,
            product: p,
            qty: 0,
            pieces: 0,
            reject: 0,
            unit: p.stockUnit === "kg_butir" ? "kg" : p.stockUnit || "pcs",
          },
        ]),
    );
  for (const l of [...(s.lots || []), ...(s.unitLots || [])]) {
    if (!allowed.has(l.storeId) || (store && l.storeId !== store)) continue;
    const row = rows.get(l.productId);
    if (!row) continue;
    row.qty += number(l.kg ?? l.qty);
    row.pieces += number(l.pieces);
    if (l.quality === "reject") row.reject += number(l.kg);
  }
  const values = [...rows.values()],
    units = new Map();
  for (const r of values) units.set(r.unit, (units.get(r.unit) || 0) + r.qty);
  return {
    rows: values.sort(
      (a, b) => (a.qty > 0) - (b.qty > 0) || a.name.localeCompare(b.name),
    ),
    available: values.filter((r) => r.qty > 0).length,
    empty: values.filter((r) => r.qty <= 0).length,
    units,
  };
}
function rejectHistory(s) {
  const seen = new Set((s.rejectRecords || []).map((r) => r.id));
  return [
    ...(s.rejectRecords || []),
    ...(s.wasteRuns || [])
      .filter((r) => !seen.has(r.id))
      .map((r) => ({ ...r, kind: "legacy" })),
  ];
}

export function locationFruitStock(s) {
  const rows = new Map(
    (s.locations || s.stores || []).map((location) => [
      location.id,
      {
        location,
        readyKg: 0,
        readyPieces: 0,
        rejectKg: 0,
        rejectPieces: 0,
        soldKg: 0,
        soldPieces: 0,
        durpas500: 0,
        durpas1000: 0,
        coral: 0,
        skinKg: 0,
      },
    ]),
  );
  for (const lot of s.lots || []) {
    const row = rows.get(lot.storeId);
    if (!row) continue;
    if (lot.quality === "ready") {
      row.readyKg += number(lot.kg);
      row.readyPieces += number(lot.pieces);
    } else if (lot.quality === "reject") {
      row.rejectKg += number(lot.kg);
      row.rejectPieces += number(lot.pieces);
    }
  }
  for (const tx of transactions(s)) {
    const row = rows.get(tx.storeId);
    if (!row) continue;
    for (const line of tx.lines) {
      // Legacy sales and dispatched wholesale invoices contain whole fruit lines only.
      if (tx.kind !== "sale" && line.itemType !== "fruit") continue;
      row.soldKg += number(line.kg);
      row.soldPieces += number(line.pieces);
    }
  }
  for (const record of rejectHistory(s)) {
    const row = rows.get(record.storeId);
    if (!row || record.voided || !["direct", "process", "legacy"].includes(record.kind))
      continue;
    for (const output of record.outputs || []) {
      if (["durpas500", "durpas1000", "coral"].includes(output.key))
        row[output.key] += number(output.qty);
    }
    // A run with zero output discarded the whole fruit; it does not measure peel.
    if (record.outputKg > 0) row.skinKg += number(record.lossKg);
  }
  return [...rows.values()];
}

export function dashboardRejects(s, f) {
  const allowed = new Set(s.stores.map((x) => x.id));
  const rows = rejectHistory(s)
    .filter(
      (r) =>
        !r.voided &&
        allowed.has(r.storeId) &&
        (!f.store || r.storeId === f.store) &&
        r.date >= f.from &&
        r.date <= f.to,
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    rows,
    markedKg: rows
      .filter((r) => ["mark", "direct"].includes(r.kind))
      .reduce((a, r) => a + number(r.markedKg ?? r.kg), 0),
    processedKg: rows
      .filter((r) => ["direct", "process", "legacy"].includes(r.kind))
      .reduce((a, r) => a + number(r.kg), 0),
  };
}
export function dashboardCustomers(s, tx) {
  const paid = new Map(tx.map((t) => [t.kind + ":" + t.id, t])),
    matched = new Set(),
    customers = new Map();
  for (const d of s.documents || []) {
    if (d.kind !== "INV" || d.status !== "issued") continue;
    const key = d.source_type + ":" + d.source_id,
      t = paid.get(key),
      name = String(d.party || d.body?.party || "").trim();
    if (!t || d.store_id !== t.storeId || !name || matched.has(key)) continue;
    matched.add(key);
    const identity = name.toLocaleLowerCase("id-ID"),
      row = customers.get(identity) || { name, count: 0, total: 0 };
    row.count++;
    row.total += t.total;
    customers.set(identity, row);
  }
  return {
    rows: [...customers.values()].sort((a, b) => b.total - a.total),
    matched: matched.size,
    anonymous: tx.length - matched.size,
  };
}
