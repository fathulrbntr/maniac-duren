import { checkoutTotals, validPayment } from "./cashier.mjs";
import { requireShift } from "./cashier-shifts.mjs";
import { checkOrder, requirements } from "./order-stock.mjs";
import { requireEnabledPayment } from "../pengaturan/payment-methods.mjs";
import { today } from "../sistem/core.mjs";
import { cashPaymentTotals, cashRoundingFields } from "./cash-rounding.mjs";

export const localCheckoutActions = new Set(["order_create", "order_pay"]);
export const checkoutSnapshotMaxAge = 12 * 60 * 60 * 1000;

// This is a provisional local view. Only the server books FIFO cost and ledgers.
export function prepareLocalCheckout(state, action, input, terminalId, now = Date.now()) {
  if (!localCheckoutActions.has(action) || !(state.checkoutVersion >= 149))
    throw Error("Penyimpanan cepat belum tersedia. Perbarui POS.");
  if (!state.access?.sell || !state.me?.id || !state.me?.userId)
    throw Error("Hak akses kasir diperlukan.");
  if (!state.stores.some((s) => s.id === input.storeId))
    throw Error("Cabang tidak dapat diakses.");
  if (
    !state.checkoutTerminals?.some(
      (t) => t.storeId === input.storeId && t.terminalId === terminalId,
    )
  )
    throw Error("Perangkat kasir belum terdaftar untuk cabang ini.");
  if (!input.id || input.date !== today())
    throw Error("Tanggal transaksi berubah. Buka kembali pembayaran.");
  const shift = requireShift(state, input.storeId);
  const payload = {
    ...structuredClone(input),
    dataEpoch: state.dataEpoch,
    checkoutTerminalId: terminalId,
    checkoutShiftId: shift.id,
  };
  requireEnabledPayment(state, payload.storeId, payload.payment);
  if (payload.payment !== "Tunai" && payload.paymentConfirmed !== true)
    throw Error("Periksa dan konfirmasi pembayaran non-tunai terlebih dahulu.");
  let order;
  if (action === "order_pay") {
    const existing = state.orders.find(
      (o) => o.id === payload.orderId && o.store_id === payload.storeId,
    );
    if (
      !existing ||
      existing.payment_status !== "unpaid" ||
      !["queued", "preparing", "ready"].includes(existing.status) ||
      existing.localOperationId
    )
      throw Error("Pesanan sudah dibayar, dibatalkan, atau menunggu sinkronisasi.");
    const totals = cashPaymentTotals(state, payload, existing.total);
    validPayment(payload, totals.total);
    order = {
      ...structuredClone(existing),
      ...(payload.cashDown500 === true
        ? { subtotal: existing.subtotal ?? existing.total }
        : {}),
      total: totals.total,
      ...cashRoundingFields(totals),
    };
  } else {
    const totals = checkoutTotals(state, payload);
    validPayment(payload, totals.total);
    const stock = checkOrder(state, payload.storeId, payload.lines, payload.date);
    if (!stock.ok) throw Error(stock.reason);
    payload.checkoutRecipeVersions = Object.fromEntries(
      totals.quote.lines
        .filter(
          (line) =>
            state.products.find((p) => p.id === line.productId)?.itemType === "recipe",
        )
        .map((line) => {
          const recipe = state.recipes.find((r) => r.outputId === line.productId);
          return [line.productId, { recipeId: recipe.id, version: recipe.version }];
        }),
    );
    const lines = totals.quote.lines.map((line, index) => {
      const product = state.products.find((p) => p.id === line.productId);
      return {
        ...structuredClone(line),
        lineId: `${payload.id}:${index}`,
        name: product.name,
        itemType:
          product.stockUnit === "kg_butir" ? "fruit" : product.itemType || "direct",
        unit: product.stockUnit === "kg_butir" ? line.unit : product.stockUnit,
        ...(payload.lines[index].barcode
          ? { barcode: payload.lines[index].barcode }
          : {}),
      };
    });
    order = {
      id: payload.id,
      store_id: payload.storeId,
      business_date: payload.date,
      created_at: new Date(now).toISOString(),
      created_by: state.me.id,
      status: lines.some((l) => l.itemType === "recipe") ? "queued" : "paid",
      table_no: totals.quote.tableNo,
      note: totals.quote.note,
      lines,
      subtotal: totals.subtotal,
      discount: totals.discount,
      total: totals.total,
      ...cashRoundingFields(totals),
      consumption: [],
      reserved: {},
      cost: null,
      // Freeze recipe requirements at local commit; later catalog changes must
      // never rewrite a paid receipt or free the stock it already reserved.
      localRequirements: Object.fromEntries(requirements(state, lines)),
    };
  }
  Object.assign(order, {
    paid: Number(payload.paid),
    paid_date: payload.date,
    payment: payload.payment,
    payment_status: "paid",
    member_id: payload.memberId || null,
    member_name: payload.memberName || null,
    cashierId: state.me.id,
    cashierName: state.me.name,
    cashierShiftId: shift.id,
    localOperationId: payload.id,
    localSync: "pending",
    localPaidAt: new Date(now).toISOString(),
  });
  return { id: payload.id, action, payload, order };
}

