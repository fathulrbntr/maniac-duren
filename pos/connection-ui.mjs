// Updating connection feedback must not replace the cashier's form or open dialog.
export function updateConnectionStatus({
  root,
  live,
  offline,
  failed,
  checking,
  busy,
  pending,
  archivedCount = 0,
  reviewArchive,
  storageError,
  recover,
  check,
}) {
  if (!root) return;
  let box = root.querySelector("#connection-status");
  if (!live) {
    box?.remove();
    return;
  }
  if (!box) {
    box = document.createElement("section");
    box.id = "connection-status";
    box.className = "connection-status";
    box.setAttribute("aria-label", "Status koneksi dan penyimpanan");
    const copy = document.createElement("div");
    copy.className = "connection-status-copy";
    copy.setAttribute("role", "status");
    copy.setAttribute("aria-live", "polite");
    const title = document.createElement("strong");
    title.dataset.connectionTitle = "";
    const message = document.createElement("p");
    message.dataset.connectionMessage = "";
    copy.append(title, message);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "small";
    box.append(copy, button);
    root.prepend(box);
  }
  const status = storageError
    ? "storage-error"
    : offline
      ? "offline"
      : checking
        ? "checking"
        : pending
          ? "pending"
          : failed
            ? "offline"
            : archivedCount
              ? "reset-archive"
              : "online";
  const copy = {
    "storage-error": [
      "Penyimpanan perangkat perlu diperiksa",
      storageError?.message || String(storageError || ""),
    ],
    offline: [
      offline ? "Koneksi terputus" : "Server belum dapat dihubungi",
      pending
        ? "Ada transaksi yang belum terkonfirmasi. Jangan ulangi pembayaran pelanggan. Sambungkan kembali untuk memeriksa statusnya."
        : "Pesanan dan isian tetap di halaman ini. Penyimpanan dilanjutkan setelah koneksi kembali.",
    ],
    checking: ["Memeriksa koneksi", "Memeriksa data terakhir dari server…"],
    pending: [
      busy ? "Menyimpan transaksi" : "Transaksi menunggu konfirmasi",
      busy
        ? "Tunggu jawaban server."
        : "Data pengiriman tersimpan di perangkat ini. Periksa status sebelum membuat transaksi lain; jangan menagih pelanggan lagi.",
    ],
    "reset-archive": [
      "Catatan sebelum reset tersimpan",
      `${archivedCount} pengiriman lama diarsipkan di perangkat dan tidak dikirim kembali. Periksa catatan bersama Back Office.`,
    ],
    online: ["Terhubung", ""],
  }[status];
  box.dataset.connectionStatus = status;
  box.hidden = status === "online";
  const title = box.querySelector("[data-connection-title]");
  const message = box.querySelector("[data-connection-message]");
  if (title.textContent !== copy[0]) title.textContent = copy[0];
  if (message.textContent !== copy[1]) message.textContent = copy[1];
  const button = box.querySelector("button");
  const archived = status === "reset-archive";
  button.id = pending
    ? "recover-pending"
    : archived
      ? "review-reset-archive"
      : "check-connection";
  button.textContent = pending
    ? "Periksa transaksi"
    : archived
      ? "Lihat catatan"
      : "Coba sambungkan";
  button.disabled = (!archived && offline) || busy || checking || !!storageError;
  button.onclick = pending ? recover : archived ? reviewArchive : check;
}
