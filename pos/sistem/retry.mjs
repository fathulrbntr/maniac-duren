import { supplyActions } from "./warehouse-flow.mjs";
import {
  openingStockActions,
  openingStockAcknowledged,
} from "../inventory/opening-stock.mjs";
import {
  voidDecisionAcknowledged,
  voidStockCorrectionAcknowledged,
} from "../cashier/cashier.mjs";
// The journal is durable before dispatch. Replays always retain the original ID.
const PREFIX = "maniac-pos-pending-operation-v1";
let scope = "",
  key = PREFIX,
  pending = null,
  settledId = "",
  blockingError = null,
  migrationError = null,
  migrationWriteError = null,
  legacyKey = PREFIX,
  migrationPending = false,
  legacyRecord = null,
  fromLegacy = false;
const heldLocks = new Set();
const blocked = (message) =>
  Object.assign(Error(message), { retryBlocked: true, definitive: true });
const storageFailure = () =>
  blocked(
    "Catatan transaksi belum dapat disimpan atau dibaca di perangkat. Transaksi baru dihentikan. Jangan hapus data browser; coba kembali atau hubungi admin.",
  );

const tracked = new Set([
  ...supplyActions,
  ...openingStockActions,
  "stock_opname_create",
  "stock_opname_count",
  "stock_opname_submit",
  "stock_opname_approve",
  "stock_opname_cancel",
  "cash_deposit_save",
  "cash_deposit_void",
  "crm_member_save",
  "crm_rule_save",
  "payment_settings_save",
  "cashier_shift_open",
  "cashier_shift_close",
  "document_save",
  "document_issue",
  "document_cancel",
  "letterhead_save",
  "petty_request",
  "petty_pay",
  "petty_reject",
  "expense_save",
  "cashier_expense_save",
  "expense_funding",
  "expense_void",
  "store_save",
  "reject_mark",
  "reject_process",
  "reject_coral",
  "reject_loss",
  "reject_void",
  "order_void",
  "order_void_stock_correct",
  "discount_save",
  "cashier_approval_request",
  "cashier_approval_decide",
  "product_variants_save",
  "pos_category_save",
  "order_direct",
  "order_complete",
  "order_create",
  "order_start",
  "order_ready",
  "order_pay",
  "order_cancel",
  "sort",
  "inventory_loss",
  "recover",
  "employee_save",
  "attendance_in",
  "attendance_out",
  "work_hours_save",
  "sale",
  "void",
  "production_void",
  "waste_void",
  "receipt",
  "receipt_batch",
  "movement",
  "unit_receipt",
  "produce",
  "waste_process",
]);
const signature = (action, payload) =>
  JSON.stringify({ action, payload: { ...payload, id: undefined } }, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );

function decode(raw) {
  if (raw === null || raw === "null") return null;
  const value = JSON.parse(raw);
  if (value?.scope !== undefined && value.scope !== scope) throw storageFailure();
  if (value?.version === 2 && typeof value.settledId === "string")
    return { settledId: value.settledId };
  if (value?.version === 2 && typeof value.archivedId === "string")
    return { archivedId: value.archivedId };
  if (
    !value ||
    !tracked.has(value.action) ||
    typeof value.id !== "string" ||
    !value.id ||
    !value.payload ||
    typeof value.payload !== "object" ||
    Array.isArray(value.payload) ||
    value.payload.id !== value.id
  )
    throw storageFailure();
  return { ...value, key: signature(value.action, value.payload) };
}

function syncPending({ restored = false } = {}) {
  try {
    const saved = decode(globalThis.localStorage.getItem(key));
    if (!saved && pending && !fromLegacy) throw storageFailure();
    if (saved?.settledId || saved?.archivedId) {
      pending = null;
      settledId = saved.settledId || saved.archivedId;
      fromLegacy = false;
    } else if (saved) {
      fromLegacy = false;
      settledId = "";
      const same = pending?.id === saved.id && pending?.key === saved.key;
      pending = {
        ...saved,
        uncertain: restored || !same || pending?.uncertain || !!saved.uncertain,
      };
    }
    blockingError = migrationError || migrationWriteError;
  } catch {
    blockingError = storageFailure();
  }
  return pending;
}

function write(record) {
  const raw = JSON.stringify(record);
  try {
    globalThis.localStorage.setItem(key, raw);
    if (globalThis.localStorage.getItem(key) !== raw) throw storageFailure();
    blockingError = null;
    return true;
  } catch {
    blockingError = storageFailure();
    return false;
  }
}

