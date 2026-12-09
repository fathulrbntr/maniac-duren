import assert from "node:assert/strict";
import { test } from "node:test";
import { createScanQueue } from "../pos/barang-masuk/scan-queue.mjs";
import {
  scanQueueLocks,
  scanQueueStorage,
  deferred,
} from "./helpers/scan-queue-fixture.mjs";

function fixture(overrides = {}) {
  let sequence = 0,
    revision = 1;
  const sent = [];
  const options = {
    scope: "user:epoch:receipt",
    locks: scanQueueLocks(),
    storage: scanQueueStorage(),
    newId: () => "operation-" + ++sequence,
    prepare: ({ id, code }) => ({
      id,
      barcode: code,
      expectedSessionRevision: revision,
      dataEpoch: "epoch",
    }),
    send: async (payload) => {
      sent.push(payload);
      revision++;
    },
    ...overrides,
  };
  return { options, sent, queue: createScanQueue(options) };
}

test("labels persist immediately during a slow request; FIFO builds revisions only at dispatch", async () => {
  const started = deferred(),
    release = deferred();
  const f = fixture();
  const send = f.options.send;
  f.options.send = async (payload) => {
    if (!f.sent.length) {
      started.resolve();
      await release.promise;
    }
    return send(payload);
  };
  const queue = createScanQueue(f.options);
  await queue.enqueue("000001");
  const flushing = queue.flush();
  await started.promise;
  await queue.enqueue("000002");
  await queue.enqueue("000003");
  assert.equal(queue.status().rows.length, 3);
  assert.equal(createScanQueue(f.options).status().rows.length, 3);
  release.resolve();
  await flushing;
  assert.deepEqual(
    f.sent.map((row) => row.barcode),
    ["000001", "000002", "000003"],
  );
  assert.deepEqual(
    f.sent.map((row) => row.expectedSessionRevision),
    [1, 2, 3],
  );
  assert.equal(queue.status().pending, false);
});

test("ambiguous failure survives reopen and retries the exact payload and ID before next label", async () => {
  let fail = true;
  const attempts = [];
  const f = fixture({
    send: async (payload) => {
      attempts.push(payload);
      if (fail) throw Error("response lost after server commit");
    },
  });
  await f.queue.enqueue("000001");
  await f.queue.enqueue("000002");
  await f.queue.flush();
  assert.equal(attempts.length, 1);
  assert.equal(f.queue.status().rows[0].discardable, false);
  const rejectedId = f.queue.status().rows[0].id;
  await assert.rejects(f.queue.discardRejected(rejectedId), /tidak boleh dihapus/);
  f.queue.close();
  fail = false;
  const reopened = createScanQueue({
    ...f.options,
    prepare: ({ id, code }) => ({ id, barcode: code, expectedSessionRevision: 77 }),
  });
  await reopened.flush();
  assert.equal(attempts.length, 1, "reopening alone does not bypass review");
  await reopened.retry(rejectedId);
  assert.deepEqual(attempts[1], attempts[0]);
  assert.equal(attempts[2].expectedSessionRevision, 77);
  assert.equal(reopened.status().pending, false);
});

test("duplicate captured label shares one operation; two tabs cannot drain simultaneously", async () => {
  const started = deferred(),
    release = deferred();
  const attempts = [];
  const f = fixture({
    send: async (payload) => {
      attempts.push(payload);
      if (attempts.length === 1) {
        started.resolve();
        await release.promise;
      }
    },
  });
  const second = createScanQueue(f.options);
  const one = await f.queue.enqueue("000001");
  const duplicate = await second.enqueue("000001");
  assert.equal(one.id, duplicate.id);
  assert.equal(duplicate.duplicate, true);
  const draining = f.queue.flush();
  await started.promise;
  await second.enqueue("000002");
  const secondDrain = second.flush();
  assert.equal(attempts.length, 1);
  release.resolve();
  await Promise.all([draining, secondDrain]);
  assert.deepEqual(
    attempts.map((row) => row.barcode),
    ["000001", "000002"],
  );
});

test("storage failure prevents dispatch and never acknowledges a captured label", async () => {
  const storage = scanQueueStorage();
  const f = fixture({
    storage: {
      ...storage,
      setItem: () => {
        throw Error("storage full");
      },
    },
  });
  await assert.rejects(f.queue.enqueue("000001"), /storage full/);
  await f.queue.flush();
  assert.equal(f.sent.length, 0);
});

test("closing the session retains unsent labels; confirmed server acknowledgement removes only its entry", async () => {
  const started = deferred(),
    release = deferred();
  const attempts = [];
  let active = true;
  const f = fixture({
    active: () => active,
    send: async (payload) => {
      attempts.push(payload);
      started.resolve();
      await release.promise;
    },
  });
  await f.queue.enqueue("000001");
  await f.queue.enqueue("000002");
  const draining = f.queue.flush();
  await started.promise;
  active = false;
  release.resolve();
  await draining;
  assert.equal(attempts.length, 1);
  const reopened = createScanQueue(f.options);
  assert.deepEqual(
    reopened.status().rows.map((row) => row.code),
    ["000002"],
  );
  assert.equal(
    createScanQueue({ ...f.options, scope: "another-user:epoch:receipt" }).status().rows
      .length,
    0,
  );
});

test("server rejection halts later labels until explicit discard", async () => {
  const attempts = [];
  const f = fixture({
    send: async (payload) => {
      attempts.push(payload.barcode);
      if (payload.barcode === "bad")
        throw Object.assign(Error("Wrong product"), { definitive: true });
    },
  });
  await f.queue.enqueue("bad");
  await f.queue.enqueue("good");
  await f.queue.flush();
  assert.deepEqual(attempts, ["bad"]);
  await f.queue.discardRejected(f.queue.status().rows[0].id);
  assert.deepEqual(attempts, ["bad", "good"]);
});

test("a stale tab cannot retry or discard a different rejected label", async () => {
  const attempts = [];
  const f = fixture({
    send: async (payload) => {
      attempts.push(payload.barcode);
      throw Object.assign(Error("Wrong product"), { definitive: true });
    },
  });
  await f.queue.enqueue("000001");
  await f.queue.enqueue("000002");
  await f.queue.flush();
  const stale = createScanQueue(f.options);
  const rejectedId = stale.status().rows[0].id;

  await f.queue.discardRejected(rejectedId);
  assert.deepEqual(attempts, ["000001", "000002"]);
  await assert.rejects(stale.discardRejected(rejectedId), /Antrean scan berubah/);
  await assert.rejects(stale.retry(rejectedId), /Antrean scan berubah/);

  const reopened = createScanQueue(f.options);
  assert.deepEqual(attempts, ["000001", "000002"]);
  assert.deepEqual(
    reopened.status().rows.map(({ code, error }) => [code, error]),
    [["000002", "Wrong product"]],
  );
});
