import { applySupplyResponse, supplyActions } from "../sistem/warehouse-flow.mjs";
import { stockOpnameActions } from "../inventory/stock-opname.mjs";
import {
  openingStockActions,
  openingStockAcknowledged,
} from "../inventory/opening-stock.mjs";
import {
  voidDecisionAcknowledged,
  voidStockCorrectionAcknowledged,
} from "../cashier/cashier.mjs";

// One route per mutation. Database authorization and retry IDs remain authoritative.
const payloadRoutes = new Map([
  ["pos_category_save", "pos_menu_category_save"],
  ["product_variants_save", "pos_product_variants_save"],
  ["payment_settings_save", "pos_payment_settings_save"],
  ["receipt_batch", "pos_receive_shipment"],
]);
const actionRoutes = new Map([
  ["order_void_stock_correct", "pos_void_stock_mutate"],
  ...[...openingStockActions].map((action) => [action, "pos_opening_stock_mutate"]),
  ["opening_stock_supplier", "pos_opening_supplier_mutate"],
  ...[...stockOpnameActions].map((action) => [action, "pos_stock_opname_mutate"]),
  ["petty_request", "pos_petty_mutate"],
  ["petty_pay", "pos_petty_mutate"],
  ["petty_reject", "pos_petty_mutate"],
  ["cashier_expense_save", "pos_warehouse_mutate"],
  ["expense_funding", "pos_warehouse_mutate"],
  ["cash_deposit_save", "pos_cash_deposit_mutate"],
  ["cash_deposit_void", "pos_cash_deposit_mutate"],
  ["cashier_shift_open", "pos_cashier_shift_mutate"],
  ["cashier_shift_close", "pos_cashier_shift_mutate"],
  ["checkout_terminal_claim", "pos_checkout_terminal_mutate"],
  ["checkout_terminal_release", "pos_checkout_terminal_mutate"],
]);

const record = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const identifier = (value) => typeof value === "string" && value.trim().length > 0;
const revision = (value) => Number.isInteger(value) && value >= 0;
const scans = (value) =>
  Array.isArray(value) &&
  value.every(
    (row) =>
      record(row) &&
      identifier(row.barcode) &&
      identifier(row.productId) &&
      Number.isFinite(row.grams) &&
      row.grams > 0,
  );

function incompleteResponse() {
  // A valid HTTP response alone does not establish that this operation was saved.
  // Keep its original payload/ID available for reconciliation or an exact retry.
  return Error(
    "Respons penyimpanan belum lengkap. Status transaksi belum pasti; periksa pengiriman tertunda sebelum mencoba lagi.",
  );
}

function validDelta(state, action, payload, response) {
  const event = response.event;
  if (
    !record(event) ||
    !identifier(event.id) ||
    event.id !== payload.id ||
    event.action !== action
  )
    return false;
  if (response.supplyDelta === true && !response.warehouseDelta) {
    const hasPlan = identifier(response.planId),
      hasOutbound = record(response.outbound);
    if (hasPlan === hasOutbound) return false;
    if (hasPlan) {
      const receiving = response.receiving;
      return (
        (!payload.planId || response.planId === payload.planId) &&
        state.receiptPlans?.some((plan) => plan.id === response.planId) &&
        record(receiving) &&
        identifier(receiving.status) &&
        revision(receiving.revision) &&
        scans(receiving.scanChanges ?? receiving.scans) &&
        (receiving.removedBarcode == null || identifier(receiving.removedBarcode))
      );
    }
    const outbound = response.outbound;
    return (
      identifier(outbound.id) &&
      (!payload.orderId || outbound.id === payload.orderId) &&
      (action !== "outbound_save" || outbound.id === (payload.orderId || payload.id)) &&
      identifier(outbound.status) &&
      revision(outbound.revision) &&
      Array.isArray(outbound.lines) &&
      scans(outbound.items) &&
      (outbound.itemsDelta == null || outbound.itemsDelta === true) &&
      (outbound.removedBarcode == null || identifier(outbound.removedBarcode))
    );
  }
  if (response.warehouseDelta !== true || response.supplyDelta) return false;
  return (
    identifier(response.transferId) &&
    (!payload.transferId || response.transferId === payload.transferId) &&
    (!event.transferId || event.transferId === response.transferId) &&
    state.transfers?.some((transfer) => transfer.id === response.transferId) &&
    Array.isArray(response.scans) &&
    response.scans.every(
      (row) =>
        record(row) &&
        identifier(row.barcode) &&
        (row.scannedAt === null || identifier(row.scannedAt)),
    )
  );
}

