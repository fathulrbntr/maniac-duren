import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveResetRetry,
  pendingRetry,
  prepareRetry,
  reconcileRetry,
  resetRetryArchive,
  retryStatus,
  setRetryScope,
  withRetryLock,
} from "../pos/sistem/retry.mjs";
import { loadWorkflowPending, saveWorkflow } from "../pos/sistem/warehouse-workflow.mjs";

const prefix = "maniac-pos-pending-operation-v1:";
function storage() {
  const data = new Map();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}
function setup(scope = "epoch:cashier") {
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks: { request: async (name, _options, callback) => callback({ name }) } },
  });
  setRetryScope(scope);
  return globalThis.localStorage;
}
const order = (id = "original") => ({
  id,
  storeId: "branch",
  paid: 50000,
  lines: [{ barcode: "000013007", qty: 1 }],
});

test("the server epoch is durable before dispatch and never replaced on retry", () => {
  setup();
  const original = prepareRetry("order_create", order(), { dataEpoch: "epoch-a" });
  assert.equal(original.dataEpoch, "epoch-a");
  assert.equal(pendingRetry().payload.dataEpoch, "epoch-a");
  assert.deepEqual(
    prepareRetry("order_create", order("different-id"), { dataEpoch: "epoch-a" }),
    original,
  );
  assert.throws(
    () => prepareRetry("order_create", original, { dataEpoch: "epoch-b" }),
    /direset/,
  );
  assert.equal(pendingRetry().payload.dataEpoch, "epoch-a");
  assert.equal(
    reconcileRetry({ dataEpoch: "epoch-b", orders: [{ id: "original" }] }),
    false,
    "An ID in a new dataset must not confirm an earlier payment",
  );
});

test("pre-reset pending is archived durably, visibly, without claiming it succeeded", async () => {
  const disk = setup();
  const original = prepareRetry("order_create", order(), { dataEpoch: "epoch-a" });
  assert.throws(() => archiveResetRetry({ dataEpoch: "epoch-b" }), /penguncian/);
  assert.equal(await withRetryLock(() => archiveResetRetry({})), false);
  assert.equal(
    await withRetryLock(() => archiveResetRetry({ dataEpoch: "epoch-a" })),
    false,
  );
  assert.equal(
    await withRetryLock(() => archiveResetRetry({ dataEpoch: "epoch-b" })),
    true,
  );
  assert.equal(pendingRetry(), null);
  assert.equal(retryStatus().archivedCount, 1);
  assert.deepEqual(resetRetryArchive()[0].payload, original);
  assert.equal(resetRetryArchive()[0].resetEpoch, "epoch-b");
  const marker = JSON.parse(disk.getItem(prefix + "epoch:cashier"));
  assert.equal(marker.archivedId, "original");
  assert.equal(marker.settledId, undefined);
  setRetryScope("epoch:cashier");
  assert.equal(pendingRetry(), null);
  assert.equal(retryStatus().archivedCount, 1);
  const fresh = prepareRetry("order_create", order("fresh"), { dataEpoch: "epoch-b" });
  assert.equal(fresh.dataEpoch, "epoch-b");
  assert.equal(resetRetryArchive()[0].payload.lines[0].barcode, "000013007");
  setRetryScope("epoch:other-user");
  assert.deepEqual(resetRetryArchive(), []);
  assert.equal(
    await withRetryLock(() =>
      archiveResetRetry({ dataEpoch: "epoch-c" }, { scope: "epoch:cashier" }),
    ),
    false,
  );
});

test("legacy operations without an epoch are retained and never upgraded after reset", async () => {
  setup();
  prepareRetry("sale", order());
  assert.throws(() => prepareRetry("sale", order(), { dataEpoch: "active" }), /direset/);
  assert.equal(
    await withRetryLock(() => archiveResetRetry({ dataEpoch: "active" })),
    true,
  );
  assert.equal(resetRetryArchive()[0].payload.dataEpoch, undefined);
  assert.equal(resetRetryArchive()[0].action, "sale");
});

test("archive write/readback failures leave the exact original pending journal intact", async () => {
  for (const failure of ["archive-write", "archive-silent", "marker-write"]) {
    const disk = setup();
    prepareRetry("order_create", order(), { dataEpoch: "before" });
    const raw = disk.getItem(prefix + "epoch:cashier");
    const write = disk.setItem;
    disk.setItem = (key, value) => {
      if (key.endsWith(":reset-archive") && failure.startsWith("archive")) {
        if (failure === "archive-write") throw Error("quota");
        return;
      }
      if (key === prefix + "epoch:cashier" && failure === "marker-write")
        throw Error("quota");
      write(key, value);
    };
    await assert.rejects(
      withRetryLock(() => archiveResetRetry({ dataEpoch: "after" })),
      /Catatan transaksi/,
    );
    assert.equal(disk.getItem(prefix + "epoch:cashier"), raw);
    assert.equal(pendingRetry().id, "original");
  }
});

test("stock opname mutations use durable same-ID retries", () => {
  for (const action of ["create", "count", "submit", "approve", "cancel"]) {
    setup();
    const payload = { id: action, sessionId: "opname", expectedRevision: 1 };
    prepareRetry("stock_opname_" + action, payload, { dataEpoch: "current" });
    setRetryScope("epoch:cashier");
    assert.equal(pendingRetry().id, action);
    assert.equal(
      prepareRetry(
        "stock_opname_" + action,
        { ...payload, id: "retry" },
        { dataEpoch: "current" },
      ).id,
      action,
    );
  }
});

test("secondary warehouse journals bind their epoch before saving and cannot replay older data", async () => {
  const disk = setup();
  const before = { me: { id: "user" }, dataEpoch: "before" };
  const payload = { id: "receipt", planId: "plan", barcode: "000013007" };
  let calls = 0;
  const ctx = {
    mutate: async (_action, sent) => {
      calls++;
      assert.equal(sent.dataEpoch, "before");
      assert.equal(loadWorkflowPending(before, "plan", disk).payload.dataEpoch, "before");
      throw Error("connection lost");
    },
  };
  await assert.rejects(
    saveWorkflow(before, "plan", ctx, "receipt_scan", payload, disk),
    /connection lost/,
  );
  assert.equal(calls, 1);
  const retained = loadWorkflowPending(before, "plan", disk);
  await assert.rejects(
    saveWorkflow(
      { ...before, dataEpoch: "after" },
      "plan",
      ctx,
      retained.action,
      retained.payload,
      disk,
    ),
    /sebelum reset/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(loadWorkflowPending(before, "plan", disk), retained);
});
