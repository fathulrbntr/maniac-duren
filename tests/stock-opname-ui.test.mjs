import assert from "node:assert/strict";
import test from "node:test";
import { Node, makeModal } from "./variant-dom.mjs";
import { answerConfirmations } from "./helpers/confirmation-ui.mjs";
import { commitMutation } from "../pos/data/mutations.mjs";
import { visibleSections } from "../pos/sistem/navigation.mjs";
import {
  addOpnameBarcode,
  canApproveStockOpname,
  canStockOpname,
  stockOpnameCount,
  stockOpnameSummary,
  stockOpnameStores,
} from "../pos/inventory/stock-opname.mjs";
import {
  openStockOpname,
  openStockOpnameLine,
  stockOpnamePage,
} from "../pos/inventory/stock-opname-ui.mjs";

const fruit = {
  lotId: "fruit-batch",
  kind: "fruit",
  productId: "fruit",
  productName: "Monthong <script>",
  sku: "MD-FRUIT",
  unit: "kg_butir",
  systemQty: 5,
  systemPieces: 2,
  physicalQty: null,
  physicalPieces: null,
  availableBarcodes: [
    { barcode: "000001", grams: 2000, status: "available" },
    { barcode: "000002", grams: 3000, status: "available" },
    { barcode: "000003", grams: 1500, status: "missing" },
  ],
  barcodes: [],
};
const unit = {
  lotId: "unit-batch",
  kind: "unit",
  productId: "unit",
  productName: "Gelas",
  sku: "MD-GLS",
  unit: "pcs",
  systemQty: 10,
  maxQty: 15,
  physicalQty: null,
};
function fixture() {
  const state = {
    stockOpnameVersion: 141,
    me: { id: "owner", role: "owner" },
    access: { backoffice: true, stock: true },
    stores: [
      { id: "first", name: "Jababeka" },
      { id: "second", name: "Harapan Indah" },
    ],
    products: [],
    stockOpnames: [
      {
        id: "session-one",
        storeId: "first",
        status: "draft",
        revision: 2,
        lines: [structuredClone(fruit), structuredClone(unit)],
      },
    ],
  };
  const body = new Node("body");
  globalThis.document = {
    body,
    createElement: (tag) => new Node(tag),
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
  };
  globalThis.localStorage = { getItem: () => null };
  answerConfirmations(document);
  const adapter = makeModal(),
    calls = [];
  const ctx = {
    workspace: "backoffice",
    getState: () => state,
    modal: adapter.modal,
    render() {},
    toast() {},
    async mutate(action, payload) {
      calls.push({ action, payload: structuredClone(payload) });
    },
  };
  return { state, ctx, adapter, calls };
}

test("opname separates zero from uncounted and refuses fractional pcs or extra receipt quantities", () => {
  assert.deepEqual(stockOpnameSummary({ lines: [fruit, unit] }), {
    total: 2,
    counted: 0,
    differences: 0,
    complete: false,
  });
  assert.throws(() => stockOpnameCount(unit, { qty: "" }), /Isi jumlah/);
  assert.throws(() => stockOpnameCount(unit, { qty: "0" }), /alasan/);
  const count = stockOpnameCount(unit, { qty: "0", reason: "Tidak ditemukan" });
  assert.equal(count.payload.qty, 0);
  assert.deepEqual(stockOpnameSummary({ lines: [{ ...unit, physicalQty: 0 }] }), {
    total: 1,
    counted: 1,
    differences: 1,
    complete: true,
  });
  assert.throws(
    () => stockOpnameCount(unit, { qty: "1.5", reason: "Selisih" }),
    /bilangan bulat/,
  );
  assert.throws(
    () => stockOpnameCount(unit, { qty: "16", reason: "Selisih" }),
    /penerimaan batch/,
  );
});

test("opname barcode count preserves leading zeros, rejects duplicates and unknown identities", () => {
  const result = stockOpnameCount(fruit, { barcodes: ["000001", "000002"] });
  assert.deepEqual(result.payload.barcodes, ["000001", "000002"]);
  assert.deepEqual([result.physicalQty, result.physicalPieces], [5, 2]);
  assert.throws(
    () => stockOpnameCount(fruit, { barcodes: ["000001", "000001"] }),
    /dua kali/,
  );
  assert.throws(() => stockOpnameCount(fruit, { barcodes: [1] }), /Scan barcode/);
  assert.throws(() => addOpnameBarcode(fruit, ["000001"], "000001"), /sudah dihitung/);
  assert.throws(() => addOpnameBarcode(fruit, [], "000099"), /nota supplier/);
  assert.throws(
    () =>
      addOpnameBarcode(
        {
          ...fruit,
          availableBarcodes: [{ barcode: "sold", grams: 1000, status: "sold" }],
        },
        [],
        "sold",
      ),
    /batch/,
  );
  const recovered = stockOpnameCount(fruit, {
    barcodes: ["000001", "000002", "000003"],
    reason: "Ditemukan kembali",
  });
  assert.equal(recovered.physicalQty, 6.5);
  assert.equal(recovered.physicalPieces, 3);
  const sameWeight = {
    ...fruit,
    availableBarcodes: [
      ...fruit.availableBarcodes,
      { barcode: "000004", grams: 3000, status: "missing" },
    ],
  };
  assert.throws(
    () => stockOpnameCount(sameWeight, { barcodes: ["000001", "000004"] }),
    /alasan/,
  );
});