function validateResponse(state, action, payload, response, supply) {
  if (!record(response)) throw incompleteResponse();
  if (response.checkoutRejected === true) {
    if (
      response.checkoutVersion !== 160 ||
      response.checkoutDelta ||
      response.checkoutTerminalDelta ||
      payload.checkoutOnline !== true ||
      response.operationId !== payload.id ||
      response.action !== action ||
      response.dataEpoch !== payload.dataEpoch ||
      response.me?.id !== state.me?.id ||
      response.me?.userId !== state.me?.userId ||
      !["order_create", "order_pay"].includes(action) ||
      !identifier(response.reason)
    )
      throw incompleteResponse();
    throw Object.assign(Error(response.reason), {
      definitive: true,
      checkoutRejected: true,
      acknowledgement: response,
    });
  }
  if (response.checkoutDelta || response.checkoutTerminalDelta) {
    if (
      ![149, 160].includes(response.checkoutVersion) ||
      response.operationId !== payload.id ||
      response.action !== action ||
      response.dataEpoch !== payload.dataEpoch ||
      !record(response.me) ||
      response.me.id !== state.me?.id ||
      response.me.userId !== state.me?.userId ||
      !payload.checkoutTerminalId ||
      (response.checkoutDelta && response.checkoutTerminalDelta)
    )
      throw incompleteResponse();
    if (response.checkoutDelta) {
      const order = response.order;
      if (
        !["order_create", "order_pay"].includes(action) ||
        !record(order) ||
        order.id !== (payload.orderId || payload.id) ||
        order.store_id !== payload.storeId ||
        !Array.isArray(order.lines) ||
        !Number.isFinite(Number(order.total)) ||
        !Number.isFinite(Number(order.paid))
      )
        throw incompleteResponse();
    } else if (
      !["checkout_terminal_claim", "checkout_terminal_release"].includes(action) ||
      response.storeId !== payload.storeId ||
      (action === "checkout_terminal_claim" &&
        (!record(response.terminal) ||
          response.terminal.storeId !== payload.storeId ||
          response.terminal.terminalId !== payload.checkoutTerminalId)) ||
      (action === "checkout_terminal_release" && response.terminal !== null)
    )
      throw incompleteResponse();
    return;
  }
  if (
    payload.checkoutTerminalId &&
    [
      "order_create",
      "order_pay",
      "checkout_terminal_claim",
      "checkout_terminal_release",
    ].includes(action)
  )
    throw incompleteResponse();
  if (response.supplyDelta || response.warehouseDelta) {
    if (!supply || !validDelta(state, action, payload, response))
      throw incompleteResponse();
    return;
  }
  if (
    !record(response.me) ||
    !identifier(response.me.id) ||
    !Array.isArray(response.stores) ||
    !Array.isArray(response.products) ||
    (state.me?.id && response.me.id !== state.me.id) ||
    (state.me?.userId && response.me.userId !== state.me.userId) ||
    ["lots", "orders", "unitLots"].some(
      (key) => Array.isArray(state[key]) && !Array.isArray(response[key]),
    )
  )
    throw incompleteResponse();
  if (
    openingStockActions.has(action) &&
    !openingStockAcknowledged(response, action, payload)
  )
    throw incompleteResponse();
  if (
    action === "order_void_stock_correct" &&
    !voidStockCorrectionAcknowledged(response, payload)
  )
    throw incompleteResponse();
  if (
    action === "cashier_approval_decide" &&
    state.voidApprovalVersion >= 150 &&
    (Object.hasOwn(payload, "refundConfirmed") ||
      state.cashierApprovals?.some(
        (row) => row.id === payload.approvalId && row.kind === "void",
      )) &&
    !voidDecisionAcknowledged(response, payload)
  )
    throw incompleteResponse();
}

export async function commitMutation(state, action, payload, request) {
  const supply = supplyActions.has(action);
  const payloadOnly = payloadRoutes.has(action);
  const checkout =
    payload.checkoutTerminalId && ["order_create", "order_pay"].includes(action);
  const rpc = checkout
    ? "pos_checkout_commit"
    : supply
      ? "pos_warehouse_mutate"
      : payloadRoutes.get(action) || actionRoutes.get(action) || "pos_mutate_027";
  const response = await request(
    "/rest/v1/rpc/" + rpc,
    payloadOnly ? { payload } : { action, payload },
  );
  validateResponse(state, action, payload, response, supply);
  return supply ? applySupplyResponse(state, response) : response;
}
