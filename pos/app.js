import { setFeedback } from "./ui/feedback.mjs";
import { installFilterPopups } from "./ui/filter-popup.mjs";
import {
  bindPageEditors,
  closeWorkspaceEditor,
  showWorkspaceEditor,
} from "./ui/workspace-editor.mjs";
import { bindListScroll } from "./ui/list-scroll.mjs";
import { bindRecordPreviews } from "./ui/record-preview.mjs";
import { matchesSearchWords } from "./produk/product-search.mjs";
import { historyPage, bindHistory } from "./transaksi/history-ui.mjs";
import { uiIcon } from "./ui/ui-icons.mjs";
import { accountProfile } from "./sistem/account-profile.mjs";
import {
  officeInventoryPage,
  bindOfficeInventory,
} from "./inventory/office-inventory-ui.mjs";
import { stockOpnamePage, bindStockOpname } from "./inventory/stock-opname-ui.mjs";
import { outboundPage } from "./barang-keluar/outbound-ui.mjs";
import { confirmAction, requestReason } from "../shared/confirmation.mjs";
import { pricesForBranch } from "./produk/branch-prices.mjs";
import { scanAfterReload, reopenScan } from "./barang-masuk/scan-session.mjs";
import { prepareBarcodeInput } from "./perangkat/barcode-scanner.mjs";
import { createBackNavigation } from "./sistem/back-navigation.mjs";
import { homePage, bindHome, bindHomeLiveData } from "./ui/home-ui.mjs";
import { supplierDialog, bindSupplierSelect } from "./barang-masuk/supplier-ui.mjs";
import { commitMutation } from "./data/mutations.mjs";
import { updateConnectionStatus } from "./sistem/connection-ui.mjs";
import {
  createLiveReadCoordinator,
  dispatchLiveData,
  liveDataViews,
} from "./sistem/live-data.mjs";
import { createCheckoutSync } from "./cashier/checkout-sync.mjs";
import { localCheckoutActions } from "./cashier/checkout-local.mjs";
import { updateCheckoutStatus, showCheckoutQueue } from "./cashier/checkout-sync-ui.mjs";
import { showReceipt } from "./cashier/cashier-ui.mjs";
import { supplyActions, location } from "./sistem/warehouse-flow.mjs";
import {
  supplyHome,
  warehouseNotice,
  transfersPage,
  branchPreparationPage,
  pricingPage,
  supplierNotesPage,
  servicePage,
  cuttingPage,
  bindSupply,
  openDispatch,
  openWarehouseReceipt,
} from "./sistem/warehouse-ui.mjs";
import {
  spacesFor,
  hasWarehouseDocuments,
  spaceTitles,
  defaultSpace,
  storePageTitles,
} from "./sistem/workspaces.mjs";
import { resetCustomerDisplay } from "./perangkat/customer-display-channel.mjs";
import { openFruitTransfer } from "./barang-keluar/fruit-transfer-ui.mjs";
import {
  crmPage,
  bindCrm,
  memberFields,
  bindMemberPicker,
  memberReceipt,
} from "./crm/crm-ui.mjs";
import {
  paymentsPage,
  bindPayments,
  paymentOptions,
} from "./pengaturan/payment-methods-ui.mjs";
import {
  availablePayments,
  requireEnabledPayment,
} from "./pengaturan/payment-methods.mjs";
import { validPayment } from "./cashier/cashier.mjs";
import {
  shiftBanner,
  bindShiftBanner,
  shiftsPage,
  bindShiftsPage,
} from "./cashier/cashier-shifts-ui.mjs";
import { activeShift, cashierName, readShiftsDemo } from "./cashier/cashier-shifts.mjs";
import {
  bindDashboard,
  resetDashboard,
  followDashboardStore,
} from "./laporan/dashboard-ui.mjs";
import { createSessionManager } from "./sistem/session.mjs";
import { installButton, bindInstall, setUpdateGuard } from "./sistem/pwa.mjs";
import { pettyPanel, bindPetty } from "./transaksi/petty-cash-ui.mjs";
import {
  expenseDialog,
  reportsPage,
  bindReports,
  selectReportTab,
} from "./laporan/reports-ui.mjs";
import { documentsPage, bindDocuments } from "./laporan/documents-ui.mjs";
import { variantGroupDialog, productVariantDialog } from "./produk/variant-editor.mjs";
import { createSidebarController, sidebarIcon } from "./sistem/sidebar.mjs";
import { openItemLookup } from "./perangkat/product-lookup-ui.mjs";
import { systemDock, bindDockSettings } from "./ui/system-dock.mjs";
import { installMoneyInputs } from "./sistem/money-input.mjs";
import {
  bindProductFilter,
  installSearchableSelects,
} from "./ui/searchable-product-select.mjs";
import {
  openWeighingReceipt,
  showWeighingHistory,
} from "./barang-masuk/receipt-weighing.mjs";
import { inventoryPanel, bindInventory } from "./inventory/inventory-ui.mjs";
import {
  opsPages,
  openOrderTransactions,
  opsPage,
  bindOps,
  clearOrderDraft,
  hasOrderDraft,
} from "./cashier/operations-ui.mjs";
import { saleReceiptTable } from "./perangkat/receipt-layout.mjs";
import { printReceipt } from "./perangkat/receipt-printer.mjs";
import {
  storesPage,
  storeDialog,
  locationLabel,
  locationOptions,
} from "./pengaturan/store-settings.mjs";
import {
  receiptHeader,
  fillReceiptLogo,
  loadStoreLogo,
} from "./pengaturan/store-profile.mjs";
import {
  navigation,
  updateNavigationBadges,
  pageTitles as title,
  canonicalPageId,
  pageIcon as icon,
  visibleSections,
  hasUnsavedForm,
  confirmLeave,
  trackForms,
} from "./sistem/navigation.mjs";
import {
  prepareRetry,
  settleRetry,
  reconcileRetry,
  archiveResetRetry,
  resetRetryArchive,
  pendingRetry,
  setRetryScope,
  retryStatus,
  withRetryLock,
} from "./sistem/retry.mjs";
import { wastePage, bindWaste } from "./reject/waste-ui.mjs";
import {
  recipesPage,
  productionPage,
  unitStockPanel,
  receiptDialog,
  bindProduction,
} from "./kitchen/production-ui.mjs";
import {
  today,
  money,
  num,
  escape as e,
  id,
  emptyState,
  receiptCode,
} from "./sistem/core.mjs";
import { isLegacyStock } from "./produk/catalog.mjs";
import { catalogPanel, productDialog } from "./produk/catalog-ui.mjs";

import { options } from "./sistem/supply-session-ui.mjs";
import { storeExpensesPage, bindStoreExpenses } from "./transaksi/store-expenses-ui.mjs";

let workspace = "";
let homeTarget = null;
let homeOfficeBranch = "";
let hideHomeTotal = false;
let homeSalesPeriod = "last7";
let officePage = "",
  officeBranch = "";
function workspaceAccess() {
  return {
    ...state.access,
    stockOpname: state.stockOpnameVersion >= 141 && !state.stockDemo,
    branchNotes: state.branchNoteVersion >= 135 && !state.stockDemo,
    branchStock: state.branchStockVersion >= 132 && !state.stockDemo,
    legacyOutbound: hasWarehouseDocuments(state),
    pettyCash: state.pettyCashVersion >= 130 && !state.stockDemo,
    cashierExpenses: state.cashierExpenseVersion >= 128 && !state.stockDemo,
    cashierOwner: state.me?.role === "owner",
    crmAdmin: ["owner", "admin"].includes(state.me?.role),
    ...(state.warehouseVersion && !state.stockDemo
      ? { workspace: workspace || defaultSpace(state) }
      : {}),
  };
}
function workspaceSwitch() {
  return state.warehouseVersion && !state.stockDemo
    ? `<div class="workspace-switch segmented-control" role="group" aria-label="Area kerja">${spacesFor(
        state,
      )
        .map(
          (k) =>
            `<button type="button" data-workspace="${k}" aria-pressed="${workspace === k}">${k === "warehouse" && state.branchStockVersion >= 132 ? "Gudang lama" : spaceTitles[k]}</button>`,
        )
        .join("")}</div>`
    : "";
}

const sidebar = createSidebarController();

installMoneyInputs();
installFilterPopups();

const storeContext = () => ({
  displayHost: (payload) => {
    if (mode !== "live") throw Error("Sambungan tablet tersedia pada mode operasional.");
    return request("/rest/v1/rpc/pos_customer_display_host", payload);
  },
  modal,
  mutate,
  render,
  toast,
  assertCheckoutReady,
  getLocalReceipt: (orderId) => checkoutSync?.receipt(orderId),
  crmRead: async (payload) => {
    const session = activeSessionId,
      currentMode = mode,
      demoSession = state.stockDemo?.sessionId;
    const data = await adminRpc("pos_crm_read", { payload });
    if (
      session !== activeSessionId ||
      currentMode !== mode ||
      demoSession !== state.stockDemo?.sessionId
    )
      throw Error("Sesi berubah. Buka kembali CRM.");
    return data;
  },
  demo: mode === "stock-demo",
  loadStoreLogo: (storeId, version) =>
    request("/rest/v1/rpc/pos_store_logo", {
      store_id: storeId,
      expected_version: version || null,
    }),
});

const themeKey = "maniac-pos-theme";
function themeButton(extraClass = "") {
  return `<button type="button" class="small theme-toggle ${extraClass}" data-theme-toggle aria-label="Ganti tema">${uiIcon("light", "theme-light-icon")}${uiIcon("dark", "theme-dark-icon")}<span data-theme-label></span></button>`;
}
function syncThemeControls() {
  const dark = document.documentElement.dataset.theme === "dark";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#14211f" : "#edf4f1");
  document.querySelectorAll("[data-theme-toggle]").forEach((button) => {
    button.setAttribute(
      "aria-label",
      dark ? "Aktifkan mode light" : "Aktifkan mode dark",
    );
    button.setAttribute("aria-pressed", String(dark));
    button.querySelector("[data-theme-label]").textContent = dark ? "Dark" : "Light";
  });
}
document.addEventListener("click", (event) => {
  if (!event.target.closest("[data-theme-toggle]")) return;
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    /* Theme still works when storage is unavailable. */
  }
  syncThemeControls();
});
window.addEventListener("storage", (event) => {
  handleSessionStorage(event);
  if (event.key === themeKey && ["light", "dark"].includes(event.newValue)) {
    document.documentElement.dataset.theme = event.newValue;
    syncThemeControls();
  }
});
let sessions,
  activeSessionId = "",
  loginAttempt = 0,
  authBusy = false,
  startupBusy = false;
const stockFilter = {};
const catalogFilter = { query: "", category: "", itemType: "" };
let stateRevision = 0,
  polling = null,
  verifiedPoll = null,
  nextBadgePoll = 0,
  soundEnabled = false,
  audioContext;
let manualRefreshPending = false,
  manualRefreshRevision = 0;
let connectionFailed = navigator.onLine === false,
  connectionChecking = false,
  connectionCheck = null;
const liveReads = createLiveReadCoordinator();
const seenKitchen = new Map();
let state = emptyState(),
  mode = "",
  config = {},
  view = "home",
  store = "",
  cart = [],
  busy = false,
  scanInFlight = null,
  lastSale = null;
installSearchableSelects(document.body, () => state);
let checkoutSync = null,
  checkoutInitError = null,
  checkoutAutoClaim = "";
const app = document.querySelector("#app");
const name = (kind, k) => state[kind].find((x) => x.id === k)?.name || "—";
const short = (k) =>
  k.startsWith("demo") ? k.toUpperCase() : k.slice(0, 8).toUpperCase();
const field = (label, html) => `<div class="field"><label>${label}</label>${html}</div>`;
function toast(text, tone = "neutral", duration = 5000) {
  const t = document.querySelector("#toast");
  setFeedback(t, (mode === "stock-demo" ? "Demo · " : "") + text, tone);
  t.style.display = "block";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.style.display = "none"), duration);
}
function disconnected() {
  return Object.assign(
    Error("Koneksi terputus. Sambungkan kembali sebelum menyimpan transaksi."),
    { definitive: true, offline: true, notSent: true },
  );
}
function assertCheckoutReady() {
  if (mode !== "live") return;
  const status = retryStatus();
  if (status.error) throw status.error;
  if (status.pending)
    throw Error("Periksa transaksi yang belum terkonfirmasi sebelum pembayaran baru.");
  if (state.checkoutVersion >= 149) {
    if (checkoutInitError) throw checkoutInitError;
    if (!checkoutSync?.enabled()) throw Error("Penyimpanan kasir sedang disiapkan.");
    checkoutSync.assertAvailable(store);
    return;
  }
  if (navigator.onLine === false || connectionFailed) throw disconnected();
}
function updateConnectionBanner() {
  const live = mode === "live",
    status = live ? retryStatus() : {},
    root = document.querySelector(".workspace-content");
  // The scan panel owns in-flight progress. Keep connection failures and
  // unresolved operations visible, without pushing the list down on each scan.
  const pending =
    scanInFlight && status.pending?.id === scanInFlight ? null : status.pending;
  updateConnectionStatus({
    root,
    live:
      live &&
      (!checkoutSync?.enabled() || !!pending || !!status.error || !!status.archivedCount),
    offline: navigator.onLine === false,
    failed: connectionFailed,
    checking: connectionChecking,
    busy,
    pending,
    archivedCount: status.archivedCount,
    reviewArchive: showResetRetryArchive,
    storageError: status.error,
    check: checkConnection,
  });
  // A pending checkout owns the displayed cart until its result is established.
  // Keep the rest of the workspace available for reviewing transactions.
  const freeze = live && (!!status.pending || !!status.error);
  document
    .querySelectorAll(".order-screen button, .order-screen input, .order-screen select")
    .forEach((control) => {
      if (freeze && !busy) {
        if (!control.hasAttribute("data-connection-disabled"))
          control.dataset.connectionDisabled = String(control.disabled);
        control.disabled = true;
      } else if (!freeze && control.hasAttribute("data-connection-disabled")) {
        control.disabled = control.dataset.connectionDisabled === "true";
        delete control.dataset.connectionDisabled;
      }
    });
  updateCheckoutStatus({
    root,
    actions: ["orders", "cashier"].includes(view)
      ? root?.querySelector(".shift-banner-actions")
      : null,
    controller: live ? checkoutSync : null,
    storeId: store,
    shiftOpen: !!activeShift(state, store),
    online: navigator.onLine !== false && !connectionFailed,
    activate: () => activateCheckoutTerminal(),
    details: () =>
      showCheckoutQueue(
        checkoutSync,
        {
          modal,
          toast,
          showReceipt: (orderId) =>
            showReceipt({ ...storeContext(), getState: () => state }, orderId),
          release: () =>
            mutate(
              "checkout_terminal_release",
              { storeId: store },
              { throwOnError: true },
            ),
        },
        store,
      ),
  });
}

