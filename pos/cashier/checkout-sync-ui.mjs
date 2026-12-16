import { escape as e, money, receiptCode } from "../sistem/core.mjs";
import { confirmAction } from "../../shared/confirmation.mjs";

export function updateCheckoutStatus({
  root,
  actions,
  controller,
  storeId,
  shiftOpen,
  online,
  activate,
  details,
}) {
  if (!root) return;
  let box = root.querySelector("#checkout-sync-status");
  if (!controller?.enabled()) {
    box?.remove();
    return;
  }
  const status = controller.status();
  const terminal = status.terminals.find(
    (t) =>
      t.storeId === storeId &&
      (!status.onlineRequired || t.terminalId === status.terminalId),
  );
  const active = terminal?.terminalId === status.terminalId;
  const warning =
    !!status.error ||
    !!status.review ||
    !!status.pending ||
    (!!actions && (active || shiftOpen) && !online);
  const hasDeviceDetails = active || status.records.length > 0;
  const inline = status.onlineRequired && !warning;
  if (inline && (!actions || (!shiftOpen && !hasDeviceDetails))) {
    box?.remove();
    return;
  }
  if (!box) {
    box = document.createElement("section");
    box.id = "checkout-sync-status";
    box.className = "checkout-sync-status";
    box.setAttribute("aria-label", "Penyimpanan transaksi kasir");
    box.innerHTML =
      '<div role="status" aria-live="polite"><strong data-checkout-title></strong><p data-checkout-message></p></div><div class="checkout-sync-actions"><button type="button" class="small" id="checkout-activate"></button><button type="button" class="small" id="checkout-sync-details" aria-haspopup="dialog"></button></div>';
  }
  const host = inline ? actions : root;
  if (box.parentElement !== host) host.prepend(box);
  box.classList.toggle("checkout-sync-inline", inline);
  box.classList.toggle("checkout-sync-warning", status.onlineRequired && warning);
  box.querySelector('[role="status"]').hidden = inline;
  const title = status.error
    ? "Penyimpanan kasir perlu diperiksa"
    : status.review
      ? `Perlu diperiksa · ${status.review}`
      : status.pending
        ? status.onlineRequired
          ? `Menunggu konfirmasi server · ${status.pending}`
          : `Tersimpan di kasir · ${status.pending} menunggu`
        : status.onlineRequired
          ? "Pembayaran dihentikan"
          : status.claiming
            ? "Menyiapkan kasir cepat…"
            : active
              ? online
                ? "Semua tersinkron"
                : "Koneksi terputus"
              : terminal
                ? "Perangkat kasir lain aktif"
                : "Kasir cepat belum aktif";
  const message =
    status.error?.message ||
    (status.onlineRequired
      ? status.pending || status.review
        ? "Pembayaran belum terkonfirmasi. Periksa transaksi yang sama sebelum melayani pembayaran berikutnya; jangan menagih ulang."
        : "Koneksi terputus. Pembayaran berhenti sampai internet tersambung kembali. Keranjang tetap tersedia."
      : status.review
        ? "Catatan pembayaran tetap tersimpan. Buka transaksi untuk memeriksa pengirimannya."
        : status.pending
          ? status.syncing
            ? "Mengirim data ke pusat. Kasir tetap dapat melayani pelanggan berikutnya."
            : "Data akan dikirim otomatis ketika POS terhubung. Jangan ulangi pembayaran pelanggan."
          : active
            ? online
              ? "Transaksi disimpan di perangkat ini sebelum dikirim ke pusat."
              : "Koneksi terputus. Penjualan memakai data terakhir yang tersimpan."
            : terminal
              ? "Gunakan perangkat kasir utama cabang ini untuk menerima pembayaran."
              : "Buka shift kasir dan sambungkan internet untuk menyiapkan perangkat ini.");
  box.dataset.checkoutStatus =
    status.error ||
    (!online && !status.pending && !status.review && (active || shiftOpen))
      ? "error"
      : status.review
        ? "review"
        : status.pending
          ? "pending"
          : active && !status.claiming
            ? "ready"
            : "setup";
  box.querySelector("[data-checkout-title]").textContent = inline ? "" : title;
  box.querySelector("[data-checkout-message]").textContent = inline ? "" : message;
  const claim = box.querySelector("#checkout-activate");
  claim.title = status.onlineRequired
    ? "Aktifkan perangkat kasir"
    : "Aktifkan kasir cepat";
  claim.textContent = status.claiming ? "Menyiapkan…" : "Aktifkan";
  claim.hidden =
    active ||
    !!terminal ||
    (status.onlineRequired && (!actions || !shiftOpen || !online));
  claim.disabled = !online || status.claiming;
  claim.onclick = activate;
  const list = box.querySelector("#checkout-sync-details");
  list.hidden = inline && !hasDeviceDetails;
  list.textContent = inline ? "Perangkat" : "Transaksi";
  list.onclick = details;
}

