import assert from "node:assert/strict";
import { emptyState, today } from "../pos/sistem/core.mjs";
import { openRejectDialog } from "../pos/reject/waste-ui.mjs";
import { Node, makeModal, eventTarget, FormDataAdapter } from "./variant-dom.mjs";

const state = {
  ...emptyState(),
  rejectFlowVersion: 63,
  fruitTrackingVersion: 101,
  stores: [{ id: "store", name: "Harapan Indah" }],
  suppliers: [{ id: "supplier", name: "Supplier A" }],
  me: { id: "owner", name: "Owner", role: "owner" },
  access: { waste: true },
  products: [{ id: "fruit", name: "Monthong", stockUnit: "kg_butir" }],
  lots: ["first", "other"].map((id, index) => ({
    id,
    productId: "fruit",
    storeId: "store",
    supplierId: "supplier",
    kg: index ? 2 : 6,
    pieces: index ? 1 : 3,
    date: today(),
    quality: "ready",
    unitCost: 40000,
  })),
};
state.fruitUnits = state.lots.map((lot, index) => ({
  barcode: "9201031226" + String(index + 1).padStart(6, "0") + "0001002000",
  lotId: lot.id,
  productId: lot.productId,
  storeId: lot.storeId,
  grams: 2000,
  status: "available",
}));
const globals = {
  document: globalThis.document,
  FormData: globalThis.FormData,
  createImageBitmap: globalThis.createImageBitmap,
  FileReader: globalThis.FileReader,
};
globalThis.document = {
  ...eventTarget(),
  body: new Node("body"),
  createElement: (tag) => new Node(tag),
  get activeElement() {
    return Node.activeElement;
  },
};
globalThis.FormData = FormDataAdapter;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((bytes) => {
      this.result =
        "data:" + blob.type + ";base64," + Buffer.from(bytes).toString("base64");
      this.onload();
    });
  }
};
const file = new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }),
  modal = makeModal(),
  posts = [],
  field = (dialog, name) => dialog.querySelector(`[name="${name}"]`),
  proof = (dialog) => dialog.querySelector('[data-proof-preview="reject"]'),
  preview = (dialog) => dialog.querySelector("[data-reject-preview]").textContent;
const ctx = {
  modal(title, body) {
    const dialog = modal.modal(title, body);
    document.body.append(dialog);
    return dialog;
  },
  toast() {},
  render() {},
  async mutate(action, payload) {
    posts.push({ action, payload: structuredClone(payload) });
    return true;
  },
};
async function answer(accepted) {
  const confirmation = document.body.querySelector('[role="alertdialog"]');
  assert(confirmation?.open, "The actual batch-change confirmation is displayed");
  if (accepted) await confirmation.querySelector("form").fire("submit");
  else await confirmation.querySelector("[data-cancel]").fire("click");
  await new Promise((resolve) => setImmediate(resolve));
}
async function prepare(dialog, barcode) {
  await dialog.querySelector("[data-fruit-scan-open]").fire("click");
  const scanner = document.body.querySelector(".fruit-stock-scan-dialog");
  scanner.querySelector("[data-fruit-scan]").value = barcode;
  await scanner.querySelector("form").fire("submit");
  scanner.querySelector("[data-fruit-scan]").value = "";
  await scanner.querySelector("[data-fruit-scan-close]").fire("click");
  field(dialog, "reason").value = "Buah rusak dan dibuang";
  const input = dialog.querySelector('[data-proof-file="reject"]');
  input.files = [file];
  await input.onchange({ target: input });
  assert.equal(proof(dialog).hidden, false);
}
function changeSource(dialog, value) {
  const source = field(dialog, "sourceLotId");
  source.focus();
  source.value = value;
  // Browser select events bubble synchronously while confirmation awaits a reply.
  source.dispatchEvent(new Event("input", { bubbles: true }));
  source.dispatchEvent(new Event("change", { bubbles: true }));
}
async function submit(dialog) {
  dialog.querySelector('[type="submit"]').focus();
  const saving = dialog.querySelector("form").fire("submit");
  await answer(true);
  await saving;
}
try {
  const first = openRejectDialog("loss", state, "store", ctx, "first");
  await prepare(first, state.fruitUnits[0].barcode);
  const photo = proof(first).getAttribute("src"),
    originalPreview = preview(first);
  assert.equal(field(first, "qty").value, "2");
  assert.equal(field(first, "pieces").value, "1");
  changeSource(first, "other");
  await answer(false);
  assert.equal(field(first, "sourceLotId").value, "first");
  assert.equal(field(first, "qty").value, "2", "Cancel preserves scanned weight");
  assert.equal(field(first, "pieces").value, "1", "Cancel preserves scanned count");
  assert.equal(proof(first).getAttribute("src"), photo, "Cancel preserves evidence");
  assert.equal(proof(first).hidden, false);
  assert.equal(preview(first), originalPreview, "Cancel restores the original batch");
  assert.match(
    first.querySelector("[data-fruit-scan-summary]").textContent,
    /1 butir · 2 kg/,
  );
  await submit(first);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].action, "reject_loss");
  assert.equal(posts[0].payload.sourceLotId, "first");
  assert.equal(posts[0].payload.evidence.reject, photo);
  assert.deepEqual(posts[0].payload.barcodes, [state.fruitUnits[0].barcode]);

  const second = openRejectDialog("loss", state, "store", ctx, "first");
  await prepare(second, state.fruitUnits[0].barcode);
  changeSource(second, "other");
  await answer(true);
  assert.equal(field(second, "sourceLotId").value, "other");
  assert.equal(field(second, "qty").value, "");
  assert.equal(proof(second).hidden, true, "Confirmed change clears old evidence");
  assert.equal(proof(second).getAttribute("src"), null);
  assert.match(preview(second), /Tersedia: 2 kg \/ 1 butir/);
  assert.match(
    second.querySelector("[data-fruit-scan-summary]").textContent,
    /Belum ada buah dicatat/,
  );
  await prepare(second, state.fruitUnits[1].barcode);
  await submit(second);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].payload.sourceLotId, "other");
  assert.deepEqual(posts[1].payload.barcodes, [state.fruitUnits[1].barcode]);
  assert.equal(posts[1].payload.qty, 2);
  assert.equal(posts[1].payload.pieces, 1);
  console.log(
    "PASS waste source selection: bubbling input/change preserves scans, evidence and preview on cancel; confirmed changes clear the prior batch before submission.",
  );
} finally {
  Object.assign(globalThis, globals);
}