async function initializeCheckout(saved) {
  const sessionId = saved?.sessionId;
  const isCurrent = () =>
    !!sessionId &&
    mode === "live" &&
    activeSessionId === sessionId &&
    sessions.read()?.sessionId === sessionId;
  // A previous startup can resume after another account is already using POS.
  // It must not close that account's controller or clear its storage failure.
  if (!isCurrent()) return false;
  checkoutSync?.close();
  checkoutSync = null;
  checkoutInitError = null;
  checkoutAutoClaim = "";
  const controller = createCheckoutSync({
    scope: config.url + ":" + saved.userId,
    userId: saved.userId,
    isCurrent,
    canSend: () =>
      navigator.onLine !== false && !connectionFailed && !busy && !pendingRetry(),
    send: (action, payload, base) =>
      commitMutation(base, action, payload, (path, body) =>
        request(path, body, true, false, 10000),
      ),
    onChange: (fresh) => {
      if (mode !== "live" || activeSessionId !== sessionId) return;
      state = fresh;
      stateRevision++;
      refreshVisibleData();
    },
    onStatus: () => updateConnectionBanner(),
    onConfirmed: (detail) => {
      if (isCurrent())
        document.dispatchEvent(new CustomEvent("pos-operation-confirmed", { detail }));
    },
    onRejected: (detail) => {
      if (isCurrent())
        document.dispatchEvent(new CustomEvent("pos-operation-rejected", { detail }));
    },
    onSynced: () => {
      if (mode === "live" && activeSessionId === sessionId && !busy)
        void checkConnection();
    },
  });
  checkoutSync = controller;
  try {
    const restored = await controller.ready();
    if (!isCurrent() || checkoutSync !== controller) {
      controller.close();
      return false;
    }
    return restored;
  } catch (error) {
    if (isCurrent() && checkoutSync === controller) checkoutInitError = error;
    controller.close();
    return false;
  }
}

async function captureServerRead(allowInactive = false, mutation = false) {
  const controller = checkoutSync;
  if (!controller) return null;
  try {
    const token = await controller.captureServerRead({ allowInactive });
    return {
      controller,
      token,
      ...(mutation ? { state: controller.serverStateForRead(token) } : {}),
    };
  } catch {
    // Keep online administration available; this explicit missing token must
    // never turn an unreadable local journal into an enabled checkout snapshot.
    return { controller, token: null };
  }
}
async function acceptServerState(fresh, read, { partial = false } = {}) {
  const controller = checkoutSync,
    sessionId = activeSessionId,
    currentMode = mode;
  let accepted = true;
  if (fresh.checkoutVersion >= 149 && controller) {
    if (read?.controller !== controller) return false;
    accepted = await controller.acceptServer(fresh, { token: read.token, partial });
    // A storage write may finish after logout, a new account, or a demo switch.
    // Only the same live context may publish its fallback state or warm logos.
    if (
      controller !== checkoutSync ||
      sessionId !== activeSessionId ||
      currentMode !== mode
    )
      return false;
    if (!controller.enabled()) state = fresh;
  } else state = fresh;
  // Warm the small receipt logo cache before a customer reaches payment.
  if (fresh.checkoutVersion >= 149)
    for (const outlet of fresh.stores || [])
      void loadStoreLogo(outlet, storeContext()).catch(() => {});
  return accepted;
}

async function activateCheckoutTerminal(automatic = false) {
  if (mode !== "live" || !checkoutSync?.enabled() || !activeShift(state, store)) return;
  const status = checkoutSync.status();
  const terminal = status.terminals.find(
    (t) =>
      t.storeId === store &&
      (!status.onlineRequired || t.terminalId === status.terminalId),
  );
  if (terminal) return;
  const key = activeSessionId + ":" + store;
  if (automatic && (checkoutAutoClaim === key || navigator.onLine === false)) return;
  checkoutAutoClaim = key;
  try {
    await mutate("checkout_terminal_claim", { storeId: store }, { throwOnError: true });
    refreshVisibleData();
  } catch (error) {
    if (!automatic) toast(error.message, "error");
  }
}
async function reconcilePendingOperation() {
  const original = retryStatus(),
    sessionId = activeSessionId,
    snapshot = state;
  if (!original.pending || mode !== "live") return false;
  try {
    return await withRetryLock(() => {
      const current = retryStatus(),
        pending = current.pending;
      if (
        sessionId !== activeSessionId ||
        mode !== "live" ||
        snapshot !== state ||
        current.scope !== original.scope ||
        pending?.id !== original.pending.id
      )
        return false;
      if (archiveResetRetry(snapshot, { scope: original.scope })) {
        // The full submitted payload remains in the device archive. Clear the
        // old checkout view so it cannot be mistaken for a new payment.
        if (pending.action === "sale") cart = [];
        if (pending.action === "order_create") clearOrderDraft();
        toast(
          "Data operasional direset. Pengiriman lama diarsipkan di perangkat; tidak dikirim kembali.",
          "neutral",
        );
        updateConnectionBanner();
        return true;
      }
      if (!reconcileRetry(snapshot, { scope: original.scope })) return false;
      if (pending.action === "sale") cart = [];
      if (pending.action === "order_create") clearOrderDraft();
      document.dispatchEvent(
        new CustomEvent("pos-operation-confirmed", {
          detail: { action: pending.action, id: pending.id },
        }),
      );
      toast(
        pending.action.startsWith("branch_note_")
          ? "Nota transfer sudah tercatat di server."
          : "Transaksi sebelumnya sudah tersimpan. Tidak perlu mengulang pembayaran.",
        "success",
      );
      updateConnectionBanner();
      return true;
    });
  } catch (error) {
    // Another tab may still be saving. A later read will retry reconciliation.
    if (!error.retryBlocked) throw error;
    return false;
  }
}
function navigationAccessKey() {
  return JSON.stringify([
    state.warehouseVersion,
    state.access,
    state.me?.role,
    (state.stores || []).map((branch) => [branch.id, branch.locationType]),
  ]);
}
let renderedAccessKey;
function refreshVisibleData() {
  if (renderedAccessKey !== undefined && renderedAccessKey !== navigationAccessKey()) {
    render();
    return;
  }
  // The scanner applies its own confirmed delta. Other live regions refresh
  // on normal reads or when the document closes.
  if (scanInFlight) return;
  document
    .querySelector("#order-products")
    ?.dispatchEvent(new CustomEvent("stock-refresh", { detail: state }));
  dispatchLiveData(state);
  updateNavigationBadges(document.querySelector("#pos-navigation"), state, store);
  updateConnectionBanner();
}
async function checkConnection() {
  if (connectionCheck?.sessionId === activeSessionId) return connectionCheck.promise;
  if (navigator.onLine === false || busy || startupBusy) return;
  if (mode !== "live") {
    if (sessions?.read() && !document.querySelector("#login-form"))
      return restoreSession();
    return;
  }
  const sessionId = activeSessionId;
  const check = { sessionId, promise: null };
  connectionCheck = check;
  connectionChecking = true;
  updateConnectionBanner();
  const operation = (async () => {
    try {
      if (!(await refresh())) return;
      if (sessionId !== activeSessionId || mode !== "live") return;
      connectionFailed = false;
      refreshVisibleData();
    } catch {
      if (sessionId === activeSessionId) connectionFailed = true;
    } finally {
      if (connectionCheck === check) {
        connectionChecking = false;
        connectionCheck = null;
        updateConnectionBanner();
      }
    }
  })();
  check.promise = operation;
  return operation;
}
function showResetRetryArchive() {
  const records = resetRetryArchive();
  if (!records.length) return;
  const d = modal(
    "Catatan sebelum reset",
    `<p>Pengiriman di bawah ini berasal dari data operasional sebelum reset. Data aslinya tetap tersimpan di perangkat dan tidak dikirim kembali. Status pembayaran sebelumnya perlu diperiksa oleh Back Office.</p><div class="table-wrap"><table><thead><tr><th>Waktu pencatatan</th><th>Referensi</th></tr></thead><tbody>${records.map((record) => `<tr><td>${e(record.createdAt ? new Date(record.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "—")}</td><td>${e(record.id)}</td></tr>`).join("")}</tbody></table></div><button type="button" data-download-reset-archive title="Unduh catatan">Unduh</button>`,
    "Tutup",
  );
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    d.close();
  };
  d.querySelector("[data-download-reset-archive]").onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(records, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "catatan-sebelum-reset.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
}
async function checkPendingAfterRefresh(before, packingNoteId, isCurrent) {
  const current = retryStatus();
  if (current.scope !== before.scope || !isCurrent()) return;
  if (current.error) throw current.error;
  if (!current.pending) {
    if (current.archivedCount > before.archivedCount)
      return "Pengiriman sebelum reset sudah diarsipkan di perangkat.";
    return before.pending ? "Transaksi sebelumnya sudah terkonfirmasi." : "";
  }
  if (current.pending.id !== before.pending?.id)
    return "Antrean berubah. Tekan Perbarui untuk memeriksa lagi.";
  const { action, payload } = current.pending;
  const packing = ["branch_note_draft", "branch_note_pack"].includes(action);
  const note = packing && state.branchNotes?.find((n) => n.id === payload.noteId);
  if (packingNoteId && (!note || note.id !== packingNoteId))
    return "Ada transaksi lain yang tertunda. Kembali ke daftar lalu tekan Perbarui.";
  if (packing && !note)
    return "Nota tertunda tidak ditemukan di akun ini. Periksa akses cabang sebelum mengirim ulang.";
  if (note && (note.status !== "packing" || note.revision !== payload.revision))
    return `${note.number} sudah berubah di server. Isi yang berbeda tetap disimpan di perangkat dan tidak dikirim ulang.`;
  const prompt = note
    ? `${note.number} · ${payload.barcodes.length} barcode. Kirim ulang ${action === "branch_note_draft" ? "penyimpanan draf" : "pengajuan ke Back Office"} yang tertunda? Perubahan setelah upaya itu tidak ikut dikirim.`
    : "Transaksi belum terkonfirmasi. Kirim ulang data tersimpan dengan nomor transaksi yang sama?";
  if (!(await confirmAction(prompt, "Ulangi")))
    return "Belum dikirim ulang. Data tertunda tetap tersimpan di perangkat.";
  const latest = retryStatus();
  if (
    !isCurrent() ||
    latest.scope !== before.scope ||
    latest.pending?.id !== current.pending.id
  )
    return "Antrean atau halaman sudah berubah. Tekan Perbarui untuk memeriksa lagi.";
  if (
    note &&
    !state.branchNotes?.some(
      (n) =>
        n.id === note.id && n.status === "packing" && n.revision === payload.revision,
    )
  )
    return "Nota sudah berubah. Tekan Perbarui untuk memeriksa lagi.";
  await mutate(action, latest.pending.payload, { throwOnError: true });
  if (action === "sale") cart = [];
  if (action === "order_create") clearOrderDraft();
  return "Transaksi sudah terkonfirmasi.";
}
window.addEventListener("offline", () => {
  connectionFailed = true;
  updateConnectionBanner();
});
window.addEventListener("online", () => {
  updateConnectionBanner();
  checkoutSync?.schedule(0);
  void checkConnection();
});
window.addEventListener("storage", () => updateConnectionBanner());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) checkoutSync?.schedule(0);
  if (!document.hidden && (connectionFailed || pendingRetry())) void checkConnection();
});
window.addEventListener("beforeunload", (event) => {
  if (
    mode !== "live" ||
    (!busy &&
      !pendingRetry() &&
      !hasOrderDraft() &&
      !cart.length &&
      !document.querySelector('dialog[open][data-scan-queue-pending="true"]'))
  )
    return;
  event.preventDefault();
  event.returnValue = "";
});
// Preserve the existing detail action and native keyboard access.
document.addEventListener("click", (event) => {
  const target = event.target;
  if (
    !(target instanceof Element) ||
    event.defaultPrevented ||
    target.closest(
      "button, a, input, select, textarea, label, summary, [contenteditable], [role=button]",
    )
  )
    return;
  const row = target.closest(
    ".workflow-list tr[data-progress], .record-table tr[data-progress]",
  );
  const actions = row?.querySelectorAll("button.progress-open");
  if (actions?.length === 1 && !actions[0].disabled && !window.getSelection()?.toString())
    actions[0].click();
});
const backTrail = [];
function rememberBackPage() {
  backTrail.push({
    view,
    workspace,
    store,
    officePage,
    officeBranch,
    homeTarget,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
  });
  if (backTrail.length > 80) backTrail.shift();
}
async function returnToPreviousPage() {
  if (busy || authBusy || startupBusy) return toast("Tunggu proses selesai.", "neutral");
  if (!activeSessionId) return;
  const sessionId = activeSessionId;
  if (sessions?.read()?.sessionId !== sessionId)
    return handleSessionStorage({ key: null });
  const confirmation = document.querySelector("dialog.brand-confirmation[open]");
  if (confirmation) {
    confirmation.querySelector("[data-cancel]")?.click();
    return;
  }
  const dialogs = [...document.querySelectorAll("dialog[open]")];
  const top = dialogs.at(-1);
  if (top) {
    const cancel = new Event("cancel", { cancelable: true });
    if (top.dispatchEvent(cancel) && top.open) top.close();
    return;
  }
  if (document.querySelector('.shell[data-mobile-open="true"]')) {
    sidebar.close();
    return;
  }
  if (
    (hasUnsavedForm() || document.querySelector('dialog[open][data-dirty="true"]')) &&
    !(await confirmLeave())
  )
    return;
  if (busy || sessionId !== activeSessionId) return;
  const previous = backTrail.pop();
  if (previous) {
    ({ view, workspace, store, officePage, officeBranch, homeTarget } = previous);
  } else view = "home";
  sidebar.navigate();
  render();
  window.scrollTo?.({
    top: previous?.scrollY || 0,
    left: previous?.scrollX || 0,
    behavior: "instant",
  });
}
const backNavigation = createBackNavigation({
  atHome: () =>
    (!activeSessionId || (view === "home" && !backTrail.length)) &&
    !busy &&
    !authBusy &&
    !startupBusy &&
    !document.querySelector('dialog[open], .shell[data-mobile-open="true"]'),
  returnHome: returnToPreviousPage,
  warnExit: (duration) => {
    toast(
      (cart.length || hasOrderDraft() ? "Ada pesanan belum dibayar. " : "") +
        "Tekan Kembali sekali lagi untuk keluar.",
      "neutral",
      duration,
    );
    const warningTimer = toast.timer;
    return () => {
      if (toast.timer === warningTimer)
        document.querySelector("#toast").style.display = "none";
    };
  },
});
let stockDemoModule,
  demoSource = null;
