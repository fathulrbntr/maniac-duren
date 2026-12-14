import { setFeedback } from "../ui/feedback.mjs";
import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { escape as e } from "../sistem/core.mjs";
import {
  readDeviceSettings,
  saveDeviceSettings,
  defaultDeviceSettings,
  validateDeviceSettings,
  canConfigureDevices,
} from "./device-settings.mjs";
import { barcodeProduct, bindBarcodeInput } from "./barcode-scanner.mjs";
import { saleReceiptTable } from "./receipt-layout.mjs";
import { printReceipt } from "./receipt-printer.mjs";
import { receiptHeader, fillReceiptLogo } from "../pengaturan/store-profile.mjs";
const choice = (values, current) =>
  values
    .map(
      ([value, label]) =>
        `<option value="${value}" ${String(current) === String(value) ? "selected" : ""}>${label}</option>`,
    )
    .join("");
const deviceIcon = (type) => uiIcon(type === "printer" ? "printer" : "scan");
const field = (label, control) => `<label class="field">${label}${control}</label>`;

export function devicesPage(state) {
  if (!canConfigureDevices(state))
    return '<section class="panel">Pengaturan perangkat tersedia untuk kasir dan pengelola master.</section>';
  const { printer: p, scanner: s } = readDeviceSettings();
  return `<div class="intro"><div><p class="muted">Atur printer dan scanner untuk komputer kasir ini.</p></div><span class="device-local">Tersimpan di browser ini</span></div>
  <form id="device-settings" data-page-editor="Atur printer dan scanner" class="device-settings">
    <div class="device-grid"><section class="panel device-card"><div class="device-heading"><span class="device-symbol" aria-hidden="true">${deviceIcon("printer")}</span><div><h3>Printer struk</h3><p class="muted">Atur format dan kapan struk dicetak.</p></div></div>
      <div class="form-grid">${field(
        "Lebar kertas",
        `<select name="paperWidth">${choice(
          [
            [80, "80 mm"],
            [58, "58 mm"],
          ],
          p.paperWidth,
        )}</select>`,
      )}${field(
        "Ukuran teks",
        `<select name="fontSize">${choice(
          [
            [14, "14 px · ringkas"],
            [16, "16 px · standar"],
            [18, "18 px · besar"],
          ],
          p.fontSize,
        )}</select>`,
      )}${field(
        "Margin isi",
        `<select name="padding">${choice(
          [
            [2, "2 mm"],
            [3, "3 mm"],
            [4, "4 mm"],
          ],
          p.padding,
        )}</select>`,
      )}${field(
        "Salinan setiap transaksi",
        `<select name="copies">${choice(
          [
            [2, "2 · pelanggan dan arsip kasir"],
            [1, "1 · pelanggan"],
          ],
          p.copies,
        )}</select>`,
      )}</div>
      <label class="device-check"><input name="autoPrint" type="checkbox" ${p.autoPrint ? "checked" : ""}><span><b>Cetak setelah pembayaran</b><small>Buka proses cetak setelah transaksi berhasil disimpan.</small></span></label>
      ${field("Pesan di bawah struk", `<textarea name="footer" rows="3" maxlength="200" placeholder="Contoh: Terima kasih sudah berbelanja di Maniac Duren">${e(p.footer)}</textarea>`)}
      <p class="muted">Dua salinan dikirim dalam satu proses cetak. Jumlah Copies pada dialog atau driver printer tetap 1 agar tidak tercetak empat kali.</p>
      <button type="button" id="device-print-test" title="Uji cetak struk">Uji</button><p id="device-print-status" class="device-status" role="status"></p>
      <details class="device-help"><summary>Cetak langsung & pilihan printer</summary><p>Printer tujuan dipilih pada dialog cetak browser. Untuk cetak langsung tanpa menekan Print lagi, buka POS melalui pembuka khusus Windows dan tetapkan printer kasir sebagai default.</p><a class="button small" download="Maniac-Duren-Cetak-Otomatis.cmd" href="/pos/downloads/Maniac-Duren-Cetak-Otomatis.cmd">Unduh pembuka cetak otomatis</a><p class="muted">Browser biasa tidak dapat membaca daftar printer atau memastikan mode cetak langsung sudah aktif. Di dialog cetak, pilih lebar roll yang sesuai dan skala 100%. Jika printer masih mengeluarkan kertas kosong, pilih mode kertas kontinu atau hemat kertas pada driver dan nonaktifkan Header dan footer. Pengaturan ini perlu disimpan ulang jika memakai profil browser lain.</p></details>
    </section>
    <section class="panel device-card"><div class="device-heading"><span class="device-symbol" aria-hidden="true">${deviceIcon("scanner")}</span><div><h3>Barcode scanner</h3><p class="muted">USB / Bluetooth dengan mode keyboard.</p></div></div>
      <label class="device-check"><input name="scannerEnabled" type="checkbox" ${s.enabled ? "checked" : ""}><span><b>Aktifkan scanner di kasir</b><small>Scan barcode atau SKU pada kolom scan di POS.</small></span></label>
      ${field(
        "Tombol akhir scan",
        `<select name="terminator">${choice(
          [
            ["Enter", "Enter"],
            ["Tab", "Tab"],
          ],
          s.terminator,
        )}</select>`,
      )}
      <details class="device-help"><summary>Awalan / akhiran tambahan</summary><p class="muted">Isi hanya jika scanner mengirim karakter tambahan. Karakter ini dilepas sebelum kode dicocokkan.</p><div class="form-grid">${field("Awalan", `<input name="prefix" maxlength="16" value="${e(s.prefix)}" autocomplete="off" placeholder="Kosongkan jika tidak ada">`)}${field("Akhiran", `<input name="suffix" maxlength="16" value="${e(s.suffix)}" autocomplete="off" placeholder="Kosongkan jika tidak ada">`)}</div></details>
      <div class="device-scan-test">${field("Uji scanner", barcodeField('<input id="device-scan-input" type="text" maxlength="256" autocomplete="off" spellcheck="false" placeholder="Scan barcode produk">'))}<button type="button" id="device-scan-test" title="Periksa kode">Periksa</button><p id="device-scan-status" class="device-status" role="status">Hasil uji tidak menambah keranjang atau mengubah stok.</p></div>
      <p class="muted">Pasangkan scanner Bluetooth melalui Windows terlebih dahulu. Label CAS POS KG (21IIIIWWWWWWC) membaca kode barang 4 digit dan berat gram 6 digit. Isi kolom Barcode buah di Master Barang dengan kode seperti 0001. Harga per kg di POS harus sama dengan timbangan. Awalan tambahan scanner tetap kosong jika tidak ada; angka 21 merupakan bagian label.</p>
    </section></div>
    <div class="device-settings-actions"><p id="device-save-status" role="status">Uji perangkat memakai isian saat ini. Simpan untuk menerapkannya di kasir.</p><div><button type="button" id="device-reset" title="Kembalikan bawaan">Reset</button><button type="submit" class="primary">Simpan</button></div></div>
  </form>`;
}
export function bindDevices(state, store, ctx) {
  if (!canConfigureDevices(state)) return;
  const form = document.querySelector("#device-settings");
  if (!form) return;
  const control = (name) => form.elements.namedItem(name);
  const values = () =>
    validateDeviceSettings({
      printer: {
        paperWidth: control("paperWidth").value,
        fontSize: control("fontSize").value,
        padding: control("padding").value,
        copies: control("copies").value,
        autoPrint: control("autoPrint").checked,
        footer: control("footer").value,
      },
      scanner: {
        enabled: control("scannerEnabled").checked,
        terminator: control("terminator").value,
        prefix: control("prefix").value,
        suffix: control("suffix").value,
      },
    });
  const status = document.querySelector("#device-save-status");
  form.onsubmit = (event) => {
    event.preventDefault();
    try {
      saveDeviceSettings(values());
      form.dataset.dirty = "false";
      setFeedback(status, "Pengaturan tersimpan untuk browser ini.", "success");
      form.closest("dialog[data-page-form]")?.close();
      ctx.toast("Pengaturan perangkat tersimpan.", "success");
    } catch (error) {
      setFeedback(status, error.message, "error");
    }
  };
  document.querySelector("#device-reset").onclick = () => {
    const { printer: p, scanner: s } = defaultDeviceSettings();
    for (const key of ["paperWidth", "fontSize", "padding", "copies", "footer"])
      control(key).value = p[key];
    control("autoPrint").checked = p.autoPrint;
    control("scannerEnabled").checked = s.enabled;
    for (const key of ["terminator", "prefix", "suffix"]) control(key).value = s[key];
    form.dataset.dirty = "true";
    setFeedback(
      status,
      "Isian kembali ke bawaan. Klik Simpan untuk menerapkan.",
      "neutral",
    );
  };
  const printButton = document.querySelector("#device-print-test"),
    printStatus = document.querySelector("#device-print-status");
  printButton.onclick = async () => {
    if (printButton.disabled) return;
    printButton.disabled = true;
    try {
      const settings = values(),
        receipt = document.createElement("div");
      receipt.className = "receipt-print";
      const outlet = (ctx.getState?.() || state).stores.find((s) => s.id === store);
      receipt.innerHTML = `${receiptHeader(outlet)}<h3>UJI PRINTER · BUKAN TRANSAKSI</h3><p>${e(new Date().toLocaleString("id-ID"))}</p>${saleReceiptTable({ lines: [{ name: "Durpas Bawor 500 gr", qty: 1, unit: "pcs", price: 50000 }], total: 50000, payment: "Tunai", paid: 50000 })}`;
      await fillReceiptLogo(receipt, outlet, { ...ctx, demo: !!state.stockDemo });
      await printReceipt(receipt, settings);
      setFeedback(
        printStatus,
        "Proses cetak dibuka. Periksa hasil pada printer; browser tidak dapat memastikan kertas sudah tercetak.",
        "success",
      );
    } catch (error) {
      setFeedback(printStatus, error.message, "error");
    } finally {
      printButton.disabled = false;
    }
  };
  const scanStatus = document.querySelector("#device-scan-status");
  const scanInput = document.querySelector("#device-scan-input");
  for (const type of ["input", "change"])
    scanInput.addEventListener(type, (event) => event.stopPropagation());
  const scan = bindBarcodeInput(scanInput, {
    getSettings: values,
    onScan: (raw, settings) => {
      const { code, product, scale } = barcodeProduct(
        ctx.getState?.() || state,
        raw,
        settings,
      );
      scanFeedback(
        scanStatus,
        `Terbaca: ${code} · ${product.name}${scale ? ` · kode ${scale.itemCode} · ${scale.kg.toFixed(3)} kg` : ""}. Produk ditemukan; keranjang dan stok tidak berubah.`,
        "success",
      );
    },
    onError: (message) => scanFeedback(scanStatus, message, "error"),
  });
  document.querySelector("#device-scan-test").onclick = scan;
}