test("stock opname menu and approvals honor mode, role, workspace and active store", () => {
  const { state } = fixture();
  assert.equal(canStockOpname(state), true);
  assert.equal(canStockOpname({ ...state, stockDemo: {} }), false);
  assert.equal(canApproveStockOpname(state, "backoffice"), true);
  assert.equal(canApproveStockOpname(state, "store"), false);
  assert.equal(
    canApproveStockOpname({ ...state, me: { role: "warehouse" } }, "backoffice"),
    false,
  );
  assert.deepEqual(
    stockOpnameStores(state, "first", "store").map((store) => store.id),
    ["first"],
  );
  assert.equal(stockOpnameStores(state, "first", "backoffice").length, 2);
  const pages = (access) => visibleSections(access).flatMap((group) => group.pages);
  assert(
    pages({ workspace: "store", stockOpname: true, stock: true }).includes("stockOpname"),
  );
  assert(
    !pages({ workspace: "store", stockOpname: true, sell: true }).includes("stockOpname"),
  );
  assert(
    !pages({ workspace: "backoffice", stockOpname: false, backoffice: true }).includes(
      "stockOpname",
    ),
  );
  assert.match(
    stockOpnamePage({ ...state, stockOpnames: [] }, null, "backoffice"),
    /nota supplier/,
  );
});

test("fruit UI scans to an explicit saved batch count, retains retry ID and blocks duplicates", async () => {
  const { state, ctx, calls } = fixture();
  let fail = true;
  ctx.mutate = async (action, payload) => {
    calls.push({ action, payload: structuredClone(payload) });
    if (fail) throw Error("Sambungan terputus");
  };
  const dialog = openStockOpnameLine(state, "session-one", 0, ctx);
  assert.match(dialog.textContent, /Hitung · Monthong <script>/);
  assert.equal(dialog.querySelectorAll("script").length, 0);
  const input = dialog.querySelector("[data-opname-code]"),
    scan = dialog.querySelector("[data-opname-scan]");
  input.value = "000001";
  await scan.fire("click");
  assert.match(
    dialog.querySelector("[data-opname-physical]").textContent,
    /2 kg.*1 butir/,
  );
  input.value = "000001";
  await scan.fire("click");
  assert.match(
    dialog.querySelector("[data-opname-scan-message]").textContent,
    /sudah dihitung/,
  );
  input.value = "000099";
  await scan.fire("click");
  assert.match(
    dialog.querySelector("[data-opname-scan-message]").textContent,
    /nota supplier/,
  );
  input.value = "000002";
  await scan.fire("click");
  assert.equal(calls.length, 0, "scans remain a count draft until explicitly saved");
  await dialog.querySelector("form").fire("submit");
  assert.equal(dialog.closed, undefined);
  assert.match(dialog.querySelector("#form-error").textContent, /Sambungan/);
  fail = false;
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[1].action, "stock_opname_count");
  assert.equal(calls[1].payload.expectedRevision, 2);
  assert.deepEqual(calls[1].payload.barcodes, ["000001", "000002"]);
  assert.equal(dialog.closed, true);
});

test("unit form saves explicit zero and session submission waits for all batches", async () => {
  const { state, ctx, calls } = fixture();
  let dialog = openStockOpname(state, "session-one", ctx);
  assert(dialog.querySelector("[data-opname-submit]").disabled);
  dialog = openStockOpnameLine(state, "session-one", 1, ctx);
  const input = dialog.querySelector("[data-opname-qty]");
  assert.equal(input.value, "");
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.length, 0);
  input.value = "0";
  dialog.querySelector('[name="reason"]').value = "Tidak ditemukan";
  await input.fire("input");
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls[0].payload.qty, 0);
  assert.equal(calls[0].payload.lotId, "unit-batch");
  state.stockOpnames[0].lines.forEach((line) => {
    line.physicalQty = 0;
    line.physicalPieces = 0;
  });
  dialog = openStockOpname(state, "session-one", ctx);
  assert.equal(dialog.querySelector("[data-opname-submit]").disabled, false);
  state.stockOpnames[0].status = "submitted";
  dialog = openStockOpname(state, "session-one", ctx);
  assert(dialog.querySelector("[data-opname-approve]"));
  assert.equal(dialog.querySelector("[data-opname-submit]"), null);
  ctx.workspace = "store";
  dialog = openStockOpname(state, "session-one", ctx);
  assert.equal(dialog.querySelector("[data-opname-approve]"), null);
});

test("stock opname mutations use the shared dispatcher and require a valid state acknowledgement", async () => {
  const { state } = fixture(),
    calls = [],
    payload = { id: "operation", sessionId: "session-one", expectedRevision: 2 };
  const response = await commitMutation(
    state,
    "stock_opname_submit",
    payload,
    async (...args) => {
      calls.push(args);
      return state;
    },
  );
  assert.equal(response, state);
  assert.deepEqual(calls, [
    ["/rest/v1/rpc/pos_stock_opname_mutate", { action: "stock_opname_submit", payload }],
  ]);
  await assert.rejects(
    commitMutation(state, "stock_opname_submit", payload, async () => ({})),
    /belum lengkap/,
  );
});
