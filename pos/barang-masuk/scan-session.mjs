import { scanFeedback } from "../ui/barcode-field.mjs";
import { id } from "../sistem/core.mjs";
import { readyBarcodeInput } from "../perangkat/barcode-scanner.mjs";

// Each open window has a new token. Only the server can grant or extend it.
// A queue survives its window, so the token never belongs in a saved operation.
export function scanSession(dialog, ctx, { kind, documentId, active, onReady, reload }) {
  const form = dialog.querySelector("form");
  const notice = document.createElement("div");
  notice.className = "notice";
  notice.dataset.scanSession = "";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  form.before(notice);
  const epoch = ctx.getState().dataEpoch;
  let token,
    deadline = 0,
    timer,
    expiry,
    renewing = false;
  const rpc = (command, key) =>
    ctx.scanSession({ kind, documentId, token: key, command, dataEpoch: epoch });
  const show = (message, retry = false) => {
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
      button.onclick = () => void acquire();
      notice.append(" ", button);
    }
  };
  function release() {
    clearTimeout(timer);
    clearTimeout(expiry);
    const previous = token;
    token = null;
    deadline = 0;
    renewing = false;
    // A dropped close is covered by the server expiry.
    if (previous) void rpc("close", previous).catch(() => {});
  }
  function blocked(message) {
    release();
    if (active()) show(message, true);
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
    const key = id(),
      start = Date.now();
    token = key;
    show("Memeriksa sesi scan…");
    try {
      const answer = await rpc("open", key);
      if (!active() || key !== token) {
        if (answer?.granted) void rpc("close", key).catch(() => {});
        return;
      }
      if (!answer?.granted || !(answer.ttl > 0)) {
        token = null;
        show("Nota sedang diproses di akun atau perangkat lain.", true);
        return;
      }
      extend(start, answer.ttl);
      if (revision() !== answer.revision) {
        await ctx.refresh();
        if (!active() || key !== token) return;
        if (revision() !== answer.revision)
          throw Error("Data nota berubah. Perbarui POS.");
        reload?.(ctx.getState());
      }
      if (!active() || key !== token) return;
      show("");
      onReady();
      readyBarcodeInput(dialog.querySelector("[data-scan-queue-input]"));
    } catch (err) {
      if (key === token) blocked(err.message);
    }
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
