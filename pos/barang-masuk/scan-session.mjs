import { scanFeedback } from "../ui/barcode-field.mjs";
import { id } from "../sistem/core.mjs";
import { readyBarcodeInput } from "../perangkat/barcode-scanner.mjs";

// Keep the active lease separate from durable scan operations. Only a reload
// of this login may reuse it, and the server still authorizes every open.
const storageKey = "maniac-pos-active-scan-v1";
const pages = {
  supplier: ["supplierNotes", "session-open"],
  wholesale: ["wholesale", "outbound-open"],
  transfer: ["receiving", "transfer"],
};
function readLease() {
  try {
    return JSON.parse(sessionStorage.getItem(storageKey));
  } catch {
    return null;
  }
}
function remember(lease) {
  try {
    if (lease) sessionStorage.setItem(storageKey, JSON.stringify(lease));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Without tab storage the original server expiry still applies.
  }
}
function savedScan(state, sessionId) {
  const saved = readLease();
  if (
    !saved ||
    !sessionId ||
    saved.sessionId !== sessionId ||
    saved.actor !== (state.me?.userId || state.me?.id) ||
    saved.epoch !== state.dataEpoch ||
    !(state.scanSessionVersion >= 173) ||
    !Object.hasOwn(pages, saved.kind) ||
    typeof saved.documentId !== "string" ||
    !saved.documentId ||
    typeof saved.token !== "string" ||
    !saved.token ||
    globalThis.performance?.getEntriesByType?.("navigation")?.[0]?.type !== "reload"
  )
    return null;
  return saved;
}

export function scanAfterReload(state, sessionId) {
  const saved = savedScan(state, sessionId);
  if (!saved) return null;
  const { kind, documentId, store, workspace } = saved;
  const [view, attr] = pages[kind];
  return { documentId, store, workspace, view, attr };
}

// Open only a document offered by the current, permission-filtered list.
// As for other automatic previews, pending writes wait for Lanjutkan.
export function reopenScan(scan) {
  const button = document.querySelector(
    `.workspace-content [data-${scan.attr}="${CSS.escape(scan.documentId)}"]`,
  );
  if (
    !button ||
    button.disabled ||
    !button.getClientRects().length ||
    document.querySelector("dialog[open]")
  )
    return;
  button.setAttribute("data-opening-preview", "");
  try {
    button.click();
  } finally {
    button.removeAttribute("data-opening-preview");
  }
}

