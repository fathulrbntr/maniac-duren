import assert from "node:assert/strict";
import { test } from "node:test";
import { commitMutation } from "../pos/data/mutations.mjs";

const barcode = "92010212260000010001002000";
const snapshot = () => ({
  me: { id: "employee-a", userId: "account-a" },
  stores: [{ id: "store-a" }],
  products: [{ id: "fruit" }],
  lots: [],
  orders: [],
  unitLots: [],
  receiptPlans: [{ id: "plan-a", receiving: { status: "open", revision: 1, scans: [] } }],
  outboundOrders: [
    { id: "outbound-a", status: "packing", revision: 1, lines: [], items: [] },
  ],
  transfers: [{ id: "transfer-a", items: [{ barcode, scannedAt: null }] }],
  supplyEvents: [],
});

async function mustRemainUncertain(state, action, payload, response) {
  const before = structuredClone(state);
  let acknowledged = false;
  await assert.rejects(
    commitMutation(state, action, payload, async () => response).then(() => {
      acknowledged = true;
    }),
    (error) => {
      assert.match(error.message, /Respons penyimpanan belum lengkap/);
      assert.notEqual(error.definitive, true);
      return true;
    },
  );
  assert.equal(acknowledged, false, "A caller must not settle an invalid response");
  assert.deepEqual(state, before, "Validation must not alter the previous state");
}

test("HTTP success with incomplete JSON cannot acknowledge a mutation", async () => {
  const state = snapshot();
  for (const response of [
    null,
    undefined,
    [],
    true,
    "saved",
    {},
    { message: "ok" },
    { stores: [], products: [] },
    { ...state, me: {} },
    { ...state, stores: {} },
    { ...state, products: null },
    { ...state, orders: undefined },
    { ...state, lots: null },
    { ...state, unitLots: {} },
  ])
    await mustRemainUncertain(state, "order_create", { id: "operation" }, response);
});

test("Full-state acknowledgment must belong to the current employee and account", async () => {
  const state = snapshot();
  for (const me of [
    { id: "employee-b", userId: "account-a" },
    { id: "employee-a", userId: "account-b" },
    { id: "employee-a" },
  ])
    await mustRemainUncertain(state, "order_pay", { id: "payment" }, { ...state, me });
  const oldIdentity = { ...state, me: { id: "employee-a" } };
  await mustRemainUncertain(
    oldIdentity,
    "order_create",
    { id: "operation" },
    { ...state, me: { id: "employee-b" } },
  );
});

test("Valid full-state responses keep identity, endpoint and payload unchanged", async () => {
  const state = snapshot(),
    before = structuredClone(state),
    response = { ...snapshot(), orders: [{ id: "operation" }] },
    payload = { id: "operation", lines: [{ productId: "fruit", qty: 1 }] };
  const calls = [];
  const request = async (path, body) => {
    calls.push({ path, body });
    return response;
  };
  for (const action of ["order_create", "receipt_batch", "receipt_finish"])
    assert.equal(await commitMutation(state, action, payload, request), response);
  assert.deepEqual(calls, [
    { path: "/rest/v1/rpc/pos_mutate_027", body: { action: "order_create", payload } },
    { path: "/rest/v1/rpc/pos_receive_shipment", body: { payload } },
    {
      path: "/rest/v1/rpc/pos_warehouse_mutate",
      body: { action: "receipt_finish", payload },
    },
  ]);
  assert.deepEqual(state, before);
  const minimum = { me: { id: "employee-a" }, stores: [], products: [] };
  assert.equal(
    await commitMutation(minimum, "master", { id: "entity" }, async () => minimum),
    minimum,
    "Optional full-state fields are not a new requirement",
  );
});

const receiptDelta = () => ({
  supplyDelta: true,
  planId: "plan-a",
  receiving: {
    status: "open",
    revision: 2,
    scanChanges: [{ barcode, productId: "fruit", grams: 2000 }],
    removedBarcode: null,
  },
  event: { id: "scan-operation", action: "receipt_scan" },
});

