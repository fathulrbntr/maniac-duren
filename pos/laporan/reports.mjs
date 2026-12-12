import {
  grossSubtotal,
  lineNet,
  productDiscountAmount,
} from "../cashier/line-discounts.mjs";
import { storedCashRounding } from "../cashier/cash-rounding.mjs";
import { sumProducts } from "../sistem/decimal-totals.mjs";
import { invoiceDate } from "../sistem/warehouse-workflow.mjs";
import { batchLocationRows, transferStatus } from "../sistem/warehouse-flow.mjs";
import { fruitStatus } from "../perangkat/scale-label.mjs";
import { batchProfit } from "../inventory/batch-profit.mjs";
import { batchMetrics, batchStockCosts } from "../inventory/batch-metrics.mjs";
// One read-only reporting model shared by screen, Excel and PDF.
import {
  batchOutputSummary,
  batchReports,
  filteredBatches,
} from "../inventory/batch-report.mjs";
import { cost, complete, sources, financialSummary } from "../transaksi/finance.mjs";
export const label = (s, key, id) =>
  s[key]?.find((x) => x.id === id)?.name || "Belum terpetakan";
export const isPaid = (o) =>
  o.status !== "cancelled" &&
  (o.payment_status === "paid" || (!o.payment_status && o.status === "paid"));
