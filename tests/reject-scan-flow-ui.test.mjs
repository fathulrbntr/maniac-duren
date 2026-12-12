import assert from "node:assert/strict";
import { emptyState, today } from "../pos/sistem/core.mjs";
import { openRejectDialog, wastePage } from "../pos/reject/waste-ui.mjs";
import { Node, makeModal, eventTarget } from "./variant-dom.mjs";
import { answerConfirmations } from "./helpers/confirmation-ui.mjs";

const state = {
  ...emptyState(),
  rejectFlowVersion: 63,
  fruitTrackingVersion: 101,
  stores: [{ id: "store", name: "Harapan Indah" }],
  suppliers: [{ id: "supplier", name: "Supplier A" }],
  me: { id: "owner", name: "Owner", role: "owner" },
  access: { waste: true, finance: true },
  products: [{ id: "fruit", name: "Monthong", stockUnit: "kg_butir" }],
  lots: ["first", "other"].map((id) => ({
    id,
    productId: "fruit",
    storeId: "store",
    supplierId: "supplier",
    kg: 6,
    pieces: 3,
    date: today(),
    quality: "ready",
    unitCost: 40000,
  })),
};
for (const [key, unit] of [
  ["durpas500", "pcs"],
  ["durpas1000", "pcs"],
  ["coral", "kg"],
]) {
  state.products.push({
    id: key,
    name: key + " Monthong",
    stockUnit: unit,
    durianSourceId: "fruit",
    durianOutput: key,
    itemType: "finished",
    category: "Olahan Duren",
  });
}
state.fruitUnits = state.lots.flatMap((lot, index) =>
  Array.from({ length: 3 }, (_, piece) => ({
    barcode: "9201031226" + String(index * 3 + piece + 1).padStart(6, "0") + "0001002000",
    lotId: lot.id,
    productId: lot.productId,
    storeId: lot.storeId,
    grams: 2000,
    status: "available",
  })),
);
const original = structuredClone(state),
  globals = {
    document: globalThis.document,
    createImageBitmap: globalThis.createImageBitmap,
    FileReader: globalThis.FileReader,
  };
globalThis.document = {
  ...eventTarget(),
  body: new Node("body"),
  createElement: (tag) => new Node(tag),
};
answerConfirmations(document);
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
  posts = [];
let mutate = async () => true;
const ctx = {
  modal: modal.modal,
  toast() {},
  render() {},
  async mutate(action, payload, options) {
    posts.push({ action, payload: structuredClone(payload), options });
    return mutate(action, payload);
  },
};
const open = (s = state) => openRejectDialog("mark", s, "store", ctx),
  field = (dialog, name) => dialog.querySelector(`[name="${name}"]`),
  submit = (dialog) => dialog.querySelector("form").fire("submit"),
  error = (dialog) => dialog.querySelector("#form-error").textContent;
