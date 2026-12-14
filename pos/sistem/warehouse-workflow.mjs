import { canApproveStockOpname } from "../inventory/stock-opname.mjs";
import { filterDateRange, quickPeriods } from "./filter-dates.mjs";
export const workflowActions = [
  "receipt_expected_edit",
  "receipt_reopen",
  "receipt_scan",
  "receipt_quantity",
  "receipt_scan_remove",
  "receipt_pause",
  "receipt_resume",
  "receipt_finish",
  "outbound_save",
  "outbound_scan",
  "outbound_scan_remove",
  "outbound_ready",
  "outbound_repack",
  "outbound_issue",
  "outbound_dispatch",
  "outbound_payment",
  "outbound_cancel",
];
export const workflowReady = (s) => s.warehouseWorkflowVersion >= 114 && !s.stockDemo;
export const backOffice = (s, space) =>
  !!s.access?.backoffice && (space === undefined || space === "backoffice");
export const canPrepareWholesale = (s, space) =>
  space === "store" &&
  !!s.access?.stock &&
  (!s.access.backoffice || s.me?.role === "owner");
// Both the store menu and the dashboard follow the source branch preparing the note.
function pendingBranchNotes(s, places, central) {
  const status = central ? "ready" : "packing";
  const transferPrep = (s.branchNotes || []).filter(
    (n) =>
      n.status === status &&
      (places.has(n.sourceId) || (central && places.has(n.targetId))),
  );
  const wholesale = (s.outboundOrders || []).filter(
    (o) =>
      o.kind === "wholesale" &&
      (s.locations || s.stores)?.some(
        (place) => place.id === o.sourceId && place.locationType === "store",
      ) &&
      places.has(o.sourceId) &&
      o.status === status,
  );
  return { transferPrep, wholesale };
}

export function storePreparationCounts(s, store) {
  if (!store || !s.access?.stock) return { transferPrep: 0, wholesale: 0 };
  const notes = pendingBranchNotes(s, new Set([store]), false);
  return {
    transferPrep: notes.transferPrep.length,
    wholesale: canPrepareWholesale(s, "store") ? notes.wholesale.length : 0,
  };
}

export function pendingWorkItems(s, store, space) {
  const central = space === "backoffice";
  const places = new Set(store ? [store] : (s.stores || []).map((row) => row.id));
  const tasks = [];
  const work = pendingBranchNotes(s, places, central);
  if (workflowReady(s) && (central || (s.branchStockVersion >= 132 && s.access?.stock))) {
    const open = (s.receiptPlans || []).filter(
      (p) => places.has(p.storeId) && ["pending", "active"].includes(receiptProgress(p)),
    );
    tasks.push(["supplierNotes", "Nota menunggu penerimaan", open.length, open]);
  }
  if (s.wholesaleApprovalVersion >= 164 && (central || canPrepareWholesale(s, space))) {
    const orders = work.wholesale;
    tasks.push([
      "wholesale",
      central ? "Wholesale menunggu persetujuan" : "Wholesale perlu disiapkan",
      orders.length,
      orders,
    ]);
  }
  if (s.branchNoteVersion >= 135 && (central || s.access?.stock)) {
    const pending = work.transferPrep;
    tasks.push([
      central ? "transfers" : "transferPrep",
      central ? "Transfer menunggu persetujuan" : "Transfer perlu disiapkan",
      pending.length,
      pending,
    ]);
  }
  if (space === "store" && s.branchNoteVersion >= 135 && s.access?.stock) {
    const approved = (s.branchNotes || []).filter(
      (n) => n.sourceId === store && n.status === "approved",
    );
    tasks.push(["transferPrep", "Siap dikirim dari toko", approved.length, approved]);
  }
  if (space === "store" && s.access?.receive) {
    tasks.push([
      "receiving",
      "Kiriman dalam perjalanan",
      (s.transfers || []).filter((t) => t.targetId === store && t.status === "in_transit")
        .length,
    ]);
  }
  if (central && s.access?.finance && s.pettyCashVersion >= 130) {
    const pending = (s.pettyRequests || []).filter(
      (r) => r.status === "pending" && places.has(r.store_id),
    );
    tasks.push(["retailFunds", "Pengajuan petty cash", pending.length]);
  }
  return tasks;
}

// Sidebar notifications span all accessible branches, independent of the
// current page filter or the last selected branch in Toko.
export function officeApprovalCounts(s) {
  if (!backOffice(s) || s.stockDemo) return {};
  const counts = {};
  for (const [view, , count] of pendingWorkItems(s, null, "backoffice")) {
    if (["transfers", "wholesale", "retailFunds"].includes(view)) counts[view] = count;
  }
  if (canApproveStockOpname(s, "backoffice")) {
    const stores = new Set((s.stores || []).map((row) => row.id));
    counts.stockOpname = (s.stockOpnames || []).filter(
      (entry) => entry.status === "submitted" && stores.has(entry.storeId),
    ).length;
  }
  return counts;
}