const n = (v) => Number(v) || 0;
const within = (d, f) => !!d && d >= f.from && d <= f.to;
const scope = (st, f) => !f.store || st === f.store;
export { filterDateRange as periodRange } from "../sistem/filter-dates.mjs";
export function transactions(s) {
  const rows = (s.orders || []).filter(isPaid).map((o) => ({
    id: o.id,
    date: o.paid_date || o.business_date,
    storeId: o.store_id,
    total: n(o.total),
    payment: o.payment,
    kind: "order",
    order: o,
    lines: o.lines.map((l) => ({
      ...l,
      name: l.name || label(s, "products", l.productId),
      total: lineNet(l),
    })),
  }));
  const seen = new Set((s.orders || []).map((o) => o.id));
  for (const sale of s.sales || [])
    if (!sale.voided && !seen.has(sale.id)) {
      seen.add(sale.id);
      rows.push({
        ...sale,
        kind: "sale",
        lines: sale.lines.map((l) => ({
          ...l,
          name: l.name || label(s, "products", l.productId),
          qty: l.kind === "unit" ? n(l.qty) : l.unit === "KG" ? n(l.kg) : n(l.pieces),
          unit: l.kind === "unit" ? l.unit : l.unit === "KG" ? "kg" : "butir",
        })),
      });
    }
  for (const t of rows) {
    t.rounding = storedCashRounding(t.order || t);
    const gross = t.lines.reduce((a, l) => a + n(l.total), 0);
    let allocated = 0;
    t.lines = t.lines.map((l, i) => {
      const revenue =
        i === t.lines.length - 1
          ? t.total - allocated
          : gross
            ? Math.round(((t.total * n(l.total)) / gross) * 100) / 100
            : 0;
      allocated += revenue;
      return { ...l, revenue };
    });
  }
  return rows;
}
export function cashierTransactions(s, store) {
  const visible = (row) =>
    !s.access || s.access.reports || (s.me?.id && row.cashierId === s.me.id);
  const orders = (s.orders || []).filter((o) => o.store_id === store);
  const orderIds = new Set(orders.map((o) => o.id));
  return transactions({
    ...s,
    orders: orders.filter(visible),
    sales: (s.sales || []).filter(
      (r) => r.storeId === store && !orderIds.has(r.id) && visible(r),
    ),
  });
}
export function salesReport(s, f, { traceSuppliers = false } = {}) {
  const locations = new Set((s.stores || []).map((store) => store.id));
  const tx = transactions(s).filter(
      (t) => locations.has(t.storeId) && scope(t.storeId, f) && within(t.date, f),
    ),
    products = new Map(),
    stores = new Map(),
    days = new Map(),
    suppliers = new Map(),
    payments = new Map();
  const lots = new Map(
    [...(s.lots || []), ...(s.unitLots || [])].map((lot) => [lot.id, lot]),
  );
  const allocations = [];
  const supplier = (
    transaction,
    line,
    key,
    amount,
    method,
    openingStockId,
    origins = [],
  ) => {
    const openingStock = !key && !!openingStockId;
    const origin = key ? "supplier:" + key : openingStock ? "opening" : "unknown";
    const k = origin + "|" + method;
    const r = suppliers.get(k) || {
      supplierId: key,
      openingStock,
      name: key
        ? label(s, "suppliers", key)
        : openingStock
          ? "Stok awal"
          : "Belum terpetakan",
      method,
      revenue: 0,
    };
    r.revenue += amount;
    suppliers.set(k, r);
    if (traceSuppliers)
      allocations.push({
        transaction,
        line,
        supplier: r.name,
        supplierId: r.supplierId || "",
        method,
        amount,
        roots: [...new Set(origins.map((x) => x.rootLotId).filter(Boolean))].join(", "),
      });
  };
  for (const t of tx) {
    const key = t.payment || "Tidak tercatat",
      pay = payments.get(key) || { name: key, total: 0, count: 0 };
    pay.total += t.total;
    pay.count++;
    payments.set(key, pay);
    const st = stores.get(t.storeId) || {
      id: t.storeId,
      name: label(s, "stores", t.storeId),
      total: 0,
      count: 0,
    };
    st.total += t.total;
    st.count++;
    stores.set(t.storeId, st);
    const day = days.get(t.date) || { date: t.date, total: 0, count: 0 };
    day.total += t.total;
    day.count++;
    days.set(t.date, day);
    const items = t.lines.length
      ? t.lines
      : [
          {
            name: "Transaksi tanpa rincian produk",
            unit: "—",
            revenue: t.total,
          },
        ];
    for (const l of items) {
      const unit = l.unit === "KG" ? "kg" : l.unit === "BUTIR" ? "butir" : l.unit;
      const key = l.productId + "|" + unit,
        r = products.get(key) || {
          id: l.productId,
          name: l.name,
          unit,
          qty: 0,
          kg: 0,
          pieces: 0,
          revenue: 0,
        };
      r.qty += n(l.qty);
      r.kg += n(l.kg);
      r.pieces += n(l.pieces);
      r.revenue += l.revenue;
      products.set(key, r);
      const lot = lots.get(l.lotId);
      if ((t.kind === "sale" && l.kind !== "unit") || l.itemType === "fruit") {
        const ancestry = sources(s, l.lotId, n(l.kg), undefined, traceSuppliers);
        supplier(
          t,
          l,
          l.supplierId || lot?.supplierId,
          l.revenue,
          "Langsung",
          ancestry.every((x) => x.openingStockId) ? ancestry[0]?.openingStockId : null,
          ancestry,
        );
        continue;
      }
      const consumption =
        t.kind === "sale" && l.kind === "unit"
          ? [{ lotId: l.lotId, qty: n(l.qty) }]
          : (t.order?.consumption || []).filter((c) => c.lineId === l.lineId);
      const origins = consumption.flatMap((c) =>
        sources(s, c.lotId, n(c.qty), undefined, traceSuppliers),
      );
      if (!consumption.length || !origins.length) {
        supplier(t, l, null, l.revenue, "Belum terpetakan");
        continue;
      }
      const ids = new Set(
        origins.map((x) => x.supplierId || (x.openingStockId ? "opening" : null)),
      );
      if (
        l.itemType !== "recipe" &&
        ids.size === 1 &&
        (origins[0].supplierId || origins[0].openingStockId)
      ) {
        supplier(
          t,
          l,
          origins[0].supplierId,
          l.revenue,
          "Langsung",
          origins[0].openingStockId,
          origins,
        );
        continue;
      }
      const base = origins.reduce((a, x) => a + n(x.cost), 0);
      if (base <= 0 || origins.some((x) => x.cost == null)) {
        supplier(t, l, null, l.revenue, "Belum terpetakan");
        continue;
      }
      let part = 0;
      origins.forEach((x, i) => {
        const amount =
          i === origins.length - 1
            ? l.revenue - part
            : Math.round(((l.revenue * n(x.cost)) / base) * 100) / 100;
        part += amount;
        supplier(t, l, x.supplierId, amount, "Alokasi bahan", x.openingStockId, [x]);
      });
    }
  }
  return {
    tx,
    allocations,
    payments: [...payments.values()].sort((a, b) => b.total - a.total),
    total: tx.reduce((a, t) => a + t.total, 0),
    rounding: sumProducts(tx.map((t) => [t.rounding])),
    products: [...products.values()].sort((a, b) => b.revenue - a.revenue),
    stores: [...stores.values()].sort((a, b) => b.total - a.total),
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    suppliers: [...suppliers.values()].sort((a, b) => b.revenue - a.revenue),
  };
}
export function deliveryReport(s, f) {
  const notes = new Map(
    (s.branchNotes || [])
      .filter((note) => note.transferId)
      .map((note) => [note.transferId, note.number]),
  );
  const noteIds = new Map((s.branchNotes || []).map((note) => [note.id, note.number]));
  const rows = [];
  const counts = { in_transit: 0, received: 0, cancelled: 0 };
  const query = (f.query || "").trim().toLowerCase();
  for (const transfer of s.transfers || []) {
    const sent = invoiceDate(transfer.createdAt);
    if (
      !within(sent, f) ||
      (f.store && transfer.sourceId !== f.store && transfer.targetId !== f.store)
    )
      continue;
    const status = transfer.status;
    if (f.status && status !== f.status) continue;
    const row = {
      id: transfer.id,
      sent,
      received: invoiceDate(transfer.receivedAt),
      note:
        notes.get(transfer.id) ||
        noteIds.get(transfer.branchNoteId) ||
        transfer.noteNumber ||
        "",
      document: transfer.deliveryNo,
      origin: transfer.origin?.name || label(s, "stores", transfer.sourceId),
      destination: transfer.destination?.name || label(s, "stores", transfer.targetId),
      status: transferStatus[status] || "Perlu diperiksa",
    };
    if (
      query &&
      ![row.document, row.note, row.origin, row.destination].some((v) =>
        v?.toLowerCase().includes(query),
      )
    )
      continue;
    if (Object.hasOwn(counts, status)) counts[status]++;
    rows.push(row);
  }
  rows.sort(
    (a, b) =>
      b.sent.localeCompare(a.sent) ||
      String(b.document).localeCompare(String(a.document)),
  );
  const sheet = {
    name: "Pengiriman",
    headers: [
      "Dikirim",
      "Surat jalan",
      "Nota transfer",
      "Asal",
      "Tujuan",
      "Status saat ini",
      "Diterima",
    ],
    rows: rows.map((r) => [
      r.sent,
      r.document || r.id,
      r.note,
      r.origin,
      r.destination,
      r.status,
      r.received,
    ]),
  };
  const byId = new Map((s.transfers || []).map((t) => [t.id, t]));
  const goods = {
    name: "Barang dikirim",
    headers: [
      "Surat jalan",
      "Produk",
      "Batch asal",
      "Jumlah",
      "Satuan",
      "Kg aktual",
      "Butir",
    ],
    rows: [],
  };
  const scans = {
    name: "Barcode kiriman",
    headers: [
      "Surat jalan",
      "Barcode",
      "Produk",
      "Batch asal",
      "Batch tujuan",
      "Kg aktual",
      "Pemeriksaan",
    ],
    rows: [],
  };
  for (const row of rows) {
    const t = byId.get(row.id),
      ref = row.document || row.id;
    for (const l of t.lines || [])
      goods.rows.push([
        ref,
        l.productName || label(s, "products", l.productId),
        l.sourceLotId || "",
        l.qty ?? "",
        l.unit || "",
        l.kg ?? "",
        l.pieces ?? "",
      ]);
    for (const i of t.items || [])
      scans.rows.push([
        ref,
        i.barcode,
        label(s, "products", i.productId),
        i.sourceLotId || "",
        i.targetLotId || "",
        i.grams == null ? "" : i.grams / 1000,
        i.scannedAt ? "Sudah dipindai" : "Belum ada scan penerimaan",
      ]);
  }
  return { sheet, counts, sources: [goods, scans] };
}
export function expenseReport(s, f) {
  const rows = [];
  for (const l of [...(s.lots || []), ...(s.unitLots || [])]) {
    if (
      l.sourceLotId ||
      l.kind === "opening" ||
      !scope(l.storeId, f) ||
      !within(l.date, f) ||
      (l.receivedQty !== undefined && l.kind !== "purchase")
    )
      continue;
    const cost =
      l.totalCost ??
      (l.unitCost == null ? null : n(l.receivedQty ?? l.receivedKg) * n(l.unitCost));
    rows.push({
      id: l.id,
      date: l.date,
      storeId: l.storeId,
      category: "Pembelian barang",
      description: label(s, "products", l.productId),
      supplier: label(s, "suppliers", l.supplierId),
      amount: cost,
      reference: l.note || "",
      kind: "purchase",
    });
  }
  for (const x of s.expenses || [])
    if (!x.voided && scope(x.store_id, f) && within(x.date, f))
      rows.push({ ...x, storeId: x.store_id, kind: "expense" });
  return {
    rows: rows.sort((a, b) => b.date.localeCompare(a.date)),
    purchases: rows
      .filter((x) => x.kind === "purchase")
      .reduce((a, x) => a + n(x.amount), 0),
    operating: rows
      .filter((x) => x.kind === "expense")
      .reduce((a, x) => a + n(x.amount), 0),
    unknown: rows.filter((x) => x.amount == null).length,
    total: rows.reduce((a, x) => a + n(x.amount), 0),
  };
}
const actionLabels = {
  transfer_dispatch: "Dikirim dari lokasi asal",
  wholesale_sale: "Penjualan grosir",
  transfer_receive: "Diterima toko",
  transfer_cancel: "Pengiriman dibatalkan",
  receipt: "Barang datang",
  unit_receipt: "Barang datang",
  opening: "Stok awal",
  opening_stock_create: "Stok awal",
  opening_stock_void: "Pembatalan stok awal",
  opening_stock_supplier: "Koreksi supplier stok awal",
  movement: "Transfer",
  unit_transfer: "Transfer",
  sale: "Terjual",
  order_create: "Terjual",
  order_direct: "Terjual",
  order_start: "Terjual / bahan pesanan",
  void: "Retur penjualan",
  order_void: "Retur / waste",
  order_void_stock_correct: "Koreksi stok void",
  reject_mark: "Reject",
  reject_process: "Olah reject",
  reject_coral: "Olah Coral",
  reject_loss: "Waste",
  inventory_loss: "Waste / susut",
  stock_opname_approve: "Penyesuaian stock opname",
  produce: "Produksi",
  production_void: "Batal produksi",
  reject_void: "Batal reject",
  waste_process: "Olah reject",
  recover: "Olah reject",
};
// One reject_mark can contain three fruit movements: -source, +reject,
// and -reject when processed immediately. Only -source marks new reject.
// Metadata wins over the lot's current quality; journal quality is the fallback.
function rejectMovement(j, events, lotById, records, voids) {
  const q = n(j.qty),
    event = events.get(j.event_id),
    undo = j.action === "reject_void";
  if (!["reject_mark", "reject_process", "reject_void"].includes(j.action))
    return { delta: 0, label: actionLabels[j.action] || j.action };
  const record = undo
    ? voids.get(j.event_id) || records.get(event?.payload?.recordId)
    : records.get(j.event_id);
  const original = undo ? events.get(record?.id || event?.payload?.recordId) : event;
  const payload = original?.payload || {},
    action = undo ? original?.action : j.action;
  const isMark = ["mark", "direct"].includes(record?.kind) || action === "reject_mark";
  const isProcess = record?.kind === "process" || action === "reject_process";
  const source = record?.sourceLotId || payload.sourceLotId,
    target = record?.rejectLotId || payload.rejectLotId;
  const lot = lotById.get(j.lot_id),
    quality = j.quality ?? lot?.quality;
  const isSource = source ? j.lot_id === source : ["ready", "unripe"].includes(quality);
  const isReject = target ? j.lot_id === target : quality === "reject";
  if (isMark) {
    if (isSource && (undo ? q > 0 : q < 0))
      return {
        delta: -q,
        label: undo ? "Batal penandaan reject" : "Ditandai reject (stok asal)",
      };
    if (isReject)
      return {
        delta: 0,
        label: undo
          ? q < 0
            ? "Batal masuk stok reject"
            : "Bahan olahan kembali ke reject"
          : q > 0
            ? "Masuk stok reject"
            : "Reject dipakai untuk olahan",
      };
    if (undo ? q < 0 : q > 0)
      return {
        delta: 0,
        label: undo ? "Batal hasil olahan reject" : "Hasil olahan reject",
      };
    return { delta: 0, label: "Reject — periksa asal pergerakan", unknown: true };
  }
  if (isProcess)
    return {
      delta: 0,
      label: undo
        ? q > 0
          ? "Bahan olahan kembali ke reject"
          : "Batal hasil olahan reject"
        : q < 0
          ? "Reject dipakai untuk olahan"
          : "Hasil olahan reject",
    };
  return {
    delta: 0,
    label: actionLabels[j.action] || j.action,
    unknown: undo && !record && !original,
  };
}
export function stockReport(s, f) {
  const events = new Map((s.events || []).map((x) => [x.id, x])),
    lots = [...(s.lots || []), ...(s.unitLots || [])],
    groups = new Map(),
    details = [];
  const lotById = new Map(lots.map((l) => [l.id, l])),
    records = new Map((s.rejectRecords || []).map((r) => [r.id, r])),
    voids = new Map(
      (s.rejectRecords || []).filter((r) => r.voidEventId).map((r) => [r.voidEventId, r]),
    );
  let rejectUnclassified = 0;
  const row = (productId, storeId, unit) => {
    const key = [productId, storeId, unit].join("|");
    if (!groups.has(key))
      groups.set(key, {
        productId,
        storeId,
        name: label(s, "products", productId),
        store: label(s, "stores", storeId),
        unit,
        opening: 0,
        incoming: 0,
        sold: 0,
        rejected: 0,
        loss: 0,
        transferIn: 0,
        transferOut: 0,
        other: 0,
        closing: 0,
        current: 0,
        rejectCurrent: 0,
        pieces: 0,
      });
    return groups.get(key);
  };
  const journal = (s.journal || []).map((j) => ({
    ...j,
    date: j.date || events.get(j.event_id)?.business_date || "",
    action: j.action || events.get(j.event_id)?.action || "unknown",
  }));
  const recordedLots = new Set(journal.map((j) => j.lot_id));
  const positiveLots = new Set(journal.filter((j) => j.qty > 0).map((j) => j.lot_id));
  // Older lots might precede the stock journal. Backfill only missing receipt entries.
  for (const l of lots) {
    if (!scope(l.storeId, f)) continue;
    const unit = l.kg !== undefined ? "kg" : l.unit;
    const r = row(l.productId, l.storeId, unit);
    r.current += n(l.kg ?? l.qty);
    r.pieces += n(l.pieces);
    if (l.quality === "reject") r.rejectCurrent += n(l.kg);
    if (!positiveLots.has(l.id)) {
      const movement = (s.movements || []).find((m) => m.id === l.id),
        date = movement?.date || l.date;
      journal.push({
        lot_id: l.id,
        product_id: l.productId,
        store_id: l.storeId,
        supplier_id: l.supplierId,
        qty: n(l.receivedKg ?? l.receivedQty),
        pieces: n(l.receivedPieces),
        unit,
        date,
        action: l.sourceLotId
          ? "movement"
          : l.kind === "opening"
            ? "opening"
            : l.kg !== undefined || l.kind === "purchase"
              ? "receipt"
              : "opening",
      });
    }
  }
  for (const j of journal) {
    if (!scope(j.store_id, f)) continue;
    const r = row(j.product_id, j.store_id, j.unit),
      q = n(j.qty);
    if (j.date > f.to) r.closing -= q;
    if (within(j.date, f)) {
      let bucket = "other";
      if (["receipt", "unit_receipt"].includes(j.action))
        bucket = q > 0 ? "incoming" : "other";
      else if (
        ["opening", "opening_stock_create", "opening_stock_void"].includes(j.action)
      )
        bucket = "incoming";
      else if (j.action === "transfer_dispatch" || j.action === "transfer_cancel")
        bucket = "transferOut";
      else if (j.action === "transfer_receive") bucket = "transferIn";
      else if (["movement", "unit_transfer"].includes(j.action))
        bucket = q > 0 ? "transferIn" : "transferOut";
      else if (
        [
          "sale",
          "wholesale_sale",
          "order_create",
          "order_direct",
          "order_start",
          "void",
          "order_void",
        ].includes(j.action)
      )
        bucket = "sold";
      else if (["inventory_loss", "reject_loss"].includes(j.action)) bucket = "loss";
      // Count marking once, and reverse it on the cancellation date. Processing
      // still affects the stock balance through its original signed journal rows.
      const reject = rejectMovement(j, events, lotById, records, voids);
      r.rejected += reject.delta;
      if (reject.unknown) rejectUnclassified++;
      r[bucket] +=
        bucket === "sold" || bucket === "loss" || bucket === "transferOut" ? -q : q;
      details.push({
        ...j,
        product: label(s, "products", j.product_id),
        store: label(s, "stores", j.store_id),
        supplier:
          !j.supplier_id && lotById.get(j.lot_id)?.kind === "opening"
            ? "Stok awal"
            : label(s, "suppliers", j.supplier_id),
        openingStockId: lotById.get(j.lot_id)?.openingStockId,
        label: reject.label,
      });
    }
  }
  for (const r of groups.values()) {
    r.closing += r.current;
    const delta = r.incoming - r.sold - r.loss + r.transferIn - r.transferOut + r.other;
    r.opening = r.closing - delta;
  }
  return {
    rows: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name)),
    details: details.sort((a, b) => b.date.localeCompare(a.date)),
    rejectUnclassified,
    incomplete:
      journal.some((j) => scope(j.store_id, f) && !j.date) ||
      lots.some((l) => scope(l.storeId, f) && !recordedLots.has(l.id)),
  };
}

