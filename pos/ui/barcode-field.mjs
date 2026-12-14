import { uiIcon } from "./ui-icons.mjs";

export function barcodeField(control) {
  return `<span class="barcode-field">${uiIcon("scan")}${control}</span>`;
}

export { setFeedback as scanFeedback } from "./feedback.mjs";