export function localCheckoutReceipt(record) {
  // Older outbox rows omitted payment date/member fields on order_pay. Derive
  // their display from the frozen payload without rewriting its journal record.
  return {
    ...structuredClone(record.order),
    paid_date: record.payload.date,
    member_id: record.payload.memberId || null,
    member_name: record.payload.memberName || null,
    localSync: record.status,
  };
}

function reserveLocally(state, order) {
  for (const [key, need] of Object.entries(order.localRequirements || {})) {
    const id = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("lot:")) {
      const lot = state.lots.find((l) => l.id === id && l.storeId === order.store_id);
      if (lot) {
        lot.kg = Math.max(0, Number(lot.kg) - Number(need.qty));
        lot.pieces = Math.max(0, Number(lot.pieces) - Number(need.pieces || 0));
      }
    } else {
      let remaining = Number(need.qty);
      const lots = state.unitLots
        .filter(
          (l) =>
            l.storeId === order.store_id &&
            l.productId === id &&
            l.date <= order.business_date &&
            (!l.expiry || l.expiry >= order.business_date),
        )
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
      for (const lot of lots) {
        const amount = Math.min(Math.max(0, Number(lot.qty)), remaining);
        lot.qty -= amount;
        remaining -= amount;
        if (remaining <= 1e-8) break;
      }
    }
  }
  for (const line of order.lines) {
    if (!line.barcode) continue;
    const unit = state.fruitUnits?.find((u) => u.barcode === line.barcode);
    if (unit) Object.assign(unit, { status: "sold", orderId: order.id });
  }
}

export function projectCheckoutState(base, records) {
  const state = structuredClone(base);
  state.orders ||= [];
  for (const record of records) {
    // A reset starts a separate ledger. Old receipts remain in the outbox review.
    if (record.payload.dataEpoch !== base.dataEpoch || record.status === "rejected")
      continue;
    // Online intents are not paid orders until the server acknowledges them.
    if (record.payload.checkoutOnline === true && record.status !== "synced") continue;
    // Once a persisted full server snapshot includes the acknowledged operation,
    // future history pagination must not reserve this old sale a second time.
    if (record.status === "synced" && record.incorporatedAt != null) continue;
    const index = state.orders.findIndex((o) => o.id === record.order.id);
    const known = index >= 0 ? state.orders[index] : null;
    const serverPaid =
      known &&
      (known.payment_status === "paid" ||
        known.payment_status === "refunded" ||
        known.status === "cancelled");
    if (serverPaid) {
      if (record.status !== "synced") {
        known.localSync = record.status;
        known.localOperationId = record.id;
      }
      continue;
    }
    const order = localCheckoutReceipt(record);
    if (record.action === "order_create" && !known) reserveLocally(state, order);
    if (index >= 0) state.orders[index] = order;
    else state.orders.push(order);
    const approvalId = record.payload.discountApprovalId;
    if (approvalId) {
      const approval = state.cashierApprovals?.find((a) => a.id === approvalId);
      if (approval) Object.assign(approval, { status: "used", used_by: order.id });
    }
    state.cashierShiftEntries ||= [];
    if (
      !state.cashierShiftEntries.some((e) => e.sourceId === order.id && e.kind === "sale")
    ) {
      state.cashierShiftEntries.push({
        id: record.id,
        shiftId: order.cashierShiftId,
        storeId: order.store_id,
        sourceKind: "order",
        sourceId: order.id,
        kind: "sale",
        payment: order.payment,
        amount: order.total,
        cashierId: order.cashierId,
        cashierName: order.cashierName,
        createdAt: order.localPaidAt,
        localSync: record.status,
      });
    }
  }
  return state;
}