export function marginReport(s, f) {
  const places = new Set((s.stores || []).map((row) => row.id));
  const tx = transactions(s).filter(
    (t) => places.has(t.storeId) && scope(t.storeId, f) && within(t.date, f),
  );
  const { lines, totals } = financialSummary(s, f, tx);
  const usage = [];
  const lots = new Map((s.lots || []).map((l) => [l.id, l]));
  const dates = new Map((s.events || []).map((e) => [e.id, e.business_date]));
  const rows = lines.map(({ transaction: t, line, cost }) => {
    const used = line?.lineId
      ? (t.order?.consumption || []).filter((c) => c.lineId === line.lineId)
      : [];
    if (used.length) {
      for (const c of used)
        usage.push([
          t.date,
          t.id,
          line.name,
          c.lotId,
          c.qty,
          c.unitCost ?? "",
          c.unitCost == null || c.qty == null ? "" : Number(c.qty) * Number(c.unitCost),
        ]);
    } else {
      const quantity =
        t.kind === "sale" ? (line?.kind === "unit" ? line.qty : line?.kg) : null;
      const rate =
        t.kind === "sale"
          ? line?.kind === "unit"
            ? line.unitCost
            : lots.get(line?.lotId)?.unitCost
          : null;
      usage.push([
        t.date,
        t.id,
        line?.name || "Transaksi tanpa rincian produk",
        line?.lotId || "",
        quantity ?? "",
        rate ?? "",
        cost ?? "",
      ]);
    }
    return {
      transactionId: t.id,
      lotIds: [
        ...new Set([line?.lotId, ...used.map((c) => c.lotId)].filter(Boolean)),
      ].join(", "),
      date: t.date,
      storeId: t.storeId,
      name: line?.name || "Transaksi tanpa rincian produk",
      revenue: line?.revenue ?? t.total,
      cost,
      recovered: used.some((c) =>
        sources(s, c.lotId, c.qty).some((origin) => origin.recovered),
      ),
    };
  });
  return {
    rows,
    unknown:
      totals.unknownCogs +
      totals.unknownLoss +
      totals.unknownOperating +
      totals.unknownAdjustment,
    revenue: tx.reduce((sum, t) => sum + t.total, 0),
    cogs: totals.knownCogs,
    loss: totals.knownLoss,
    adjustment: totals.adjustment,
    knownAdjustment: totals.knownAdjustment,
    unknownAdjustment: totals.unknownAdjustment,
    adjustments: totals.adjustments,
    usage,
    costs: [
      ...[...totals.losses, ...totals.adjustments].map((r) => [
        dates.get(r.event_id),
        label(s, "stores", r.store_id),
        r.category === "loss" ? "Waste" : "Stock opname",
        r.event_id,
        r.cost ?? "Belum diketahui",
      ]),
      ...totals.expenses.map((r) => [
        r.date,
        label(s, "stores", r.store_id),
        r.category,
        r.id,
        r.amount ?? "Belum diketahui",
      ]),
    ],
    operating: totals.operating,
    result: totals.result,
  };
}