export function receiptProgress(plan) {
  const session = plan.receiving;
  if (plan.cancelled) return "cancelled";
  if (session?.status === "completed" || (!session && plan.receivedId)) return "done";
  if (
    plan.receivedId ||
    ["reopened", "paused"].includes(session?.status) ||
    session?.scans?.length ||
    Object.values(session?.quantities || {}).some((line) => line.qty > 0)
  )
    return "active";
  return "pending";
}

// Follow the goods until the destination confirms receipt. A wholesale dispatch ends at handover.
export function shipmentProgress(status, { transferStatus, hasPacking, wholesale } = {}) {
  if (status === "cancelled" || transferStatus === "cancelled") return "cancelled";
  if (
    status === "received" ||
    transferStatus === "received" ||
    (wholesale && status === "dispatched")
  )
    return "done";
  if (status === "packing" && !hasPacking) return "pending";
  return "active";
}

export const outboundStatuses = {
  packing: "Penyiapan gudang",
  ready: "Menunggu Back Office",
  approved: "Siap dikirim",
  dispatched: "Sudah dikirim",
  cancelled: "Dibatalkan",
};
export function receiptTotals(p, productId) {
  const scans = (p.receiving?.scans || []).filter(
    (x) => !productId || x.productId === productId,
  );
  return {
    kg: scans.reduce((n, x) => n + Number(x.grams), 0) / 1000,
    pieces: scans.length,
  };
}
export function receiptVariance(p, productId) {
  const actual = receiptTotals(p, productId),
    expected = p.expected?.[productId];
  const ready = p.receiving?.status === "completed";
  if (!ready || !expected || !(expected.kg > 0) || !(expected.pieces > 0))
    return {
      actual,
      expected: expected || null,
      ready,
      kg: null,
      pieces: null,
      percent: null,
    };
  const kg = Math.round((expected.kg - actual.kg) * 1000) / 1000;
  return {
    actual,
    expected,
    ready,
    kg,
    pieces: expected.pieces - actual.pieces,
    percent: (kg / expected.kg) * 100,
  };
}
// Reservations on the document being edited remain available to its own rows.
export function outboundInventory(s, warehouseId, orderId) {
  const reserved = new Set(
    (s.outboundOrders || [])
      .filter(
        (o) => o.id !== orderId && ["packing", "ready", "approved"].includes(o.status),
      )
      .flatMap((o) => o.items.map((item) => item.barcode)),
  );
  const heldNotes = (s.branchNotes || []).filter(
    (n) => n.id !== orderId && ["packing", "ready", "approved"].includes(n.status),
  );
  for (const n of heldNotes) for (const item of n.items) reserved.add(item.barcode);
  const reopened = new Set(
    (s.receiptPlans || [])
      .filter((p) => p.receivedId && p.receiving && p.receiving.status !== "completed")
      .map((p) => p.receivedId),
  );
  const blockedRoots = new Set(
    (s.lots || []).filter((l) => reopened.has(l.shipmentId)).map((l) => l.id),
  );
  const readyLots = (s.lots || []).filter(
    (l) => l.storeId === warehouseId && l.quality === "ready" && l.kg > 0 && l.pieces > 0,
  );
  const readyIds = new Set(readyLots.map((l) => l.id));
  const fruitByBarcode = new Map();
  const available = new Map();
  for (const u of s.fruitUnits || []) {
    if (
      u.storeId !== warehouseId ||
      u.status !== "available" ||
      !readyIds.has(u.lotId) ||
      reserved.has(u.barcode) ||
      blockedRoots.has(u.receiptLotId)
    )
      continue;
    fruitByBarcode.set(u.barcode, u);
    const qty = available.get(u.lotId) || { grams: 0, pieces: 0 };
    qty.grams += Number(u.grams);
    qty.pieces++;
    available.set(u.lotId, qty);
  }
  const fruit = readyLots
    .filter((l) => available.has(l.id))
    .map((l) => ({ ...l, available: available.get(l.id) }));
  const unitReserved = new Map();
  for (const note of heldNotes) {
    for (const line of note.lines.filter((l) => l.kind === "unit"))
      unitReserved.set(
        line.sourceLotId,
        (unitReserved.get(line.sourceLotId) || 0) + Number(line.qty),
      );
  }
  const units = [];
  if (s.outboundBatchVersion >= 131) {
    for (const order of s.outboundOrders || []) {
      if (
        order.id === orderId ||
        !["packing", "ready", "approved"].includes(order.status)
      )
        continue;
      for (const rate of order.rates || []) {
        if (rate.kind === "unit" && rate.sourceLotId && rate.qty != null)
          unitReserved.set(
            rate.sourceLotId,
            (unitReserved.get(rate.sourceLotId) || 0) + Number(rate.qty),
          );
      }
    }
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
    for (const lot of s.unitLots || []) {
      const qty = Number((Number(lot.qty) - (unitReserved.get(lot.id) || 0)).toFixed(6));
      if (
        lot.storeId === warehouseId &&
        qty > 0 &&
        (!lot.expiry || lot.expiry >= day) &&
        !reopened.has(lot.shipmentId)
      )
        units.push({ ...lot, available: { qty } });
    }
  }
  const batches = [...fruit, ...units].sort(
    (a, b) => String(a.date).localeCompare(String(b.date)) || a.id.localeCompare(b.id),
  );
  return { batches, fruitByBarcode };
}
export function outboundBatches(s, warehouseId, orderId) {
  return outboundInventory(s, warehouseId, orderId).batches;
}
export function outboundRateRows(order) {
  return order.rates.flatMap((r) => {
    if (r.sourceLotId) return [{ ...r }];
    // An old product-level rate may already have scans from multiple lots.
    const lots = new Set(
      order.items.filter((i) => i.productId === r.productId).map((i) => i.sourceLotId),
    );
    return lots.size
      ? [...lots].map((sourceLotId) => ({ ...r, sourceLotId }))
      : [{ ...r, sourceLotId: "" }];
  });
}
export function outboundBalance(o) {
  const total = Number(o.total || 0),
    paid = Number(o.paid || 0);
  return {
    total,
    paid,
    remaining: Math.max(0, total - paid),
    label: !o.invoiceNo
      ? "Belum terbit"
      : paid >= total
        ? "Lunas"
        : paid > 0
          ? "Dibayar sebagian"
          : "Pending payment",
  };
}
const pendingKey = (s, key) =>
  `maniac-warehouse-pending-v1:${s.me?.userId || s.me?.id}:${key}`;
