import { bindBarcodeCamera } from "../perangkat/barcode-camera.mjs";
import { bindBarcodeInput, normalizeBarcode } from "../perangkat/barcode-scanner.mjs";
import { escape as e, num } from "../sistem/core.mjs";

export function wholesaleScanner() {
  return `<section class="wholesale-scan">
    <div class="toolbar"><label for="wholesale-barcode"><b>Scan barang</b></label><button type="button" data-wholesale-camera>Aktifkan kamera</button></div>
    <div class="lookup-preview" hidden><video muted playsinline></video><span aria-hidden="true"></span></div>
    <p class="lookup-status" role="status"></p>
    <div class="lookup-input"><input id="wholesale-barcode" data-wholesale-scan autocomplete="off" spellcheck="false" maxlength="256" placeholder="Scan atau ketik barcode"><button type="button" data-wholesale-add>Tambah</button></div>
    <p data-scan-result role="status"></p>
    <small>Buah mengikuti label per butir. Barang satuan mengikuti batch FIFO.</small>
    <details hidden><summary data-scan-total></summary><div class="supply-scan-list" data-scan-list></div></details>
  </section>`;
}
export function bindWholesaleScanner(d, add, remove) {
  const root = d.querySelector(".wholesale-scan");
  const input = root.querySelector("[data-wholesale-scan]");
  const result = root.querySelector("[data-scan-result]");
  const list = root.querySelector("[data-scan-list]");
  const total = root.querySelector("[data-scan-total]");
  const status = root.querySelector(".lookup-status");
  let grams = 0;
  const summary = () => {
    total.parentElement.hidden = !list.childElementCount;
    total.textContent = `Scan baru · ${num(list.childElementCount)} butir · ${num(grams / 1000)} kg`;
    d.dataset.dirty = "true";
  };
  const onError = (message) => {
    result.className = "error";
    result.textContent = message;
  };
  const accept = (code) => {
    const { product, lot, scan, qty } = add(code);
    input.value = "";
    status.textContent = "";
    result.className = "positive";
    result.textContent = [
      product.name,
      scan
        ? num(scan.grams / 1000) + " kg"
        : qty
          ? num(qty) + " " + lot.unit
          : "Isi jumlah kirim",
      "Batch " + (lot.invoiceNo || lot.id.slice(0, 8)),
    ].join(" · ");
    d.dataset.dirty = "true";
    if (!scan) return;
    const row = document.createElement("div");
    row.innerHTML = `<span>${e(product.name)} · ${num(scan.grams / 1000)} kg<code>${e(code)}</code></span><button type="button" aria-label="Hapus barcode ${e(code)}">Hapus</button>`;
    row.querySelector("button").onclick = () => {
      remove(scan);
      grams -= scan.grams;
      row.remove();
      result.textContent = "";
      summary();
    };
    list.prepend(row);
    list.scrollTop = 0;
    grams += scan.grams;
    summary();
  };
  const camera = bindBarcodeCamera(d, {
    camera: root.querySelector("[data-wholesale-camera]"),
    preview: root.querySelector(".lookup-preview"),
    status,
    onStart() {
      result.textContent = "";
    },
    onCode(code) {
      try {
        accept(code);
      } catch (err) {
        onError(err.message);
      }
    },
  });
  const scan = bindBarcodeInput(input, {
    onScan(raw, settings) {
      camera.stop();
      accept(normalizeBarcode(raw, settings));
    },
    onError,
  });
  // Never let the scanner's Enter key submit a financial document.
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") ev.preventDefault();
  });
  root.querySelector("[data-wholesale-add]").onclick = scan;
  return {
    reset() {
      camera.stop();
      input.value = status.textContent = result.textContent = "";
    },
    check() {
      if (input.value.trim())
        throw Error("Tambahkan atau kosongkan barcode di kolom scan terlebih dahulu.");
      camera.stop();
    },
  };
}
