import { uiIcon } from "./ui-icons.mjs";

export function barcodeField(control) {
  return `<span class="barcode-field">${uiIcon("scan")}${control}</span>`;
}

// Update the tone with every message so a retry never inherits the previous result.
export function scanFeedback(node, message, tone = "neutral") {
  node.dataset.scanFeedback = tone;
  node.textContent = message;
}