export function loadWorkflowPending(s, key, storage = globalThis.localStorage) {
  try {
    return JSON.parse(storage.getItem(pendingKey(s, key)) || "null");
  } catch {
    return null;
  }
}
export function clearWorkflowPending(s, key, storage = globalThis.localStorage) {
  storage.removeItem(pendingKey(s, key));
}
export async function saveWorkflow(
  s,
  key,
  ctx,
  action,
  payload,
  storage = globalThis.localStorage,
) {
  const previous = loadWorkflowPending(s, key, storage);
  if (typeof s.dataEpoch === "string" && s.dataEpoch) {
    if (
      (previous && previous.payload?.dataEpoch !== s.dataEpoch) ||
      (Object.hasOwn(payload, "dataEpoch") && payload.dataEpoch !== s.dataEpoch)
    )
      throw Error(
        "Catatan ini berasal dari sebelum reset dan tetap disimpan di perangkat. Buat dokumen baru; catatan lama tidak boleh dikirim ulang.",
      );
    // This secondary journal is written before ctx.mutate, so it must carry the
    // same epoch as the central immutable operation journal from the start.
    payload = { ...payload, dataEpoch: s.dataEpoch };
  }
  const signature = (p) => JSON.stringify({ ...p, id: undefined });
  if (
    previous &&
    (previous.action !== action || signature(previous.payload) !== signature(payload))
  )
    throw Error(
      "Ada penyimpanan belum pasti. Perbarui lalu gunakan Kirim ulang terlebih dahulu.",
    );
  const request = previous || { action, payload };
  storage.setItem(pendingKey(s, key), JSON.stringify(request));
  try {
    await ctx.mutate(request.action, request.payload, { throwOnError: true });
    clearWorkflowPending(s, key, storage);
  } catch (error) {
    if (error.definitive) clearWorkflowPending(s, key, storage);
    throw error;
  }
}