const demoEngine = () =>
  (stockDemoModule ||= import("./demo/stock-demo.mjs").catch((error) => {
    stockDemoModule = null;
    throw error;
  }));
async function adminRpc(name, p) {
  if (mode !== "stock-demo") {
    const sessionId = activeSessionId,
      currentMode = mode;
    const data = await request("/rest/v1/rpc/" + name, p);
    if (sessionId !== activeSessionId || currentMode !== mode)
      throw Error("Sesi berubah. Buka kembali halaman.");
    return data;
  }
  const snapshot = state,
    engine = await demoEngine();
  if (mode !== "stock-demo" || state !== snapshot)
    throw Error("Sesi demo berubah. Buka kembali dokumen.");
  return engine.readStockDemo(snapshot, name, p);
}
function assertDemoRequest(path, allowDemoRead) {
  if (
    mode === "stock-demo" &&
    !(
      allowDemoRead &&
      ["/rest/v1/rpc/pos_read", "/auth/v1/token?grant_type=refresh_token"].includes(path)
    )
  )
    throw Error("Mode demo tidak mengirim perubahan ke database asli.");
}
async function switchStockDemo(reset = false, checkoutTransition = false) {
  if (busy || !["live", "stock-demo"].includes(mode)) return;
  if (reset && mode !== "stock-demo") return;
  if (mode === "live" && state.checkoutVersion >= 149 && checkoutInitError)
    return toast(checkoutInitError.message, "error");
  if (mode === "live" && checkoutSync?.enabled() && !checkoutTransition) {
    try {
      return await checkoutSync.withDrained(() => switchStockDemo(reset, true));
    } catch (error) {
      return toast(error.message, "error");
    }
  }
  if (document.querySelector("dialog[open]"))
    return toast("Tutup pop-up sebelum mengganti mode.", "neutral");
  if (pendingRetry())
    return toast(
      "Periksa pengiriman yang belum terkonfirmasi sebelum mengganti mode.",
      "neutral",
    );
  if (checkoutSync?.hasUnresolved())
    return toast(
      "Selesaikan sinkronisasi transaksi kasir sebelum mengganti mode.",
      "neutral",
    );
  busy = true;
  const switchingControls = [
    ...document.querySelectorAll("button,input,select,textarea"),
  ].map((node) => ({ node, disabled: node.disabled }));
  switchingControls.forEach(({ node }) => (node.disabled = true));
  try {
    if (hasUnsavedForm() && !(await confirmLeave())) return;
    if (
      (cart.length || hasOrderDraft()) &&
      !(await confirmAction(
        "Pergantian mode akan mengosongkan keranjang yang belum disimpan. Lanjutkan?",
      ))
    )
      return;
    if (
      reset &&
      !(await confirmAction(
        "Ulangi demo dengan harga Rp. 150.000,00 dan stok 100? Semua perubahan demo akan dibuang.",
      ))
    )
      return;
    stateRevision++;
    if (mode === "live" || reset) {
      const engine = await demoEngine();
      const source = reset ? demoSource : state;
      const next = engine.createStockDemo(source);
      if (!reset) demoSource = source;
      state = next;
      mode = "stock-demo";
    } else {
      // Keep demo active and write-protected until the real read succeeds.
      const read = await captureServerRead(true);
      const fresh = await request("/rest/v1/rpc/pos_read", {}, true, true);
      if (
        !Array.isArray(fresh?.products) ||
        !Array.isArray(fresh?.stores) ||
        fresh.stockDemo
      )
        throw Error("Respons data asli tidak lengkap. Mode demo tetap aktif.");
      state = fresh;
      mode = "live";
      await acceptServerState(fresh, read);
      demoSource = null;
    }
    if (!state.stores.some((x) => x.id === store)) store = state.stores[0]?.id || "";
    cart = [];
    clearOrderDraft();
    lastSale = null;
    seenKitchen.clear();
    render();
    toast(
      mode === "stock-demo"
        ? "Stok uji 100 sudah siap di setiap outlet yang dapat diakses."
        : "Mode demo dimatikan. Data asli sudah dimuat kembali.",
      "success",
    );
  } catch (err) {
    toast(err.message, "error");
  } finally {
    busy = false;
    switchingControls.forEach(({ node, disabled }) => {
      if (node.isConnected) node.disabled = disabled;
    });
  }
}
async function request(path, body, auth = true, allowDemoRead = false, timeout = 30000) {
  assertDemoRequest(path, allowDemoRead);
  const sessionId = activeSessionId;
  try {
    if (navigator.onLine === false) throw disconnected();
    let requestToken = auth ? await sessions.accessToken(sessionId) : "";
    assertDemoRequest(path, allowDemoRead);
    const send = () => {
      if (
        auth &&
        (sessionId !== activeSessionId || sessions.read()?.sessionId !== sessionId)
      )
        throw Object.assign(Error("Sesi berubah. Silakan masuk kembali."), {
          sessionChanged: true,
        });
      assertDemoRequest(path, allowDemoRead);
      if (navigator.onLine === false) throw disconnected();
      const requestBody =
        body?.action === "sale" && state.checkoutVersion >= 160
          ? { ...body, payload: checkoutSync.authorizePayload(body.payload) }
          : body;
      return fetch(config.url + path, {
        method: body ? "POST" : "GET",
        headers: {
          apikey: config.key,
          "Content-Type": "application/json",
          ...(auth ? { Authorization: "Bearer " + requestToken } : {}),
        },
        ...(requestBody ? { body: JSON.stringify(requestBody) } : {}),
        signal: AbortSignal.timeout(timeout),
      });
    };
    let response = await send();
    if (auth && response.status === 401) {
      requestToken = await sessions.accessToken(sessionId, {
        force: true,
        rejectedToken: requestToken,
      });
      assertDemoRequest(path, allowDemoRead);
      response = await send();
    }
    if (
      auth &&
      (sessionId !== activeSessionId || sessions.read()?.sessionId !== sessionId)
    )
      throw Object.assign(Error("Sesi berubah. Silakan masuk kembali."), {
        sessionChanged: true,
      });
    const data = await response.json().catch(() => {
      throw Error("Respons server tidak dapat dibaca. Coba lagi.");
    });
    // Parsing a large response yields too. A logout during parsing must discard it.
    if (
      auth &&
      (sessionId !== activeSessionId || sessions.read()?.sessionId !== sessionId)
    )
      throw Object.assign(Error("Sesi berubah. Silakan masuk kembali."), {
        sessionChanged: true,
      });
    if (!response.ok) {
      const error = Object.assign(
        Error(data.message || data.error_description || data.msg || "Koneksi gagal"),
        {
          definitive:
            response.status >= 400 &&
            response.status < 500 &&
            ![408, 425, 429].includes(response.status),
          code: data.code,
          status: response.status,
        },
      );
      if (auth && response.status === 401) {
        sessions.clear(sessionId);
        error.authExpired = true;
        error.message = "Sesi sudah berakhir. Silakan masuk kembali.";
      }
      throw error;
    }
    if (!auth || sessionId === activeSessionId) {
      connectionFailed = false;
      updateConnectionBanner();
    }
    return data;
  } catch (error) {
    if (
      sessionId === activeSessionId &&
      !error.authExpired &&
      !error.sessionChanged &&
      (!error.definitive || error.offline)
    ) {
      connectionFailed = true;
      updateConnectionBanner();
    }
    if (
      auth &&
      (error.authExpired || error.sessionChanged) &&
      activeSessionId === sessionId
    ) {
      resetWorkspace();
      login(error.message);
    }
    throw error;
  }
}
async function createAccount(sessionId, employeeId, password, action = "create") {
  if (mode !== "live") throw Error("Akun hanya dapat dibuat saat login database.");
  const assertCurrent = () => {
    if (
      mode !== "live" ||
      sessionId !== activeSessionId ||
      sessions.read()?.sessionId !== sessionId
    )
      throw Object.assign(Error("Sesi berubah. Silakan masuk kembali."), {
        sessionChanged: true,
      });
  };
  assertCurrent();
  try {
    await request("/rest/v1/rpc/pos_account_target", {
      employee_id: employeeId,
    });
    assertCurrent();
    const requestToken = await sessions.accessToken(sessionId);
    assertCurrent();
    const response = await fetch("/api/pos-employee", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + requestToken,
      },
      body: JSON.stringify({ employeeId, password, action }),
      signal: AbortSignal.timeout(45000),
    });
    assertCurrent();
    const data = await response.json().catch((error) => {
      if (["TimeoutError", "AbortError"].includes(error.name)) throw error;
      throw Error(
        "Respons akun tidak dapat dibaca. Periksa data karyawan lalu coba lagi.",
      );
    });
    assertCurrent();
    if (!response.ok) throw Error(data?.error || "Gagal membuat akun");
    return data;
  } catch (error) {
    assertCurrent();
    if (["TimeoutError", "AbortError"].includes(error.name))
      throw Error(
        "Permintaan akun terlalu lama. Status akun belum terkonfirmasi; periksa data karyawan sebelum mencoba lagi.",
      );
    throw error;
  }
}
function resetWorkspace(forget = false) {
  document.querySelector("dialog.lookup-dialog[open]")?.close();
  backNavigation.stop();
  backTrail.length = 0;
  resetCustomerDisplay();
  checkoutSync?.close();
  checkoutSync = null;
  checkoutInitError = null;
  checkoutAutoClaim = "";
  liveReads.reset();
  verifiedPoll = null;
  connectionCheck = null;
  connectionChecking = false;
  if (forget) sessions?.clear(activeSessionId || undefined);
  resetDashboard();
  workspace = "";
  officePage = officeBranch = homeOfficeBranch = "";
  homeTarget = null;
  loginAttempt++;
  authBusy = false;
  activeSessionId = "";
  mode = "";
  demoSource = null;
  lastSale = null;
  stateRevision++;
  seenKitchen.clear();
  hideHomeTotal = false;
  homeSalesPeriod = "last7";
  cart = [];
  state = emptyState();
  view = "home";
  store = "";
  clearOrderDraft();
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  resetCustomerDisplay();
}
function sessionProgress(text, hidden = false) {
  return `<div class="auth-progress" data-auth-progress ${hidden ? "hidden" : ""}><div class="auth-progress-track" role="progressbar" aria-label="Proses masuk"></div><p class="auth-progress-text" data-auth-progress-text role="status" aria-live="polite">${e(text)}</p></div>`;
}
function setLoginProgress(form, text, working) {
  form.setAttribute("aria-busy", String(working));
  const progress = form.querySelector("[data-auth-progress]");
  if (progress) progress.hidden = !working;
  const label = form.querySelector("[data-auth-progress-text]");
  if (label) label.textContent = text;
  const button = form.querySelector('button[type="submit"]');
  if (button) {
    button.disabled = working;
    button.textContent = working ? "Masuk…" : "Masuk";
  }
  form.querySelectorAll?.("input").forEach((input) => (input.readOnly = working));
}
function loadingPage(text, error = "", retry = restoreSession) {
  workspace = "";
  sidebar.reset();
  app.innerHTML = `<div class="auth auth-workspace auth-startup">${themeButton("auth-theme")}<section class="auth-form"><div><img class="auth-logo" src="/assets/logo.png" alt="Maniac Duren"><h1>${error ? "Koneksi belum siap" : "Menyiapkan POS"}</h1><p class="muted auth-intro">${e(text)}</p>${sessionProgress(text, !!error)}<p class="auth-session-error" role="alert">${e(error)}</p><div class="auth-actions" ${error ? "" : "hidden"}><button type="button" id="auth-retry" class="primary">Ulangi</button><button type="button" id="auth-switch" title="Gunakan akun lain">Ganti</button></div></div></section></div>`;
  syncThemeControls();
  const again = document.querySelector("#auth-retry");
  if (again) again.onclick = () => retry();
  const other = document.querySelector("#auth-switch");
  if (other)
    other.onclick = () => {
      resetWorkspace(true);
      login();
    };
}
async function restoreSession() {
  if (startupBusy) return;
  const saved = sessions?.read();
  if (!saved) return login();
  startupBusy = true;
  activeSessionId = saved.sessionId;
  store = saved.store;
  mode = "live";
  setRetryScope(config.url + ":" + saved.userId);
  loadingPage("Memulihkan sesi dan memuat data outlet…");
  try {
    // Only local journal migration runs here; connection recovery never sends money.
    await withRetryLock(() => {}).catch(() => {});
    if (activeSessionId !== saved.sessionId) return;
    const restored = await initializeCheckout(saved);
    if (activeSessionId !== saved.sessionId) return;
    if (!restored) await refresh();
    if (activeSessionId !== saved.sessionId) return;
    let resume;
    try {
      resume = JSON.parse(sessionStorage.getItem("pos-release-view"));
      sessionStorage.removeItem("pos-release-view");
    } catch {}
    if (resume?.sessionId !== activeSessionId) resume = null;
    const scan = !resume && scanAfterReload(state, activeSessionId);
    if (scan) resume = scan;
    const space = resume?.workspace || saved.workspace;
    workspace = spacesFor(state).includes(space) ? space : defaultSpace(state);
    view = resume?.view || "home";
    if (resume) {
      store = resume.store;
      officePage = view;
      officeBranch = resume.officeBranch;
    }
    render();
    if (
      scan &&
      view === scan.view &&
      workspace === scan.workspace &&
      store === scan.store
    )
      reopenScan(scan);
    if (restored) {
      if (navigator.onLine !== false)
        void refresh()
          .then(() => {
            refreshVisibleData();
            checkoutSync?.schedule(0);
          })
          .catch(() => {});
    }
  } catch (error) {
    if (activeSessionId !== saved.sessionId) return;
    mode = "";
    if (error.authExpired || error.sessionChanged) {
      resetWorkspace();
      login(error.message);
    } else
      loadingPage(
        "Sesi masih tersimpan. Coba sambungkan kembali.",
        error.name === "TimeoutError"
          ? "Server belum merespons. Silakan coba lagi."
          : error.message,
      );
  } finally {
    startupBusy = false;
  }
}
async function refresh() {
  if (busy) throw Error("Tunggu proses simpan selesai.");
  if (mode === "stock-demo") return true;
  if (mode === "live") {
    const revision = stateRevision,
      sessionId = activeSessionId;
    return liveReads.run(sessionId, revision, async () => {
      const read = await captureServerRead();
      if (mode !== "live" || sessionId !== activeSessionId || revision !== stateRevision)
        return false;
      let fresh;
      if (config.readSnapshot === true || state.readRevisionVersion >= 166) {
        try {
          fresh = await request("/rest/v1/rpc/pos_read_snapshot", {});
        } catch (error) {
          if (!readRpcUnavailable(error)) throw error;
        }
      }
      fresh ??= await request("/rest/v1/rpc/pos_read", {});
      if (
        mode !== "live" ||
        busy ||
        revision !== stateRevision ||
        sessionId !== activeSessionId
      )
        return false;
      if (
        !fresh?.me?.id ||
        !Array.isArray(fresh.products) ||
        !Array.isArray(fresh.stores)
      )
        throw Error("Data server belum lengkap. Periksa koneksi lalu coba lagi.");
      if (!(await acceptServerState(fresh, read))) return false;
      if (!store || !state.stores.some((x) => x.id === store))
        store = state.stores[0]?.id || "";
      await reconcilePendingOperation();
      updateConnectionBanner();
      return true;
    });
  } else if (!store) store = state.stores[0]?.id || "";
  await reconcilePendingOperation();
  updateConnectionBanner();
  return true;
}
function readRpcUnavailable(error) {
  return error.code === "PGRST202" || error.status === 404;
}
async function refreshAutomatically(sessionId, revision) {
  if (!(state.readRevisionVersion >= 166) || !state.access?.backoffice) return refresh();
  let token;
  try {
    token = await request("/rest/v1/rpc/pos_read_revision", {}, true, false, 5000);
  } catch (error) {
    if (!readRpcUnavailable(error)) throw error;
  }
  if (
    mode !== "live" ||
    busy ||
    sessionId !== activeSessionId ||
    revision !== stateRevision ||
    !liveReads.canPoll(sessionId)
  )
    return false;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return refresh();
  if (
    verifiedPoll?.sessionId === sessionId &&
    verifiedPoll.revision === revision &&
    verifiedPoll.token === token &&
    performance.now() - verifiedPoll.at < 30000
  )
    return false;
  // Capture the token before starting the read. A write during the read must
  // trigger another refresh, even when the response already includes it.
  const started = performance.now();
  if (!(await refresh())) return false;
  if (mode !== "live" || sessionId !== activeSessionId) return false;
  verifiedPoll = { sessionId, revision: stateRevision, token, at: started };
  return true;
}
async function mutate(
  action,
  payload,
  { throwOnError = false, checkoutTransition = false, scanToken } = {},
) {
  // Scan dialogs show the result and recovery action next to the label.
  const inlineScan = !!scanToken && throwOnError;
  if (mode === "live" && state.checkoutVersion >= 149) {
    try {
      const legacy = retryStatus();
      // A payment started before this release keeps its original dispatcher and
      // payload. prepareRetry verifies the full fingerprint under its own lock.
      const legacyReplay =
        legacy.pending?.id === payload.id && legacy.pending?.action === action;
      const localCheckout = localCheckoutActions.has(action) && !legacyReplay;
      const terminalChange = [
        "checkout_terminal_claim",
        "checkout_terminal_release",
      ].includes(action);
      if (localCheckout || terminalChange || action === "cashier_shift_close") {
        if (checkoutInitError) throw checkoutInitError;
        if (!checkoutSync) throw Error("Penyimpanan kasir belum siap. Muat ulang POS.");
        if (action === "cashier_shift_close" && !checkoutSync.enabled())
          throw Error("Perbarui data kasir sebelum menutup shift.");
      }
      if (localCheckout) {
        if (busy) throw Error("Tunggu proses sebelumnya selesai.");
        if (legacy.pending || legacy.error)
          throw Error("Periksa pengiriman sebelumnya sebelum menerima pembayaran baru.");
        const saved = await checkoutSync.submit(action, payload);
        return saved;
      }
      if (terminalChange)
        return await checkoutSync.claim(
          payload.storeId,
          action === "checkout_terminal_release",
        );
      if (
        action === "cashier_shift_close" &&
        !checkoutTransition &&
        checkoutSync?.enabled()
      )
        return await checkoutSync.withDrained(() =>
          mutate(action, payload, { throwOnError, checkoutTransition: true }),
        );
      if (
        payload.orderId &&
        state.orders.some(
          (o) =>
            o.id === payload.orderId && o.localOperationId && o.localSync !== "synced",
        )
      )
        throw Error(
          "Transaksi masih tersimpan di kasir. Selesaikan sinkronisasi sebelum mengubah atau membatalkannya.",
        );
      // Existing non-checkout operations remain on their original online route.
      if (action === "sale" && !legacyReplay && checkoutSync?.status().terminalId)
        payload = { ...payload, checkoutTerminalId: checkoutSync.status().terminalId };
    } catch (error) {
      if (!inlineScan) toast(error.message, "error");
      if (throwOnError) throw error;
      return false;
    }
  }
  if (busy) {
    if (throwOnError)
      throw Object.assign(Error("Tunggu proses simpan selesai."), {
        definitive: !(mode === "live" && pendingRetry()),
      });
    return false;
  }
  const mutationMode = mode,
    sessionId = activeSessionId,
    originalRetry = retryStatus(),
    scope = originalRetry.scope;
  let prepared = false,
    refreshAfterCommit = false;
  try {
    if (!["live", "stock-demo"].includes(mode))
      throw Error("Masuk ke POS sebelum menyimpan.");
    if (mode === "live" && navigator.onLine === false) throw disconnected();
  } catch (error) {
    error.definitive = !originalRetry.pending && !originalRetry.error;
    if (!inlineScan) toast(error.message, "error");
    updateConnectionBanner();
    if (throwOnError) throw error;
    return false;
  }
  stateRevision++;
  busy = true;
  const queuedScan = ["receipt_scan", "transfer_scan", "outbound_scan"].includes(action);
  scanInFlight = queuedScan && scanToken ? payload.id : null;
  const controls = scanInFlight
    ? []
    : [...document.querySelectorAll("button,input,select,textarea")]
        .filter(
          (node) =>
            !queuedScan ||
            (!node.hasAttribute("data-scan-queue-input") &&
              !node.hasAttribute("data-scan-queue-add")),
        )
        .map((node) => ({ node, disabled: node.disabled }));
  controls.forEach(({ node }) => (node.disabled = true));
  const performCommit = async () => {
    if (mutationMode !== mode || sessionId !== activeSessionId)
      throw Object.assign(
        Error("Sesi berubah. Periksa transaksi setelah masuk kembali."),
        {
          sessionChanged: true,
        },
      );
    if (mutationMode === "stock-demo") {
      if (supplyActions.has(action))
        throw Error("Operasional gudang tidak tersedia di mode demo POS.");
      const engine = await demoEngine();
      if (mode !== mutationMode || sessionId !== activeSessionId)
        throw Error("Sesi demo berubah. Buka kembali halaman.");
      state = engine.applyStockDemoAction(state, action, payload);
    } else {
      if (navigator.onLine === false) throw disconnected();
      Object.assign(
        payload,
        prepareRetry(action, payload, { dataEpoch: state.dataEpoch }),
      );
      prepared = true;
      updateConnectionBanner();
      const read = await captureServerRead(false, true);
      let partial = false;
      const fresh = await commitMutation(
        read?.state || state,
        action,
        payload,
        async (...args) => {
          // Add the short-lived window credential only at the transport boundary.
          if (scanInFlight)
            args[1] = { ...args[1], payload: { ...args[1].payload, scanToken } };
          const response = await request(...args);
          partial = response?.supplyDelta === true || response?.warehouseDelta === true;
          return response;
        },
      );
      if (
        mode !== mutationMode ||
        sessionId !== activeSessionId ||
        sessions.read()?.sessionId !== sessionId ||
        retryStatus().scope !== scope
      )
        throw Object.assign(
          Error("Sesi berubah. Periksa transaksi setelah masuk kembali."),
          {
            sessionChanged: true,
          },
        );
      const accepted = await acceptServerState(fresh, read, { partial });
      settleRetry(action, false, payload.id, scope, { confirmed: true });
      if (!accepted) {
        refreshAfterCommit = true;
        if (read?.token && checkoutSync?.enabled()) {
          try {
            await checkoutSync.invalidateSnapshot();
          } catch (error) {
            // The server already confirmed this mutation. Storage failure is
            // reported by the checkout controller without replaying the action.
            toast(error.message, "error");
          }
        }
      }
    }
    return true;
  };
  const commit = async () => {
    try {
      return await performCommit();
    } catch (error) {
      // Keep error settlement under the same cross-tab lock as dispatch.
      if (mutationMode === "live" && prepared) {
        // A reset rejection must preserve the submitted data until a fresh read
        // can move it into the explicit pre-reset archive.
        if (error.code === "P0142") error.definitive = false;
        settleRetry(action, !error.definitive, payload.id, scope);
        const status = retryStatus();
        // A later rejection cannot disprove an earlier ambiguous request.
        // Feature journals also need this classification to retain their payload.
        if (
          error.sessionChanged ||
          error.authExpired ||
          (status.scope === scope && status.pending?.id === payload.id)
        )
          error.definitive = false;
      }
      throw error;
    }
  };
  try {
    return await (mutationMode === "live" ? withRetryLock(commit) : commit());
  } catch (error) {
    if (!prepared) error.definitive = !originalRetry.pending && !originalRetry.error;
    if (!inlineScan && mutationMode === "live" && prepared && !error.definitive)
      error.message +=
        " · Status simpan belum terkonfirmasi. Data tersimpan di perangkat; " +
        (action.startsWith("receipt_")
          ? "periksa penerimaan atau kirim ulang proses yang sama."
          : "periksa transaksi sebelum membayar lagi.");
    if (!inlineScan && sessionId === activeSessionId) {
      const formError = [...document.querySelectorAll("dialog[open]")]
        .at(-1)
        ?.querySelector("#form-error");
      if (formError) formError.textContent = error.message;
      toast(error.message, "error");
    }
    if (throwOnError) throw error;
    return false;
  } finally {
    scanInFlight = null;
    busy = false;
    controls.forEach(({ node, disabled }) => {
      if (node.isConnected) node.disabled = disabled;
    });
    updateConnectionBanner();
    if (refreshAfterCommit && sessionId === activeSessionId) void checkConnection();
  }
}
function login(message = "") {
  sidebar.reset();
  app.innerHTML = `<div class="auth auth-workspace">${themeButton("auth-theme")}<section class="auth-form"><div><img class="auth-logo" src="/assets/logo.png" alt="Maniac Duren"><h1>Selamat datang kembali</h1><p class="muted auth-intro">Masuk untuk mengelola outlet Maniac Duren.</p>${config.configured ? "" : `<div class="notice" data-feedback="error">Akses POS belum tersedia. Hubungi pengelola.</div>`}<form id="login-form"><div class="field"><label for="login-identifier">Email, username, atau nomor telepon</label><input id="login-identifier" name="identifier" required autocomplete="username" placeholder="Masukkan akun Anda"></div>
      <div class="field"><label for="login-password">Kata sandi</label><div class="auth-password"><input id="login-password" name="password" type="password" required autocomplete="current-password" placeholder="Masukkan kata sandi"><button type="button" id="login-password-toggle" aria-controls="login-password" aria-label="Tampilkan kata sandi">Tampilkan</button></div></div><p class="error" id="login-error" role="alert">${e(message)}</p><button class="primary full" type="submit" ${config.configured ? "" : "disabled"}>Masuk</button>${sessionProgress("Memeriksa akun…", true)}</form>${installButton()}<a class="auth-back" href="/">Kembali ke website</a></div></section></div>`;
  backNavigation.sync();
  syncThemeControls();
  bindInstall();
  const password = document.querySelector("#login-password");
  const passwordToggle = document.querySelector("#login-password-toggle");
  if (passwordToggle) {
    passwordToggle.onclick = () => {
      const reveal = password.type === "password";
      password.type = reveal ? "text" : "password";
      const label = reveal ? "Sembunyikan" : "Tampilkan";
      passwordToggle.textContent = label;
      passwordToggle.setAttribute("aria-label", label + " kata sandi");
    };
  }
  document.querySelector("#login-form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (authBusy) return;
    const form = ev.currentTarget,
      attempt = ++loginAttempt;
    const values = Object.fromEntries(new FormData(form));
    authBusy = true;
    document.querySelector("#login-error").textContent = "";
    setLoginProgress(form, "Memeriksa akun…", true);
    try {
      const response = await fetch("/api/pos-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
        signal: AbortSignal.timeout(45000),
      });
      const data = await response.json();
      if (attempt !== loginAttempt) return;
      if (!response.ok) throw Error(data.error || "Login gagal. Coba lagi.");
      const saved = sessions.save(data);
      activeSessionId = saved.sessionId;
      mode = "live";
      demoSource = null;
      setRetryScope(config.url + ":" + saved.userId);
      await withRetryLock(() => {}).catch(() => {});
      if (attempt !== loginAttempt || activeSessionId !== saved.sessionId) return;
      await initializeCheckout(saved);
      if (attempt !== loginAttempt || activeSessionId !== saved.sessionId) return;
      setLoginProgress(form, "Memuat data outlet…", true);
      await refresh();
      if (attempt !== loginAttempt) return;
      view = "home";
      render();
      if (!sessions.persistent)
        toast(
          "Browser membatasi penyimpanan sesi. Login dapat diminta kembali setelah refresh.",
          "error",
        );
    } catch (error) {
      if (attempt !== loginAttempt) return;
      const message =
        error.name === "TimeoutError"
          ? "Server belum merespons. Silakan coba lagi."
          : error.message;
      if (activeSessionId && sessions.read()?.sessionId === activeSessionId) {
        mode = "";
        loadingPage(
          "Akun sudah terverifikasi. Data outlet belum selesai dimuat.",
          message,
        );
      } else {
        mode = "";
        document.querySelector("#login-error").textContent = message;
      }
    } finally {
      if (attempt === loginAttempt) {
        authBusy = false;
        setLoginProgress(form, "", false);
      }
    }
  };
}
function workspaceLocations() {
  if (!state.warehouseVersion || state.stockDemo) return state.stores;
  if (workspace === "backoffice") return state.stores;
  return state.stores.filter((x) =>
    workspace === "warehouse"
      ? x.locationType === "warehouse"
      : x.locationType !== "warehouse",
  );
}
function officeBranchPanel(s, page, selected) {
  const payments = page === "payments";
  const shops = s.stores.filter((l) => !payments || l.locationType !== "warehouse");
  const choices = locationOptions(shops, selected);
  const rows = shops.map((l) => {
    const hours = s.workHours?.find((h) => h.store_id === l.id);
    const detail = payments
      ? availablePayments(s, l.id)
          .map((m) => m.label)
          .join(", ")
      : hours
        ? hours.start_time.slice(0, 5) + " – " + hours.end_time.slice(0, 5)
        : "Belum diatur";
    return `<tr><td>${e(l.name)}</td><td>${e(detail)}</td></tr>`;
  });
  return `<section class="panel"><div class="filter-fields filter-row"><label class="filter-field filter-field-wide"><span>${payments ? "Atur pembayaran cabang" : "Pilih lokasi absensi"}</span><select id="office-branch"><option value="">Semua cabang</option>${choices}</select></label></div>
    ${selected ? "" : `<div class="table-wrap"><table><thead><tr><th>Cabang</th><th>${payments ? "Metode pembayaran aktif" : "Jam kerja (WIB)"}</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`}</section>`;
}
function workspaceTitles(access) {
  const base =
    access.workspace === "backoffice" && access.branchStock
      ? { ...title, transfers: "Transfer stok" }
      : title;
  return access.workspace === "store"
    ? {
        ...title,
        ...storePageTitles,
        ...(access.branchStock
          ? {
              supplierNotes: "Terima dari supplier",
              receiving: "Terima dari cabang",
            }
          : {}),
      }
    : access.pettyCash
      ? {
          ...base,
          ...(access.workspace === "warehouse" && access.branchStock
            ? { transfers: "Dokumen distribusi lama" }
            : {}),
          backoffice: "Dashboard",
          products: "Master barang",
          employees: "Akun karyawan",
        }
      : base;
}

