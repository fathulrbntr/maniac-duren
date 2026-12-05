import assert from "node:assert/strict";
import test from "node:test";
import { Node, makeModal } from "./variant-dom.mjs";
import { answerConfirmations } from "./helpers/confirmation-ui.mjs";
import { today } from "../pos/sistem/core.mjs";
import {
  addOpeningStockBarcode,
  canOpeningStock,
  openingStockAcknowledged,
  openingStockBarcodes,
  openingStockDraft,
} from "../pos/inventory/opening-stock.mjs";
import {
  openNewOpeningStock,
  openOpeningStockDetail,
  openOpeningStocks,
} from "../pos/inventory/opening-stock-ui.mjs";
import { officeInventoryPage } from "../pos/inventory/office-inventory-ui.mjs";
import { stockOpnamePage } from "../pos/inventory/stock-opname-ui.mjs";

const codes = ["92010312260000010013002000", "92010312260000020013003000"];
function fixture(t) {
  const previous = {
    document: globalThis.document,
    localStorage: globalThis.localStorage,
  };
  t.after(() => Object.assign(globalThis, previous));
  const state = {
    openingStockVersion: 144,
    stockOpnameVersion: 141,
    me: { id: "owner", name: "Owner", role: "owner" },
    access: { backoffice: true, finance: true, stock: true },
    stores: [{ id: "store", name: "Toko" }],
    suppliers: [{ id: "supplier", name: "Supplier" }],
    products: [
      {
        id: "fruit",
        name: "Monthong",
        sku: "MD-001",
        barcode: "0013",
        stockUnit: "kg_butir",
        itemType: "direct",
      },
      { id: "unit", name: "Gelas", sku: "MD-GLS", stockUnit: "pcs", itemType: "direct" },
      { id: "raw", name: "Gula", sku: "MD-GL", stockUnit: "kg", itemType: "raw" },
      {
        id: "recipe",
        name: "Es durian",
        sku: "MD-ES",
        stockUnit: "porsi",
        itemType: "recipe",
      },
    ],
    lots: [],
    unitLots: [],
    fruitUnits: [],
    openingStocks: [],
    stockOpnames: [],
  };
  const body = new Node("body"),
    dialogs = makeModal(),
    calls = [],
    confirmations = [],
    decision = { accept: true },
    failures = [];
  globalThis.document = {
    body,
    createElement: (tag) => new Node(tag),
    querySelector: (selector) => body.querySelector(selector),
  };
  globalThis.localStorage = { getItem: () => null };
  answerConfirmations(document, () => {
    const dialog = body.querySelector('[role="alertdialog"]');
    confirmations.push(dialog.querySelector("p").textContent);
    const input = dialog.querySelector("textarea");
    if (input) input.value = "Salah pencatatan awal";
    return decision.accept;
  });
  const ctx = {
    workspace: "backoffice",
    getState: () => state,
    modal: dialogs.modal,
    render() {},
    toast() {},
    async mutate(action, payload) {
      calls.push({ action, payload: structuredClone(payload) });
      if (failures.length) throw failures.shift();
      if (action === "opening_stock_create") {
        const draft = openingStockDraft(state, payload);
        state.openingStocks.push({
          ...payload,
          lotId: payload.id,
          qty: draft.qty,
          pieces: draft.pieces,
          unit: draft.unit,
          kind: draft.pieces == null ? "unit" : "fruit",
          stockUnitCost: draft.stockUnitCost,
          totalCost: draft.totalCost,
          status: "posted",
          revision: 1,
          createdByName: "Owner",
          createdAt: new Date().toISOString(),
          remainingQty: draft.qty,
          remainingPieces: draft.pieces,
          canVoid: true,
        });
      } else {
        const row = state.openingStocks.find((entry) => entry.id === payload.openingId);
        Object.assign(row, {
          status: "voided",
          revision: row.revision + 1,
          voidEventId: payload.id,
          voidReason: payload.reason,
          voidedAt: new Date().toISOString(),
          remainingQty: 0,
          remainingPieces: row.kind === "fruit" ? 0 : null,
          canVoid: false,
        });
      }
      return true;
    },
  };
  return { state, ctx, dialogs, calls, confirmations, decision, failures };
}
const base = (extra = {}) => ({
  storeId: "store",
  date: today(),
  productId: "unit",
  qty: "10",
  costUnit: "pcs",
  unitCost: "1250.25",
  supplierId: "",
  note: "Stok fisik sebelum operasional",
  ...extra,
});
async function choose(dialog, productId) {
  const select = dialog.querySelector('[name="productId"]');
  select.value = productId;
  await select.fire("change");
}

