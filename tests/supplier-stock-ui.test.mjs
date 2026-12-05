import assert from "node:assert/strict";
import { Node, makeModal } from "./variant-dom.mjs";
import { bindSupply } from "../pos/sistem/warehouse-ui.mjs";
import {
  openReceivingSession,
  varianceTable,
} from "../pos/barang-masuk/receiving-session-ui.mjs";
import { scanQueueLocks } from "./helpers/scan-queue-fixture.mjs";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { locks: scanQueueLocks() },
});
const body = new Node("body");
body.innerHTML = "<button data-note-new></button>";
Node.prototype.prepend = function (n) {
  this.insertBefore(n, this.children[0] || null);
};
globalThis.document = {
  body,
  createElement: (tag) => new Node(tag),
  querySelector: (q) => body.querySelector(q),
  querySelectorAll: (q) => body.querySelectorAll(q),
};
const cache = new Map();
globalThis.localStorage = {
  getItem: (k) => cache.get(k) ?? null,
  setItem: (k, v) => cache.set(k, v),
  removeItem: (k) => cache.delete(k),
};
const adapter = makeModal();
const plan = {
  id: "plan",
  invoiceNo: "T-122",
  storeId: "wh",
  lines: [{ productId: "milk" }],
  expected: { milk: { unit: "ml", qty: 1000 } },
  receiving: { revision: 1, status: "open", scans: [], quantities: {} },
};
const state = {
  supplierStockVersion: 122,
  warehouseWorkflowVersion: 114,
  warehouseVersion: 107,
  access: {},
  me: { userId: "worker" },
  products: [
    { id: "fruit", name: "Monthong", itemType: "direct", stockUnit: "kg_butir" },
    { id: "milk", name: "Susu", itemType: "raw", stockUnit: "ml" },
    { id: "menu", name: "Es resep", itemType: "recipe", stockUnit: "porsi" },
  ],
  suppliers: [{ id: "sup", name: "Supplier" }],
  locations: [{ id: "wh", locationType: "warehouse", name: "Gudang" }],
  receiptPlans: [plan],
};
const calls = [];
const ctx = {
  workspace: "warehouse",
  getState: () => state,
  render() {},
  modal: adapter.modal,
  mutate: async (a, p) => calls.push([a, p]),
};
bindSupply(state, "wh", "receiving", ctx);
await body.querySelector("[data-note-new]").fire("click");
const note = adapter.latest;
assert(!note.querySelector("[data-note-kg]"));
const first = note.querySelector("[data-note-product]");
assert.equal(first.value, "");
first.value = "fruit";
await first.fire("change");
assert(note.querySelector("[data-note-kg]"));
assert(!note.querySelector('[value="menu"]'));
await note.querySelector("[data-note-add]").fire("click");
let line = note.querySelectorAll("[data-note-line]")[1];
assert.equal(line.querySelector("[data-note-product]").value, "");
line.querySelector("[data-note-product]").value = "milk";
await line.querySelector("[data-note-product]").fire("change");
line = note.querySelectorAll("[data-note-line]")[1];
assert(line.querySelector("[data-note-qty]"));
assert(!line.querySelector("[data-note-pieces]"));
line.querySelector("[data-note-product]").value = "fruit";
await line.querySelector("[data-note-product]").fire("change");
assert(note.querySelectorAll("[data-note-line]")[1].querySelector("[data-note-pieces]"));
const session = openReceivingSession(state, plan.id, ctx);
assert(!session.querySelector("[data-session-code]"));
const entry = session.querySelector("[data-session-quantity]");
assert.equal(session.dataset.scanQueuePending, "false");
assert.equal(entry.disabled, false, "unit receiving stays editable with no queued scans");
assert.equal(entry.textContent, "Isi jumlah diterima");
assert(entry.closest("tr").textContent.includes("Susu"));
assert(session.querySelector("[data-session-finish]").disabled);
await entry.fire("click");
const form = adapter.latest.querySelector("form");
assert(form.textContent.includes("Jumlah diterima (ml)"));
assert(form.querySelector('[name="qty"]').hasAttribute("autofocus"));
assert.equal(form.querySelector('[name="qty"]').attrs.inputmode, "decimal");
form.querySelector('[name="qty"]').value = "975";
Object.defineProperty(form, "elements", {
  value: {
    qty: form.querySelector('[name="qty"]'),
    expiry: form.querySelector('[name="expiry"]'),
  },
});
await form.fire("submit");
assert.equal(calls[0][0], "receipt_quantity");
assert.equal(calls[0][1].qty, 975);
assert.equal(calls[0][1].expectedSessionRevision, 1);
plan.receiving.quantities.milk = { qty: 975 };
const updated = openReceivingSession(state, plan.id, ctx);
const edit = updated.querySelector("[data-session-quantity]");
assert.equal(edit.textContent, "Ubah jumlah");
assert(edit.closest("td").textContent.includes("975 ml"));
assert.equal(updated.querySelector("[data-session-finish]").disabled, false);
assert(
  !openReceivingSession(state, plan.id, ctx, true).querySelector(
    "[data-session-quantity]",
  ),
);
plan.receiving.status = "paused";
assert(
  !openReceivingSession(state, plan.id, ctx).querySelector("[data-session-quantity]"),
);
plan.receiving.status = "completed";
assert(
  !openReceivingSession(state, plan.id, ctx).querySelector("[data-session-quantity]"),
);
assert(varianceTable(state, plan).includes("25 ml"));
plan.lines.push({ productId: "fruit" });
assert(
  openReceivingSession(state, plan.id, ctx).querySelector("[data-session-code]") === null,
);
plan.receiving.status = "open";
const mixed = openReceivingSession(state, plan.id, ctx);
assert(mixed.querySelector("[data-session-code]"));
assert.equal(mixed.querySelectorAll("[data-session-quantity]").length, 1);
assert(mixed.querySelector("[data-session-finish]").disabled);

// The quantity dialog survives unrelated scans on another terminal. A new
// submission uses the latest revision; an uncertain retry preserves its first
// exact revision, payload and operation ID even if a newer read arrives.
{
  let current = structuredClone(state);
  const attempts = [];
  const quantityCtx = {
    ...ctx,
    getState: () => current,
    mutate: async (action, payload) => {
      attempts.push({ action, payload: structuredClone(payload) });
      if (attempts.length === 1) throw Error("response lost after commit");
    },
  };
  const parent = openReceivingSession(current, plan.id, quantityCtx);
  await parent.querySelector("[data-session-quantity]").fire("click");
  const quantityDialog = adapter.latest;
  const quantityForm = quantityDialog.querySelector("form");
  const qty = quantityForm.querySelector('[name="qty"]');
  qty.value = "950";
  Object.defineProperty(quantityForm, "elements", {
    value: { qty, expiry: quantityForm.querySelector('[name="expiry"]') },
  });
  current = structuredClone(current);
  current.receiptPlans[0].receiving.revision = 7;
  await quantityForm.fire("submit");
  assert.equal(attempts[0].action, "receipt_quantity");
  assert.equal(attempts[0].payload.expectedSessionRevision, 7);
  assert.equal(attempts[0].payload.qty, 950);
  assert.equal(quantityDialog.open, true);
  current = structuredClone(current);
  current.receiptPlans[0].receiving.revision = 8;
  qty.value = "940";
  await quantityForm.fire("submit");
  assert.equal(attempts.length, 1, "editing must not replace an uncertain payload");
  assert.match(quantityDialog.querySelector("#form-error").textContent, /belum pasti/);
  qty.value = "950";
  await quantityForm.fire("submit");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.equal(quantityDialog.open, false);
}