async function scan(dialog, barcode) {
  dialog.querySelector("[data-fruit-scan]").value = barcode;
  await dialog.querySelector("[data-fruit-scan-add]").fire("click");
}
async function upload(dialog, key) {
  const input = dialog.querySelector(`[data-proof-file="${key}"]`);
  input.files = [file];
  await input.onchange({ target: input });
}
async function prepare(dialog) {
  await scan(dialog, state.fruitUnits[0].barcode);
  field(dialog, "durpas500_qty").value = "2";
  field(dialog, "coral_qty").value = "0.5";
  for (const key of ["reject", "durpas500", "coral"]) await upload(dialog, key);
  await dialog.querySelector("form").fire("input");
}
try {
  const page = wastePage(state, "store");
  assert.match(page, /Scan buah reject/);
  const pageRoot = new Node();
  pageRoot.innerHTML = page;
  assert.equal(pageRoot.querySelectorAll("#reject-start-scan").length, 1);
  assert.equal(pageRoot.querySelector('[data-reject-op="process"]'), null);
  let dialog = open();
  for (const name of ["sourceLotId", "kg", "pieces", "processNow"])
    assert.equal(
      field(dialog, name),
      null,
      "No manual source or repeated quantity input",
    );
  assert.equal(dialog.querySelector('[type="submit"]').textContent, "Simpan hasil");
  assert(dialog.querySelector("[data-reject-outputs]").disabled);
  await submit(dialog);
  assert.match(error(dialog), /Scan minimal/);
  assert.equal(posts.length, 0);

  await scan(dialog, state.fruitUnits[0].barcode);
  await scan(dialog, state.fruitUnits[1].barcode);
  assert.match(
    dialog.querySelector("[data-fruit-scan-total]").textContent,
    /2 butir · 4 kg/,
  );
  assert.equal(
    dialog.querySelectorAll("[data-remove-fruit]")[0].dataset.removeFruit,
    state.fruitUnits[1].barcode,
    "Newest scan remains first",
  );
  await scan(dialog, state.fruitUnits[0].barcode);
  assert.match(
    dialog.querySelector("[data-fruit-scan-status]").textContent,
    /sudah dicatat/,
  );
  await scan(dialog, state.fruitUnits[3].barcode);
  assert.match(
    dialog.querySelector("[data-fruit-scan-status]").textContent,
    /batch berbeda/,
  );
  assert.match(
    dialog.querySelector("[data-fruit-scan-total]").textContent,
    /2 butir · 4 kg/,
  );
  dialog.querySelector("[data-fruit-scan]").value = "";
  await dialog
    .querySelector(`[data-remove-fruit="${state.fruitUnits[1].barcode}"]`)
    .fire("click");
  await submit(dialog);
  assert.match(error(dialog), /foto buah reject/);
  assert.equal(posts.length, 0);
  await upload(dialog, "reject");
  field(dialog, "durpas500_qty").value = "2";
  await submit(dialog);
  assert.match(error(dialog), /foto hasil Durpas 500 gr/);
  assert.equal(posts.length, 0);
  await upload(dialog, "durpas500");
  field(dialog, "durpas500_qty").value = "1.5";
  await submit(dialog);
  assert.match(error(dialog), /kemasan utuh/);
  field(dialog, "durpas500_qty").value = "5";
  await submit(dialog);
  assert.match(error(dialog), /melebihi berat buah/);
  field(dialog, "durpas500_qty").value = "2";
  field(dialog, "coral_qty").value = "0.5";
  await upload(dialog, "coral");
  await dialog.querySelector("form").fire("input");
  assert.match(dialog.querySelector("[data-reject-cost]").textContent, /80.000/);
  assert.match(
    dialog.querySelector('[data-output-cost="durpas500"]').textContent,
    /26\.666,67/,
  );
  assert.equal(dialog.querySelector('[data-proof-preview="reject"]').hidden, false);
  await submit(dialog);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].action, "reject_mark");
  assert.equal(posts[0].payload.processNow, true);
  assert.equal(posts[0].payload.sourceLotId, "first");
  assert.equal(posts[0].payload.kg, 2);
  assert.equal(posts[0].payload.pieces, 1);
  assert.equal(posts[0].payload.cause, "other");
  assert.equal(posts[0].payload.reason, "Pengolahan buah reject");
  assert.deepEqual(posts[0].payload.barcodes, [state.fruitUnits[0].barcode]);
  assert.equal(posts[0].options.throwOnError, true);
  assert(dialog.closed);
  await submit(dialog);
  assert.equal(posts.length, 1, "Completed form cannot create another operation");

  dialog = open();
  await prepare(dialog);
  let attempt = 0;
  mutate = async (_action, payload) => {
    payload.dataEpoch = "server-epoch";
    if (attempt++ === 0) throw Error("Respons terputus");
    return true;
  };
  await submit(dialog);
  assert(!dialog.closed);
  assert(dialog.querySelector("[data-reject-fields]").disabled);
  assert(dialog.querySelector("[data-fruit-scan]").disabled);
  assert.equal(
    dialog.querySelector('[type="submit"]').textContent,
    "Periksa / kirim ulang",
  );
  field(dialog, "durpas500_qty").value = "99";
  await submit(dialog);
  assert(dialog.closed);
  assert.equal(
    posts.at(-1).payload.outputs[0].qty,
    2,
    "Retry uses original results even if DOM changes",
  );
  assert.equal(posts.at(-1).payload.id, posts.at(-2).payload.id);
  assert.equal(
    posts.at(-1).payload.dataEpoch,
    "server-epoch",
    "Retain dispatcher-enriched payload",
  );

  dialog = open();
  await prepare(dialog);
  mutate = async () => {
    throw Object.assign(Error("Batch perlu diperiksa"), { definitive: true });
  };
  await submit(dialog);
  assert.equal(dialog.querySelector("[data-reject-fields]").disabled, false);
  assert.equal(dialog.querySelector("[data-fruit-scan]").disabled, false);
  assert.equal(dialog.querySelector('[type="submit"]').textContent, "Simpan hasil");
  const privateState = structuredClone(state);
  privateState.access.finance = false;
  dialog = open(privateState);
  await prepare(dialog);
  assert(dialog.querySelector("[data-reject-cost]").hidden);
  assert.equal(dialog.querySelector("[data-reject-cost]").textContent, "");
  assert.doesNotMatch(dialog.textContent, /80\.000|26\.666,67/);
  privateState.access.finance = true;
  privateState.lots[0].unitCost = null;
  dialog = open(privateState);
  await prepare(dialog);
  assert.match(dialog.querySelector("[data-reject-cost]").textContent, /belum tersedia/);
  assert.doesNotMatch(dialog.querySelector("[data-reject-cost]").textContent, /Rp/);
  assert.deepEqual(state, original, "Drafts and local validation never mutate stock");
  console.log(
    "PASS unified reject UI: automatic source, persistent scans, evidence, quantities, finance permission, single finalization, exact retry and definitive error recovery.",
  );
} finally {
  Object.assign(globalThis, globals);
}