test("Receipt deltas acknowledge the same operation and update only their document", async () => {
  const state = snapshot(),
    before = structuredClone(state),
    payload = { id: "scan-operation", planId: "plan-a", barcode },
    response = receiptDelta();
  const next = await commitMutation(state, "receipt_scan", payload, async () => response);
  assert.equal(next.receiptPlans[0].receiving.revision, 2);
  assert.deepEqual(next.receiptPlans[0].receiving.scans, response.receiving.scanChanges);
  assert.equal(next.supplyEvents[0].id, payload.id);
  assert.deepEqual(state, before);
});

test("Incomplete, wrong-document or wrong-operation receipt deltas remain unresolved", async () => {
  const state = snapshot(),
    payload = { id: "scan-operation", planId: "plan-a", barcode },
    valid = receiptDelta();
  for (const response of [
    { supplyDelta: true },
    { ...valid, supplyDelta: "true" },
    { ...valid, warehouseDelta: true },
    { ...valid, event: null },
    { ...valid, event: { id: "other-operation", action: "receipt_scan" } },
    { ...valid, event: { id: payload.id, action: "receipt_finish" } },
    { ...valid, planId: "unknown-plan" },
    { ...valid, receiving: null },
    { ...valid, receiving: { ...valid.receiving, revision: undefined } },
    { ...valid, receiving: { ...valid.receiving, scanChanges: [{}] } },
    { ...valid, receiving: { ...valid.receiving, scanChanges: {} } },
    { ...valid, outbound: { id: "outbound-a" } },
  ])
    await mustRemainUncertain(state, "receipt_scan", payload, response);
  await mustRemainUncertain(state, "order_create", payload, valid);
});

test("Outbound scan and complete-document deltas preserve real response shapes", async () => {
  const state = snapshot(),
    before = structuredClone(state),
    payload = { id: "outbound-operation", orderId: "outbound-a" };
  for (const itemsDelta of [true, undefined]) {
    const response = {
      supplyDelta: true,
      outbound: {
        ...state.outboundOrders[0],
        revision: 2,
        itemsDelta,
        items: [{ barcode, productId: "fruit", grams: 2000 }],
      },
      event: { id: payload.id, action: "outbound_scan" },
    };
    const next = await commitMutation(
      state,
      "outbound_scan",
      payload,
      async () => response,
    );
    assert.equal(next.outboundOrders[0].items[0].barcode, barcode);
    assert.equal(next.outboundOrders[0].revision, 2);
    assert.deepEqual(state, before);
    for (const outbound of [
      null,
      { ...response.outbound, id: "other-document" },
      { ...response.outbound, items: null },
      { ...response.outbound, items: [{}] },
      { ...response.outbound, lines: null },
      { ...response.outbound, status: null },
    ])
      await mustRemainUncertain(state, "outbound_scan", payload, {
        ...response,
        outbound,
      });
  }
});

test("Warehouse scan deltas require their transfer, labels and matching event", async () => {
  const state = snapshot(),
    before = structuredClone(state),
    payload = { id: "transfer-operation", transferId: "transfer-a" },
    response = {
      warehouseDelta: true,
      transferId: payload.transferId,
      scans: [{ barcode, scannedAt: "2026-12-02T12:00:00Z" }],
      event: { id: payload.id, action: "transfer_scan", transferId: payload.transferId },
    };
  const next = await commitMutation(
    state,
    "transfer_scan",
    payload,
    async () => response,
  );
  assert.equal(next.transfers[0].items[0].scannedAt, response.scans[0].scannedAt);
  assert.deepEqual(state, before);
  for (const invalid of [
    { ...response, transferId: "unknown-transfer" },
    { ...response, scans: null },
    { ...response, scans: [{}] },
    { ...response, scans: [{ barcode }] },
    { ...response, event: { id: payload.id, action: "transfer_receive" } },
    { ...response, event: { ...response.event, id: "other-operation" } },
  ])
    await mustRemainUncertain(state, "transfer_scan", payload, invalid);
});

test("Transport and database failures are passed through without changing certainty", async () => {
  const state = snapshot(),
    failure = Object.assign(Error("Ditolak database"), { definitive: true });
  await assert.rejects(
    commitMutation(state, "order_create", { id: "operation" }, async () => {
      throw failure;
    }),
    (error) => error === failure,
  );
});