function inspectLegacy() {
  if (
    !migrationPending ||
    (blockingError &&
      blockingError !== migrationError &&
      blockingError !== migrationWriteError)
  )
    return;
  migrationError = null;
  try {
    legacyRecord = decode(globalThis.sessionStorage?.getItem(legacyKey) ?? null);
    if (!legacyRecord || legacyRecord.settledId || legacyRecord.archivedId) {
      if (fromLegacy && pending) throw storageFailure();
      migrationPending = false;
      blockingError = null;
      return;
    }
    if (settledId === legacyRecord.id) {
      blockingError = null;
      return;
    }
    if (pending && (pending.id !== legacyRecord.id || pending.key !== legacyRecord.key)) {
      blockingError = migrationError = blocked(
        "Ada transaksi tertunda dari sesi sebelumnya yang perlu diperiksa. Jangan membuat transaksi baru atau menghapus data browser; hubungi admin.",
      );
      return;
    }
    if (!pending) {
      pending = { ...legacyRecord, scope, uncertain: true };
      fromLegacy = true;
    }
    blockingError = migrationWriteError;
  } catch {
    blockingError = migrationError = storageFailure();
  }
}

function migrateLegacy() {
  retryStatus();
  if (blockingError && blockingError !== migrationWriteError) throw blockingError;
  if (!migrationPending) return;
  if (!heldLocks.has(key))
    throw blocked("Tunggu pemulihan catatan transaksi sebelum menyimpan kembali.");
  // The caller owns the same cross-tab lock used by preparation and settlement.
  // Read-only UI updates never overwrite a journal or remove an older tab copy.
  if (settledId !== legacyRecord.id) {
    if (!write({ ...pending, version: 2, scope })) {
      migrationWriteError = blockingError;
      throw blockingError;
    }
    migrationWriteError = null;
    fromLegacy = false;
  }
  try {
    globalThis.sessionStorage.removeItem(legacyKey);
    if (globalThis.sessionStorage.getItem(legacyKey) !== null) throw storageFailure();
    legacyRecord = null;
    migrationPending = false;
    migrationError = null;
  } catch {
    blockingError = migrationError = storageFailure();
    throw blockingError;
  }
}

export function setRetryScope(nextScope, { legacyScope = nextScope } = {}) {
  scope = String(nextScope || "");
  key = PREFIX + (scope ? ":" + scope : "");
  legacyKey = PREFIX + (legacyScope ? ":" + legacyScope : "");
  migrationPending = true;
  legacyRecord = null;
  fromLegacy = false;
  pending = null;
  settledId = "";
  blockingError = null;
  migrationError = null;
  migrationWriteError = null;
  syncPending({ restored: true });
  inspectLegacy();
}

export function resetRetryArchive() {
  try {
    const records = JSON.parse(
      globalThis.localStorage.getItem(key + ":reset-archive") || "[]",
    );
    if (
      !Array.isArray(records) ||
      records.some(
        (record) =>
          record?.scope !== scope ||
          !record?.payload ||
          record.payload.id !== record.id ||
          typeof record.archivedAt !== "string" ||
          typeof record.resetEpoch !== "string",
      )
    )
      throw storageFailure();
    return records;
  } catch {
    blockingError = storageFailure();
    return [];
  }
}

export function retryStatus() {
  syncPending();
  inspectLegacy();
  const archived = resetRetryArchive();
  return {
    scope,
    pending: pending ? structuredClone(pending) : null,
    error: blockingError,
    migrationNeeded: migrationPending && !!legacyRecord,
    archivedCount: archived.length,
  };
}

export function pendingRetry() {
  return retryStatus().pending;
}

export async function withRetryLock(callback) {
  const expectedScope = scope,
    expectedKey = key;
  let locks;
  try {
    locks = globalThis.navigator?.locks;
  } catch {}
  if (!locks?.request)
    throw blocked(
      "Browser belum mendukung penguncian transaksi aman. Perbarui browser sebelum menyimpan transaksi.",
    );
  return locks.request(
    expectedKey,
    { mode: "exclusive", ifAvailable: true },
    async (lock) => {
      if (!lock)
        throw blocked(
          "Transaksi sedang diproses di tab lain. Tunggu hasilnya sebelum mencoba kembali.",
        );
      if (scope !== expectedScope)
        throw blocked("Sesi berubah. Periksa akun aktif sebelum mencoba kembali.");
      heldLocks.add(expectedKey);
      try {
        migrateLegacy();
        return await callback();
      } finally {
        heldLocks.delete(expectedKey);
      }
    },
  );
}