test("opening quantities and required costs use stock units, exact totals and explicit zero cost", (t) => {
  const { state } = fixture(t);
  const draft = openingStockDraft(state, base());
  assert.equal(draft.qty, 10);
  assert.equal(draft.totalCost, 12502.5);
  assert.equal(draft.payload.supplierId, null);
  assert.equal(openingStockDraft(state, base({ unitCost: "0" })).totalCost, 0);
  assert.throws(
    () => openingStockDraft(state, base({ unitCost: "" })),
    /Isi harga modal/,
  );
  assert.throws(() => openingStockDraft(state, base({ qty: "" })), /Isi jumlah/);
  assert.throws(() => openingStockDraft(state, base({ qty: "0" })), /tidak valid/);
  assert.throws(() => openingStockDraft(state, base({ qty: "1.5" })), /bilangan bulat/);
  assert.throws(() => openingStockDraft(state, base({ unitCost: "0.001" })), /2 angka/);
  assert.throws(
    () => openingStockDraft(state, base({ unitCost: "999999999999" })),
    /terlalu besar/,
  );
  assert.throws(() => openingStockDraft(state, base({ productId: "recipe" })), /SKU/);
  assert.throws(() => openingStockDraft(state, base({ date: "2026-02-30" })), /Tanggal/);
  const raw = openingStockDraft(
    state,
    base({ productId: "raw", qty: "1.125", costUnit: "kg", unitCost: "10000" }),
  );
  assert.equal(raw.totalCost, 11250);
  assert.throws(
    () =>
      openingStockDraft(
        state,
        base({ productId: "raw", qty: "0.0000001", costUnit: "kg" }),
      ),
    /6 angka/,
  );
});

test("fruit opening keeps barcode identities, derives physical totals and supports cost per piece", (t) => {
  const { state } = fixture(t),
    input = base({
      productId: "fruit",
      costUnit: "butir",
      unitCost: "100000",
      barcodes: codes,
    });
  const draft = openingStockDraft(state, input);
  assert.deepEqual(
    [draft.qty, draft.pieces, draft.totalCost, draft.stockUnitCost],
    [5, 2, 200000, 40000],
  );
  assert.deepEqual(draft.payload.barcodes, codes);
  assert.equal(
    draft.payload.qty,
    undefined,
    "fruit aggregate qty is never sent as authority",
  );
  assert.equal(
    openingStockDraft(state, { ...input, costUnit: "kg", unitCost: 60000 }).totalCost,
    300000,
  );
  assert.throws(
    () => addOpeningStockBarcode(state, "fruit", [codes[0]], codes[0]),
    /sudah ditambahkan/,
  );
  assert.throws(
    () =>
      addOpeningStockBarcode(
        state,
        "fruit",
        [codes[0]],
        codes[0].slice(0, 20) + "001000",
      ),
    /sudah ditambahkan/,
  );
  assert.throws(() => openingStockBarcodes(state, "fruit", [Number(codes[0])]), /teks/);
  assert.throws(() => addOpeningStockBarcode(state, "fruit", [], "00000001"), /26 digit/);
  assert.throws(
    () =>
      addOpeningStockBarcode(
        state,
        "fruit",
        [],
        codes[0].slice(0, 16) + "0099" + codes[0].slice(20),
      ),
    /tidak cocok/,
  );
  state.fruitUnits.push({ barcode: codes[0], status: "void" });
  assert.throws(
    () => addOpeningStockBarcode(state, "fruit", [], codes[0]),
    /sudah tercatat/,
  );
});