// Invoice reporting uses the issue date in Jakarta, never creation/shipping/payment dates.
export const invoicePeriods = {
  all: "Semua periode",
  ...quickPeriods,
  week: "Minggu ini",
  month: "Bulan ini",
  custom: "Pilih tanggal",
};
const dateOnly = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? value
    : "";
};
export function invoiceDate(value) {
  if (!value) return "";
  if (dateOnly(value)) return value;
  // Server timestamptz must carry a timezone; don't interpret an ambiguous local time.
  if (typeof value !== "string" || !/T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })
    : "";
}
export function invoicePeriod(filters, day) {
  if (filters.period === "all") return { from: "", to: "", error: "" };
  if (filters.period === "custom") {
    const from = dateOnly(filters.from),
      to = dateOnly(filters.to);
    return {
      from,
      to,
      error:
        !from || !to
          ? "Isi tanggal awal dan tanggal akhir yang valid."
          : from > to
            ? "Tanggal awal tidak boleh melewati tanggal akhir."
            : "",
    };
  }
  if (!dateOnly(day))
    return { from: "", to: "", error: "Tanggal hari ini tidak tersedia." };
  return { ...filterDateRange(filters.period, day), error: "" };
}
export function invoicePaymentStatus(o) {
  if (
    o.total == null ||
    o.paid == null ||
    !Number.isFinite(Number(o.total)) ||
    !Number.isFinite(Number(o.paid)) ||
    Number(o.total) < 0 ||
    Number(o.paid) < 0
  )
    return "unknown";
  const total = Math.round(Number(o.total) * 100),
    paid = Math.round(Number(o.paid) * 100);
  return paid >= total ? "paid" : paid > 0 ? "partial" : "unpaid";
}
export function outboundInvoiceView(
  orders,
  filters,
  day,
  { finance = true, transfers = [] } = {},
) {
  const period = invoicePeriod(filters, day);
  const cancelledIds = new Set(
    transfers.filter((t) => t.status === "cancelled").map((t) => t.id),
  );
  const groups = { issued: [], drafts: [], cancelled: [] };
  for (const o of orders) {
    if (o.status === "cancelled" || cancelledIds.has(o.id)) groups.cancelled.push(o);
    else if (o.invoiceNo) groups.issued.push(o);
    else groups.drafts.push(o);
  }
  const sorted = (rows, key) =>
    [...rows].sort(
      (a, b) =>
        String(b[key] || "").localeCompare(String(a[key] || "")) ||
        String(a.id).localeCompare(String(b.id)),
    );
  const missingDates = groups.issued.filter((o) => !invoiceDate(o.issuedAt)).length;
  const active = period.error
    ? []
    : sorted(
        groups.issued.filter((o) => {
          const date = invoiceDate(o.issuedAt);
          return (
            (!period.from && !period.to) ||
            (!!date && date >= period.from && date <= period.to)
          );
        }),
        "issuedAt",
      );
  const summary =
    finance && !period.error
      ? active.reduce(
          (sum, o) => {
            if (invoicePaymentStatus(o) === "unknown") {
              sum.incomplete = true;
              return sum;
            }
            sum.total += Math.round(Number(o.total) * 100);
            sum.paid += Math.round(Number(o.paid) * 100);
            return sum;
          },
          { total: 0, paid: 0, incomplete: false },
        )
      : null;
  if (summary) {
    summary.remaining = (summary.total - summary.paid) / 100;
    summary.total /= 100;
    summary.paid /= 100;
  }
  const issued = active.filter(
    (o) =>
      !finance ||
      !filters.payment ||
      filters.payment === "all" ||
      (filters.payment === "paid"
        ? invoicePaymentStatus(o) === "paid"
        : ["unpaid", "partial"].includes(invoicePaymentStatus(o))),
  );
  // Partial invoices contribute only their unpaid balance to the Tagihan tab.
  const selectedAmount =
    !summary || summary.incomplete
      ? null
      : filters.payment === "paid"
        ? issued.reduce((sum, o) => sum + Math.round(Number(o.total) * 100), 0) / 100
        : filters.payment === "unpaid"
          ? summary.remaining
          : summary.total;
  return {
    period,
    missingDates,
    summary,
    activeCount: active.length,
    selectedAmount,
    issued,
    drafts: sorted(groups.drafts, "createdAt"),
    cancelled: sorted(groups.cancelled, "createdAt"),
  };
}
const invoiceFilterCache = new Map();
const filterKey = (s, store, space) =>
  `maniac-invoice-filters-v1:${s.me?.userId || s.me?.id || "anonymous"}:${space || "default"}:${store}`;
const cleanInvoiceFilters = (value = {}) => ({
  period: Object.hasOwn(invoicePeriods, value?.period) ? value.period : "all",
  payment: ["all", "paid", "unpaid"].includes(value?.payment) ? value.payment : "all",
  from: dateOnly(value?.from),
  to: dateOnly(value?.to),
});
export function loadInvoiceFilters(s, store, space, storage = globalThis.sessionStorage) {
  const key = filterKey(s, store, space);
  try {
    return cleanInvoiceFilters(JSON.parse(storage.getItem(key) || "null"));
  } catch {
    return cleanInvoiceFilters(invoiceFilterCache.get(key));
  }
}
export function saveInvoiceFilters(
  s,
  store,
  space,
  filters,
  storage = globalThis.sessionStorage,
) {
  const key = filterKey(s, store, space),
    value = cleanInvoiceFilters(filters);
  invoiceFilterCache.set(key, value);
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    /* Keep filters in this session's memory if browser storage is disabled. */
  }
  return value;
}