const wibTime = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
});

export function saleReference(t) {
  return t.invoiceNo || "#" + String(t.id).slice(0, 8);
}

export function saleFacts(t) {
  const o = t.order;
  const time = o?.paid_at || t.createdAt;
  const lines = t.lines;
  const gross =
    o?.subtotal ??
    (lines.length && lines.every((l) => l.price != null && l.qty != null)
      ? grossSubtotal(lines)
      : null);
  const discount = o
    ? sumProducts([
        [o.discount?.amount || 0],
        ...lines.map((l) => [productDiscountAmount(l)]),
      ])
    : null;
  return {
    channel: t.sourceType === "wholesale" ? "Wholesale" : "Kasir",
    cashier: o?.cashierName || t.cashierName || "",
    time: time && Number.isFinite(Date.parse(time)) ? wibTime.format(new Date(time)) : "",
    gross,
    discount,
  };
}

export function receiptLines(s, t) {
  const products = new Map((s.products || []).map((p) => [p.id, p]));
  return transactionItems(t, products);
}

function transactionItems(t, products) {
  if (!t.lines.length)
    return [["Transaksi tanpa rincian produk", "", "", "", "", "", "", "", "", t.total]];
  return t.lines.map((l) => {
    const p = products.get(l.productId);
    const lots = new Set(
      [
        l.lotId,
        ...(t.order?.consumption || [])
          .filter((c) => c.lineId && c.lineId === l.lineId)
          .map((c) => c.lotId),
      ].filter(Boolean),
    );
    return [
      l.name,
      l.sku || p?.sku || "",
      l.qty ?? "",
      l.unit || "",
      l.kg ?? "",
      l.pieces ?? "",
      l.price ?? "",
      [...lots].join(", "),
      l.barcode || "",
      l.revenue,
    ];
  });
}

export const itemHeaders = [
  "Produk",
  "SKU",
  "Jumlah",
  "Satuan",
  "Kg aktual",
  "Butir",
  "Harga satuan",
  "Batch",
  "Barcode",
  "Penjualan bersih",
];