test("only cost-authorized Back Office can open entry/history or see its Inventory and opname shortcuts", (t) => {
  const { state, ctx } = fixture(t);
  assert(canOpeningStock(state, "backoffice"));
  assert.match(officeInventoryPage(state, "backoffice"), /data-opening-stocks/);
  assert.match(stockOpnamePage(state, "store", "backoffice"), /data-opening-create/);
  for (const change of [
    { me: { role: "cashier" } },
    { access: { backoffice: true, stock: true, finance: false } },
    { stockDemo: {} },
    { openingStockVersion: 143 },
  ]) {
    const denied = { ...state, ...change };
    assert.equal(canOpeningStock(denied, "backoffice"), false);
    assert.equal(openNewOpeningStock(denied, "store", ctx), undefined);
    assert.doesNotMatch(officeInventoryPage(denied, "backoffice"), /data-opening-stocks/);
    assert.doesNotMatch(
      stockOpnamePage(denied, "store", "backoffice"),
      /data-opening-create/,
    );
  }
  assert.equal(canOpeningStock(state, "store"), false);
  assert.equal(canOpeningStock({ ...state, me: { role: "admin" } }, "backoffice"), true);
});

test("unit form requires cost, confirms physical quantity and value, then opens persisted details/history", async (t) => {
  const { state, ctx, calls, confirmations, dialogs, decision } = fixture(t),
    dialog = openNewOpeningStock(state, "store", ctx);
  await choose(dialog, "unit");
  const qty = dialog.querySelector('[name="qty"]'),
    cost = dialog.querySelector('[name="unitCost"]');
  qty.value = "10";
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.length, 0);
  assert.match(dialog.querySelector("#form-error").textContent, /Isi harga modal/);
  cost.value = "1250.25";
  await cost.fire("input");
  assert.match(dialog.querySelector("[data-opening-total]").textContent, /12\.502,5/);
  decision.accept = false;
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls.length, 0, "declining confirmation does not add stock");
  decision.accept = true;
  await dialog.querySelector("form").fire("submit");
  assert.equal(calls[0].action, "opening_stock_create");
  assert.equal(calls[0].payload.unitCost, 1250.25);
  assert.match(confirmations.at(-1), /10 pcs Gelas/);
  assert.match(confirmations.at(-1), /12\.502,5/);
  assert.match(dialogs.latest.textContent, /12\.502,5/);
  assert(dialogs.latest.querySelector("[data-opening-void]"));
  const history = openOpeningStocks(state, "store", ctx);
  assert.match(history.textContent, /Gelas/);
  assert.equal(history.querySelectorAll("[data-opening-detail]").length, 1);
  state.products.find((p) => p.id === "unit").name = "Gelas & <Toko>";
  const escaped = openOpeningStocks(state, "store", ctx);
  assert.match(escaped.textContent, /Gelas & <Toko>/);
  assert.equal(escaped.querySelector("toko"), null);
});

test("reopened identical pending operation opens details for the restored retry ID", async (t) => {
  const { state, ctx, dialogs } = fixture(t),
    save = ctx.mutate;
  ctx.mutate = async (action, payload) => {
    payload.id = "restored-operation";
    return save(action, payload);
  };
  const dialog = openNewOpeningStock(state, "store", ctx);
  await choose(dialog, "unit");
  dialog.querySelector('[name="qty"]').value = "2";
  dialog.querySelector('[name="unitCost"]').value = "2500";
  await dialog.querySelector("form").fire("submit");
  assert.equal(state.openingStocks[0].id, "restored-operation");
  assert.match(dialogs.latest.textContent, /SA-RESTORED/);
  assert(dialogs.latest.querySelector("[data-opening-void]"));
});