function shell(body, access, dockOptions) {
  const pageTitles = dockOptions.titles;
  const central = access.workspace === "backoffice";
  const activeLocation = state.stores.find((x) => x.id === store),
    activeIcon = activeLocation?.locationType === "warehouse" ? "warehouse" : "stores";
  const scopeLabel = central ? "Pusat · Semua cabang" : locationLabel(activeLocation);
  const selectableLocations = workspaceLocations();
  return `<div class="shell ${["products", "stock", "officeInventory", "pricing"].includes(view) ? "inventory-shell" : ""} ${view === "home" ? "dashboard-shell" : ""}" ${sidebar.attributes()} data-page="${e(view)}">
    <aside class="sidebar" id="pos-sidebar" aria-label="Sidebar Maniac Duren">
      <div class="sidebar-header">
        <div class="sidebar-brand-row"><div class="brand"><img src="/assets/logo.png" alt=""><div><strong>Maniac Duren</strong><span>${central ? "Back Office pusat" : "Operasional outlet"}</span></div></div><button type="button" class="sidebar-toggle" data-sidebar-toggle aria-controls="pos-sidebar" aria-label="Tutup sidebar">${sidebarIcon}</button></div>
        ${workspaceSwitch()}${central ? "" : `<div class="sidebar-store"><label for="active-store">Lokasi aktif</label><div class="store-select-wrap">${icon(activeIcon)}<select id="active-store" data-native-select>${options(selectableLocations, store)}</select></div></div>`}
      </div>
      <nav class="nav" id="pos-navigation" data-workspace-nav="${e(access.workspace || "")}" aria-label="Navigasi POS">${navigation(pageTitles, view, icon, access, sidebar.closedGroups)}</nav>
      <div class="sidebar-account">${accountProfile(state)}<button id="logout" class="sidebar-logout" type="button" aria-label="Logout" title="Logout">${uiIcon("logout")}<span>Keluar</span></button></div>
    </aside>
    <button type="button" class="sidebar-backdrop" data-sidebar-close tabindex="-1" aria-label="Tutup sidebar"></button>
    <main id="pos-main"><header class="topbar"><div class="workspace-heading"><button id="sidebar-toggle" type="button" class="sidebar-toggle" data-sidebar-toggle aria-controls="pos-sidebar" aria-label="Buka sidebar">${sidebarIcon}</button><div class="workspace-title"><span class="workspace-breadcrumb">Maniac Duren</span><h1>${view === "orders" ? `Selamat datang, <span>${e((state.me?.name || "Kasir").trim().split(/\s+/)[0])}</span>` : e(pageTitles[view] || "Maniac Duren")}</h1></div></div><div class="workspace-tools">${installButton()}<span class="workspace-outlet" title="${e(scopeLabel)}">${icon(central ? "backoffice" : activeIcon)}<span>${e(scopeLabel)}</span></span><button type="button" id="stock-demo-toggle" class="stock-demo-toggle" role="switch" aria-label="Mode demo" aria-checked="${mode === "stock-demo"}"><span class="stock-demo-track" aria-hidden="true"></span>Demo</button><button type="button" id="pos-refresh" class="small workspace-refresh" aria-label="Perbarui data POS" title="Perbarui data POS">${uiIcon("reset")}</button>${themeButton()}</div></header><div class="workspace-content">${mode === "stock-demo" ? '<aside class="stock-demo-banner" role="status"><div><b>MODE DEMO · Stok awal 100</b><p>Data uji hanya di tab ini. Semua penyimpanan demo terpisah dari database asli. Harga jual demo Rp. 150.000,00 per satuan; resep mengikuti master.</p><small>Buah: 100 kg + 100 butir. Bahan / produk stok: 100 sesuai satuannya. ${e(itemTypes.recipe)} mengikuti bahan.</small></div><button type="button" id="stock-demo-reset">Reset</button></aside>' : ""}${body}<p class="page-foot">Maniac Duren · ${e(scopeLabel)}</p></div>${systemDock(view, access, dockOptions)}</main>
  </div>`;
}