function salesDocuments(s, a) {
  return {
    name: "Dokumen penjualan",
    receiptColumn: 1,
    headers: [
      "Tanggal",
      "ID transaksi",
      "Struk / invoice",
      "Kanal",
      "Toko",
      "Jam WIB",
      "Kasir",
      "Pembayaran",
      "Bruto tercatat",
      "Diskon tercatat",
      "Pembulatan",
      "Penjualan bersih",
    ],
    rows: a.tx
      .map((t) => {
        const v = saleFacts(t);
        return [
          t.date,
          t.id,
          saleReference(t),
          v.channel,
          label(s, "stores", t.storeId),
          v.time,
          v.cashier,
          t.payment || "Tidak tercatat",
          v.gross ?? "",
          v.discount ?? "",
          t.rounding,
          t.total,
        ];
      })
      .sort((x, y) => y[0].localeCompare(x[0]) || y[5].localeCompare(x[5])),
  };
}

function voidedSales(s, f) {
  const stores = new Set((s.stores || []).map((r) => r.id));
  const orderIds = new Set((s.orders || []).map((r) => r.id));
  const rows = [];
  const add = (date, store, id, amount, refundDate, reason) => {
    if (stores.has(store) && scope(store, f) && within(date, f))
      rows.push([
        date,
        id,
        label(s, "stores", store),
        amount,
        refundDate || "",
        reason || "",
      ]);
  };
  for (const o of s.orders || []) {
    if (o.payment_status === "refunded")
      add(
        o.paid_date || o.business_date,
        o.store_id,
        o.id,
        o.total,
        o.void_meta?.date,
        o.void_meta?.reason,
      );
  }
  for (const t of s.sales || []) {
    if (t.voided && !orderIds.has(t.id))
      add(t.date, t.storeId, t.id, t.total, invoiceDate(t.voidedAt), t.voidReason);
  }
  return {
    name: "Pembatalan penjualan",
    headers: [
      "Tanggal penjualan",
      "ID transaksi",
      "Toko",
      "Nilai dibatalkan",
      "Tanggal void",
      "Alasan",
    ],
    rows,
  };
}

// The statement, expense documents and exports use the same scoped ledger as HPP & Hasil.
function operatingSheets(s, f, sales) {
  const { totals, lines } = financialSummary(s, f, sales.tx);
  const groups = new Map();
  const receipts = [...totals.expenses].sort((a, b) => b.date.localeCompare(a.date));
  const evidence = receipts.map((row) => {
    const group = row.category?.trim() || "Tanpa kategori";
    if (!groups.has(group)) groups.set(group, []);
    const value = cost(row.amount);
    groups.get(group).push(value);
    return [
      row.date,
      label(s, "stores", row.store_id),
      group,
      row.description || "",
      value ?? "Belum lengkap",
      row.reference || "",
      row.id,
    ];
  });
  const amounts = [...groups].map(([name, values]) => [name, complete(values)]);
  amounts.sort(
    (a, b) => (b[1] ?? -Infinity) - (a[1] ?? -Infinity) || a[0].localeCompare(b[0], "id"),
  );
  const debit = (value) => (value == null ? "Belum lengkap" : -value || 0);
  return [
    {
      name: "Laba rugi",
      headers: ["Komponen", "Jumlah (Rp.)"],
      rows: [
        ["Penjualan bersih", sales.total],
        ["Harga pokok penjualan", debit(totals.cogs)],
        ["Laba kotor", totals.gross ?? "Belum lengkap"],
        ["Waste", debit(totals.loss)],
        ["Selisih stok opname", debit(totals.adjustment)],
        ["Pengeluaran operasional", debit(totals.operating)],
        ["Laba / rugi operasional", totals.result ?? "Belum lengkap"],
      ],
    },
    {
      name: "Rincian pengeluaran",
      headers: ["Kategori", "Porsi (%)", "Jumlah (Rp.)"],
      rows: amounts.map(([group, value]) => [
        group,
        totals.operating > 0 && value != null ? (value / totals.operating) * 100 : "",
        value ?? "Belum lengkap",
      ]),
    },
    {
      name: "Bukti pengeluaran",
      headers: [
        "Tanggal",
        "Toko",
        "Kategori",
        "Keterangan",
        "Nominal",
        "Referensi",
        "ID sumber",
      ],
      rows: evidence,
    },
    {
      name: "Dasar HPP",
      headers: ["Tanggal", "Struk / invoice", "Produk", "Toko", "HPP", "ID transaksi"],
      receiptColumn: 5,
      rows: lines.map(({ transaction: t, line, cost: value }) => [
        t.date,
        saleReference(t),
        line?.name || "Transaksi tanpa rincian produk",
        label(s, "stores", t.storeId),
        value ?? "Belum lengkap",
        t.id,
      ]),
    },
    {
      name: "Dasar koreksi stok",
      headers: ["Dokumen", "Jenis", "Toko", "Nilai biaya"],
      rows: [...totals.losses, ...totals.adjustments].map((row) => [
        row.event_id,
        row.category === "loss" ? "Waste" : "Stok opname",
        label(s, "stores", row.store_id),
        row.cost ?? "Belum lengkap",
      ]),
    },
  ];
}