export function scanSession(dialog, ctx, { kind, documentId, active, onReady, reload }) {
  const form = dialog.querySelector("form");
  const notice = document.createElement("div");
  notice.className = "notice";
  notice.dataset.scanSession = "";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  form.before(notice);
  const initial = ctx.getState();
  const epoch = initial.dataEpoch;
  const actor = initial.me?.userId || initial.me?.id;
  const { sessionId, store, workspace } = ctx.scanLocation || {};
  const lockName = "maniac-pos-scan:" + JSON.stringify([actor, epoch, kind, documentId]);
  let token,
    unlock,
    deadline = 0,
    timer,
    expiry,
    renewing = false;
  const rpc = (command, key) =>
    ctx.scanSession({ kind, documentId, token: key, command, dataEpoch: epoch });
  const show = (message, retry) => {
    form.inert = !!message;
    form.style.display = message ? "none" : "";
    notice.hidden = !message;
    scanFeedback(notice, message, retry ? "error" : "neutral");
    // An inaccessible queue can still be resumed later by its owner.
    if (message) dialog.dataset.scanQueuePending = "false";
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Ulangi";
      button.onclick = retry;
      notice.append(" ", button);
    }
  };
  function release(closeServer = true) {
    clearTimeout(timer);
    clearTimeout(expiry);
    const previous = token;
    token = null;
    deadline = 0;
    renewing = false;
    if (previous && readLease()?.token === previous) remember(null);
    if (!unlock) return;
    unlock();
    unlock = null;
    // A dropped close is covered by the server expiry.
    if (previous && closeServer) void rpc("close", previous).catch(() => {});
  }
  function blocked(message) {
    release();
    if (active()) show(message, acquire);
  }
  function extend(start, ttl) {
    deadline = start + ttl * 1000;
    clearTimeout(expiry);
    clearTimeout(timer);
    expiry = setTimeout(
      () => blocked("Sesi scan berakhir. Buka kembali untuk melanjutkan."),
      Math.max(0, deadline - Date.now()),
    );
    timer = setTimeout(renew, 25000);
  }
  async function renew() {
    if (!active() || !token || renewing || !deadline) return;
    const key = token,
      start = Date.now();
    renewing = true;
    try {
      const answer = await rpc("renew", key);
      if (!active() || key !== token) return;
      if (!answer?.granted || !(answer.ttl > 0))
        return blocked("Sesi scan sudah berakhir.");
      extend(start, answer.ttl);
    } catch {
      // A brief interruption is covered by the existing lease, never beyond it.
      if (key === token && active()) timer = setTimeout(renew, 5000);
    } finally {
      if (key === token) renewing = false;
    }
  }
  function revision() {
    const s = ctx.getState();
    if (kind === "supplier")
      return s.receiptPlans.find((p) => p.id === documentId)?.receiving.revision;
    if (kind === "wholesale")
      return s.outboundOrders.find((o) => o.id === documentId)?.revision;
    return s.transfers.find((t) => t.id === documentId)?.items.filter((i) => i.scannedAt)
      .length;
  }
  async function acquire() {
    if (token || !active()) return;
    const saved = savedScan(initial, sessionId);
    const key =
      saved?.kind === kind && saved.documentId === documentId ? saved.token : id();
    token = key;
    show("Memeriksa sesi scan…");
    try {
      // A duplicated tab can inherit sessionStorage. It may not share a live
      // lease. The browser releases this lock when the old document unloads.
      await navigator.locks.request(lockName, { ifAvailable: true }, async (lock) => {
        if (!active() || key !== token) return;
        if (!lock) {
          release(false);
          show("Nota sedang diproses di tab lain.", acquire);
          return;
        }
        const held = new Promise((resolve) => {
          unlock = resolve;
        });
        if (sessionId)
          remember({
            sessionId,
            actor,
            epoch,
            kind,
            documentId,
            store,
            workspace,
            token: key,
          });
        void verify(key);
        return held;
      });
    } catch (err) {
      if (key === token) blocked(err.message);
    }
  }
  async function verify(key) {
    try {
      await open(key);
    } catch (err) {
      if (key !== token || !active()) return;
      if (deadline) return blocked(err.message);
      // The server may have granted open even when its response was lost.
      // Keep the tab lock and retry that same token until the dialog closes.
      show(err.message, () => {
        show("Memeriksa sesi scan…");
        void verify(key);
      });
    }
  }
  async function open(key) {
    const start = Date.now();
    const answer = await rpc("open", key);
    if (!active() || key !== token) {
      if (answer?.granted) void rpc("close", key).catch(() => {});
      return;
    }
    if (!answer?.granted || !(answer.ttl > 0)) {
      release(false);
      show("Nota sedang diproses di akun atau perangkat lain.", acquire);
      return;
    }
    extend(start, answer.ttl);
    if (revision() !== answer.revision) {
      await ctx.refresh();
      if (!active() || key !== token) return;
      if (revision() !== answer.revision) throw Error("Data nota berubah. Perbarui POS.");
      reload?.(ctx.getState());
    }
    if (!active() || key !== token) return;
    show("");
    onReady();
    readyBarcodeInput(dialog.querySelector("[data-scan-queue-input]"));
  }
  const online = () => {
    if (active() && token && deadline) {
      clearTimeout(timer);
      void renew();
    }
  };
  globalThis.addEventListener("online", online);
  dialog.addEventListener(
    "close",
    () => {
      globalThis.removeEventListener("online", online);
      release();
    },
    { once: true },
  );
  return {
    sync(enabled) {
      if (enabled) void acquire();
      else if (token || !notice.hidden) {
        release();
        show("");
      }
    },
    usable,
    mutate(action, payload, options) {
      if (!usable()) throw Error("Sesi scan sudah berakhir.");
      return ctx.mutate(action, payload, { ...options, scanToken: token });
    },
    blocked,
  };
  function usable() {
    return active() && token && Date.now() < deadline && !form.inert;
  }
}