test("Compact checkout acknowledgements must match operation, account, epoch and order", async () => {
  const state = snapshot();
  const payload = {
    id: "checkout-a",
    storeId: "store-a",
    dataEpoch: "epoch-a",
    checkoutTerminalId: "device-a",
  };
  const response = {
    checkoutDelta: true,
    checkoutVersion: 149,
    operationId: payload.id,
    action: "order_create",
    me: state.me,
    dataEpoch: payload.dataEpoch,
    order: {
      id: payload.id,
      store_id: payload.storeId,
      total: 100000,
      paid: 100000,
      lines: [],
    },
  };
  let call;
  assert.equal(
    await commitMutation(state, "order_create", payload, async (path, body) => {
      call = { path, body };
      return response;
    }),
    response,
  );
  assert.deepEqual(call, {
    path: "/rest/v1/rpc/pos_checkout_commit",
    body: { action: "order_create", payload },
  });
  for (const invalid of [
    { ...response, operationId: "different" },
    { ...response, action: "order_pay" },
    { ...response, dataEpoch: "older" },
    { ...response, me: { ...state.me, userId: "other-account" } },
    { ...response, checkoutTerminalDelta: true },
    { ...response, checkoutVersion: 148 },
    { ...response, order: { ...response.order, id: "other-order" } },
    { ...response, order: { ...response.order, store_id: "other-store" } },
    { ...response, order: { ...response.order, total: undefined } },
    { ...response, order: { ...response.order, lines: null } },
    state,
  ])
    await mustRemainUncertain(state, "order_create", payload, invalid);
});

test("Terminal setup acknowledgements cannot confirm another device or a stale release", async () => {
  const state = snapshot();
  const payload = {
    id: "claim-a",
    storeId: "store-a",
    dataEpoch: "epoch-a",
    checkoutTerminalId: "device-a",
  };
  const response = {
    checkoutTerminalDelta: true,
    checkoutVersion: 149,
    operationId: payload.id,
    action: "checkout_terminal_claim",
    storeId: payload.storeId,
    dataEpoch: payload.dataEpoch,
    me: state.me,
    terminal: { storeId: payload.storeId, terminalId: payload.checkoutTerminalId },
  };
  assert.equal(
    await commitMutation(state, response.action, payload, async (path) => {
      assert.equal(path, "/rest/v1/rpc/pos_checkout_terminal_mutate");
      return response;
    }),
    response,
  );
  for (const terminal of [
    null,
    { storeId: "other-store", terminalId: "device-a" },
    { storeId: "store-a", terminalId: "device-b" },
  ])
    await mustRemainUncertain(state, response.action, payload, { ...response, terminal });
  await mustRemainUncertain(state, "checkout_terminal_release", payload, {
    ...response,
    action: "checkout_terminal_release",
  });
  const released = { ...response, action: "checkout_terminal_release", terminal: null };
  assert.equal(
    await commitMutation(state, released.action, payload, async () => released),
    released,
  );
});

test("160 rejection is final only for the matching online operation and account", async () => {
  const state = snapshot();
  const payload = {
    id: "online-sale",
    storeId: "store-a",
    dataEpoch: "current-epoch",
    checkoutTerminalId: "this-device",
    checkoutOnline: true,
  };
  const response = {
    checkoutRejected: true,
    checkoutVersion: 160,
    operationId: payload.id,
    action: "order_create",
    dataEpoch: payload.dataEpoch,
    me: state.me,
    reason: "Stok habis",
  };
  await assert.rejects(
    commitMutation(state, "order_create", payload, async () => response),
    (error) => {
      assert.equal(error.definitive, true);
      assert.equal(error.checkoutRejected, true);
      assert.deepEqual(error.acknowledgement, response);
      return true;
    },
  );
  for (const invalid of [
    { ...response, operationId: "different" },
    { ...response, action: "order_pay" },
    { ...response, dataEpoch: "old-epoch" },
    { ...response, me: { ...state.me, userId: "another-account" } },
    { ...response, reason: "" },
    { ...response, checkoutDelta: true },
  ])
    await mustRemainUncertain(state, "order_create", payload, invalid);
  await mustRemainUncertain(
    state,
    "order_create",
    { ...payload, checkoutOnline: undefined },
    response,
  );
});