export function reportSheets(s, f, selected = "all", model = {}) {
  const all = selected === "all";
  const sheets = [];
  let st;
  const add = (name, headers, rows) => sheets.push({ name, headers, rows });
  if (
    (!s.access || s.access.reports) &&
    (all || ["summary", "products", "stores", "suppliers", "payments"].includes(selected))
  ) {
    const a =
      model.sales ||
      salesReport(s, f, { traceSuppliers: all || selected === "suppliers" });
    if (selected === "summary" && (!s.access || s.access.finance))
      sheets.push(...operatingSheets(s, f, a));
    if (all || selected === "summary")
      add(
        "Ringkasan",
        ["Tanggal", "Transaksi", "Penjualan bersih"],
        a.days.map((r) => [r.date, r.count, r.total]),
      );
    if (all || selected === "products")
      add(
        "Produk",
        ["Produk", "Satuan", "Jumlah", "Kg aktual", "Butir aktual", "Penjualan bersih"],
        a.products.map((r) => [r.name, r.unit, r.qty, r.kg, r.pieces, r.revenue]),
      );
    if (all || selected === "stores")
      add(
        "Toko",
        ["Toko", "Transaksi", "Penjualan bersih"],
        a.stores.map((r) => [r.name, r.count, r.total]),
      );
    if (all || selected === "suppliers")
      add(
        "Supplier",
        ["Supplier", "Metode", "Penjualan bersih"],
        a.suppliers.map((r) => [r.name, r.method, r.revenue]),
      );
    if (all || selected === "payments" || selected === "summary")
      add(
        "Pembayaran",
        ["Metode pembayaran", "Transaksi", "Penjualan bersih"],
        a.payments.map((r) => [r.name, r.count, r.total]),
      );
    const documents = salesDocuments(s, a);
    sheets.push(documents);
    if (selected === "summary") {
      const catalog = new Map((s.products || []).map((p) => [p.id, p]));
      const categories = new Map();
      for (const row of a.products) {
        const group = catalog.get(row.id)?.category || "Tanpa kategori";
        const unit = row.unit || "—";
        const key = JSON.stringify([group, unit]);
        const entry = categories.get(key) || [group, unit === "—" ? "" : 0, unit, 0];
        if (unit !== "—") entry[1] += row.qty;
        entry[3] += row.revenue;
        categories.set(key, entry);
      }
      add(
        "Penjualan per kategori",
        ["Kategori produk", "Jumlah terjual", "Satuan", "Penjualan bersih"],
        [...categories.values()].sort((a, b) => b[3] - a[3]),
      );
      const discounts = new Map();
      for (const row of documents.rows) {
        const channel = row[3],
          value = row[9];
        if (!(value > 0)) continue;
        const entry = discounts.get(channel) || [channel, 0, 0];
        entry[1]++;
        entry[2] += value;
        discounts.set(channel, entry);
      }
      add(
        "Diskon penjualan",
        ["Kanal", "Transaksi diskon", "Diskon tercatat"],
        [...discounts.values()],
      );
    }
    if (all || selected === "summary") {
      const channels = new Map();
      for (const row of documents.rows) {
        const current = channels.get(row[3]) || [row[3], 0, 0];
        current[1]++;
        current[2] += row[11];
        channels.set(row[3], current);
      }
      add(
        "Penjualan per kanal",
        ["Kanal", "Transaksi", "Penjualan bersih"],
        ["Kasir", "Wholesale"].map((name) => channels.get(name) || [name, 0, 0]),
      );
      const gross = [],
        discounts = [],
        rounding = [],
        unitemized = [],
        differences = [];
      for (const row of documents.rows) {
        const [g, d, r, net] = row.slice(8);
        rounding.push([r]);
        if (g === "") {
          unitemized.push([net], [-r]);
        } else {
          gross.push([g]);
          discounts.push([d || 0]);
          differences.push([net], [-g], [d || 0], [-r]);
        }
      }
      const bridge = [
        ["Bruto tercatat", sumProducts(gross)],
        ["Diskon tercatat", -sumProducts(discounts)],
        ["Pembulatan tunai", sumProducts(rounding)],
      ];
      if (unitemized.length)
        bridge.push(["Penjualan tanpa rincian bruto", sumProducts(unitemized)]);
      const delta = sumProducts(differences);
      if (delta) bridge.push(["Selisih harga terhadap dokumen", delta]);
      bridge.push(["Penjualan bersih", a.total]);
      add("Perhitungan penjualan", ["Komponen", "Nilai"], bridge);
    }
    if (all || selected === "summary" || selected === "products") {
      const catalog = new Map((s.products || []).map((p) => [p.id, p]));
      sheets.push({
        name: "Item penjualan",
        receiptColumn: 1,
        headers: ["Tanggal", "ID transaksi", ...itemHeaders, "ID produk"],
        rows: a.tx.flatMap((t) =>
          transactionItems(t, catalog).map((row, index) => [
            t.date,
            t.id,
            ...row,
            t.lines[index]?.productId || "",
          ]),
        ),
      });
    }
    if (all || selected === "suppliers")
      sheets.push({
        name: "Asal penjualan supplier",
        receiptColumn: 1,
        headers: [
          "Tanggal",
          "ID transaksi",
          "Produk",
          "Supplier",
          "Metode",
          "Batch terjual",
          "Alokasi penjualan",
          "ID supplier",
          "Batch asal",
        ],
        rows: a.allocations.map(
          ({ transaction, line, supplier, supplierId, method, amount, roots }) => [
            transaction.date,
            transaction.id,
            line.name,
            supplier,
            method,
            line.lotId || "",
            amount,
            supplierId,
            roots,
          ],
        ),
      });
    if (all || selected === "summary") sheets.push(voidedSales(s, f));
    if (a.rounding)
      add(
        "Pembulatan tunai",
        [
          "Tanggal",
          "ID transaksi",
          "Toko",
          "Sebelum pembulatan",
          "Pembulatan",
          "Penjualan bersih",
        ],
        a.tx
          .filter((t) => t.rounding)
          .map((t) => [
            t.date,
            t.id,
            label(s, "stores", t.storeId),
            sumProducts([[t.total], [-t.rounding]]),
            t.rounding,
            t.total,
          ]),
      );
  }
  if (
    all &&
    s.warehouseVersion >= 107 &&
    !s.stockDemo &&
    (s.access?.trace || s.access?.reports)
  )
    sheets.push(deliveryReport(s, f).sheet);
  if ((!s.access || s.access.trace) && (all || selected === "stock")) {
    st = model.stock || stockReport(s, f);
    add(
      "Stok",
      [
        "Produk",
        "Toko",
        "Satuan",
        "Awal periode*",
        "Barang datang",
        "Terjual/bahan pesanan",
        "Reject ditandai**",
        "Waste",
        "Transfer masuk",
        "Transfer keluar",
        "Produksi/koreksi",
        "Akhir periode*",
        "Stok sekarang",
        "Reject sekarang",
        "Butir sekarang",
      ],
      st.rows.map((r) => [
        r.name,
        r.store,
        r.unit,
        r.opening,
        r.incoming,
        r.sold,
        r.rejected,
        r.loss,
        r.transferIn,
        r.transferOut,
        r.other,
        r.closing,
        r.current,
        r.rejectCurrent,
        r.pieces,
      ]),
    );
    add(
      "Jejak stok",
      [
        "Tanggal",
        "Kegiatan",
        "Produk",
        "Toko",
        "Supplier",
        "Lot",
        "Perubahan",
        "Butir",
        "Satuan",
        "Dokumen / peristiwa",
        "ID produk",
        "ID toko",
      ],
      st.details.map((r) => [
        r.date,
        r.label,
        r.product,
        r.store,
        r.supplier,
        r.lot_id,
        n(r.qty),
        n(r.pieces),
        r.unit,
        r.event_id || r.openingStockId || r.lot_id,
        r.product_id,
        r.store_id,
      ]),
    );
  }
  if ((!s.access || s.access.finance) && (all || selected === "margin")) {
    const m = model.margin || marginReport(s, f);
    add(
      "HPP dan hasil",
      [
        "Penjualan",
        "HPP tercatat",
        "Waste tercatat",
        "Stock opname (+kurang / −lebih)",
        "Operasional",
        "Hasil setelah biaya",
        "Biaya belum lengkap",
      ],
      [
        [
          m.revenue,
          m.cogs,
          m.loss,
          m.adjustment ?? "Belum lengkap",
          m.operating ?? "Belum lengkap",
          m.result ?? "Belum lengkap",
          m.unknown,
        ],
      ],
    );
    add(
      "Margin produk",
      [
        "Tanggal",
        "Toko",
        "Produk",
        "Penjualan",
        "HPP",
        "Laba kotor",
        "Memakai olahan reject",
        "ID transaksi",
        "Batch",
      ],
      m.rows.map((r) => [
        r.date,
        label(s, "stores", r.storeId),
        r.name,
        r.revenue,
        r.cost ?? "Belum diketahui",
        r.cost == null ? "Belum diketahui" : r.revenue - r.cost,
        r.recovered ? "Ya" : "Tidak",
        r.transactionId,
        r.lotIds,
      ]),
    );
    add(
      "Pemakaian pembentuk HPP",
      [
        "Tanggal",
        "ID transaksi",
        "Produk",
        "Batch",
        "Jumlah dipakai",
        "Biaya satuan",
        "HPP",
      ],
      m.usage,
    );
    add(
      "Biaya pembentuk hasil",
      ["Tanggal", "Toko", "Jenis biaya", "ID sumber", "Nilai biaya"],
      m.costs,
    );
  }
  if ((!s.access || s.access.finance) && (all || selected === "expenses"))
    add(
      "Pengeluaran",
      [
        "Tanggal",
        "Toko",
        "Kategori",
        "Keterangan",
        "Supplier",
        "Nominal",
        "Referensi",
        "ID sumber",
      ],
      (model.expenses || expenseReport(s, f)).rows.map((r) => [
        r.date,
        label(s, "stores", r.storeId),
        r.category,
        r.description,
        r.supplier || "",
        r.amount ?? "Belum diketahui",
        r.reference || "",
        r.id,
      ]),
    );
  const notes = [
    [
      "Periode",
      f.period === "all" ? "Sejak awal sampai " + f.to : f.from + " s.d. " + f.to,
    ],
    ["Toko", f.store ? label(s, "stores", f.store) : "Semua toko yang dapat diakses"],
  ];
  if (
    all ||
    ["summary", "products", "payments", "stores", "suppliers"].includes(selected)
  )
    notes.push([
      "Penjualan",
      "Kasir dan invoice wholesale terkirim mengikuti tanggal penjualan. Refund dikeluarkan dari periode penjualan asal. Nilai kosong pada rincian berarti sumber tidak mencatatnya.",
    ]);
  if (all || selected === "suppliers")
    notes.push([
      "Supplier",
      "Penjualan produk campuran dialokasikan menurut modal bahan. Asal yang belum diketahui ditampilkan terpisah.",
    ]);
  if (all || selected === "stock")
    notes.push(
      [
        "Stok",
        "Saldo awal dan akhir dihitung dari stok sekarang dan jurnal. Pemotongan stok dan pembayaran dapat berbeda tanggal.",
      ],
      [
        "Kelengkapan jurnal",
        st?.incomplete || st?.rejectUnclassified
          ? "Ada riwayat yang perlu direkonsiliasi."
          : "Tidak ada ketidaksesuaian jurnal yang terdeteksi.",
      ],
    );
  if (all || selected === "expenses")
    notes.push([
      "Pengeluaran",
      "Pembelian dan ongkir mengikuti penerimaan. Biaya operasional mengikuti tanggal pencatatan.",
    ]);
  add("Keterangan", ["Keterangan", "Nilai"], notes);
  if (selected === "summary") {
    const order = [
      "Ringkasan",
      "Penjualan per kanal",
      "Perhitungan penjualan",
      "Dokumen penjualan",
      "Item penjualan",
      "Pembatalan penjualan",
      "Pembulatan tunai",
      "Keterangan",
    ];
    sheets.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  }
  return sheets;
}