export function prepareRetry(action, payload, { dataEpoch } = {}) {
  migrateLegacy();
  if (blockingError) throw blockingError;
  if (typeof dataEpoch === "string" && dataEpoch) {
    if (
      (pending && pending.payload.dataEpoch !== dataEpoch) ||
      (Object.hasOwn(payload, "dataEpoch") && payload.dataEpoch !== dataEpoch)
    )
      throw blocked(
        "Data operasional sudah direset. Periksa catatan sebelum reset; jangan kirim ulang transaksi lama.",
      );
    // Bind the server generation before the immutable journal is written. Never
    // replace an old generation when recovering an existing operation.
    payload = { ...payload, dataEpoch };
  }
  const operationKey = signature(action, payload);
  // Untracked settings writes must not bypass an unresolved financial operation.
  if (pending && pending.key !== operationKey)
    throw blocked(
      "Pengiriman sebelumnya belum pasti. Periksa / kirim ulang transaksi tersebut sebelum membuat transaksi berbeda.",
    );
  if (!tracked.has(action)) return payload;
  if (typeof payload.id !== "string" || !payload.id)
    throw blocked("ID transaksi tidak valid. Muat ulang dan periksa transaksi tertunda.");
  if (!pending) {
    pending = {
      version: 2,
      scope,
      key: operationKey,
      id: payload.id,
      action,
      payload: structuredClone(payload),
      createdAt: new Date().toISOString(),
      uncertain: false,
    };
  }
  if (!write(pending)) throw blockingError;
  return structuredClone(pending.payload);
}

export function settleRetry(
  action,
  uncertain = false,
  expectedId,
  expectedScope = scope,
  { confirmed = false } = {},
) {
  if (expectedScope !== scope) return false;
  retryStatus();
  if (!pending || pending.action !== action) return false;
  if (expectedId && pending.id !== expectedId) return false;
  if (uncertain) {
    pending.uncertain = true;
    if (!blockingError) write(pending);
    return false;
  }
  if (blockingError) return false;
  // A rejection after an uncertain attempt cannot prove the earlier attempt failed.
  if (!expectedId || (pending.uncertain && !confirmed)) return false;
  const current = pending;
  if (
    !write({
      version: 2,
      scope,
      settledId: current.id,
      settledAt: new Date().toISOString(),
    })
  )
    return false;
  pending = null;
  settledId = current.id;
  return true;
}

// Called only after an authenticated fresh read, under the normal cross-tab lock.
// Archive first, verify durability, then release the pending slot. This never
// claims that the old transaction succeeded and never sends it to the new dataset.
export function archiveResetRetry(state, { scope: expectedScope = scope } = {}) {
  if (expectedScope !== scope) return false;
  migrateLegacy();
  if (blockingError) throw blockingError;
  if (
    !pending ||
    typeof state?.dataEpoch !== "string" ||
    !state.dataEpoch ||
    pending.payload.dataEpoch === state.dataEpoch
  )
    return false;
  if (!heldLocks.has(key))
    throw blocked("Tunggu penguncian catatan transaksi sebelum mengarsipkan reset.");
  const current = structuredClone(pending);
  const records = resetRetryArchive();
  if (blockingError) throw blockingError;
  const existing = records.find((record) => record.id === current.id);
  if (existing && signature(existing.action, existing.payload) !== current.key)
    throw storageFailure();
  if (!existing)
    records.push({
      ...current,
      archivedAt: new Date().toISOString(),
      resetEpoch: state.dataEpoch,
      resetAt: state.dataResetAt || null,
      archiveReason:
        "Data operasional direset; status pengiriman lama tidak disimpulkan.",
    });
  const raw = JSON.stringify(records);
  try {
    globalThis.localStorage.setItem(key + ":reset-archive", raw);
    if (globalThis.localStorage.getItem(key + ":reset-archive") !== raw)
      throw storageFailure();
  } catch {
    blockingError = storageFailure();
    throw blockingError;
  }
  if (
    !write({
      version: 2,
      scope,
      archivedId: current.id,
      archivedAt: new Date().toISOString(),
    })
  )
    throw blockingError;
  pending = null;
  settledId = current.id;
  return true;
}