export function showCheckoutQueue(controller, ctx, storeId) {
  const status = controller.status();
  const rows = [...status.records].sort(
    (a, b) =>
      (a.status === "synced") - (b.status === "synced") || b.sequence - a.sequence,
  );
  const terminal = status.terminals.find(
    (t) =>
      t.storeId === storeId &&
      (!status.onlineRequired || t.terminalId === status.terminalId),
  );
  const d = ctx.modal(
    "Transaksi tersimpan di kasir",
    `<p class="muted">Pembayaran dan pengiriman data memiliki status terpisah. Pengiriman ulang memakai transaksi yang sama.</p><div class="checkout-sync-list">${rows.map((r) => `<article data-checkout-id="${e(r.id)}"><div><strong>#${e(receiptCode(r.order.id))} · ${money(r.order.total)}</strong><small>${e(r.order.business_date)} · ${e(r.order.payment)} · ${r.status === "synced" ? "Tersinkron" : r.status === "rejected" ? "Ditolak server" : r.status === "review" ? "Perlu diperiksa" : "Menunggu sinkronisasi"}</small>${r.lastError ? `<p class="error">${e(r.lastError)}</p>` : ""}</div><div class="checkout-sync-actions">${r.payload.checkoutOnline !== true || r.status === "synced" ? `<button type="button" class="small" data-checkout-receipt="${e(r.order.id)}">Struk</button>` : ""}${!["synced", "rejected"].includes(r.status) ? `<button type="button" class="small" data-checkout-retry="${e(r.id)}" title="Kirim ulang">Ulangi</button>` : ""}</div></article>`).join("") || '<p class="muted">Belum ada transaksi tersimpan di perangkat ini.</p>'}</div><div class="checkout-sync-actions">${rows.length ? '<button type="button" class="small" data-checkout-export title="Unduh catatan">Unduh</button>' : ""}${terminal?.terminalId === status.terminalId ? '<button type="button" class="small" data-checkout-release title="Lepas perangkat ini">Lepas</button>' : ""}</div>`,
    "Tutup",
    { centered: true },
  );
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    d.close();
  };
  d.querySelectorAll("[data-checkout-receipt]").forEach((button) => {
    button.onclick = () => {
      d.close();
      ctx.showReceipt(button.dataset.checkoutReceipt);
    };
  });
  d.querySelectorAll("[data-checkout-retry]").forEach((button) => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        await controller.retry(button.dataset.checkoutRetry);
        d.close();
        ctx.toast("Data transaksi yang sama masuk antrean pengiriman.", "neutral");
      } catch (error) {
        ctx.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    };
  });
  const release = d.querySelector("[data-checkout-release]");
  if (release)
    release.onclick = async () => {
      if (
        !(await confirmAction(
          "Lepas perangkat kasir ini setelah seluruh transaksi tersinkron? Perangkat kasir lain tetap aktif.",
        ))
      )
        return;
      release.disabled = true;
      try {
        await ctx.release();
        d.close();
      } catch (error) {
        ctx.toast(error.message, "error");
      } finally {
        release.disabled = false;
      }
    };
  const download = d.querySelector("[data-checkout-export]");
  if (download)
    download.onclick = () => {
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(status.records, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "catatan-transaksi-kasir.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  return d;
}
