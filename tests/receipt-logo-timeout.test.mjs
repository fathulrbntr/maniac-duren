import assert from "node:assert/strict";
import { printReceipt } from "../pos/perangkat/receipt-printer.mjs";
import { Node } from "./variant-dom.mjs";
import { printDocument } from "./receipt-print-dom.mjs";

const before = {
  document: globalThis.document,
  requestAnimationFrame: globalThis.requestAnimationFrame,
  setTimeout: globalThis.setTimeout,
  fetch: globalThis.fetch,
};
const receipt = new Node();
receipt.className = "receipt-print";
receipt.innerHTML =
  '<header class="receipt-store-header"><img src="data:image/png;base64,invalid" alt="Logo"><h3>Maniac Duren</h3></header><p>#12345678 · Total Rp512.321</p>';
const original = receipt.textContent;
try {
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.fetch = () => {
    throw Error("Print must never request an optional logo");
  };
  for (const failure of ["decode", "timeout"]) {
    const timeouts = [];
    globalThis.setTimeout = (fn, timeout) => {
      timeouts.push(timeout);
      // Exercise the actual timeout callback without slowing down the unit suite.
      return before.setTimeout(fn, 5);
    };
    const printing = printDocument({
      decodeImage: () =>
        failure === "decode"
          ? Promise.reject(Error("Corrupt optional logo"))
          : new Promise(() => {}),
      height: (copy) => {
        assert.equal(
          copy.querySelectorAll("img").length,
          0,
          "Measure after omitting the unavailable logo",
        );
        return 384;
      },
    });
    globalThis.document = printing.document;
    await printReceipt(receipt, { printer: { copies: 2 } });
    assert.deepEqual(timeouts, [700, 700]);
    assert.equal(printing.printed.length, 1, "Both copies remain one print job");
    assert.equal((printing.printed[0].text.match(/#12345678/g) || []).length, 2);
    assert.match(printing.printed[0].text, /512.321/);
    assert.equal(
      receipt.querySelectorAll("img").length,
      1,
      "Do not erase the on-screen logo",
    );
    assert.equal(receipt.textContent, original);
  }
  console.log(
    "PASS printing stays available after optional logo decode failure/700ms deadline, both copies retain totals and ID, no network or source DOM mutation.",
  );
} finally {
  Object.assign(globalThis, before);
}
