import { serviceOrders } from "../pos/cashier/order-stock.mjs";
import { answerConfirmations } from "./helpers/confirmation-ui.mjs";
import { pricingPage } from "../pos/sistem/warehouse-ui.mjs";
import assert from "node:assert/strict";
import { Node, makeModal } from "./variant-dom.mjs";
import { scanQueueLocks, deferred } from "./helpers/scan-queue-fixture.mjs";
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { locks: scanQueueLocks() },
});
import {
  receiptVariance,
  receiptProgress,
  shipmentProgress,
  pendingWorkItems,
  receiptTotals,
  saveWorkflow,
  loadWorkflowPending,
  clearWorkflowPending,
} from "../pos/sistem/warehouse-workflow.mjs";
import {
  receivingPage,
  openReceivingSession,
  bindReceivingLive,
} from "../pos/barang-masuk/receiving-session-ui.mjs";
import {
  outboundPage,
  openOutbound,
  openOutboundForm,
} from "../pos/barang-keluar/outbound-ui.mjs";
import { applySupplyResponse, transferDocument } from "../pos/sistem/warehouse-flow.mjs";
import { openSupplierNote } from "../pos/barang-masuk/supplier-notes-ui.mjs";
const p = {
  id: "plan",
  invoiceNo: "<img src=x>",
  supplierId: "supplier",
  storeId: "wh",
  date: "2026-11-16",
  revision: 1,
  shippingCost: 10000,
  lines: [{ productId: "fruit", purchaseCost: 500000 }],
  expected: { fruit: { kg: 10, pieces: 5 } },
  receiving: {
    status: "open",
    revision: 1,
    scans: [{ barcode: "92011611260000010001002000", grams: 2000, productId: "fruit" }],
  },
};
let s = {
  me: { userId: "owner", role: "owner" },
  access: { backoffice: true, finance: true },
  warehouseWorkflowVersion: 114,
  warehouseVersion: 107,
  supplierNotesVersion: 112,
  receiptPlans: [p],
  outboundOrders: [],
  supplyEvents: [],
  locations: [{ id: "wh", name: "Gudang", locationType: "warehouse" }],
  stores: [{ id: "wh", name: "Gudang" }],
  lots: [],
  products: [{ id: "fruit", name: "Monthong <script>", stockUnit: "kg_butir" }],
  suppliers: [{ id: "supplier", name: "Supplier <script>" }],
};
for (const [receiving, stage] of [
  [{ status: "open", revision: 4, scans: [], quantities: {} }, "pending"],
  [{ status: "open", quantities: { item: { qty: 0 } } }, "pending"],
  [{ status: "open", quantities: { item: { qty: 2 } } }, "active"],
  [p.receiving, "active"],
  [{ status: "paused" }, "active"],
  [{ status: "reopened" }, "active"],
  [{ status: "completed" }, "done"],
]) {
  assert.equal(receiptProgress({ ...p, receiving }), stage);
}
assert.equal(receiptProgress({ receivedId: "legacy" }), "done");
assert.equal(receiptProgress({ cancelled: { reason: "Koreksi" } }), "cancelled");
assert.equal(shipmentProgress("packing"), "pending");
assert.equal(shipmentProgress("packing", { hasPacking: true }), "active");
assert.equal(shipmentProgress("ready"), "active");
assert.equal(shipmentProgress("dispatched", { wholesale: true }), "done");
assert.equal(shipmentProgress("dispatched"), "active");
assert.equal(shipmentProgress("dispatched", { transferStatus: "received" }), "done");
assert.equal(
  shipmentProgress("dispatched", { transferStatus: "cancelled" }),
  "cancelled",
);
assert.deepEqual(receiptTotals(p), { kg: 2, pieces: 1 });
assert.equal(receiptVariance(p, "fruit").percent, null);
const complete = { ...p, receiving: { ...p.receiving, status: "completed" } };
assert.equal(receiptVariance(complete, "fruit").percent, 80);
assert.equal(receiptVariance({ ...complete, expected: {} }, "fruit").percent, null);
assert.equal(
  receiptVariance({ ...complete, expected: { fruit: { kg: 1, pieces: 1 } } }, "fruit")
    .percent,
  -100,
);
assert(!pricingPage(s).includes("data-transfer-price"));
const operational = receivingPage(s, "wh", "warehouse");
assert(!operational.includes("Penerimaan & penimbangan"));
assert(operational.includes("Daftar nota"));
assert(operational.includes("data-session-open"));
assert(!operational.includes("500.000"));
assert(!operational.includes("data-note-new"));
assert(!operational.includes("Pembayaran"));
assert(receivingPage(s, "wh", "backoffice").includes("data-note-new"));
assert(!operational.includes("<script>"));
const map = new Map(),
  storage = {
    getItem: (k) => map.get(k) || null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
globalThis.localStorage = storage;
const request = {
    id: "stable-id",
    planId: "plan",
    barcode: p.receiving.scans[0].barcode,
  },
  calls = [];
await assert.rejects(
  saveWorkflow(
    s,
    "plan",
    {
      mutate: async (a, b) => {
        calls.push([a, b]);
        throw Error("offline");
      },
    },
    "receipt_scan",
    request,
    storage,
  ),
  /offline/,
);
assert.equal(loadWorkflowPending(s, "plan", storage).payload.id, "stable-id");
assert.equal(
  loadWorkflowPending({ ...s, me: { userId: "someone-else" } }, "plan", storage),
  null,
);
await assert.rejects(
  saveWorkflow(
    s,
    "plan",
    {
      mutate: async () => {
        throw Error("should not execute");
      },
    },
    "receipt_scan",
    { ...request, barcode: "other" },
    storage,
  ),
  /belum pasti/,
);
await saveWorkflow(
  s,
  "plan",
  { mutate: async (a, b) => calls.push([a, b]) },
  "receipt_scan",
  { ...request, id: "new-click-id" },
  storage,
);
assert.equal(calls[1][1].id, "stable-id");
assert.equal(loadWorkflowPending(s, "plan", storage), null);
await assert.rejects(
  saveWorkflow(
    s,
    "plan",
    {
      mutate: async () => {
        throw Object.assign(Error("rejected"), { definitive: true });
      },
    },
    "receipt_scan",
    request,
    storage,
  ),
);
assert.equal(loadWorkflowPending(s, "plan", storage), null);
const body = new Node("body");
Node.prototype.prepend = function (n) {
  this.insertBefore(n, this.children[0] || null);
};
globalThis.document = {
  body,
  createElement: (tag) => new Node(tag),
  querySelector: (q) => body.querySelector(q),
  querySelectorAll: (q) => body.querySelectorAll(q),
};
let approveDecision = true;
answerConfirmations(document, () => approveDecision);
const adapter = makeModal();
let renders = 0;
const ctx = {
  workspace: "warehouse",
  getState: () => s,
  render: () => renders++,
  refresh: async () => {},
  modal: (...a) => {
    const d = adapter.modal(...a);
    body.append(d);
    return d;
  },
  mutate: async (a, b) => {
    calls.push([a, b]);
    s = applySupplyResponse(s, {
      supplyDelta: true,
      planId: "plan",
      receiving: {
        ...s.receiptPlans[0].receiving,
        revision: s.receiptPlans[0].receiving.revision + 1,
        status:
          a === "receipt_pause"
            ? "paused"
            : a === "receipt_finish"
              ? "completed"
              : "open",
      },
      event: { id: b.id, action: a },
    });
  },
};
// A failed label must report beside the scanner without changing saved rows.
{
  const originalScans = p.receiving.scans;
  const first = originalScans[0].barcode;
  const second = "92011611260000020001002000";
  const third = "92011611260000030001002000";
  let receiptState = s;
  const scanCtx = {
    ...ctx,
    getState: () => receiptState,
    mutate: async (action, payload) => {
      assert.equal(action, "receipt_scan");
      if (payload.barcode.length !== 26)
        throw Object.assign(Error("Gunakan barcode tracking 26 digit"), {
          definitive: true,
        });
      receiptState = applySupplyResponse(receiptState, {
        supplyDelta: true,
        planId: p.id,
        receiving: {
          status: "open",
          revision: receiptState.receiptPlans[0].receiving.revision + 1,
          scanChanges: [{ ...originalScans[0], barcode: payload.barcode }],
        },
        event: { id: payload.id, action },
      });
    },
  };
  let dialog = openReceivingSession(receiptState, p.id, scanCtx);
  const rows = () =>
    dialog.querySelectorAll("[data-receiving-barcodes] code").map((el) => el.textContent);
  const scan = async (code) => {
    dialog.querySelector("[data-session-code]").value = code;
    await dialog.querySelector("[data-session-scan]").fire("click");
    assert.equal(Node.activeElement, dialog.querySelector("[data-session-code]"));
  };
  assert.equal(dialog.querySelector(".shipment-barcodes").open, false);
  await scan(second);
  assert.equal(dialog.querySelector(".shipment-barcodes").open, false);
  dialog.querySelector(".shipment-barcodes").open = true;
  assert.deepEqual(rows(), [second, first]);
  await scan("8991102026352");
  const feedback = dialog.querySelector("#form-error");
  assert.equal(dialog.querySelector(".supply-scan").parentNode.nextSibling, feedback);
  assert.equal(feedback.textContent, "Gunakan barcode tracking 26 digit");
  assert.deepEqual(rows(), [second, first]);
  await scan(third);
  assert.equal(dialog.querySelector(".shipment-barcodes").open, true);
  assert.match(feedback.textContent, new RegExp(third + ".*tersimpan"));
  assert.deepEqual(rows(), [third, second, first]);
  assert.deepEqual(
    receiptState.receiptPlans[0].receiving.scans.map((x) => x.barcode),
    [first, second, third],
  );
  dialog.close();
  dialog = openReceivingSession(receiptState, p.id, scanCtx);
  assert.deepEqual(rows(), [third, second, first]);
  assert.equal(dialog.querySelector("#form-error").textContent, "");
  dialog.close();
}
// Burst capture survives a slow first save without replacing the scanner or
// dropping a partially typed third label. Posting stays blocked until both ACKs.
{
  let receiptState = structuredClone(s);
  const started = deferred(),
    release = deferred(),
    attempts = [];
  const slowCtx = {
    ...ctx,
    getState: () => receiptState,
    mutate: async (action, payload) => {
      assert.equal(action, "receipt_scan");
      attempts.push(structuredClone(payload));
      if (attempts.length === 1) {
        started.resolve();
        await release.promise;
      }
      receiptState = applySupplyResponse(receiptState, {
        supplyDelta: true,
        planId: p.id,
        receiving: {
          status: "open",
          revision: receiptState.receiptPlans[0].receiving.revision + 1,
          scanChanges: [{ barcode: payload.barcode, productId: "fruit", grams: 2000 }],
        },
        event: { id: payload.id, action },
      });
    },
  };
  const dialog = openReceivingSession(receiptState, p.id, slowCtx);
  const input = dialog.querySelector("[data-session-code]");
  input.value = "92011611260000040001002000";
  const first = dialog.querySelector("[data-session-scan]").fire("click");
  await started.promise;
  input.value = "92011611260000050001002000";
  const second = dialog.querySelector("[data-session-scan]").fire("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    input.value,
    "",
    "captured second scan is already durable before first ACK",
  );
  assert.equal(dialog.dataset.scanQueuePending, "true");
  assert(dialog.querySelector("[data-session-finish]").disabled);
  await dialog.querySelector("[data-session-finish]").fire("click");
  await dialog.querySelector("[data-session-pause]").fire("click");
  assert.equal(attempts.length, 1);
  input.value = "9201";
  release.resolve();
  await Promise.all([first, second]);
  assert.equal(dialog.querySelector("[data-session-code]"), input);
  assert.equal(
    input.value,
    "9201",
    "server acknowledgement keeps the next partial label",
  );
  assert.deepEqual(
    attempts.map((row) => row.expectedSessionRevision),
    [1, 2],
  );
  assert.equal(dialog.dataset.scanQueuePending, "false");
  dialog.close();
}
// An operation retained by the previous UI must be recovered with its original
// ID before the new scanner journal can accept a different operation.
{
  const legacyRequest = {
    id: "legacy-scan-id",
    planId: p.id,
    barcode: "92011611260000060001002000",
    expectedSessionRevision: 1,
  };
  map.set(
    "maniac-warehouse-pending-v1:owner:plan",
    JSON.stringify({ action: "receipt_scan", payload: legacyRequest }),
  );
  const dialog = openReceivingSession(s, p.id, {
    ...ctx,
    mutate: async () => assert.fail("legacy pending must not be replaced"),
  });
  dialog.querySelector("[data-session-code]").value = legacyRequest.barcode;
  await dialog.querySelector("[data-session-scan]").fire("click");
  assert.match(dialog.querySelector("#form-error").textContent, /penyimpanan sebelumnya/);
  assert.equal(loadWorkflowPending(s, p.id).payload.id, "legacy-scan-id");
  dialog.close();
  clearWorkflowPending(s, p.id);
}
// Unknown journal contents block completion instead of treating pending scans
// as absent. The explicit retained-close path remains available.
{
  const key =
    "maniac-receiving-scan-queue-v1:" +
    JSON.stringify(["owner", "legacy", "supplier", p.id]);
  map.set(key, "unreadable");
  const dialog = openReceivingSession(s, p.id, {
    ...ctx,
    mutate: async () => assert.fail("corrupt journal must block completion"),
  });
  assert.equal(dialog.dataset.scanQueuePending, "true");
  assert(dialog.querySelector("[data-session-finish]").disabled);
  assert(dialog.querySelector("[data-scan-queue-close]"));
  await dialog.querySelector("[data-session-finish]").fire("click");
  dialog.close();
  map.delete(key);
}
// A rejected stale snapshot is refreshed before preparing another revision.
{
  let receiptState = structuredClone(s),
    refreshes = 0;
  const started = deferred(),
    release = deferred(),
    attempts = [];
  const apply = (payload) => {
    receiptState = applySupplyResponse(receiptState, {
      supplyDelta: true,
      planId: p.id,
      receiving: {
        status: "open",
        revision: receiptState.receiptPlans[0].receiving.revision + 1,
        scanChanges: [{ barcode: payload.barcode, productId: "fruit", grams: 2000 }],
      },
      event: { id: payload.id, action: "receipt_scan" },
    });
  };
  const dialog = openReceivingSession(receiptState, p.id, {
    ...ctx,
    getState: () => receiptState,
    mutate: async (_action, payload) => {
      attempts.push(structuredClone(payload));
      if (attempts.length === 1) {
        started.resolve();
        await release.promise;
      } else apply(payload);
    },
    refresh: async () => {
      refreshes++;
      apply(attempts[0]);
    },
  });
  dialog.querySelector("[data-session-code]").value = "92011611260000060001002000";
  const first = dialog.querySelector("[data-session-scan]").fire("click");
  await started.promise;
  dialog.querySelector("[data-session-code]").value = "92011611260000070001002000";
  const second = dialog.querySelector("[data-session-scan]").fire("click");
  release.resolve();
  await Promise.all([first, second]);
  assert.equal(refreshes, 1);
  assert.deepEqual(
    attempts.map((payload) => payload.expectedSessionRevision),
    [1, 2],
  );
  assert.equal(dialog.dataset.scanQueuePending, "false");
  dialog.close();
}
// Live list updates retain an unfinished filter and the open receiving dialog.
for (const status of ["completed", "paused"]) {
  let receiptState = structuredClone(s);
  const dialog = openReceivingSession(receiptState, p.id, {
    ...ctx,
    getState: () => receiptState,
  });
  const finish = dialog.querySelector("[data-session-finish]");
  const pause = dialog.querySelector("[data-session-pause]");
  const remove = dialog.querySelector("[data-session-remove]");
  const scanner = dialog.querySelector("[data-session-code]");
  document.activeElement = finish;
  receiptState = structuredClone(receiptState);
  receiptState.receiptPlans[0].receiving.status = status;
  receiptState.receiptPlans[0].receiving.revision++;
  for (const update of dialog.listeners["pos-data-refresh"] || [])
    update({ detail: receiptState });
  assert.equal(dialog.querySelector("[data-session-finish]"), finish);
  assert.equal(finish.disabled, true, `finish locks immediately when ${status}`);
  assert.equal(pause.disabled, true, `pause locks immediately when ${status}`);
  assert.equal(remove.disabled, true, `remove locks immediately when ${status}`);
  assert.equal(scanner.disabled, true, `scanner locks immediately when ${status}`);
  delete document.activeElement;
  dialog.close();
}
{
  let receiptState = structuredClone(s);
  receiptState.receiptPlans[0].receiving.scans = [];
  const operations = [];
  const liveCtx = {
    ...ctx,
    getState: () => receiptState,
    mutate: async (action, payload) => {
      operations.push({ action, payload });
      assert.equal(payload.expectedSessionRevision, 2);
      receiptState = applySupplyResponse(receiptState, {
        supplyDelta: true,
        planId: p.id,
        receiving: {
          ...receiptState.receiptPlans[0].receiving,
          revision: 3,
          status: "completed",
        },
        event: { id: payload.id, action },
      });
    },
  };
  const dialog = openReceivingSession(receiptState, p.id, liveCtx);
  const scanner = dialog.querySelector("[data-session-code]");
  const finish = dialog.querySelector("[data-session-finish]");
  assert.equal(finish.disabled, true);
  scanner.value = "9201";
  scanner.focus();
  receiptState = structuredClone(receiptState);
  receiptState.receiptPlans[0].receiving = {
    status: "open",
    revision: 2,
    scans: structuredClone(p.receiving.scans),
  };
  for (const update of dialog.listeners["pos-data-refresh"] || [])
    update({ detail: receiptState });
  assert.equal(dialog.querySelector("[data-session-code]"), scanner);
  assert.equal(scanner.value, "9201", "live acknowledgements preserve typed labels");
  assert.equal(finish.disabled, false, "another terminal's scan enables completion");
  await finish.fire("click");
  assert.equal(operations.length, 0, "an unqueued label cannot be silently discarded");
  assert.match(dialog.querySelector("#form-error").textContent, /belum.*antrean/);
  scanner.value = "";
  await finish.fire("click");
  assert.equal(operations[0].action, "receipt_finish");
  assert.equal(operations[0].payload.expectedSessionRevision, 2);
  dialog.close();
}
{
  const page = new Node("main");
  page.innerHTML = receivingPage(s, "wh", "backoffice");
  body.append(page);
  const filter = page.querySelector('[name="period"]');
  filter.value = "yesterday";
  page.querySelector(".note-list-panel .table-wrap").scrollTop = 140;
  const dialog = ctx.modal(
    "Form tetap terbuka",
    '<input name="draft" value="belum disimpan">',
  );
  const draft = dialog.querySelector('[name="draft"]');
  let changed = 0;
  bindReceivingLive(s, "wh", "backoffice", () => changed++);
  const fresh = structuredClone(s);
  fresh.receiptPlans.push({
    ...structuredClone(p),
    id: "live-plan",
    invoiceNo: "SUP-LIVE",
  });
  page
    .querySelector(".supply-workspace")
    .listeners["pos-data-refresh"][0]({ detail: fresh });
  assert.equal(changed, 1);
  assert.equal(page.querySelector('[name="period"]'), filter);
  assert.equal(filter.value, "yesterday");
  assert.equal(dialog.querySelector('[name="draft"]'), draft);
  assert.equal(draft.value, "belum disimpan");
  assert(page.querySelector(".note-list-panel").textContent.includes("SUP-LIVE"));
  assert.equal(page.querySelector(".note-list-panel .table-wrap").scrollTop, 140);
  dialog.close();
  page.remove();
}
// A finish retry keeps the original operation and removes obsolete recovery actions.
{
  let receiptState = structuredClone(s);
  const originalScans = structuredClone(receiptState.receiptPlans[0].receiving.scans);
  const finishCalls = [];
  const finishCtx = {
    ...ctx,
    getState: () => receiptState,
    mutate: async (action, payload) => {
      assert.equal(action, "receipt_finish");
      finishCalls.push(structuredClone(payload));
      if (finishCalls.length === 1)
        throw Object.assign(Error("canceling statement due to statement timeout"), {
          definitive: false,
        });
      receiptState = applySupplyResponse(receiptState, {
        supplyDelta: true,
        planId: p.id,
        receiving: {
          ...receiptState.receiptPlans[0].receiving,
          status: "completed",
          revision: receiptState.receiptPlans[0].receiving.revision + 1,
        },
        event: { id: payload.id, action },
      });
    },
  };
  const dialog = openReceivingSession(receiptState, p.id, finishCtx);
  await dialog.querySelector("[data-session-finish]").fire("click");
  const recovery = dialog.querySelector("[data-workflow-recovery]");
  assert.equal(receiptState.receiptPlans[0].receiving.status, "open");
  assert.deepEqual(receiptState.receiptPlans[0].receiving.scans, originalScans);
  assert.equal(recovery.hidden, false);
  assert.ok(recovery.querySelector("[data-session-retry]"));
  assert.equal(loadWorkflowPending(receiptState, p.id).payload.id, finishCalls[0].id);
  await dialog.querySelector("[data-session-finish]").fire("click");
  assert.deepEqual(finishCalls[1], finishCalls[0]);
  assert.equal(receiptState.receiptPlans[0].receiving.status, "completed");
  assert.deepEqual(receiptState.receiptPlans[0].receiving.scans, originalScans);
  assert.equal(loadWorkflowPending(receiptState, p.id), null);
  assert.equal(recovery.hidden, true);
  assert.equal(recovery.querySelector("[data-session-retry]"), null);
  assert.equal(dialog.querySelector("[data-session-finish]"), null);
  dialog.close();
}
// Use the normal modal handlers to switch costs, build two rates and restore a legacy draft.
{
  const lots = ["A", "B", "reserved"].map((id, i) => ({
    id,
    productId: "fruit",
    storeId: "wh",
    quality: "ready",
    receivedKg: 10,
    receivedPieces: 5,
    kg: 3,
    pieces: 1,
    unitCost: 50000 + i * 10000,
  }));
  const state = {
    ...s,
    outboundBatchVersion: 126,
    lots,
    fruitUnits: lots.map((l) => ({
      lotId: l.id,
      barcode: l.id,
      grams: 3000,
      status: "available",
      storeId: "wh",
    })),
    outboundOrders: [{ id: "other", status: "ready", items: [{ barcode: "reserved" }] }],
  };
  const bo = {
    ...ctx,
    getState: () => state,
    workspace: "backoffice",
    modal: (...args) => {
      const d = ctx.modal(...args);
      const form = d.querySelector("form");
      Object.defineProperty(form, "elements", {
        value: Object.assign(
          Object.fromEntries(form.querySelectorAll("[name]").map((el) => [el.name, el])),
          { namedItem: (name) => form.querySelector(`[name="${name}"]`) },
        ),
      });
      return d;
    },
    mutate: async (action, payload) => calls.push([action, payload]),
  };
  assert.equal(openOutboundForm(state, "wh", ctx), undefined);
  const dialog = openOutboundForm(state, "wh", bo);
  const row = (i) => dialog.querySelector(`[data-rate-row="${i}"]`);
  const field = async (el, selector, value, event = "change") => {
    const input = el.querySelector(selector);
    input.value = value;
    await input.fire(event);
  };
  assert.deepEqual(
    row(0)
      .querySelector("[data-rate-batch]")
      .options.map((x) => x.value),
    ["", "A", "B"],
  );
  await field(row(0), "[data-rate-batch]", "B");
  assert.match(row(0).querySelector("[data-batch-cost]").textContent, /120\.000/);
  await field(row(0), "[data-rate-price]", "120000", "input");
  await field(row(0), "[data-rate-batch]", "A");
  assert.match(row(0).querySelector("[data-batch-cost]").textContent, /50\.000/);
  assert.equal(row(0).querySelector("[data-rate-price]").value, "");
  await field(row(0), "[data-rate-price]", "80000", "input");
  await dialog.querySelector("[data-rate-add]").fire("click");
  assert.deepEqual(
    row(1)
      .querySelector("[data-rate-batch]")
      .options.map((x) => x.value),
    ["", "B"],
  );
  await field(row(1), "[data-rate-batch]", "B");
  await field(row(1), "[data-rate-unit]", "butir");
  await field(row(1), "[data-rate-price]", "150000", "input");
  await dialog.querySelector("form").fire("submit");
  assert.deepEqual(calls.at(-1)[1].rates, [
    { productId: "fruit", sourceLotId: "A", unit: "kg", price: 80000 },
    { productId: "fruit", sourceLotId: "B", unit: "butir", price: 150000 },
  ]);
  state.outboundBatchVersion = 131;
  state.products = [
    ...state.products,
    { id: "susu", name: "Susu", stockUnit: "ml", itemType: "raw" },
  ];
  state.unitLots = [
    { id: "milk", productId: "susu", storeId: "wh", unit: "ml", qty: 100, unitCost: 200 },
    {
      id: "old",
      productId: "susu",
      storeId: "wh",
      unit: "ml",
      qty: 20,
      expiry: "2000-01-01",
    },
    { id: "branch", productId: "susu", storeId: "shop", unit: "ml", qty: 50 },
  ];
  state.outboundOrders.push({
    id: "reserved-unit",
    status: "approved",
    items: [],
    rates: [{ kind: "unit", sourceLotId: "milk", qty: 10.5 }],
  });
  const mixed = openOutboundForm(state, "wh", bo);
  const mr = (i) => mixed.querySelector(`[data-rate-row="${i}"]`);
  await field(mr(0), "[data-rate-batch]", "A");
  await field(mr(0), "[data-rate-price]", "70000", "input");
  await mixed.querySelector("[data-rate-add]").fire("click");
  await field(mr(1), "[data-rate-product]", "susu");
  assert.deepEqual(
    mr(1)
      .querySelector("[data-rate-batch]")
      .options.map((x) => x.value),
    ["", "milk"],
  );
  await field(mr(1), "[data-rate-batch]", "milk");
  const preview = mr(1).querySelector("[data-batch-cost]").textContent;
  for (const text of ["Modal/ml", "200", "89,5 ml"]) assert.ok(preview.includes(text));
  await field(mr(1), "[data-rate-qty]", "12.5", "input");
  await field(mr(1), "[data-rate-price]", "250", "input");
  await mixed.querySelector("form").fire("submit");
  assert.deepEqual(calls.at(-1)[1].rates[1], {
    kind: "unit",
    sourceLotId: "milk",
    productId: "susu",
    unit: "ml",
    qty: 12.5,
    price: 250,
  });
  const only = openOutboundForm(
    { ...state, products: state.products.filter((p) => p.id === "susu") },
    "wh",
    bo,
  );
  assert.ok(only.querySelector("[data-rate-qty]"));
  only.close();
  const unitOrder = {
    id: "milk-shipment",
    status: "packing",
    kind: "transfer",
    rates: [calls.at(-1)[1].rates[1]],
    items: [],
    revision: 7,
  };
  state.outboundOrders.push(unitOrder);
  const warehouse = { ...bo, workspace: "warehouse" };
  const detail = openOutbound(state, unitOrder.id, warehouse);
  assert.ok(!detail.querySelector("[data-outbound-code]"));
  await detail.querySelector("[data-outbound-ready]").fire("click");
  const count = adapter.latest;
  count.querySelector("[data-packed-lot]").value = "12.5";
  await count.querySelector("form").fire("submit");
  assert.equal(calls.at(-1)[0], "outbound_ready");
  assert.deepEqual(calls.at(-1)[1].unitCounts, { milk: "12.5" });
  adapter.latest.close();
  const legacy = openOutboundForm(state, "wh", bo, {
    id: "legacy",
    rates: [{ productId: "fruit", unit: "kg", price: 90000 }],
    items: ["B", "A", "B"].map((sourceLotId) => ({ productId: "fruit", sourceLotId })),
  });
  assert.deepEqual(
    legacy.querySelectorAll("[data-rate-batch]").map((el) => el.value),
    ["B", "A"],
  );
  legacy.close();
  const branchState = {
    ...state,
    branchStockVersion: 132,
    locations: [
      ...state.locations,
      { id: "shop", name: "Cabang", locationType: "store" },
    ],
    lots: state.lots.map((lot) => ({ ...lot, storeId: "shop" })),
    fruitUnits: state.fruitUnits.map((unit) => ({ ...unit, storeId: "shop" })),
  };
  const branchCtx = { ...bo, getState: () => branchState };
  const branch = openOutboundForm(branchState, "shop", branchCtx, undefined, "wholesale");
  assert.equal(branch.querySelector('[name="sourceId"]').value, "shop");
  assert.equal(branch.querySelector('[name="kind"]').value, "wholesale");
  assert.deepEqual(
    branch.querySelector("[data-rate-product]").options.map((option) => option.value),
    ["fruit"],
  );
  branch.close();
  branchState.wholesaleUnitVersion = 161;
  branchState.unitLots.find((lot) => lot.id === "branch").unitCost = 200;
  const wholesaleUnit = openOutboundForm(
    branchState,
    "shop",
    branchCtx,
    undefined,
    "wholesale",
  );
  const unitRow = () => wholesaleUnit.querySelector('[data-rate-row="0"]');
  assert(
    wholesaleUnit
      .querySelector("[data-rate-product]")
      .options.some((option) => option.value === "susu"),
  );
  await field(unitRow(), "[data-rate-product]", "susu");
  await field(unitRow(), "[data-rate-batch]", "branch");
  assert.match(
    unitRow().querySelector("[data-batch-cost]").textContent,
    /Modal\/ml.*200/s,
  );
  await field(unitRow(), "[data-rate-qty]", "12.5", "input");
  await field(unitRow(), "[data-rate-price]", "250", "input");
  await wholesaleUnit.querySelector("form").fire("submit");
  assert.equal(calls.at(-1)[1].kind, "wholesale");
  assert.deepEqual(calls.at(-1)[1].rates, [
    {
      kind: "unit",
      sourceLotId: "branch",
      productId: "susu",
      unit: "ml",
      qty: 12.5,
      price: 250,
    },
  ]);
  wholesaleUnit.close();
  const branchEdit = openOutboundForm(branchState, "shop", branchCtx, {
    id: "branch-note",
    sourceId: "shop",
    kind: "wholesale",
    rates: [{ productId: "fruit", sourceLotId: "A", unit: "kg", price: 90000 }],
    items: [],
  });
  assert.equal(branchEdit.querySelector('[name="sourceId"]').disabled, true);
  branchEdit.close();
  const historicalEdit = openOutboundForm(branchState, "wh", branchCtx, {
    id: "warehouse-note",
    sourceId: "wh",
    kind: "wholesale",
    rates: [{ productId: "fruit", sourceLotId: "A", unit: "kg", price: 90000 }],
    items: [],
  });
  assert.equal(historicalEdit.querySelector('[name="sourceId"]'), null);
  assert.equal(historicalEdit.querySelector('[name="kind"]').value, "wholesale");
  historicalEdit.close();
  const branchReady = {
    id: "branch-ready",
    sourceId: "shop",
    kind: "wholesale",
    status: "ready",
    revision: 2,
    rates: [{ productId: "fruit", sourceLotId: "A", unit: "kg", price: 90000 }],
    items: [{ barcode: "A", productId: "fruit", grams: 2000 }],
    lines: [],
    total: 180000,
    paid: 0,
    paymentMode: "pending",
    buyer: { name: "Pembeli fixture" },
    collectionAccount: "branch",
    collectionStoreId: "shop",
  };
  branchState.outboundOrders.push(branchReady);
  const readyDialog = openOutbound(branchState, branchReady.id, branchCtx);
  await readyDialog.querySelector("[data-outbound-issue]").fire("click");
  const issue = adapter.latest;
  const paymentMode = issue.querySelector("[data-wholesale-payment-mode]");
  assert.equal(paymentMode.value, "pending");
  const fields = issue.querySelectorAll(
    "[data-wholesale-payment-details] input,[data-wholesale-payment-details] select",
  );
  assert(fields.length > 0);
  assert(fields.every((input) => input.disabled));
  const recipient = issue.querySelector("[data-wholesale-recipient]");
  assert.equal(recipient.querySelector("b").textContent, "Cabang");
  assert.match(recipient.textContent, /ikut setoran ke PT\. Altara Rasa Nusantara/);
  paymentMode.value = "paid";
  await paymentMode.fire("change");
  assert(fields.every((input) => !input.disabled));
  issue.querySelector('[name="reference"]').value = "Bukti fixture";
  issue.querySelector('[name="paymentConfirmed"]').checked = true;
  await issue.querySelector("form").fire("submit");
  assert.equal(calls.at(-1)[0], "outbound_issue");
  assert.equal(calls.at(-1)[1].paymentMode, "paid");
  assert.equal(calls.at(-1)[1].paymentConfirmed, true);
  assert.equal(calls.at(-1)[1].reference, "Bukti fixture");
  adapter.latest.close();
}
const viewOnly = openReceivingSession(s, "plan", ctx, true);
assert.equal(viewOnly.querySelector(".modal-actions"), null);
viewOnly.close();
let d = openReceivingSession(s, "plan", ctx);
assert(d.querySelector("[data-session-code]"));
assert(!d.textContent.includes("500.000"));
const footerButtons = () =>
  d.querySelectorAll(".modal-actions button").map((button) => button.textContent);
assert.deepEqual(footerButtons(), ["Jeda", "Selesaikan penerimaan"]);
assert(!d.querySelector("[data-receiving-session] [data-session-finish]"));
await d.querySelector(".modal-actions [data-session-pause]").fire("click");
assert.equal(s.receiptPlans[0].receiving.status, "paused");
assert(!d.querySelector("[data-session-code]"));
assert.deepEqual(footerButtons(), ["Lanjutkan"]);
await d.querySelector(".modal-actions [data-session-resume]").fire("click");
assert.equal(s.receiptPlans[0].receiving.status, "open");
assert.deepEqual(footerButtons(), ["Jeda", "Selesaikan penerimaan"]);
approveDecision = false;
await d.querySelector(".modal-actions [data-session-finish]").fire("click");
assert.equal(s.receiptPlans[0].receiving.status, "open");
approveDecision = true;
await d.querySelector(".modal-actions [data-session-finish]").fire("click");
assert.equal(s.receiptPlans[0].receiving.status, "completed");
assert(!d.querySelector("[data-session-code]"));
assert.equal(d.querySelector(".modal-actions"), null);
d.close();
d = openSupplierNote(s, s.receiptPlans[0], { ...ctx, workspace: "backoffice" });
assert(d.querySelector("[data-expected-edit]"));
assert(d.querySelector("[data-receipt-reopen]"));
assert(d.textContent.includes("80%"));
assert.equal(d.querySelectorAll("script,img").length, 0);
const o = {
  id: "out",
  kind: "wholesale",
  invoiceNo: "INV-114",
  deliveryNo: "SJ-114",
  createdAt: "2026-11-16T00:00:00Z",
  status: "approved",
  sourceId: "wh",
  origin: { name: "Gudang" },
  destination: { name: "<img src=x>" },
  buyer: { name: "<img src=x>" },
  carrier: "Kurir",
  rates: [{ productId: "fruit", unit: "kg", price: 90000 }],
  lines: [
    {
      kind: "fruit",
      productId: "fruit",
      productName: "Monthong",
      sourceLotId: "lot",
      kg: 2,
      pieces: 1,
      unit: "kg",
      price: 90000,
      total: 180000,
    },
  ],
  items: [{ barcode: request.barcode, grams: 2000, productId: "fruit" }],
  total: 180000,
  paid: 0,
  paymentMode: "pending",
};
s = applySupplyResponse(s, { supplyDelta: true, outbound: o, event: { id: "event2" } });
assert.equal(s.receiptPlans.length, 1);
assert.equal(s.outboundOrders.length, 1);
assert(!outboundPage(s, "wh", "warehouse").includes("180.000"));
assert(outboundPage(s, "wh", "backoffice").includes("180.000"));
assert(transferDocument(o, "invoice").includes("INVOICE WHOLESALE"));
assert(!transferDocument(o, "delivery").includes("180.000"));
assert(!transferDocument(o).includes("<img src=x>"));
const delta = applySupplyResponse(s, {
  supplyDelta: true,
  planId: "plan",
  receiving: {
    status: "open",
    revision: 9,
    scanChanges: [{ barcode: "new", productId: "fruit", grams: 1000 }],
    removedBarcode: null,
  },
  event: { id: "delta" },
});
assert.equal(delta.receiptPlans[0].receiving.scans.length, 2);
const removed = applySupplyResponse(delta, {
  supplyDelta: true,
  planId: "plan",
  receiving: { status: "open", revision: 10, scanChanges: [], removedBarcode: "new" },
  event: { id: "delta2" },
});
assert.equal(removed.receiptPlans[0].receiving.scans.length, 1);
const outDelta = applySupplyResponse(s, {
  supplyDelta: true,
  outbound: { ...o, itemsDelta: true, items: [{ barcode: "new-out", grams: 3000 }] },
  event: { id: "delta3" },
});
assert.equal(outDelta.outboundOrders[0].items.length, 2);
clearWorkflowPending(s, "plan", storage);
assert(renders > 0);
console.log(
  "PASS workflow UI/model: expected vs actual variance, unknown/excess weights, role/workspace privacy, durable retry identity, user isolation, pause/resume/finish controls, office reopening, escaped invoices and delta merging.",
);

const handoff = {
  ...s,
  access: { stock: true, receive: true },
  branchNoteVersion: 135,
  branchNotes: ["packing", "ready", "approved", "dispatched", "cancelled"].map(
    (status) => ({ sourceId: "a", targetId: "b", status }),
  ),
  transfers: [
    { targetId: "b", status: "in_transit" },
    { targetId: "b", status: "received" },
  ],
};
assert.deepEqual(
  pendingWorkItems(handoff, "a", "store").map(([, , count]) => count),
  [1, 1, 0],
);
assert.deepEqual(
  pendingWorkItems(handoff, "b", "store").map(([, , count]) => count),
  [0, 0, 1],
);
assert.deepEqual(
  pendingWorkItems(handoff, "b", "backoffice")
    .find(([view]) => view === "transfers")
    .slice(0, 3),
  ["transfers", "Transfer menunggu persetujuan", 1],
);
const order = {
  store_id: "a",
  status: "queued",
  payment_status: "paid",
  lines: [{ itemType: "direct" }],
};
assert.deepEqual(
  serviceOrders(
    {
      orders: [
        order,
        { ...order, id: "meal", lines: [{ itemType: "recipe" }] },
        { ...order, id: "ready", status: "ready" },
        { ...order, status: "ready", payment_status: "pending" },
        { ...order, store_id: "b", status: "ready" },
      ],
    },
    "a",
  ).map((o) => o.id),
  ["meal", "ready"],
);
