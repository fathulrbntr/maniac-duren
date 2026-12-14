import { barcodeField, scanFeedback } from "../ui/barcode-field.mjs";
import { bindProductFilter } from "../ui/searchable-product-select.mjs";
import { escape as e } from "../sistem/core.mjs";
import { lookupItem } from "./product-lookup.mjs";
import { bindBarcodeCamera } from "./barcode-camera.mjs";
import { normalizeBarcode, prepareBarcodeInput } from "./barcode-scanner.mjs";
import { readDeviceSettings } from "./device-settings.mjs";

export function openItemLookup({ modal, getState, storeId, workspace }) {
  const d = modal(
    "Pindai barang",
    `<div class="lookup-body">
    <section class="lookup-summary" aria-live="polite"></section>
    <div class="lookup-preview" hidden><video muted playsinline></video><span aria-hidden="true"></span></div>
    <p class="lookup-status" role="status"></p>
    <button type="button" data-lookup-camera title="Aktifkan kamera">Kamera</button>
    <div class="field"><label for="lookup-code">Barcode atau SKU</label><div class="lookup-input">${barcodeField('<input id="lookup-code" type="text" data-lookup-code autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="256" placeholder="Scan barcode atau ketik SKU">')}<button type="submit" class="primary">Cari</button></div></div>
    <div class="lookup-result"></div></div>`,
  );
  d.classList.add("lookup-dialog");
  d.setAttribute("aria-label", "Pindai barang");
  d.querySelector(".modal-actions").remove();
  const input = d.querySelector("[data-lookup-code]");
  bindProductFilter(input, () => getState().products || []);
  const camera = d.querySelector("[data-lookup-camera]");
  const preview = d.querySelector(".lookup-preview");
  const status = d.querySelector(".lookup-status");
  const summary = d.querySelector(".lookup-summary");
  const result = d.querySelector(".lookup-result");
  const clearResult = () => {
    summary.replaceChildren();
    result.replaceChildren();
  };
  const lookup = (code, fromCamera = false) => {
    stop();
    camera.textContent = "Pindai";
    scanFeedback(status, "");
    try {
      const item = lookupItem(getState(), code, storeId, workspace, {
        camera: fromCamera,
      });
      const pairs = (rows) =>
        rows
          .map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`)
          .join("");
      summary.innerHTML = `<h3>${e(item.name)}</h3>${item.highlights.length ? `<dl class="lookup-highlights">${pairs(item.highlights)}</dl>` : ""}${item.priceNotes.length ? `<p class="lookup-rates">${item.priceNotes.map((note) => `<span>${e(note)}</span>`).join("")}</p>` : ""}`;
      result.innerHTML = `<code>${e(item.code)}</code><dl>${pairs(item.rows)}</dl>`;
      d.scrollTop = 0;
    } catch (error) {
      clearResult();
      scanFeedback(status, error.message, "error");
    }
    if (!fromCamera && document.activeElement === input) input.select();
  };
  const search = () => {
    const raw = input.value.trim();
    const settings = readDeviceSettings();
    const { enabled, prefix, suffix } = settings.scanner;
    if (enabled && (prefix || suffix) && raw.startsWith(prefix) && raw.endsWith(suffix)) {
      try {
        return lookup(normalizeBarcode(raw, settings));
      } catch (error) {
        clearResult();
        scanFeedback(status, error.message, "error");
        return;
      }
    }
    lookup(raw);
  };
  prepareBarcodeInput(input);
  input.addEventListener("keydown", (event) => {
    if (
      event.key === "Tab" &&
      input.value &&
      readDeviceSettings().scanner.terminator === "Tab"
    ) {
      event.preventDefault();
      search();
    }
  });
  d.querySelector("form").onsubmit = (event) => {
    event.preventDefault();
    search();
  };
  // Typed searches are ephemeral and must not trigger the unsaved transaction guard.
  d.addEventListener("input", () => {
    d.dataset.dirty = "false";
  });
  d.addEventListener("change", () => {
    d.dataset.dirty = "false";
  });
  const { start, stop } = bindBarcodeCamera(d, {
    camera,
    preview,
    status,
    onStart: clearResult,
    onCode(code) {
      input.value = code;
      lookup(code, true);
    },
  });
  if (navigator.mediaDevices?.getUserMedia) start();
  else {
    camera.hidden = true;
    scanFeedback(
      status,
      "Kamera tidak tersedia. Gunakan scanner atau masukkan kode.",
      "error",
    );
  }
  if (window.matchMedia("(pointer: fine)").matches) input.focus();
  return d;
}