test("fruit form rejects duplicate scans and submits exactly the confirmed barcodes and piece cost", async (t) => {
  const { state, ctx, calls, confirmations } = fixture(t),
    dialog = openNewOpeningStock(state, "store", ctx);
  await choose(dialog, "fruit");
  const scan = dialog.querySelector("[data-opening-code]");
  assert.equal(Node.activeElement, scan);
  for (const code of codes) {
    scan.value = code;
    await dialog.querySelector("[data-opening-scan]").fire("click");
  }
  scan.value = codes[0];
  await dialog.querySelector("[data-opening-scan]").fire("click");
  assert.match(
    dialog.querySelector("[data-opening-scan-status]").textContent,
    /sudah ditambahkan/,
  );
  assert.match(
    dialog.querySelector("[data-opening-physical]").textContent,
    /5 kg · 2 butir/,
  );
  dialog.querySelector('[name="costUnit"]').value = "butir";
  dialog.querySelector('[name="unitCost"]').value = "100000";
  await dialog.querySelector('[name="unitCost"]').fire("input");
  assert.match(dialog.querySelector("[data-opening-total]").textContent, /200\.000/);
  await dialog.querySelector("form").fire("submit");
  assert.deepEqual(calls[0].payload.barcodes, codes);
  assert.equal(calls[0].payload.costUnit, "butir");
  assert.equal(calls[0].payload.qty, undefined);
  const detail = openOpeningStockDetail(state, calls[0].payload.id, ctx);
  await detail.querySelector("[data-opening-void]").fire("click");
  assert.match(confirmations.at(-1), /gunakan label baru bila stok dicatat kembali/);
});

test("uncertain create keeps one frozen payload and operation ID while retrying", async (t) => {
  const { state, ctx, calls, failures, confirmations } = fixture(t),
    dialog = openNewOpeningStock(state, "store", ctx);
  await choose(dialog, "unit");
  dialog.querySelector('[name="qty"]').value = "4";
  dialog.querySelector('[name="unitCost"]').value = "2500";
  failures.push(Error("Koneksi terputus"));
  await dialog.querySelector("form").fire("submit");
  assert(dialog.querySelector("[data-opening-fields]").disabled);
  assert.match(
    dialog.querySelector("#form-error").textContent,
    /Data pengiriman tetap tersimpan/,
  );
  dialog.querySelector('[name="unitCost"]').value = "9999";
  await dialog.querySelector("form").fire("submit");
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(confirmations.length, 1);
  assert.equal(state.openingStocks[0].totalCost, 10000);
});

test("void has a reason and revision, remains in history, and is absent for a used batch", async (t) => {
  const { state, ctx, calls, dialogs } = fixture(t);
  const payload = { id: "opening", ...base(), qty: 10, unitCost: 1000 };
  await ctx.mutate("opening_stock_create", payload);
  let detail = openOpeningStockDetail(state, "opening", ctx);
  await detail.querySelector("[data-opening-void]").fire("click");
  assert.equal(calls[1].action, "opening_stock_void");
  assert.equal(calls[1].payload.expectedRevision, 1);
  assert.equal(calls[1].payload.reason, "Salah pencatatan awal");
  assert.equal(state.openingStocks.length, 1);
  assert.equal(state.openingStocks[0].status, "voided");
  assert.equal(dialogs.latest.querySelector("[data-opening-void]"), null);
  state.openingStocks[0].status = "posted";
  state.openingStocks[0].canVoid = false;
  detail = openOpeningStockDetail(state, "opening", ctx);
  assert.equal(detail.querySelector("[data-opening-void]"), null);
  assert.match(detail.textContent, /sudah digunakan atau berubah/);
  assert(openingStockAcknowledged(state, "opening_stock_create", payload));
  assert.equal(
    openingStockAcknowledged({ ...state, dataEpoch: "new" }, "opening_stock_create", {
      ...payload,
      dataEpoch: "old",
    }),
    false,
  );
});