export function batchReportSheets(s, f = {}) {
  const rows = filteredBatches(batchReports(s), s, f);
  const finance = !s.access || s.access.finance;
  const sheets = [
    {
      name: "Batch supplier",
      headers: [
        "Batch",
        "Tanggal masuk",
        "Produk",
        "Supplier",
        "Kg diterima",
        "Butir diterima",
        "Siap kg",
        "Dalam perjalanan kg",
        "Reject menunggu (kg)",
        "Terjual kg",
        "Terjual butir",
        "Stok ekuivalen asal",
        "Selisih belum terjelaskan",
        "Status",
        "Reject dicatat (kg)",
        "Buah diolah (kg)",
        "Hasil olahan (kg)",
        "Kulit dan sisa (kg)",
        ...(finance
          ? ["Penjualan langsung", "Alokasi penjualan olahan", "Modal awal"]
          : []),
      ],
      rows: rows.map((r) => [
        r.root.id,
        r.root.date,
        label(s, "products", r.root.productId),
        !r.root.supplierId && r.root.kind === "opening"
          ? "Stok awal"
          : label(s, "suppliers", r.root.supplierId),
        r.root.receivedKg,
        r.root.receivedPieces,
        r.readyKg,
        r.transitKg || 0,
        r.rejectKg,
        r.soldKg,
        r.soldPieces,
        r.remainingEquivalent,
        r.untraced,
        r.openingVoided
          ? "Stok awal dibatalkan"
          : {
              scope: "Lintas akses toko",
              review: "Perlu diperiksa",
              active: "Aktif",
              closed: "Selesai",
            }[r.status],
        r.markedKg,
        r.processedKg,
        batchMetrics(r).outputKg,
        r.firstLossKg,
        ...(finance
          ? [
              r.fruitRevenue,
              r.revenueIncomplete ? "Belum lengkap" : r.allocatedRevenue,
              r.totalCost ?? "Belum diketahui",
            ]
          : []),
      ]),
    },
    {
      name: "Keterangan",
      headers: ["Keterangan", "Nilai"],
      rows: [
        ["Periode penerimaan", (f.from || "Awal") + " s.d. " + (f.to || "Sekarang")],
        [
          "Cakupan",
          "Jejak sepanjang umur batch yang tanggal penerimaannya masuk filter.",
        ],
        [
          "Stok ekuivalen",
          "Perkiraan bagian buah asal pada produk turunan; bukan satuan stok fisik produk turunan.",
        ],
        [
          "Alokasi olahan",
          "Menurut proporsi modal; angka yang belum lengkap tidak dianggap nol.",
        ],
        [
          "Rasio berat",
          "Persentase dari berat aktual penerimaan. Indikator saling beririsan: reject dapat diolah, hasil/kulit adalah rincian input pengolahan. Seluruh persentase tidak untuk dijumlahkan.",
        ],
        [
          "Kulit / sisa",
          "Selisih input dan hasil pengolahan buah; bukan berat kulit yang ditimbang secara terpisah. Biji/sisa Coral ditampilkan terpisah.",
        ],
        [
          "Modal satuan produk",
          "Biaya seluruh bahan produk per satuan; modal bagian batch hanya kontribusi batch asal. Belum termasuk biaya operasional.",
        ],
      ],
    },
  ];
  const known = (v) => (v == null ? "Belum diketahui" : v);
  if (s.warehouseVersion)
    sheets.splice(sheets.length - 1, 0, {
      name: "Lokasi barcode batch",
      headers: ["Batch asal", "Produk", "Lokasi / rute", "Status", "Kg", "Butir"],
      rows: rows.flatMap((r) =>
        batchLocationRows(s, r.root.id).map((x) => [
          r.root.id,
          label(s, "products", r.root.productId),
          x.place,
          fruitStatus[x.status] || x.status,
          x.kg,
          x.pieces,
        ]),
      ),
    });
  sheets.splice(1, 0, {
    name: "Rasio batch",
    headers: [
      "Batch",
      "Produk asal",
      "Indikator",
      "Berat kg",
      "Dasar kg",
      "Persentase (%)",
      "Keterangan",
    ],
    rows: rows.flatMap((r) => {
      const m = batchMetrics(r),
        prefix = [r.root.id, label(s, "products", r.root.productId)];
      return [
        ...m.rows.map((x) => [
          ...prefix,
          x.label,
          known(x.kg),
          known(m.baseKg),
          known(x.percent),
          x.hint + (r.scopeIncomplete ? " Cakupan outlet belum lengkap." : ""),
        ]),
        ...(m.processedKg > 0
          ? [
              [
                ...prefix,
                "Rendemen hasil olahan buah",
                known(m.outputKg),
                m.processedKg,
                known(m.yieldPercent),
                "Dasar: buah masuk pengolahan.",
              ],
              [
                ...prefix,
                "Rasio kulit / sisa pengolahan",
                known(m.skinKg),
                m.processedKg,
                known(m.skinPercent),
                "Dasar: buah masuk pengolahan.",
              ],
            ]
          : []),
        ...(m.coralKg > 0
          ? [
              [
                ...prefix,
                "Hasil daging dari Coral",
                known(m.fleshKg),
                m.coralKg,
                known(m.fleshPercent),
                "Tahap kedua; dasar input Coral.",
              ],
              [
                ...prefix,
                "Biji / sisa Coral",
                known(m.seedKg),
                m.coralKg,
                known(m.seedPercent),
                "Tahap kedua; dasar input Coral.",
              ],
            ]
          : []),
      ];
    }),
  });
  sheets.splice(2, 0, {
    name: "Stok turunan batch",
    headers: [
      "Batch asal",
      "Produk",
      "Outlet",
      "Lot",
      "Sisa fisik",
      "Satuan",
      "Campuran",
      ...(finance ? ["Modal per satuan produk", "Modal bagian batch"] : []),
    ],
    rows: rows.flatMap((r) =>
      r.stock.map((stock) => {
        const l = stock.lot,
          c = batchStockCosts(r, stock);
        return [
          r.root.id,
          label(s, "products", l.productId),
          l.locationLabel || label(s, "stores", l.storeId),
          l.id,
          l.kg ?? l.qty,
          c.unit,
          stock.mixed ? "Ya" : "Tidak",
          ...(finance ? [known(c.unitCost), known(c.batchCost)] : []),
        ];
      }),
    ),
  });
  sheets.splice(3, 0, {
    name: "Pengolahan reject",
    headers: [
      "Batch asal",
      "Tanggal",
      "Cabang",
      "Pengolah",
      "Buah (butir)",
      "Bahan (kg)",
      "Hasil (kg)",
      "Kulit dan sisa (kg)",
      "Produk hasil",
      "Status",
    ],
    rows: rows.flatMap((r) =>
      r.records
        .filter((x) => ["direct", "process", "legacy"].includes(x.kind))
        .map((x) => [
          r.root.id,
          x.date,
          label(s, "stores", x.storeId),
          x.processedBy || "Belum tercatat",
          x.pieces ?? "",
          x.kg,
          x.outputKg ?? "",
          x.lossKg ?? "",
          batchOutputSummary(x),
          x.voided ? "Dibatalkan" : "Selesai",
        ]),
    ),
  });
  if (finance) {
    const profits = rows.map((r) => ({ r, p: batchProfit(s, r) }));
    sheets.splice(sheets.length - 1, 0, {
      name: "Laba rugi batch",
      headers: [
        "Batch",
        "Produk asal",
        "Penjualan bersih bagian batch",
        "Modal terjual",
        "Waste tercatat",
        "Stock opname (+kurang / −lebih)",
        "Laba rugi berjalan",
        "Status hasil",
        "Modal stok tersisa",
        "Modal reject menunggu",
        "Estimasi omzet stok",
        "Estimasi laba rugi stok",
        "Estimasi hasil akhir batch",
        "Keterangan",
      ],
      rows: profits.map(({ r, p }) => [
        r.root.id,
        label(s, "products", r.root.productId),
        known(p.revenue),
        known(p.cogs),
        known(p.loss),
        known(p.adjustment),
        p.realized ?? "Belum lengkap",
        p.status,
        known(p.capital),
        known(p.rejectCapital),
        known(p.stockRevenue),
        p.stockProfit ?? "Belum lengkap",
        p.projected ?? "Belum lengkap",
        [
          ...p.issues,
          ...(p.missingPrices ? [p.missingPrices + " lot belum dapat diestimasi."] : []),
        ].join(" "),
      ]),
    });
    sheets.splice(sheets.length - 1, 0, {
      name: "Estimasi stok batch",
      headers: [
        "Batch",
        "Produk",
        "Outlet",
        "Lot",
        "Jumlah",
        "Satuan",
        "Harga jual master per satuan",
        "Modal bagian batch",
        "Estimasi omzet bagian batch",
        "Estimasi laba rugi bagian batch",
        "Keterangan",
      ],
      rows: profits.flatMap(({ r, p }) =>
        p.stocks.map((x) => [
          r.root.id,
          label(s, "products", x.lot.productId),
          label(s, "stores", x.lot.storeId),
          x.lot.id,
          known(x.quantity),
          x.unit,
          known(x.price),
          known(x.batchCost),
          known(x.revenue),
          x.profit ?? "Belum lengkap",
          x.reason,
        ]),
      ),
    });
    sheets
      .at(-1)
      .rows.push(
        [
          "Laba/rugi berjalan",
          "Penjualan bersih bagian batch − modal terjual − waste tercatat − penyesuaian stock opname. Stock opname positif adalah kekurangan stok; negatif adalah stok ditemukan kembali. Stok tersisa tetap menjadi persediaan; bukan otomatis kerugian. Belum termasuk operasional.",
        ],
        [
          "Estimasi stok",
          "Harga master saat laporan diperbarui: buah per kg, olahan per satuan stok. Tanpa diskon, operasional atau susut di masa depan. Bahan mentah dan reject menunggu tidak dianggap barang siap jual.",
        ],
        [
          "Estimasi hasil akhir",
          "Laba/rugi berjalan + estimasi laba/rugi stok tersisa. Bukan laba aktual. Modal produk campuran dialokasikan ke batch menurut kontribusi modal bahan.",
        ],
        [
          "Susut proses",
          "Kulit/susut sudah diserap modal hasil olahan; tidak dikurangi lagi sebagai waste jika masih menghasilkan stok.",
        ],
      );
  }

  return sheets;
}