// A transfer may have been restored by the office while the scanner was offline.
// Only a completed fruit manifest proves the result. Weight or count alone cannot.
function sameSubmittedFruit(state, { action, payload }) {
  if (!["branch_note_draft", "branch_note_pack"].includes(action)) return false;
  const { barcodes, quantities, noteId, revision, dataEpoch } = payload;
  if (
    !dataEpoch ||
    state.dataEpoch !== dataEpoch ||
    !Number.isInteger(revision) ||
    !Array.isArray(barcodes) ||
    !barcodes.length ||
    !Array.isArray(quantities) ||
    quantities.length
  )
    return false;
  const note = state.branchNotes?.find((n) => n.id === noteId);
  if (
    !note ||
    note.revision <= revision ||
    !Number.isInteger(note.revision) ||
    !["ready", "approved", "dispatched"].includes(note.status) ||
    !Array.isArray(note.lines) ||
    !note.lines.length ||
    note.lines.some((line) => line.kind !== "fruit") ||
    note.items?.length !== barcodes.length
  )
    return false;
  const labels = new Set(barcodes);
  return (
    labels.size === barcodes.length &&
    note.items.every(
      (item) => typeof item.barcode === "string" && labels.delete(item.barcode),
    )
  );
}

export function reconcileRetry(state, { scope: expectedScope = scope } = {}) {
  if (expectedScope !== scope) return false;
  retryStatus();
  if (!pending) return false;
  // An ID from a different dataset can never confirm an old payment.
  if (
    typeof state?.dataEpoch === "string" &&
    state.dataEpoch &&
    pending.payload.dataEpoch !== state.dataEpoch
  )
    return false;
  if (sameSubmittedFruit(state, pending))
    return settleRetry(pending.action, false, pending.id, scope, { confirmed: true });
  if (openingStockActions.has(pending.action)) {
    return openingStockAcknowledged(state, pending.action, pending.payload)
      ? settleRetry(pending.action, false, pending.id, scope, { confirmed: true })
      : false;
  }
  if (pending.action === "order_void_stock_correct") {
    return voidStockCorrectionAcknowledged(state, pending.payload)
      ? settleRetry(pending.action, false, pending.id, scope, { confirmed: true })
      : false;
  }
  if (
    pending.action === "cashier_approval_decide" &&
    state.voidApprovalVersion >= 150 &&
    (Object.hasOwn(pending.payload, "refundConfirmed") ||
      state.cashierApprovals?.some(
        (row) => row.id === pending.payload.approvalId && row.kind === "void",
      ))
  ) {
    return voidDecisionAcknowledged(state, pending.payload)
      ? settleRetry(pending.action, false, pending.id, scope, { confirmed: true })
      : false;
  }
  if (
    pending.action === "receipt_batch" &&
    pending.payload.lines?.length &&
    pending.payload.lines.every((line) =>
      (state.lots || []).some(
        (lot) => lot.id === line.id && lot.shipmentId === pending.id,
      ),
    )
  ) {
    return settleRetry(pending.action, false, pending.id, scope, { confirmed: true });
  }
  const rows = supplyActions.has(pending.action)
    ? state.supplyEvents || []
    : {
        cash_deposit_save: state.cashDepositEvents,
        cash_deposit_void: state.cashDepositEvents,
        document_save: state.adminEvents,
        document_issue: state.adminEvents,
        document_cancel: state.adminEvents,
        letterhead_save: state.adminEvents,
        petty_request: state.pettyRequests,
        petty_pay: state.adminEvents,
        petty_reject: state.adminEvents,
        expense_save: state.adminEvents,
        cashier_expense_save: state.myStoreExpenses,
        expense_funding: state.adminEvents,
        expense_void: state.adminEvents,
        crm_member_save: state.crmEvents,
        crm_rule_save: state.crmEvents,
        payment_settings_save: state.paymentSettingEvents || state.events,
        cashier_shift_open: state.cashierShiftEvents,
        cashier_shift_close: state.cashierShiftEvents,
        order_create: state.orders,
        sale: state.sales,
        receipt: state.lots,
        movement: state.movements,
        unit_receipt: state.unitLots,
        produce: state.productions,
        waste_process: state.wasteRuns,
        reject_mark: state.rejectRecords,
        reject_process: state.rejectRecords,
        reject_coral: state.rejectRecords,
        reject_loss: state.rejectRecords,
        cashier_approval_request: state.cashierApprovals,
      }[pending.action] ||
      state.events ||
      [];
  if (
    (pending.action === "store_save" &&
      (state.stores || []).some((s) => s.profileVersion === pending.id)) ||
    rows.some((row) => row.id === pending.id) ||
    (pending.action === "reject_void" &&
      (state.rejectRecords || []).some((r) => r.voidEventId === pending.id)) ||
    (["order_void", "order_cancel"].includes(pending.action) &&
      (state.orders || []).some((o) => o.void_meta?.eventId === pending.id))
  ) {
    return settleRetry(pending.action, false, pending.id, scope, { confirmed: true });
  }
  return false;
}