function inventoryTable(lots) {
  const grouped = state.products.filter(isLegacyStock).map((p) => ({
    ...p,
    kg: lots.filter((l) => l.productId === p.id).reduce((a, l) => a + l.kg, 0),
    pieces: lots.filter((l) => l.productId === p.id).reduce((a, l) => a + l.pieces, 0),
  }));
  return `<div class="table-wrap"><table><thead><tr><th>PRODUK</th><th class="numeric">STOK KG</th><th class="numeric">STOK BUTIR</th><th>STATUS</th></tr></thead><tbody>${grouped.map((p) => `<tr><td><b>${e(p.name)}</b><small>${e(p.sku)}</small></td><td class="numeric">${num(p.kg)} kg</td><td class="numeric">${num(p.pieces)} butir</td><td><span class="pill">${p.kg > 0 && p.pieces > 0 ? "Tersedia" : "Habis / cek fisik"}</span></td></tr>`).join("") || '<tr><td colspan="4" class="empty">Tambahkan produk di halaman Product.</td></tr>'}</tbody></table></div>`;
}
function cashier() {
  const total = cart.reduce((a, l) => a + l.total, 0);
  return `<div class="pos-layout"><section><div class="header-row"><div><h3>Pilih durian</h3><p class="muted">Store ${e(name("stores", store))}</p></div></div><label class="field">Cari produk<input data-legacy-sku type="text" autocomplete="off" placeholder="Ketik nama atau SKU"></label><div class="products">${
    pricesForBranch(state, store)
      .products.filter(isLegacyStock)
      .map((p) => {
        const lots = state.lots.filter(
          (l) => l.storeId === store && l.productId === p.id,
        );
        const kg = lots.reduce((a, l) => a + l.kg, 0),
          pieces = lots.reduce((a, l) => a + l.pieces, 0);
        return `<button class="product" data-product="${e(p.id)}" ${kg <= 0 || pieces <= 0 ? "disabled" : ""}><div class="product-mark">${e(p.name.slice(0, 2).toUpperCase())}</div><h3>${e(p.name)}</h3><div class="muted">${e(p.sku)} · ${num(kg)} kg / ${pieces} butir</div><div class="price">${money(p.priceKg)} <span class="muted">/ kg</span></div><div class="muted">${money(p.pricePiece)} / butir</div></button>`;
      })
      .join("") || '<div class="empty">Tambah produk dan barang masuk dahulu.</div>'
  }</div></section><aside class="panel receipt"><div class="header-row"><h3>Pesanan</h3><span class="tag">${cart.length} item</span></div><div data-list-rows="cart">${cart.map((l, i) => `<div class="cart-item"><div class="cart-line"><b>${e(name("products", l.productId))}</b><button data-remove="${i}" aria-label="Hapus ${e(name("products", l.productId))}">${uiIcon("close")}</button></div><div class="muted">${num(l.kg)} kg · ${l.pieces} butir · per ${l.unit === "KG" ? "kg" : "butir"}</div><div class="muted">${e(name("suppliers", l.supplierId))} · ${short(l.lotId)}</div><div style="text-align:right;margin-top:9px"><b>${money(l.total)}</b></div></div>`).join("") || '<div class="empty">Pilih produk untuk mulai.</div>'}</div><div class="total"><span>Total</span><span>${money(total)}</span></div><form id="checkout">${memberFields(state)}${field("Tanggal penjualan", `<input type="date" name="date" value="${today()}" required>`)}${field("Metode pembayaran", `<select name="payment" required>${paymentOptions(state, store)}</select>`)}${field("Nominal diterima (Rp.)", `<input name="paid" type="number" min="${total}" step="any" value="${total || ""}" required>`)}<p class="muted" id="change">Kembalian ${money(0)}</p><button type="submit" class="primary full" ${cart.length ? "" : "disabled"}>Simpan</button></form></aside></div>`;
}
function openStockHistory() {
  const lots = state.lots.filter((l) => l.storeId === store);
  const d = modal(
    "Rincian stok cabang",
    `<div data-stock-report><details name="stock-report" open><summary>Asal barang</summary><div class="table-wrap"><table><thead><tr><th>ID / TANGGAL MASUK</th><th>PRODUK</th><th>SUPPLIER</th><th class="numeric">AWAL KG / BUTIR</th><th class="numeric">SISA KG / BUTIR</th><th>CATATAN</th></tr></thead><tbody>${lots.map((l) => `<tr><td><b>${short(l.id)}</b><small>${l.date}${l.sourceLotId ? " · transfer" : ""}</small></td><td>${e(name("products", l.productId))}</td><td>${e(name("suppliers", l.supplierId))}</td><td class="numeric">${num(l.receivedKg)} kg / ${l.receivedPieces}</td><td class="numeric"><b>${num(l.kg)} kg</b><small>${l.pieces} butir</small></td><td>${e(l.note || "—")}${l.weighings?.length ? `<br><button type="button" data-weigh-history="${e(l.id)}" title="Riwayat timbang">Riwayat</button>` : ""}</td></tr>`).join("") || '<tr><td colspan="6" class="empty">Belum ada barang masuk.</td></tr>'}</tbody></table></div></details>
    <details name="stock-report"><summary>Stok buah</summary>${inventoryTable(lots)}</details>
    ${unitStockPanel(state, store)}
    <details name="stock-report"><summary>Riwayat waste, pemakaian dapur & transfer</summary><div class="table-wrap"><table><thead><tr><th>TANGGAL</th><th>JENIS</th><th>PRODUK / SUPPLIER</th><th class="numeric">KG / BUTIR</th><th>CATATAN</th></tr></thead><tbody>${
      state.movements
        .filter((x) => x.storeId === store || x.toStoreId === store)
        .slice()
        .reverse()
        .map(
          (x) =>
            `<tr><td>${x.date}</td><td>${e(x.kind)}</td><td>${e(name("products", x.productId))}<small style="display:block">${e(name("suppliers", x.supplierId))}</small></td><td class="numeric">${num(x.kg)} kg / ${x.pieces}</td><td>${e(x.note)}${x.toStoreId ? " · " + e(name("stores", x.toStoreId)) : ""}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="5" class="empty">Belum ada pergerakan stok.</td></tr>'
    }</tbody></table></div></details></div>`,
    "Tutup",
  );
  d.querySelector("form").onsubmit = (event) => event.preventDefault();
  d.querySelectorAll("[data-weigh-history]").forEach((button) => {
    button.onclick = () => {
      const lot = lots.find((row) => row.id === button.dataset.weighHistory);
      if (lot) showWeighingHistory(lot, { modal });
    };
  });
}

function directoryPage(kind) {
  if (kind === "stores") return storesPage(state);
  const rows = state.suppliers.map(
    (supplier) =>
      `<li><div><strong>${e(supplier.name)}</strong><small>${e([supplier.phone, supplier.address].filter(Boolean).join(" · ") || "Kontak belum diisi")}</small></div><button type="button" class="small" data-edit-kind="suppliers" data-edit-id="${e(supplier.id)}" aria-label="Edit ${e(supplier.name)}">${icon("edit")} Edit</button></li>`,
  );
  return `<section class="panel" aria-label="Daftar supplier">${rows.length ? `<ul class="directory-rows">${rows.join("")}</ul>` : '<p class="empty">Belum ada supplier.</p>'}<footer class="page-action-row"><button class="primary" data-master="suppliers" title="Tambah supplier">Tambah</button></footer></section>`;
}
async function changeStore(next) {
  if (
    !state.stores.some((x) => x.id === next) ||
    busy ||
    !(await closeWorkspaceEditor()) ||
    (hasUnsavedForm() && !(await confirmLeave()))
  )
    return false;
  if (next === store) {
    followDashboardStore();
    render();
    return true;
  }
  if (
    (cart.length || hasOrderDraft()) &&
    !(await confirmAction("Ganti toko akan mengosongkan pesanan. Lanjutkan?"))
  )
    return false;
  resetCustomerDisplay();
  store = next;
  cart = [];
  clearOrderDraft();
  followDashboardStore();
  render();
  return true;
}

function bindPageNavigation(root) {
  root.querySelectorAll("[data-view]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (
          b.closest("#pos-navigation, .system-dock") &&
          canonicalPageId(b.dataset.view) === view
        ) {
          sidebar.navigate();
          return;
        }
        if (busy || (hasUnsavedForm() && !(await confirmLeave()))) return;
        if (canonicalPageId(b.dataset.view) !== view) rememberBackPage();
        if (
          view === "home" &&
          workspace === "backoffice" &&
          b.dataset.view === "officeInventory"
        )
          officePage = "officeInventory";
        const homeSales = b.dataset.homeSales !== undefined;
        homeTarget =
          view === "home" && (homeSales || b.dataset.homeTask !== undefined)
            ? {
                view: b.dataset.view,
                store: workspace === "backoffice" ? officeBranch : store,
                workspace,
              }
            : null;
        if (
          b.dataset.view === "reports" &&
          (b.dataset.openReport || (workspace === "backoffice" && view === "home"))
        ) {
          const source = homeSales
            ? b.closest(".home-page")?.dataset
            : b.closest(".dash-workspace")?.dataset;
          selectReportTab(
            b.dataset.openReport || "summary",
            source
              ? {
                  store: source.reportStore,
                  from: source.reportFrom,
                  to: source.reportTo,
                  period: source.reportPeriod,
                }
              : { store: workspace === "backoffice" ? officeBranch : store },
          );
        }
        if (b.dataset.openTransactions !== undefined && b.dataset.view === "orders")
          openOrderTransactions(state, store);
        view = canonicalPageId(b.dataset.view);
        sidebar.navigate();
        render();
        window.scrollTo?.({ top: 0, left: 0, behavior: "instant" });
      }),
  );
  root.querySelector("[data-item-lookup]")?.addEventListener("click", () => {
    if (busy || document.querySelector("dialog[open]")) return;
    const space = workspaceAccess().workspace;
    openItemLookup({
      modal,
      getState: () => state,
      storeId: space === "backoffice" ? officeBranch || null : store,
      workspace: space,
    });
  });
  root.querySelector("[data-dock-scan]")?.addEventListener("click", async () => {
    if (busy || (state.access && !state.access.stock)) return;
    if (document.querySelector("dialog[open]")) {
      toast("Tutup pop-up sebelum scan barcode.", "neutral");
      return;
    }
    if (hasUnsavedForm() && !(await confirmLeave())) return;
    if (
      state.warehouseVersion &&
      !state.stockDemo &&
      location(state, store)?.locationType !== "warehouse"
    ) {
      view = workspaceAccess().branchStock ? "supplierNotes" : "receiving";
      render();
      return;
    }
    if (view !== "stock") {
      view = "stock";
      sidebar.navigate();
      render();
    }
    addReceipt();
  });
}

function render() {
  renderedAccessKey = navigationAccessKey();
  // Inline page forms are rebuilt with the page, including after a successful save.
  for (const editor of document.querySelectorAll("dialog[data-page-form][open]")) {
    editor.close();
    editor.remove();
  }
  view = canonicalPageId(view);
  if (view === "documents" && workspaceAccess().pettyCash) {
    view = visibleSections(workspaceAccess()).some((section) =>
      section.pages.includes("reports"),
    )
      ? "reports"
      : "home";
  }
  if (state.warehouseVersion && !state.stockDemo) {
    if (!spacesFor(state).includes(workspace)) {
      workspace = defaultSpace(state);
    }
    const locations = workspaceLocations();
    if (!locations.some((x) => x.id === store)) store = locations[0]?.id || "";
    const permitted = new Set(visibleSections(workspaceAccess()).flatMap((g) => g.pages));
    if (view === "salesreport") {
      if (workspace === "store" && permitted.has("orders")) {
        openOrderTransactions(state, store);
        view = "orders";
      } else {
        selectReportTab("summary");
        view = "reports";
      }
    }
    if (!permitted.has(view)) view = "home";
  }

  if (["finance", "batches", "trace"].includes(view) || view === "salesreport") {
    selectReportTab(
      {
        salesreport: "summary",
        finance:
          state.cashFlowVersion >= 127 && workspace === "backoffice"
            ? "cashflow"
            : "expenses",
        batches: "batches",
        trace: "stock",
      }[view],
    );
    view = "reports";
  }
  sessions?.location(activeSessionId, store, view, workspaceAccess().workspace || "");
  const central = workspaceAccess().workspace === "backoffice";
  if (!central || officePage !== view) {
    officePage = central ? view : "";
    officeBranch = central && view === "home" ? homeOfficeBranch : "";
  }
  if (officeBranch && !state.stores.some((l) => l.id === officeBranch)) officeBranch = "";
  const pageStore = central ? officeBranch || null : store;
  const chooseBranch = central && ["payments", "attendance"].includes(view);
  sidebar.capture();
  const access = workspaceAccess();
  const titles = workspaceTitles(access);
  if (
    homeTarget &&
    (homeTarget.view !== view ||
      homeTarget.workspace !== workspace ||
      (!central && homeTarget.store !== store))
  )
    homeTarget = null;
  const pages = {
    home: () =>
      homePage(
        state,
        pageStore,
        access,
        titles,
        workspaceLocations(),
        hideHomeTotal,
        homeSalesPeriod,
      ) +
      (workspace === "warehouse" && !(state.pettyCashVersion >= 130)
        ? supplyHome(state, pageStore, workspace)
        : access.workspace
          ? warehouseNotice(state)
          : ""),
    ...Object.fromEntries(
      opsPages.map((key) => [
        key,
        () =>
          opsPage(
            key,
            key === "kitchen" && homeTarget
              ? { ...state, orders: state.orders.filter((o) => o.status !== "ready") }
              : state,
            pageStore,
          ),
      ]),
    ),
    crm: () => crmPage(state),
    payments: () => paymentsPage(state, pageStore),
    shifts: () => shiftsPage(state, pageStore),
    retailFunds: () => pettyPanel(state, pageStore, true, homeTarget),
    storeExpenses: () => storeExpensesPage(state, pageStore),
    wholesale: () => outboundPage(state, pageStore, workspace, "wholesale"),
    transferPrep: () => branchPreparationPage(state, pageStore),
    transfers: () => transfersPage(state, pageStore, false, workspace),
    receiving: () => transfersPage(state, pageStore, true),
    legacyTransfers: () => outboundPage(state, pageStore, workspace, "legacy", false),
    officeInventory: () => officeInventoryPage(state, workspace),
    stockOpname: () => stockOpnamePage(state, pageStore, workspace),
    pricing: () => pricingPage(state, pageStore, workspace),
    supplierNotes: () => supplierNotesPage(state, pageStore, workspace),
    service: () =>
      servicePage(
        homeTarget
          ? { ...state, orders: state.orders.filter((o) => o.status === "ready") }
          : state,
        pageStore,
      ),
    cutting: () => cuttingPage(state, pageStore),
    recipes: () => recipesPage(state, pageStore),
    production: () => productionPage(state, pageStore),
    cashier,
    stock: () => inventoryPanel(state, store, stockFilter, "stock"),
    waste: () => wastePage(state, pageStore),
    losses: () => wastePage(state, pageStore),
    reports: () => reportsPage(state, workspace),
    history: () => historyPage(state, pageStore, workspace),
    documents: () => documentsPage(state, pageStore),
    products: () => catalogPanel(state.products, catalogFilter, state, pageStore),
    stores: () => directoryPage("stores"),
    suppliers: () => directoryPage("suppliers"),
  };
  const dockOptions = {
    titles,
    userId: state.me?.id || state.me?.user_id,
    demo: !!state.stockDemo,
  };
  app.innerHTML = shell(
    chooseBranch
      ? officeBranchPanel(state, view, officeBranch) + (officeBranch ? pages[view]() : "")
      : (homeTarget && ["retailFunds", "service", "kitchen"].includes(view)
          ? `<div class="header-row"><span>${view === "retailFunds" ? "Pengajuan menunggu" : view === "service" ? "Pesanan siap diantar" : "Pesanan dapur aktif"}${central && homeTarget.store ? " · " + e(state.stores.find((st) => st.id === homeTarget.store)?.name || "") : ""}</span><button type="button" data-view="${e(view)}" title="Tampilkan semua">Semua</button></div>`
          : "") + pages[view](),
    access,
    dockOptions,
  );
  updateNavigationBadges(document.querySelector("#pos-navigation"), state, store);
  const changeOfficeBranch = async (next) => {
    if (
      busy ||
      (next && !state.stores.some((l) => l.id === next)) ||
      !(await closeWorkspaceEditor()) ||
      (hasUnsavedForm() && !(await confirmLeave()))
    )
      return false;
    officeBranch = next;
    if (view === "home") homeOfficeBranch = next;
    followDashboardStore();
    render();
    return true;
  };
  if (view === "home")
    bindHome({
      setHidden: (value) => {
        hideHomeTotal = value;
      },
    });
  const picker = document.querySelector("#office-branch");
  if (picker)
    picker.onchange = async () => {
      if (!(await changeOfficeBranch(picker.value))) {
        picker.value = officeBranch;
        picker.dispatchEvent(new Event("select-sync"));
      }
    };
  let shiftMarkup;
  if (view === "orders" || view === "cashier") {
    const banner = document.createElement("div");
    banner.dataset.shiftBanner = "";
    shiftMarkup = shiftBanner(state, store, { compact: view === "orders" });
    banner.innerHTML = shiftMarkup;
    const orderHeader = document.querySelector(".order-page-head");
    if (orderHeader) orderHeader.append(banner);
    else document.querySelector(".workspace-content").prepend(banner);
  }
  let updatePage;
  const onPageRefresh = (update) => {
    updatePage = update;
  };
  const refreshButton = document.querySelector("#pos-refresh");
  refreshButton.onclick = async () => {
    if (manualRefreshPending) return;
    if (busy) return toast("Tunggu proses simpan selesai.", "neutral");
    const packing = document.querySelector("dialog[open][data-packing-note]");
    const session = activeSessionId;
    const isCurrent = () =>
      session === activeSessionId &&
      refreshButton.isConnected &&
      (!packing || packing.open);
    const before = mode === "live" ? retryStatus() : null;
    manualRefreshPending = true;
    manualRefreshRevision++;
    stateRevision++;
    refreshButton.disabled = true;
    refreshButton.setAttribute("aria-busy", "true");
    try {
      if (before && navigator.onLine === false) throw disconnected();
      const accepted = await refresh();
      if (!isCurrent()) return;
      if (!accepted) throw Error("Data berubah saat dimuat. Coba perbarui lagi.");
      if (before) connectionFailed = false;
      const message = before
        ? await checkPendingAfterRefresh(before, packing?.dataset.packingNote, isCurrent)
        : "";
      if (!isCurrent()) return;
      packing?.dispatchEvent(new CustomEvent("packing-refreshed", { detail: message }));
      const preview = document.querySelector(
        'dialog[open][data-preview-record][data-editor-layout="panel"]',
      );
      // Read-only previews can reopen the same record. Keep active editors and scan queues mounted.
      if (
        preview &&
        !preview.hasAttribute("data-live-region") &&
        !preview.matches('[data-dirty="true"], [data-scan-queue-pending="true"]') &&
        !preview.querySelector(
          'input:not([type="hidden"]), select, textarea, [data-dirty="true"]',
        )
      ) {
        preview.close();
      }
      refreshVisibleData();
      if (updatePage) {
        const updated = await updatePage();
        if (!refreshButton.isConnected || updated === false) return;
      } else if (
        !document.querySelector(
          ".workspace-content [data-live-region], #order-products",
        ) &&
        !hasUnsavedForm() &&
        !document.querySelector("dialog[open][data-page-form]")
      ) {
        render();
      }
      toast(
        message || "Data POS sudah diperbarui.",
        before && retryStatus().pending ? "neutral" : "success",
      );
    } catch (error) {
      if (!isCurrent()) return;
      packing?.dispatchEvent(
        new CustomEvent("packing-refresh-error", { detail: error.message }),
      );
      document
        .querySelector("#report-result")
        ?.dispatchEvent(new CustomEvent("report-sync", { detail: { error: true } }));
      toast(error.message, "error");
    } finally {
      manualRefreshPending = false;
      refreshButton.disabled = false;
      refreshButton.removeAttribute("aria-busy");
    }
  };
  const shiftContext = {
    onPageRefresh,
    ...storeContext(),
    getState: () => state,
    refresh,
    showLegacyReceipt: receipt,
    readCashDeposits: (filters) => adminRpc("pos_cash_deposits_read", { filters }),
    readDepositProof: (depositId) =>
      adminRpc("pos_cash_deposit_proof", { deposit_id: depositId }),
    readShifts: async (filters) => {
      if (mode === "stock-demo") return readShiftsDemo(state, filters);
      const sessionId = activeSessionId,
        revision = stateRevision;
      const data = await request("/rest/v1/rpc/pos_cashier_shifts_read", {
        filters,
      });
      if (mode !== "live" || sessionId !== activeSessionId)
        throw Error("Sesi berubah. Muat ulang halaman shift.");
      if (revision === stateRevision) state.cashierShifts = data.active;
      return data;
    },
  };
  const supplyContext = {
    retryStatus,
    scanLocation: { sessionId: activeSessionId, store: pageStore, workspace },
    scanSession: (payload) =>
      adminRpc("pos_warehouse_mutate", { action: "scan_session", payload }),
    readSupplierNoteProof: (planId) =>
      adminRpc("pos_supplier_note_proof", { plan_id: planId }),
    ...shiftContext,
    getState: () => state,
    refresh,
    workspace,
  };
  bindSupply(state, pageStore, view, supplyContext);
  document.querySelectorAll("[data-workspace]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (busy || (hasUnsavedForm() && !(await confirmLeave()))) return;
        if (
          hasOrderDraft() &&
          !(await confirmAction(
            "Pesanan belum dibayar. Pindah area dan kosongkan keranjang?",
          ))
        )
          return;
        clearOrderDraft();
        backTrail.length = 0;
        workspace = b.dataset.workspace;
        resetDashboard();
        view = "home";
        render();
      }),
  );
  if (view === "crm") bindCrm(shiftContext);
  if (view === "payments") bindPayments(shiftContext, pageStore);
  bindShiftBanner(shiftContext, store);
  if (view === "shifts") bindShiftsPage(shiftContext, store);
  if (view === "storeExpenses") bindStoreExpenses(state, store, shiftContext);
  document.querySelector("#order-products")?.addEventListener("stock-refresh", () => {
    const banner = document.querySelector("[data-shift-banner]");
    const markup = shiftBanner(state, store, { compact: view === "orders" });
    if (banner && markup !== shiftMarkup) {
      shiftMarkup = markup;
      banner.innerHTML = markup;
      bindShiftBanner(shiftContext, store, banner);
    }
  });
  syncThemeControls();
  bindInstall();
  sidebar.mount();
  backNavigation.sync();
  document
    .querySelector("#stock-demo-toggle")
    ?.addEventListener("click", () => switchStockDemo());
  document
    .querySelector("#stock-demo-reset")
    ?.addEventListener("click", () => switchStockDemo(true));
  bindPageNavigation(document);
  bindDockSettings(view, access, dockOptions, {
    modal,
    bindNavigation: bindPageNavigation,
    toast,
  });
  const activePicker = document.querySelector("#active-store");
  if (activePicker)
    activePicker.onchange = async (ev) => {
      if (!(await changeStore(ev.target.value))) {
        ev.target.value = store;
        ev.target.dispatchEvent(new Event("select-sync"));
      }
    };
  if (view === "home")
    bindDashboard(state, pageStore, {
      ...shiftContext,
      workspace: workspaceAccess().workspace,
      readShifts: shiftContext.readShifts,
      render,
      refresh,
      toast,
      changeStore: central ? changeOfficeBranch : changeStore,
      isBusy: () => busy,
    });

  if (view === "home") {
    const home = document.querySelector(".home-page");
    bindHomeLiveData(home, state, {
      content: (fresh) =>
        homePage(
          fresh,
          pageStore,
          workspaceAccess(),
          titles,
          workspaceLocations(),
          hideHomeTotal,
          homeSalesPeriod,
        ),
      setPeriod: (period) => {
        homeSalesPeriod = period;
      },
      bindActions: (fresh) => {
        bindPageNavigation(home.querySelector(".home-work"));
        bindSupply(fresh, pageStore, view, supplyContext);
      },
    });
  }

  document.querySelector("#logout").onclick = async () => {
    if (mode === "live" && state.checkoutVersion >= 149 && checkoutInitError)
      return toast(checkoutInitError.message, "error");
    if (checkoutSync?.hasUnresolved())
      return toast(
        "Masih ada transaksi tersimpan di kasir. Sambungkan dan selesaikan sinkronisasi sebelum logout.",
        "neutral",
      );
    if (busy || (hasUnsavedForm() && !(await confirmLeave()))) return;
    if (cart.length && !(await confirmAction("Keluar dan kosongkan pesanan?"))) return;
    if (
      activeShift(state) &&
      !(await confirmAction(
        "Shift kasir masih terbuka. Logout tidak menutup shift. Tetap keluar?",
      ))
    )
      return;
    const leave = () => {
      resetWorkspace(true);
      login();
    };
    try {
      if (checkoutSync?.enabled()) await checkoutSync.withDrained(leave);
      else leave();
    } catch (error) {
      toast(error.message, "error");
    }
  };
  document
    .querySelectorAll("[data-receipt]")
    .forEach((b) => (b.onclick = () => receipt(b.dataset.receipt)));
  if (!chooseBranch || officeBranch)
    bindOps(view, state, pageStore, {
      ...storeContext(),
      refresh,
      getState: () => state,
      employeeDocument: (employeeId) =>
        request("/rest/v1/rpc/pos_employee_document", {
          employee_id: employeeId,
        }),
      createAccount: createAccount.bind(null, activeSessionId),
    });
  bindKitchenSound();
  observeKitchen();
  trackForms();
  bindProduction(view, state, store, { modal, mutate, render, toast, refresh });
  const adminContext = {
    workspace,
    bindNavigation: bindPageNavigation,
    modal,
    mutate,
    render,
    toast,
    refresh,
    getState: () => state,
    rpc: adminRpc,
    onPageRefresh,
  };
  if (view === "retailFunds") {
    bindPetty(state, pageStore, adminContext);
    document.querySelector("[data-pt-expense]").onclick = () =>
      expenseDialog(state, pageStore, adminContext, true);
  }
  if (view === "officeInventory") bindOfficeInventory(state, adminContext, pageStore);
  if (view === "stockOpname") bindStockOpname(state, pageStore, adminContext);
  if (view === "reports") bindReports(state, pageStore, adminContext);
  if (view === "history") bindHistory(state, pageStore, workspace, adminContext);
  if (view === "documents") bindDocuments(state, pageStore, adminContext);
  bindWaste(view, state, pageStore, {
    getState: () => state,
    loadRejectEvidence: async (recordId) =>
      mode === "stock-demo"
        ? state.rejectRecords.find((r) => r.id === recordId)?.evidence
        : request("/rest/v1/rpc/pos_reject_evidence", { record_id: recordId }),
    modal,
    mutate,
    render,
    toast,
    refresh,
    loadEvidence: async (wasteId) =>
      mode === "stock-demo"
        ? state.wasteRuns.find((x) => x.id === wasteId)?.evidence
        : request("/rest/v1/rpc/pos_waste_evidence", { waste_id: wasteId }),
  });
  if (view === "cashier") {
    const search = document.querySelector("[data-legacy-sku]");
    bindProductFilter(search, () => state.products.filter(isLegacyStock));
    search?.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      document.querySelectorAll("button[data-product]").forEach((button) => {
        const p = state.products.find((item) => item.id === button.dataset.product);
        button.hidden = !matchesSearchWords([p?.name, p?.sku], q);
      });
    });
    document
      .querySelectorAll("[data-product]")
      .forEach((b) => (b.onclick = () => addItem(b.dataset.product)));
    document.querySelectorAll("[data-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          cart.splice(Number(b.dataset.remove), 1);
          render();
        }),
    );
    const form = document.querySelector("#checkout");
    const memberPicker = bindMemberPicker(shiftContext, form, () => cart);
    form.paid.oninput = () => {
      const change = Number(form.paid.value) - cart.reduce((a, l) => a + l.total, 0);
      document.querySelector("#change").textContent =
        change < 0 ? "Kurang " + money(-change) : "Kembalian " + money(change);
    };
    form.payment.onchange = () => {
      form.paid.readOnly = form.payment.value !== "Tunai";
      if (form.paid.readOnly) form.paid.value = cart.reduce((a, l) => a + l.total, 0);
      form.paid.oninput();
    };
    form.payment.onchange();
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const payload = {
        ...Object.fromEntries(new FormData(form)),
        id: id(),
        storeId: store,
        paid: Number(form.paid.value),
        lines: cart,
        memberId: memberPicker.get()?.id || null,
      };
      try {
        requireEnabledPayment(state, store, payload.payment);
        validPayment(
          payload,
          cart.reduce((a, l) => a + l.total, 0),
        );
      } catch (error) {
        toast(error.message, "error");
        return;
      }
      if (await mutate("sale", payload)) {
        lastSale = payload.id;
        cart = [];
        render();
        toast("Transaksi tersimpan. Stok kg dan butir berkurang.", "success");
        receipt(lastSale);
      }
    };
  }
  if (view === "stock") {
    document.querySelector("[data-stock-history]").onclick = openStockHistory;
    bindInventory(state, store, stockFilter, "stock", {
      modal,
      mutate,
      render,
      toast,
      getState: () => state,
    });
    const receiveButton = document.querySelector("#add-receipt");
    if (receiveButton)
      receiveButton.onclick = () => {
        if (
          state.warehouseVersion &&
          !state.stockDemo &&
          (state.supplierStockVersion >= 122 || !state.access?.backoffice)
        )
          return addReceipt();
        const d = modal(
          "Barang masuk",
          '<p>Pilih jenis barang yang diterima.</p><button type="button" id="receive-durian" title="Durian utuh (kg + butir)">Buah</button> <button type="button" id="receive-unit" title="Bahan / produk satuan">Satuan</button>',
        );
        d.querySelector("button[type=submit]").hidden = true;
        d.querySelector("#receive-durian").onclick = () => {
          d.close();
          addReceipt();
        };
        d.querySelector("#receive-unit").onclick = () => {
          d.close();
          receiptDialog(state, store, { modal, mutate, render, toast });
        };
      };
    document.querySelector("#movement")?.addEventListener("click", movement);
  }
  if (["products", "stores", "suppliers"].includes(view)) {
    if (view === "products") {
      document.querySelector("#add-catalog-product").onclick = () =>
        productDialog({
          state,
          store: pageStore,
          modal,
          mutate,
          render,
          toast,
          getState: () => state,
        });
      bindInventory(state, pageStore, catalogFilter, "products", {
        modal,
        mutate,
        render,
        toast,
        getState: () => state,
        addProductVariant: (productId) =>
          productVariantDialog({
            productId,
            state,
            modal,
            mutate,
            render,
            toast,
          }),
        addVariant: (groupId) =>
          variantGroupDialog({ groupId, state, modal, mutate, render, toast }),
        edit: (key) =>
          productDialog({
            product: state.products.find((p) => p.id === key),
            state,
            store: pageStore,
            modal,
            mutate,
            render,
            toast,
          }),
      });
    }
    document
      .querySelectorAll("[data-edit-kind]")
      .forEach(
        (b) =>
          (b.onclick = () => editMasterDetails(b.dataset.editKind, b.dataset.editId)),
      );
    document
      .querySelectorAll("[data-master]")
      .forEach((b) => (b.onclick = () => addMaster(b.dataset.master)));
  }
  const content = document.querySelector(".workspace-content");
  const listScope = [
    activeSessionId,
    state.me?.id,
    state.dataEpoch,
    mode,
    workspace,
    pageStore,
  ];
  bindPageEditors(content, modal, render);
  bindListScroll(content, JSON.stringify([view, ...listScope]));
  bindRecordPreviews(content, {
    view,
    scope: listScope,
    modal,
  });
  updateConnectionBanner();
  if (["orders", "cashier"].includes(view)) void activateCheckoutTerminal(true);
}
function modal(title, body, submitLabel = "Simpan", { centered = false } = {}) {
  const d = document.createElement("dialog");
  d.className = submitLabel === "Tutup" ? "modal detail-dialog" : "modal";
  d.innerHTML = `<div class="modal-head"><h2>${mode === "stock-demo" ? "DEMO · " : ""}${title}</h2><button type="button" class="close" aria-label="Tutup">${uiIcon("close")}</button></div><form>${body}<p class="error" id="form-error"></p><div class="modal-actions"><button type="button" class="close">${submitLabel === "Batalkan" ? "Kembali" : "Batal"}</button><button class="primary" type="submit" ${submitLabel === "Tutup" ? "data-record-dismiss" : ""}>${submitLabel}</button></div></form>`;
  document.body.append(d);
  const requestClose = async (leavePage = false) => {
    if (busy) return;
    if (d.dataset.scanQueuePending === "true") {
      toast(
        "Antrean scan belum selesai. Pilih Jeda untuk menyimpan antrean dan melanjutkan nanti.",
        "neutral",
      );
      return;
    }
    if (
      (d.dataset.dirty === "true" || d.querySelector('form[data-dirty="true"]')) &&
      !(await confirmAction("Isian belum disimpan. Tutup form ini?"))
    )
      return;
    if (d.open) d.close(leavePage === true ? "exit-record" : "");
  };
  d.addEventListener("input", () => (d.dataset.dirty = "true"));
  d.addEventListener("change", () => (d.dataset.dirty = "true"));
  d.querySelectorAll(".close").forEach((button) => {
    button.onclick = () => requestClose(true);
  });
  d.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestClose(true);
  });
  d.addEventListener("close", () => d.remove());
  d.querySelectorAll('select[name="supplierId"]').forEach((select) =>
    bindSupplierSelect(select, { getState: () => state, modal, mutate, toast }),
  );
  d.querySelectorAll('input[name="barcode"], input[data-value="barcode"]').forEach(
    (input) => {
      prepareBarcodeInput(input);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") event.preventDefault();
      });
    },
  );
  d.setAttribute("aria-label", d.querySelector("h2").textContent);
  if (centered) d.showModal();
  else showWorkspaceEditor(d, requestClose);
  return d;
}
function addItem(productId) {
  const product = pricesForBranch(state, store).products.find((x) => x.id === productId),
    lots = state.lots.filter(
      (l) => l.productId === productId && l.storeId === store && l.kg > 0 && l.pieces > 0,
    );
  const d = modal(
    "Tambah " + e(product.name),
    `${field("Asal barang / supplier", `<select name="lotId" required>${lots.map((l) => `<option value="${e(l.id)}">${e(name("suppliers", l.supplierId))} · ${l.date} · ${short(l.id)} · ${num(l.kg)} kg / ${l.pieces} butir</option>`).join("")}</select>`)}<div class="form-grid">${field("Cara jual", '<select name="unit"><option value="KG">Per kilogram</option><option value="BUTIR">Per butir</option></select>')}${field("Harga per satuan (Rp.)", `<input name="price" type="number" min="0.01" step="any" value="${product.priceKg}" ${state.branchPricingVersion >= 123 ? "readonly" : ""} required>`)}${field("Berat ditimbang (kg)", '<input name="kg" type="number" min="0.000001" step="any" required placeholder="Contoh: 2,5">')}${field("Jumlah butir", '<input name="pieces" type="number" min="1" step="1" value="1" required>')}</div><div class="callout">Penjualan per butir tetap wajib ditimbang. Pilih asal barang yang sesuai dengan durian fisiknya.</div><div class="total"><span>Subtotal</span><span id="subtotal">${money(0)}</span></div>`,
    "Tambah",
  );
  const f = d.querySelector("form");
  const update = () => {
    document.querySelector("#subtotal").textContent = money(
      Number(f.price.value) *
        (f.unit.value === "KG" ? Number(f.kg.value) : Number(f.pieces.value)),
    );
  };
  f.unit.onchange = () => {
    f.price.value = f.unit.value === "KG" ? product.priceKg : product.pricePiece;
    update();
  };
  f.oninput = update;
  f.onsubmit = (ev) => {
    ev.preventDefault();
    const x = Object.fromEntries(new FormData(f)),
      l = lots.find((l) => l.id === x.lotId),
      kg = Number(x.kg),
      pieces = Number(x.pieces),
      price = Number(x.price);
    const used = cart.filter((c) => c.lotId === l.id);
    if (
      kg + used.reduce((a, x) => a + x.kg, 0) > l.kg + 1e-9 ||
      pieces + used.reduce((a, x) => a + x.pieces, 0) > l.pieces
    ) {
      d.querySelector("#form-error").textContent =
        "Jumlah melebihi stok setelah pesanan sebelumnya.";
      return;
    }
    cart.push({
      ...x,
      kg,
      pieces,
      price,
      productId,
      supplierId: l.supplierId,
      total: (x.unit === "KG" ? kg : pieces) * price,
    });
    d.close();
    render();
  };
}
function addReceipt() {
  if (state.warehouseVersion && !state.stockDemo)
    return openWarehouseReceipt(state, store, {
      modal,
      mutate,
      render,
      toast,
      getState: () => state,
      workspace,
      refresh,
    });
  openWeighingReceipt(state, store, {
    modal,
    mutate,
    render,
    toast,
    getState: () => state,
  });
}

function movement() {
  if (state.warehouseVersion && !state.stockDemo)
    return openDispatch(state, store, {
      workspace,
      modal,
      mutate,
      render,
      toast,
      getState: () => state,
    });
  return openFruitTransfer(state, store, { modal, mutate, render, toast });
}

function addMaster(kind) {
  if (kind === "suppliers")
    return supplierDialog({ getState: () => state, modal, mutate, toast }, () =>
      render(),
    );
  if (kind === "stores")
    return storeDialog(state, {
      ...storeContext(),
      render: () => {
        store = store || state.stores[0]?.id || "";
        render();
      },
    });
  if (kind === "products")
    return productDialog({
      state,
      store,
      modal,
      mutate,
      render,
      toast,
      getState: () => state,
    });
  const masterId = id();
  const d = modal(
    "Tambah " + { products: "produk", stores: "store", suppliers: "supplier" }[kind],
    `${field("Nama", '<input name="name" required maxlength="100">')}${kind === "products" ? `${field("SKU", '<input name="sku" required maxlength="40" placeholder="DUR-004">')}<div class="form-grid">${field("Harga jual per kg (Rp.)", '<input name="priceKg" type="number" min="0.01" step="any" required>')}${field("Harga jual per butir (Rp.)", '<input name="pricePiece" type="number" min="0.01" step="any" required>')}</div>` : masterDetailFields(kind)}`,
  );
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (
      await mutate("master", {
        ...Object.fromEntries(new FormData(ev.currentTarget)),
        id: masterId,
        kind,
      })
    ) {
      store = store || state.stores[0]?.id || "";
      d.close();
      render();
      toast("Master tersimpan", "success");
    }
  };
}
function receipt(saleId) {
  const s = state.sales.find((x) => x.id === saleId);
  if (!s) return;
  const d = document.createElement("dialog");
  d.className = "modal receipt-dialog";
  const bill = saleReceiptTable({
    ...s,
    subtotal: s.total,
    lines: s.lines.map((line) => ({
      ...line,
      name: name("products", line.productId),
      qty: line.unit === "KG" ? line.kg : line.pieces,
      physical: line.unit === "KG" ? num(line.pieces) + " butir" : num(line.kg) + " kg",
      receiptAmount: line.total,
    })),
  });
  d.innerHTML = `<div class="modal-head"><h2>Struk transaksi</h2><button id="close-receipt" aria-label="Tutup">${uiIcon("close")}</button></div><div class="receipt-print">${receiptHeader(state.stores.find((x) => x.id === s.storeId))}<p class="receipt-meta">#${e(receiptCode(s.id))} · ${e(s.date)}<br>Kasir: ${e(cashierName(s))}</p>${memberReceipt(s)}${bill}${s.voided ? `<p>DIBATALKAN: ${e(s.voidReason)}</p>` : ""}</div><div class="modal-actions">${!s.voided ? '<button class="danger" id="void-sale" title="Batalkan transaksi">Batalkan</button>' : ""}<button class="primary" id="print">Cetak</button></div>`;
  document.body.append(d);
  d.oncancel = (ev) => {
    ev.preventDefault();
    if (!busy) d.close("exit-record");
  };
  d.onclose = () => d.remove();
  d.querySelector("#close-receipt").onclick = () => {
    if (!busy) d.close("exit-record");
  };
  const outlet = state.stores.find((x) => x.id === s.storeId);
  fillReceiptLogo(d, outlet, storeContext()).catch((error) =>
    toast(error.message, "error"),
  );
  d.querySelector("#print").onclick = async () => {
    const button = d.querySelector("#print");
    if (button.disabled) return;
    button.disabled = true;
    try {
      await fillReceiptLogo(d, outlet, storeContext());
      if (d.hasAttribute("open")) await printReceipt(d.querySelector(".receipt-print"));
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  };
  d.querySelector("#void-sale")?.addEventListener("click", async () => {
    const reason = await requestReason("Alasan pembatalan (stok akan dikembalikan):");
    if (!reason?.trim()) return;
    if (await mutate("void", { id: id(), saleId, reason })) {
      d.close();
      render();
      toast("Transaksi dibatalkan dan stok dikembalikan", "success");
    }
  });
  showWorkspaceEditor(d, (leavePage = false) => {
    if (!busy) d.close(leavePage === true ? "exit-record" : "");
  });
}

async function bootstrap() {
  loadingPage("Menghubungkan ke layanan POS…", "", bootstrap);
  try {
    const configKey = "maniac-pos-public-config-v1";
    const cacheConfig = (value) => {
      if (
        !value?.configured ||
        typeof value.url !== "string" ||
        typeof value.key !== "string"
      )
        return;
      try {
        localStorage.setItem(
          configKey,
          JSON.stringify({
            configured: true,
            url: value.url,
            key: value.key,
            readSnapshot: value.readSnapshot === true,
          }),
        );
      } catch {}
    };
    let cached;
    try {
      cached = JSON.parse(localStorage.getItem(configKey) || "null");
    } catch {}
    if (
      cached?.configured &&
      typeof cached.url === "string" &&
      typeof cached.key === "string"
    ) {
      config = cached;
      sessions = createSessionManager({ url: config.url, key: config.key });
      if (sessions.read()) {
        await restoreSession();
        if (navigator.onLine !== false)
          void fetch("/api/pos-config", {
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          })
            .then((response) => (response.ok ? response.json() : null))
            .then(cacheConfig)
            .catch(() => {});
        return;
      }
    }
    const response = await fetch("/api/pos-config", {
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!response.ok) throw Error("Layanan POS belum dapat dihubungi. Coba lagi.");
    config = await response.json();
    cacheConfig(config);
    if (!config.configured) {
      login();
      return;
    }
    sessions = createSessionManager({ url: config.url, key: config.key });
    if (sessions.read()) await restoreSession();
    else login();
  } catch (error) {
    loadingPage(
      "Periksa koneksi internet Anda.",
      error.name === "TimeoutError" ? "Server belum merespons." : error.message,
      bootstrap,
    );
  }
}
function handleSessionStorage(event) {
  if (!sessions || (event.key !== sessions.storageKey && event.key !== null)) return;
  if (activeSessionId && sessions.read()?.sessionId !== activeSessionId) {
    resetWorkspace();
    login("Sesi keluar atau akun berganti di tab lain. Silakan masuk kembali.");
  }
}
await bootstrap();
setUpdateGuard(() => {
  if (
    mode === "stock-demo" ||
    startupBusy ||
    authBusy ||
    busy ||
    connectionChecking ||
    hasOrderDraft() ||
    cart.length ||
    hasUnsavedForm() ||
    checkoutSync?.hasUnresolved() ||
    document.querySelector('dialog[open], [aria-busy="true"]')
  )
    return false;
  if (mode === "live") {
    const retry = retryStatus();
    if (retry.pending || retry.error) return false;
  }
  // Scanners, login and some operational fields are outside tracked forms.
  const editing = [...document.querySelectorAll("input, textarea, select")].some(
    (control) => {
      if (control.type === "hidden" || control.disabled) return false;
      if (control.closest("#login-form") && control.value) return true;
      if (!control.matches("[data-pwa-edited]")) return false;
      if (control.type === "checkbox" || control.type === "radio")
        return control.checked !== control.defaultChecked;
      if (control.tagName === "SELECT")
        return [...control.options].some(
          (option) => option.selected !== option.defaultSelected,
        );
      return control.value !== control.defaultValue;
    },
  );
  if (editing) return false;
  if (mode === "live") {
    try {
      sessionStorage.setItem(
        "pos-release-view",
        JSON.stringify({
          sessionId: activeSessionId,
          view,
          workspace,
          store,
          officeBranch,
        }),
      );
    } catch {}
  }
  return true;
});
for (const type of ["input", "change"])
  document.addEventListener(
    type,
    (event) => {
      if (event.target.matches?.("input, select, textarea"))
        event.target.dataset.pwaEdited = "";
    },
    true,
  );

function masterDetailFields(kind, p = {}) {
  return kind === "stores"
    ? field(
        "Lokasi store (opsional)",
        `<input name="location" maxlength="300" value="${e(p.location || "")}" placeholder="Alamat atau lokasi store">`,
      )
    : `${field("Nomor telepon (opsional)", `<input name="phone" type="tel" maxlength="40" value="${e(p.phone || "")}" placeholder="08… atau +62…">`)}${field("Alamat supplier (opsional)", `<input name="address" maxlength="300" value="${e(p.address || "")}" placeholder="Alamat lengkap">`)}`;
}
function editMasterDetails(kind, recordId) {
  if (kind === "stores")
    return storeDialog(
      state,
      storeContext(),
      state.stores.find((s) => s.id === recordId),
    );
  const p = state[kind]?.find((x) => x.id === recordId);
  if (!p || !["stores", "suppliers"].includes(kind)) return;
  const editRequestId = id();
  const d = modal(
    kind === "stores" ? "Edit toko" : "Edit " + e(p.name),
    (kind === "stores"
      ? field(
          "Nama toko",
          `<input name="name" required maxlength="100" value="${e(p.name)}" autocomplete="organization">`,
        )
      : "") + masterDetailFields(kind, p),
  );
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (
      await mutate("master_details", {
        ...Object.fromEntries(new FormData(ev.currentTarget)),
        id: recordId,
        editRequestId,
        kind,
      })
    ) {
      d.close();
      render();
      toast("Detail tersimpan", "success");
    }
  };
}

// Poll only the signed-in POS session; keep order inputs intact while refreshing stock.

function beepKitchen() {
  if (!soundEnabled || !audioContext) return;
  const oscillator = audioContext.createOscillator(),
    gain = audioContext.createGain();
  oscillator.connect(gain);
  gain.connect(audioContext.destination);
  oscillator.frequency.value = 880;
  gain.gain.setValueAtTime(0.12, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + 0.5);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + 0.5);
}
function bindKitchenSound() {
  const button = document.querySelector("#kitchen-sound");
  if (!button) return;
  button.textContent = soundEnabled ? "Aktif" : "Suara";
  button.setAttribute("aria-pressed", String(soundEnabled));
  button.onclick = async () => {
    try {
      if (!soundEnabled) {
        audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
        await audioContext.resume();
      }
      soundEnabled = !soundEnabled;
      bindKitchenSound();
      beepKitchen();
    } catch {
      toast(
        "Suara tidak tersedia di browser ini. Notifikasi layar tetap aktif.",
        "error",
      );
    }
  };
}
function observeKitchen() {
  if (view !== "kitchen") return;
  const orders = (state.orders || []).filter(
    (o) =>
      o.store_id === store &&
      o.lines.some((l) => l.itemType === "recipe") &&
      (o.payment_status === "paid" || (!o.payment_status && o.status === "paid")),
  );
  const previous = seenKitchen.get(store);
  const incoming = previous
    ? orders.filter((o) => o.status === "queued" && !previous.has(o.id))
    : [];
  seenKitchen.set(store, new Set(orders.map((o) => o.id)));
  if (incoming.length) {
    toast(`${incoming.length} pesanan baru masuk ke kitchen`, "success");
    beepKitchen();
  }
}
setInterval(async () => {
  if (mode === "live" && navigator.onLine !== false && !document.hidden)
    checkoutSync?.schedule(0);
  if (!liveReads.canPoll(activeSessionId)) return;
  if (
    mode === "live" &&
    !busy &&
    polling?.sessionId !== activeSessionId &&
    !document.hidden &&
    navigator.onLine !== false &&
    (connectionFailed || pendingRetry())
  ) {
    await checkConnection();
    return;
  }
  const liveBatch = view === "reports" && document.querySelector("#batch-results");
  if (
    mode !== "live" ||
    navigator.onLine === false ||
    busy ||
    polling?.sessionId === activeSessionId ||
    document.hidden
  )
    return;
  if (manualRefreshPending) return;
  if (!liveDataViews.has(view) && !liveBatch) {
    // Keep sidebar notifications current on quieter pages using the same coordinated read.
    if (
      performance.now() < nextBadgePoll ||
      !document.querySelector("#pos-navigation .nav-count")
    )
      return;
    nextBadgePoll = performance.now() + 30000;
  }
  const revision = stateRevision,
    sessionId = activeSessionId,
    refreshRevision = manualRefreshRevision;
  const poll = { sessionId };
  polling = poll;
  try {
    if (!(await refreshAutomatically(sessionId, revision))) return;
    if (
      mode !== "live" ||
      busy ||
      sessionId !== activeSessionId ||
      refreshRevision !== manualRefreshRevision
    )
      return;
    connectionFailed = false;
    observeKitchen();
    if (view === "reports")
      document
        .querySelector("#report-result")
        ?.dispatchEvent(new CustomEvent("report-sync", { detail: { state } }));
    if (
      ["kitchen", "discounts"].includes(view) &&
      !document.querySelector("dialog[open]")
    )
      render();
    else refreshVisibleData();
    const status = document.querySelector("#kitchen-sync");
    if (status)
      setFeedback(
        status,
        "Terhubung · diperbarui " + new Date().toLocaleTimeString("id-ID"),
        "success",
      );
    updateConnectionBanner();
  } catch (err) {
    if (
      mode !== "live" ||
      revision !== stateRevision ||
      sessionId !== activeSessionId ||
      refreshRevision !== manualRefreshRevision
    )
      return;
    if (view === "reports")
      document
        .querySelector("#report-result")
        ?.dispatchEvent(new CustomEvent("report-sync", { detail: { error: true } }));
    connectionFailed = true;
    updateConnectionBanner();
    const status = document.querySelector("#kitchen-sync");
    if (status)
      setFeedback(
        status,
        "Koneksi terputus. Mencoba lagi otomatis; tekan Perbarui untuk mencoba sekarang.",
        "error",
      );
  } finally {
    if (polling === poll) polling = null;
  }
}, 5000);
