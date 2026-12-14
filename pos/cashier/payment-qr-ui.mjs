import { uploadField } from "../ui/workflow-ui.mjs";
import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { validatePaymentQR, createQRSession, attachQR, activeQR } from "./payment-qr.mjs";
import { readQRPhoto } from "../perangkat/qr-image.mjs";
import { openCustomerDisplay } from "../perangkat/customer-display-channel.mjs";
import { money } from "../sistem/core.mjs";

export function paymentQRFields(demo) {
  return `<section data-edc-qr hidden><h3>QRIS dari EDC BCA</h3><p>Masukkan total belanja di EDC dan buat QR pembayaran. Scan QR tersebut di bawah atau pilih fotonya.</p><label class="field">Scan QR dari EDC${barcodeField(`<textarea data-qr-payload rows="1" maxlength="2953" autocomplete="off" spellcheck="false" placeholder="Scan QR dari EDC" ${demo ? "disabled" : ""}></textarea>`)}</label><label class="field">Foto QR dari EDC${uploadField("Unggah foto QR", `data-qr-file  accept="image/png,image/jpeg,image/webp" ${demo ? "disabled" : ""}`)}</label><p data-qr-merchant role="status">${demo ? "Mode demo: QR pembayaran nyata dinonaktifkan." : "Foto dibaca di perangkat ini dan tidak diunggah."}</p><label class="payment-receive-confirm"><input data-qr-confirm type="checkbox" ${demo ? "disabled" : ""}> Nama merchant di QR sudah sesuai toko pada EDC.</label><div class="header-row"><button data-qr-show type="button" ${demo ? "disabled" : ""} title="Tampilkan QR">Tampilkan</button><button data-qr-clear type="button" title="Sembunyikan QR">Sembunyikan</button></div><p data-qr-status role="status">QR opsional. Pelanggan juga dapat scan langsung pada EDC.</p><button data-customer-open type="button" title="Hubungkan tablet / layar pelanggan">Hubungkan</button></section>`;
}
export function bindPaymentQR(
  dialog,
  { total, transactionId, demo, onQR, onError, onOpenDisplay = openCustomerDisplay },
) {
  const box = dialog.querySelector("[data-edc-qr]");
  if (!box) return { setMethod() {}, dispose() {} };
  const field = box.querySelector("[data-qr-payload]"),
    file = box.querySelector("[data-qr-file]"),
    confirmed = box.querySelector("[data-qr-confirm]");
  const info = box.querySelector("[data-qr-merchant]"),
    status = box.querySelector("[data-qr-status]");
  let session = createQRSession({ total, transactionId }),
    disposed = false,
    generation = 0,
    qris = false,
    expiry = null;
  const clear = () => {
    session.qr = null;
    clearTimeout(expiry);
    onQR(null);
  };
  const validate = () => {
    generation++;
    clear();
    confirmed.checked = false;
    try {
      const qr = validatePaymentQR(field.value, total);
      scanFeedback(info, `${qr.merchant} · ${qr.city} · ${money(qr.amount)}`, "success");
      scanFeedback(status, "Periksa merchant, lalu pilih Tampilkan.");
    } catch (error) {
      scanFeedback(
        info,
        field.value ? error.message : "Foto dibaca di perangkat ini dan tidak diunggah.",
        field.value ? "error" : "neutral",
      );
      scanFeedback(status, "");
    }
  };
  field.addEventListener("input", validate);
  field.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === "Tab") {
      ev.preventDefault();
      validate();
    }
  });
  confirmed.addEventListener("change", () => {
    if (!confirmed.checked) clear();
  });
  file.addEventListener("change", async () => {
    const attempt = ++generation;
    clear();
    confirmed.checked = false;
    try {
      const payload = await readQRPhoto(file.files?.[0]);
      if (disposed || attempt !== generation || !qris) return;
      field.value = payload;
      validate();
    } catch (error) {
      if (!disposed && attempt === generation)
        scanFeedback(status, error.message, "error");
    } finally {
      file.value = "";
    }
  });
  box.querySelector("[data-qr-show]").onclick = () => {
    try {
      if (demo || !qris || disposed) throw Error("QR pembayaran tidak tersedia.");
      session = attachQR(session, field.value, confirmed.checked);
      onQR(activeQR(session, transactionId, total));
      scanFeedback(
        status,
        "QR tampil maksimal 3 menit. Status berhasil tetap diperiksa pada EDC.",
      );
      clearTimeout(expiry);
      expiry = setTimeout(() => {
        clear();
        scanFeedback(
          status,
          "QR disembunyikan. Periksa EDC sebelum menampilkan QR baru.",
        );
      }, 180000);
    } catch (error) {
      clear();
      scanFeedback(status, error.message, "error");
    }
  };
  box.querySelector("[data-qr-clear]").onclick = () => {
    clear();
    scanFeedback(status, "QR disembunyikan.");
  };
  box.querySelector("[data-customer-open]").onclick = () => {
    try {
      onOpenDisplay();
    } catch (error) {
      onError(error);
    }
  };
  return {
    setMethod(method) {
      qris = method === "QRIS";
      box.hidden = !qris;
      generation++;
      clear();
      field.value = "";
      confirmed.checked = false;
      scanFeedback(
        info,
        demo
          ? "Mode demo: QR pembayaran nyata dinonaktifkan."
          : "Foto dibaca di perangkat ini dan tidak diunggah.",
      );
      scanFeedback(status, "QR opsional. Pelanggan juga dapat scan langsung pada EDC.");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      clear();
      field.value = "";
    },
  };
}
