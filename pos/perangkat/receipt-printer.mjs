// Use a separate, local print document so the POS dialog/viewport cannot add
// height to the roll. Measurement and printing use exactly the same CSS.
import { readDeviceSettings, validateDeviceSettings } from "./device-settings.mjs";
let lastFrame = null;
let preparing = false;

export function receiptHeightMm(heightPx) {
  if (!Number.isFinite(heightPx) || heightPx <= 0) {
    throw Error("Isi struk belum siap dicetak. Silakan coba lagi.");
  }
  // CSS pixels are 1/96 inch. Round upward and allow 1 mm for print rounding.
  // Do not cap the length: large orders must keep their final items/totals.
  return Math.ceil(((heightPx * 25.4) / 96 + 1) * 10) / 10;
}

const receiptCss = ({ paperWidth, fontSize, padding }) => `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  html, body { width: 100%; max-width: ${paperWidth}mm; height: auto; min-height: 0;
    margin: 0; padding: 0; overflow: visible; background: #fff; color: #000; }
  .receipt-print { display: flow-root; width: 100%; margin: 0; padding: 1mm ${padding}mm 1.5mm;
    white-space: normal; overflow-wrap: anywhere; font: ${fontSize}px/1.22 Arial, sans-serif;
    font-variant-numeric: tabular-nums; }
  h3 { margin: 0; font-size: 1.1em; }
  p { margin: 0.7mm 0; }
  .receipt-store-header { text-align: center; margin-bottom: 1.2mm; }
  .receipt-store-header p, .receipt-meta { font-size: ${Math.max(14, fontSize - 2)}px; }
  .receipt-store-address, .receipt-footer { white-space: pre-line; }
  .receipt-store-logo { display: block; width: auto; height: auto; max-width: 100%;
    max-height: 11mm; object-fit: contain; margin: 0 auto 0.7mm; }
  .receipt-footer { text-align: center; border-top: 1px dashed; padding-top: 1mm; }
  .receipt-print > :last-child { margin-bottom: 0; }
  .receipt-print + .receipt-print { break-before: page; page-break-before: always; }
  .receipt-copy-label { text-align: center; font-size: 14px; font-weight: bold; margin: 1mm 0; }
  table { width: 100%; table-layout: fixed; border-collapse: collapse; font: inherit; }
  th, td { padding: 0.65mm 0; text-align: left; vertical-align: top; }
  thead th:first-child { width: 56%; }
  th:last-child:not([colspan]), td:last-child:not([colspan]) { text-align: right; }
  thead { display: table-header-group; border-block: 1px solid; }
  .receipt-item-detail { display: block; font-size: ${Math.max(14, fontSize - 1)}px; }
  .receipt-totals { border-top: 1px dashed; break-inside: avoid; }
  .receipt-totals th { font-weight: normal; }
  .receipt-grand-total > * { font-size: 1.15em; font-weight: 700 !important; }
  tr { break-inside: avoid; }
`;

export async function waitForReceiptImages(
  root,
  { optional = false, timeoutMs = 10000 } = {},
) {
  await Promise.all(
    [...root.querySelectorAll("img")].map(
      (img) =>
        new Promise((resolve, reject) => {
          const error = () => Error("Logo struk belum siap dicetak. Coba cetak ulang.");
          const failed = () => {
            if (optional) {
              img.remove();
              resolve();
            } else reject(error());
          };
          if (img.complete) {
            if (img.naturalWidth > 0) resolve();
            else failed();
            return;
          }
          let settled = false;
          const finish = (hasFailed) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            img.removeEventListener?.("load", loaded);
            img.removeEventListener?.("error", failedLoad);
            hasFailed ? failed() : resolve();
          };
          const loaded = () => finish(!(img.naturalWidth > 0)),
            failedLoad = () => finish(true);
          const timer = setTimeout(failedLoad, timeoutMs);
          img.addEventListener("load", loaded, { once: true });
          img.addEventListener("error", failedLoad, { once: true });
          if (typeof img.decode === "function") img.decode().then(loaded, failedLoad);
        }),
    ),
  );
}

export async function printReceipt(receipt, settings = readDeviceSettings()) {
  const printer = validateDeviceSettings(settings).printer;
  const paperWidthMm = printer.paperWidth;
  if (preparing) throw Error("Struk sedang disiapkan. Tunggu sebentar.");
  if (!receipt?.textContent?.trim())
    throw Error("Isi struk kosong. Buka ulang struk transaksi.");
  preparing = true;
  let frame;
  try {
    lastFrame?.remove();
    lastFrame = null;
    frame = document.createElement("iframe");
    frame.title = "Cetak struk";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    // Keep a layout box: display:none would make the measured height zero.
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${paperWidthMm}mm;height:1px;border:0;`;
    document.body.append(frame);
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) throw Error("Dokumen cetak tidak dapat dibuka. Coba cetak ulang.");
    doc.open();
    doc.write(
      '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Struk Maniac Duren</title></head><body></body></html>',
    );
    doc.close();
    const style = doc.createElement("style");
    style.textContent = receiptCss(printer);
    doc.head.append(style);
    // One print job holds both copies. Reprinting never posts another payment,
    // and a second window.print() cannot replace an open native print preview.
    const copies = Array.from({ length: printer.copies }, (_, index) => {
      const copy = doc.importNode(receipt, true);
      if (printer.copies > 1) {
        const label = doc.createElement("p");
        label.className = "receipt-copy-label";
        label.textContent = index === 0 ? "SALINAN PELANGGAN" : "ARSIP KASIR";
        const header = copy.querySelector(".receipt-store-header");
        if (header) header.append(label);
        else copy.prepend(label);
      }
      if (printer.footer) {
        const footer = doc.createElement("p");
        footer.className = "receipt-footer";
        footer.textContent = printer.footer;
        copy.append(footer);
      }
      doc.body.append(copy);
      return copy;
    });
    // A decorative logo must not hold up the next customer. Decode cached images
    // briefly, then omit a failed/slow logo from this print clone only.
    await Promise.all(
      copies.map((copy) =>
        waitForReceiptImages(copy, { optional: true, timeoutMs: 700 }),
      ),
    );
    await doc.fonts?.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const height = Math.max(
      ...copies.map((copy) => receiptHeightMm(copy.getBoundingClientRect().height)),
    );
    const page = doc.createElement("style");
    // A taller preset roll centers a shorter custom sheet in Chromium and adds
    // the browser title/URL in the resulting margins. Let the driver paginate
    // its own roll from the top, also when an order spans multiple sheets.
    page.textContent = `@page { size: ${paperWidthMm}mm ${height}mm; margin: 0; }
      @media print and (max-width: 100mm) { @page { size: auto; margin: 0; } }`;
    doc.head.append(page);
    win.print();
    // Some browsers return/emit afterprint before their preview is finished.
    // Keep this single frame until the next print instead of removing it early
    // (which can cause a blank receipt). It is never accumulated or persisted.
    lastFrame = frame;
    return { widthMm: paperWidthMm, heightMm: height, copies: printer.copies };
  } catch (error) {
    frame?.remove();
    throw error;
  } finally {
    preparing = false;
  }
}
