import assert from "node:assert/strict";
import { emptyState, today } from "../pos/sistem/core.mjs";
import { bindWaste, wastePage } from "../pos/reject/waste-ui.mjs";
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
let renders = 0;
let mutate = async () => true;
const ctx = {
  modal: modal.modal,
  toast() {},
  render() {
    renders++;
  },
  async mutate(action, payload, options) {
    posts.push({ action, payload: structuredClone(payload), options });
    return mutate(action, payload);
  },
};
const open = (s = state) => {
    const root = new Node();
    root.innerHTML = wastePage(s, "store");
    document.querySelector = (q) => root.querySelector(q);
    document.querySelectorAll = (q) => root.querySelectorAll(q);
    bindWaste("waste", s, "store", ctx);
    return root.querySelector(".reject-desk");
  },
  field = (desk, name) => desk.querySelector(`[name="${name}"]`),
  submit = (desk) => desk.querySelector("form").fire("submit"),
  error = (desk) => desk.querySelector("[data-reject-error]").textContent;
async function scan(desk, barcode) {
  desk.querySelector("[data-fruit-scan]").value = barcode;
  await desk.querySelector("[data-fruit-scan-add]").fire("click");
}
async function upload(desk, key) {
  const input = desk.querySelector(`[data-proof-file="${key}"]`);
  input.files = [file];
  await input.onchange({ target: input });
}
async function prepare(desk) {
  await scan(desk, state.fruitUnits[0].barcode);
  field(desk, "durpas500_qty").value = "2";
  field(desk, "coral_qty").value = "0.5";
  field(desk, "reason").value = "Buah terlalu matang";
  for (const key of ["reject", "durpas500", "coral"]) await upload(desk, key);
  await desk.querySelector("form").fire("input");
}
try {
  const page = wastePage(state, "store");
  assert.match(page, /Scan buah reject/);
  const pageRoot = new Node();
  pageRoot.innerHTML = page;
  assert.equal(pageRoot.querySelectorAll("#reject-start-scan").length, 1);
  assert.equal(pageRoot.querySelector('[data-reject-op="process"]'), null);
  assert.equal(pageRoot.querySelectorAll("[data-fruit-scan]").length, 1);
  assert(pageRoot.querySelector("[data-reject-form]"));
  const readOnly = open({ ...state, access: { waste: false } });
  assert(readOnly.querySelector("#reject-start-scan").disabled);
  assert.equal(readOnly.querySelector("[data-reject-form]"), null);
  const empty = open({ ...state, lots: [], fruitUnits: [] });
  assert(empty.querySelector("#reject-start-scan").disabled);
  assert(empty.querySelector("[data-reject-fields]").disabled);
  let desk = open();
  for (const name of ["sourceLotId", "kg", "pieces", "processNow", "cause", "expiry"])
    assert.equal(field(desk, name), null, "No manual source or repeated quantity input");
  assert.equal(desk.querySelectorAll('[name="reason"]').length, 1);
  assert.doesNotMatch(
    desk.textContent,
    /Unggah foto bukti|Ambil atau pilih|Catatan proses/,
  );
  assert.equal(desk.querySelector('[type="submit"]').textContent, "Simpan hasil");
  assert(desk.querySelector("[data-reject-outputs]").disabled);
  await submit(desk);
  assert.match(error(desk), /Scan minimal/);
  assert.equal(posts.length, 0);

  await scan(desk, state.fruitUnits[0].barcode);
  await scan(desk, state.fruitUnits[1].barcode);
  assert.match(
    desk.querySelector("[data-fruit-scan-total]").textContent,
    /2 butir · 4 kg/,
  );
  assert.equal(
    desk.querySelectorAll("[data-remove-fruit]")[0].dataset.removeFruit,
    state.fruitUnits[1].barcode,
    "Newest scan remains first",
  );
  await scan(desk, state.fruitUnits[0].barcode);
  assert.match(
    desk.querySelector("[data-fruit-scan-status]").textContent,
    /sudah dicatat/,
  );
  await scan(desk, state.fruitUnits[3].barcode);
  assert.match(
    desk.querySelector("[data-fruit-scan-status]").textContent,
    /batch berbeda/,
  );
  assert.match(
    desk.querySelector("[data-fruit-scan-total]").textContent,
    /2 butir · 4 kg/,
  );
  desk.querySelector("[data-fruit-scan]").value = "";
  await desk
    .querySelector(`[data-remove-fruit="${state.fruitUnits[1].barcode}"]`)
    .fire("click");
  await submit(desk);
  assert.match(error(desk), /foto buah reject/);
  assert.equal(posts.length, 0);
  await upload(desk, "reject");
  field(desk, "durpas500_qty").value = "2";
  await submit(desk);
  assert.match(error(desk), /foto hasil Durpas 500 gr/);
  assert.equal(posts.length, 0);
  await upload(desk, "durpas500");
  field(desk, "durpas500_qty").value = "1.5";
  await submit(desk);
  assert.match(error(desk), /kemasan utuh/);
  field(desk, "durpas500_qty").value = "5";
  await submit(desk);
  assert.match(error(desk), /melebihi berat buah/);
  field(desk, "durpas500_qty").value = "2";
  field(desk, "coral_qty").value = "0.5";
  await submit(desk);
  assert.match(error(desk), /foto hasil Coral/);
  assert.equal(posts.length, 0);
  await upload(desk, "coral");
  await desk.querySelector("form").fire("input");
  assert.match(desk.querySelector("[data-reject-cost]").textContent, /80.000/);
  assert.match(
    desk.querySelector('[data-output-cost="durpas500"]').textContent,
    /36\.363,64/,
  );
  assert.match(
    desk.querySelector('[data-output-cost="coral"]').textContent,
    /14\.545,45/,
  );
  assert.match(desk.querySelector("[data-reject-cost]").textContent, /20%/);
  assert.equal(desk.querySelector('[data-proof-preview="reject"]').hidden, false);
  for (const reason of ["", "   ", " x ", "z".repeat(301)]) {
    field(desk, "reason").value = reason;
    await submit(desk);
    assert.match(error(desk), /Keterangan buah reject wajib/);
    assert.equal(posts.length, 0);
  }
  field(desk, "reason").value = "  Kulit pecah  ";
  await submit(desk);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].action, "reject_mark");
  assert.equal(posts[0].payload.processNow, true);
  assert.equal(posts[0].payload.sourceLotId, "first");
  assert.equal(posts[0].payload.kg, 2);
  assert.equal(posts[0].payload.pieces, 1);
  assert.equal(posts[0].payload.cause, "other");
  assert.equal(posts[0].payload.reason, "Kulit pecah");
  assert.deepEqual(posts[0].payload.barcodes, [state.fruitUnits[0].barcode]);
  assert.equal(posts[0].options.throwOnError, true);
  assert.equal(renders, 1);
  await submit(desk);
  assert.equal(posts.length, 1, "Completed form cannot create another operation");

  desk = open();
  await prepare(desk);
  let attempt = 0;
  mutate = async (_action, payload) => {
    payload.dataEpoch = "server-epoch";
    if (attempt++ === 0) throw Error("Respons terputus");
    return true;
  };
  await submit(desk);
  assert.equal(renders, 1);
  assert(desk.querySelector("[data-reject-fields]").disabled);
  assert(desk.querySelector("[data-fruit-scan]").disabled);
  assert.equal(
    desk.querySelector('[type="submit"]').textContent,
    "Periksa / kirim ulang",
  );
  field(desk, "durpas500_qty").value = "99";
  await submit(desk);
  assert.equal(renders, 2);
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

  desk = open();
  await prepare(desk);
  mutate = async () => {
    throw Object.assign(Error("Batch perlu diperiksa"), { definitive: true });
  };
  await submit(desk);
  assert.equal(desk.querySelector("[data-reject-fields]").disabled, false);
  assert.equal(desk.querySelector("[data-fruit-scan]").disabled, false);
  assert.equal(desk.querySelector('[type="submit"]').textContent, "Simpan hasil");
  desk = open();
  await prepare(desk);
  mutate = async () => {
    throw Error("Respons terputus");
  };
  await submit(desk);
  const confirm = (id) =>
    document.dispatchEvent(
      new CustomEvent("pos-operation-confirmed", {
        detail: { action: "reject_mark", id },
      }),
    );
  confirm("different");
  assert.equal(renders, 2);
  confirm(posts.at(-1).payload.id);
  assert.equal(renders, 3);
  const privateState = structuredClone(state);
  privateState.access.finance = false;
  desk = open(privateState);
  await prepare(desk);
  assert(desk.querySelector("[data-reject-cost]").hidden);
  assert.equal(desk.querySelector("[data-reject-cost]").textContent, "");
  assert.doesNotMatch(desk.textContent, /80\.000|36\.363,64|14\.545,45/);
  privateState.access.finance = true;
  privateState.lots[0].unitCost = null;
  desk = open(privateState);
  await prepare(desk);
  assert.match(desk.querySelector("[data-reject-cost]").textContent, /belum tersedia/);
  assert.doesNotMatch(desk.querySelector("[data-reject-cost]").textContent, /Rp/);
  assert.deepEqual(state, original, "Drafts and local validation never mutate stock");
  console.log(
    "PASS unified reject UI: automatic source, persistent scans, evidence, quantities, finance permission, single finalization, exact retry and definitive error recovery.",
  );
} finally {
  Object.assign(globalThis, globals);
}
