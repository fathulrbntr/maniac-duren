import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { bindBarcodeCamera } from "../perangkat/barcode-camera.mjs";
import { bindBarcodeInput, normalizeBarcode } from "../perangkat/barcode-scanner.mjs";
import { num } from "../sistem/core.mjs";
import { outboundInventory } from "../sistem/warehouse-workflow.mjs";
import { wholesaleScan } from "./wholesale-scan.mjs";

export function wholesaleScanner() {
  return `<section class="record-section incoming-inspection wholesale-scan">
    <div class="record-section-title"><h3><label for="wholesale-barcode">Penyiapan barcode</label></h3><button type="button" data-wholesale-camera title="Aktifkan kamera">Kamera</button></div>
    <div class="lookup-preview" hidden><video muted playsinline></video><span aria-hidden="true"></span></div>
    <p class="lookup-status" role="status"></p>
    <div class="supply-scan">${barcodeField('<input id="wholesale-barcode" data-wholesale-scan data-scan-queue-input data-editor-refocus autocomplete="off" spellcheck="false" maxlength="256" placeholder="Scan atau ketik barcode">')}<button type="button" data-wholesale-add data-scan-queue-add>Scan</button></div>
    <p data-scan-result role="status"></p>
    <small>Scan buah per butir. Tunggu tanda tersimpan sebelum mengajukan. Untuk barang satuan, periksa jumlah fisik sebelum mengirim ke admin.</small>
  </section>`;
}
// Keep one camera and input for the entire dialog, including across scan responses.
export function bindWholesaleScanner(d, getState, getOrder, enqueue) {
  const root = d.querySelector(".wholesale-scan");
  const input = root.querySelector("[data-wholesale-scan]");
  const result = root.querySelector("[data-scan-result]");
  const status = root.querySelector(".lookup-status");
  const counts = new Map();
  const onError = (message) => scanFeedback(result, message, "error");
  const accept = async (code) => {
    const s = getState(),
      o = getOrder();
    const stock = outboundInventory(s, o.sourceId, o.id);
    // Estimates are per SKU. Only legacy notes constrain scans to preassigned lots.
    const estimates = Object.hasOwn(o.rates[0], "estimateQty");
    stock.batches = stock.batches.flatMap((lot) => {
      if (lot.available.qty == null) return [lot];
      if (estimates)
        return o.rates.some(
          (r) =>
            r.kind === "unit" && r.productId === lot.productId && r.unit === lot.unit,
        )
          ? [lot]
          : [];
      const row = o.rates.find((r) => r.kind === "unit" && r.sourceLotId === lot.id);
      return row
        ? [{ ...lot, available: { qty: Math.min(row.qty, lot.available.qty) } }]
        : [];
    });
    const { product, lot, scan, qty } = wholesaleScan(
      code,
      stock,
      s.products,
      [...counts].map(([sourceLotId, qty]) => ({ sourceLotId, qty })),
      new Set(o.items.map((i) => i.barcode)),
    );
    if (
      !o.rates.some(
        (r) => r.productId === product.id && (!r.sourceLotId || r.sourceLotId === lot.id),
      )
    )
      throw Error("Produk atau batch tidak tercantum di nota ini.");
    if (scan) {
      const captured = await enqueue(scan.barcode);
      if (captured.duplicate) {
        onError("Barcode sudah ada dalam antrean.");
        return true;
      }
    } else if (qty) counts.set(lot.id, qty);
    scanFeedback(
      result,
      [
        product.name,
        scan
          ? num(scan.grams / 1000) + " kg · Menunggu konfirmasi"
          : qty
            ? num(qty) + " " + lot.unit + " · Konfirmasi saat selesai"
            : "Periksa jumlah fisik saat selesai",
        "Batch " + (lot.invoiceNo || lot.id.slice(0, 8)),
      ].join(" · "),
      scan ? "neutral" : "success",
    );
    return true;
  };
  const camera = bindBarcodeCamera(d, {
    camera: root.querySelector("[data-wholesale-camera]"),
    preview: root.querySelector(".lookup-preview"),
    status,
    onStart() {
      scanFeedback(result, "");
    },
    onCode(code) {
      accept(code).catch((err) => onError(err.message));
    },
  });
  const scan = bindBarcodeInput(input, {
    queued: true,
    onScan(raw, settings) {
      camera.stop();
      scanFeedback(status, "");
      return accept(normalizeBarcode(raw, settings));
    },
    onError,
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") ev.preventDefault();
  });
  root.querySelector("[data-wholesale-add]").onclick = scan;
  return {
    counts,
    countedFor(productId) {
      return (getState().unitLots || [])
        .filter((lot) => lot.productId === productId)
        .reduce((n, lot) => n + (counts.get(lot.id) || 0), 0);
    },
    root,
    input,
    stop: camera.stop,
    saved(code) {
      scanFeedback(result, code + " · Tersimpan", "success");
    },
    clear() {
      scanFeedback(result, "");
    },
  };
}
