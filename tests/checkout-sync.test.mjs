import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { createCheckoutOutbox } from "../pos/cashier/checkout-outbox.mjs";
import { createCheckoutSync } from "../pos/cashier/checkout-sync.mjs";
import { checkoutSnapshotMaxAge } from "../pos/cashier/checkout-local.mjs";
import { commitMutation } from "../pos/data/mutations.mjs";
import { today } from "../pos/sistem/core.mjs";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
function locks() {
  const tails = new Map();
  return {
    request(name, _options, callback) {
      const run = (tails.get(name) || Promise.resolve()).then(callback);
      tails.set(
        name,
        run.catch(() => {}),
      );
      return run;
    },
  };
}
const payload = (id = "one", qty = 1) => ({
  id,
  storeId: "store",
  date: today(),
  payment: "Tunai",
  paid: 10000 * qty,
  lines: [{ productId: "water", price: 10000, qty }],
  tableNo: null,
  note: "",
});
const state = (terminalId) => ({
  checkoutVersion: 149,
  dataEpoch: "epoch-one",
  orderStockVersion: 12,
  cashierShiftVersion: 83,
  paymentMethodsVersion: 143,
  me: { id: "employee", userId: "user", name: "Kasir" },
  access: { sell: true },
  stores: [{ id: "store" }],
  checkoutTerminals: [{ storeId: "store", terminalId }],
  cashierShifts: [
    { id: "shift", storeId: "store", cashierId: "employee", closedAt: null },
  ],
  products: [
    { id: "water", name: "Air", itemType: "direct", stockUnit: "pcs", salePrice: 10000 },
  ],
  orders: [],
  recipes: [],
  lots: [],
  unitLots: [{ id: "lot", productId: "water", storeId: "store", date: today(), qty: 25 }],
  cashierShiftEntries: [],
});
const acknowledgment = (action, p) =>
  action.startsWith("checkout_terminal_")
    ? {
        operationId: p.id,
        action,
        dataEpoch: p.dataEpoch,
        terminal:
          action === "checkout_terminal_claim"
            ? { storeId: p.storeId, terminalId: p.checkoutTerminalId }
            : null,
      }
    : {
        operationId: p.id,
        action,
        dataEpoch: p.dataEpoch,
        order: {
          id: p.orderId || p.id,
          total: p.lines.reduce((sum, line) => sum + line.price * line.qty, 0),
          paid: p.paid,
          payment: p.payment,
          payment_status: "paid",
        },
      };

async function environment(overrides = {}, { initialize = true } = {}) {
  const indexedDB = new IDBFactory(),
    lockManager = locks();
  let clock = Date.now(),
    online = false,
    active = true,
    response = async (action, p) => acknowledgment(action, p);
  const calls = [],
    changes = [],
    statuses = [],
    controllers = [],
    timers = new Map();
  let serial = 0;
  const open = async (extra = {}, account = "user", backend = "backend") => {
    const scope = `${backend}:${account}`;
    const outbox = createCheckoutOutbox({
      scope,
      indexedDB,
      locks: lockManager,
      now: () => clock,
    });
    const controller = createCheckoutSync({
      scope,
      userId: account,
      outbox,
      now: () => clock,
      isCurrent: () => active,
      canSend: () => online,
      send: async (action, p, base) => {
        calls.push({ action, payload: structuredClone(p) });
        return response(action, p, base);
      },
      onChange: (fresh) => changes.push(fresh),
      onStatus: (status) => statuses.push(status),
      channelFactory: () => null,
      setTimer: (callback, delay) => {
        const key = ++serial;
        timers.set(key, { callback, delay });
        return key;
      },
      clearTimer: (key) => timers.delete(key),
      ...overrides,
      ...extra,
    });
    controllers.push(controller);
    const restored = await controller.ready();
    return { controller, outbox, restored };
  };
  const first = await open();
  const initial = state(await first.outbox.deviceId());
  if (initialize) await first.controller.acceptServer(initial);
  return {
    ...first,
    initial,
    indexedDB,
    calls,
    changes,
    statuses,
    timers,
    open,
    online: (value) => {
      online = value;
    },
    active: (value) => {
      active = value;
    },
    advance: (ms) => {
      clock += ms;
    },
    respond: (value) => {
      response = value;
    },
    close: () => controllers.forEach((controller) => controller.close()),
  };
}

test("idle checkout polling preserves live reads and still publishes work from other tabs", async () => {
  const broadcasts = [];
  const env = await environment({
    channelFactory: () => ({ postMessage: (msg) => broadcasts.push(msg), close() {} }),
  });
  try {
    env.online(true);
    const token = await env.controller.captureServerRead();
    const before = env.changes.length;
    await env.controller.flush();
    assert.equal(env.changes.length, before);
    assert.equal(broadcasts.length, 0);
    assert.equal(env.statuses.at(-1).syncing, false);
    const updated = { ...env.initial, branchNotes: [{ status: "ready" }] };
    assert(await env.controller.acceptServer(updated, { token }));
    assert.deepEqual(env.changes.at(-1).branchNotes, updated.branchNotes);
    const other = await env.open({ channelFactory: () => null });
    await other.controller.acceptServer({ ...updated, branchNotes: [] });
    await env.controller.flush();
    assert.deepEqual(env.changes.at(-1).branchNotes, []);
    await other.controller.submit("order_create", payload("other-tab"));
    await env.controller.flush();
    assert.equal(env.calls.length, 1);
    assert.equal(env.calls[0].payload.id, "other-tab");
    assert.equal(env.controller.status().records[0].status, "synced");
    const sent = env.changes.length;
    await env.controller.flush();
    assert.equal(env.changes.length, sent);
    assert.equal(env.calls.length, 1);
  } finally {
    env.close();
  }
});

test("another account cannot release a device while its previous cashier has pending sales", async () => {
  const env = await environment();
  try {
    await env.controller.submit("order_create", payload("previous-cashier"));
    const next = await env.open({}, "next-user");
    const fresh = state(await next.outbox.deviceId());
    fresh.me = { id: "next-employee", userId: "next-user", name: "Kasir Berikutnya" };
    fresh.cashierShifts[0].cashierId = fresh.me.id;
    await next.controller.acceptServer(fresh);
    assert.deepEqual(next.controller.status().records, []);
    env.online(true);
    await assert.rejects(next.controller.claim("store", true), /transaksi tertunda/);
    assert.equal(env.calls.length, 0, "release must not reach the server");
    assert.equal((await env.outbox.list())[0].status, "pending");
    await env.controller.flush();
    await next.controller.claim("store", true);
    assert.equal(env.calls.at(-1).action, "checkout_terminal_release");
  } finally {
    env.close();
  }
});

test(
  "device release waits for a durable checkout already saving under another account",
  { timeout: 4000 },
  async () => {
    const env = await environment();
    try {
      const next = await env.open({}, "next-user");
      const fresh = state(await next.outbox.deviceId());
      fresh.me = { id: "next-employee", userId: "next-user", name: "Kasir Berikutnya" };
      fresh.cashierShifts[0].cashierId = fresh.me.id;
      await next.controller.acceptServer(fresh);
      const started = deferred(),
        release = deferred();
      const enqueue = env.outbox.enqueue;
      env.outbox.enqueue = async (...args) => {
        started.resolve();
        await release.promise;
        return enqueue(...args);
      };
      const saving = env.controller.submit(
        "order_create",
        payload("finishing-old-session"),
      );
      await started.promise;
      env.online(true);
      let released = false;
      const removing = next.controller.claim("store", true).then(
        () => {
          released = true;
        },
        (error) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(released, false);
      assert.equal(env.calls.length, 0);
      release.resolve();
      await saving;
      assert.match((await removing).message, /transaksi tertunda/);
      assert.equal((await env.outbox.list())[0].status, "pending");
    } finally {
      env.close();
    }
  },
);

test("offline checkout reports local success only after durable save and never sends", async () => {
  const env = await environment();
  const started = deferred(),
    release = deferred();
  const enqueue = env.outbox.enqueue;
  env.outbox.enqueue = async (...args) => {
    started.resolve();
    await release.promise;
    return enqueue(...args);
  };
  let completed = false;
  const saving = env.controller.submit("order_create", payload()).then((value) => {
    completed = true;
    return value;
  });
  await started.promise;
  assert.equal(completed, false);
  assert.equal(env.calls.length, 0);
  assert.equal((await env.outbox.list()).length, 0);
  release.resolve();
  assert.deepEqual(await saving, { localSaved: true, id: "one", orderId: "one" });
  assert.equal((await env.outbox.list()).length, 1);
  assert.equal(env.changes.at(-1).orders[0].payment_status, "paid");
  await env.controller.flush();
  assert.equal(env.calls.length, 0);
  env.close();
});

test(
  "a slow sync request does not lock the next customer's local checkout",
  { timeout: 4000 },
  async () => {
    const env = await environment();
    await env.controller.submit("order_create", payload("one"));
    const started = deferred(),
      release = deferred();
    env.respond(async (action, p) => {
      if (p.id === "one") {
        started.resolve();
        await release.promise;
      }
      return acknowledgment(action, p);
    });
    env.online(true);
    const flushing = env.controller.flush();
    await started.promise;
    const saved = await env.controller.submit("order_create", payload("two"));
    assert.equal(saved.localSaved, true);
    assert.equal((await env.outbox.list()).length, 2);
    release.resolve();
    await flushing;
    assert.deepEqual(
      env.calls.map((call) => call.payload.id),
      ["one", "two"],
    );
    assert((await env.outbox.list()).every((row) => row.status === "synced"));
    assert.equal(env.changes.at(-1).unitLots[0].qty, 23);
    env.close();
  },
);

test("same-ID UI retry ignores generated fields but rejects changed contents", async () => {
  const env = await environment();
  const input = payload();
  await env.controller.submit("order_create", input);
  const before = (await env.outbox.list())[0];
  assert.deepEqual(before.payload.checkoutRecipeVersions, {});
  await env.controller.submit("order_create", structuredClone(input));
  await assert.rejects(
    env.controller.submit("order_create", { ...input, paid: 20000 }),
    (error) => error.notSent && /sudah digunakan/.test(error.message),
  );
  assert.deepEqual((await env.outbox.list())[0], before);
  assert.equal((await env.outbox.list()).length, 1);
  env.close();
});

test("upgrading to cash rounding preserves an old pending payload, amount and operation ID", async () => {
  const env = await environment();
  try {
    env.initial.products[0].salePrice = 512321;
    await env.controller.acceptServer(env.initial);
    const input = {
      ...payload("legacy-cash"),
      paid: 600000,
      lines: [{ productId: "water", price: 512321, qty: 1 }],
    };
    await env.controller.submit("order_create", input);
    const before = (await env.outbox.list())[0];
    env.initial.cashRoundingVersion = 153;
    await env.controller.acceptServer(env.initial);
    env.controller.close();
    const reopened = await env.open();
    await reopened.controller.submit("order_create", structuredClone(input));
    const retained = (await reopened.outbox.list())[0];
    assert.deepEqual(retained.payload, before.payload);
    assert.deepEqual(retained.order, before.order);
    assert.equal(retained.order.total, 512321);
    assert.equal(Object.hasOwn(retained.payload, "cashDown500"), false);
    env.online(true);
    await reopened.controller.flush();
    const saved = (await reopened.outbox.list())[0];
    assert.equal(saved.status, "synced");
    assert.equal(env.calls.length, 1);
    assert.deepEqual(env.calls[0].payload, before.payload);
    assert.equal(saved.ack.order.total, 512321);
  } finally {
    env.close();
  }
});

test("a rounded pending receipt survives reload and retries its exact snapshot after timeout", async () => {
  const env = await environment();
  try {
    env.initial.cashRoundingVersion = 153;
    env.initial.products[0].salePrice = 512321;
    await env.controller.acceptServer(env.initial);
    const input = {
      ...payload("rounded-cash"),
      paid: 600000,
      cashDown500: true,
      lines: [{ productId: "water", price: 512321, qty: 1 }],
    };
    await env.controller.submit("order_create", input);
    const before = (await env.outbox.list())[0];
    assert.equal(before.order.total, 512000);
    assert.equal(before.order.cash_rounding, -321);
    env.respond(async () => {
      throw Error("response lost");
    });
    env.online(true);
    await env.controller.flush();
    assert.equal((await env.outbox.list())[0].status, "pending");
    env.controller.close();
    const reopened = await env.open();
    env.initial.products[0].salePrice = 900000;
    await reopened.controller.acceptServer(env.initial);
    await assert.rejects(
      reopened.controller.submit("order_create", { ...input, cashDown500: false }),
      /sudah digunakan/,
    );
    await reopened.controller.submit("order_create", structuredClone(input));
    env.respond(async (action, p) => {
      const ack = acknowledgment(action, p);
      Object.assign(ack.order, {
        total: 512000,
        cash_rounding: -321,
        cash_rounding_rule: "down500",
      });
      return ack;
    });
    await reopened.controller.flush();
    const saved = (await reopened.outbox.list())[0];
    assert.equal(saved.status, "synced");
    assert.deepEqual(saved.payload, before.payload);
    assert.deepEqual(saved.order, before.order);
    assert.equal(env.calls.length, 2);
    assert.deepEqual(env.calls[0].payload, env.calls[1].payload);
    assert.equal((await reopened.outbox.list()).length, 1);
  } finally {
    env.close();
  }
});

test("rounded ACKs must confirm the saved adjustment and rule even if final total matches", async () => {
  for (const fields of [
    {},
    { cash_rounding: 0, cash_rounding_rule: "down500" },
    { cash_rounding: -321 },
    { cash_rounding: -321, cash_rounding_rule: "nearest500" },
  ]) {
    const env = await environment();
    try {
      env.initial.cashRoundingVersion = 153;
      env.initial.products[0].salePrice = 512321;
      await env.controller.acceptServer(env.initial);
      await env.controller.submit("order_create", {
        ...payload("rounded-ack"),
        paid: 600000,
        cashDown500: true,
        lines: [{ productId: "water", price: 512321, qty: 1 }],
      });
      env.respond(async (action, p) => {
        const ack = acknowledgment(action, p);
        Object.assign(ack.order, { total: 512000, ...fields });
        return ack;
      });
      env.online(true);
      await env.controller.flush();
      const saved = (await env.outbox.list())[0];
      assert.equal(saved.status, "review");
      assert.equal(saved.order.cash_rounding, -321);
      assert.equal(saved.order.total, 512000);
      await env.controller.flush();
      assert.equal(env.calls.length, 1);
    } finally {
      env.close();
    }
  }
});

test("session change during queue reload prevents dispatch before any network call", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  const started = deferred(),
    release = deferred();
  const list = env.outbox.list;
  env.outbox.list = async (...args) => {
    started.resolve();
    await release.promise;
    return list(...args);
  };
  env.online(true);
  const flushing = env.controller.flush();
  await started.promise;
  env.active(false);
  release.resolve();
  await flushing;
  assert.equal(env.calls.length, 0);
  assert.equal((await list())[0].status, "pending");
  env.close();
});

test("reopened offline controller restores pending sales and reservations from the same account", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload("one", 5));
  env.controller.close();
  const fresh = await env.open();
  assert.equal(fresh.restored, true);
  assert.equal(fresh.controller.status().pending, 1);
  assert.equal(fresh.controller.receipt("one").total, 50000);
  await fresh.controller.submit("order_create", payload("two", 20));
  await assert.rejects(
    fresh.controller.submit("order_create", payload("three")),
    /Stok kurang/,
  );
  assert.equal(env.calls.length, 0);
  env.close();
});

test("storage failure before local commit cannot clear the cart or create a success record", async () => {
  const env = await environment();
  env.outbox.enqueue = async () => {
    throw Object.assign(Error("disk full"), { outboxStorage: true });
  };
  const changes = env.changes.length;
  await assert.rejects(
    env.controller.submit("order_create", payload()),
    (error) => error.definitive && error.notSent,
  );
  assert.equal((await env.outbox.list()).length, 0);
  assert.equal(env.calls.length, 0);
  assert.equal(env.changes.length, changes);
  assert(env.controller.status().error?.outboxStorage);
  env.close();
});

test("acknowledgment storage failure recovers by replaying the original operation ID", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  const mark = env.outbox.markSynced;
  env.outbox.markSynced = async () => {
    throw Object.assign(Error("ack write failed"), { outboxStorage: true });
  };
  env.online(true);
  await env.controller.flush();
  assert.equal((await env.outbox.list())[0].status, "pending");
  assert(env.controller.status().error?.outboxStorage);
  env.outbox.markSynced = mark;
  await env.controller.acceptServer(env.initial);
  await env.controller.flush();
  assert.deepEqual(
    env.calls.map((call) => call.payload.id),
    ["one", "one"],
  );
  assert.deepEqual(env.calls[0].payload, env.calls[1].payload);
  assert.equal((await env.outbox.list())[0].status, "synced");
  env.close();
});

test("late server replies cannot publish state or settle a transaction after the session changes", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  const started = deferred(),
    release = deferred();
  env.respond(async (action, p) => {
    started.resolve();
    await release.promise;
    return acknowledgment(action, p);
  });
  env.online(true);
  const flushing = env.controller.flush();
  await started.promise;
  const changes = env.changes.length;
  env.active(false);
  release.resolve();
  await flushing;
  assert.equal((await env.outbox.list())[0].status, "pending");
  assert.equal(env.changes.length, changes);
  await assert.rejects(
    env.controller.submit("order_create", payload()),
    /Sesi kasir berubah/,
  );
  env.close();
});

test("foreign-account state is rejected and cannot replace the saved recovery snapshot", async () => {
  const env = await environment();
  const prior = await env.outbox.readSnapshot();
  await assert.rejects(
    env.controller.acceptServer({ ...env.initial, me: { userId: "other-user" } }),
    /bukan milik/,
  );
  assert.deepEqual(await env.outbox.readSnapshot(), prior);
  assert.equal(env.controller.enabled(), true);
  env.close();
});

test("timeout backs off and replays the same data while definitive rejection remains visible for review", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  env.respond(async () => {
    throw Error("network timeout");
  });
  env.online(true);
  await env.controller.flush();
  assert.equal(env.controller.status().pending, 1);
  assert.equal((await env.outbox.list())[0].attempts, 1);
  await env.controller.flush();
  assert.equal(env.calls.length, 1);
  env.advance(3000);
  env.respond(async () => {
    throw Object.assign(Error("price changed"), { definitive: true });
  });
  await env.controller.flush();
  assert.equal(env.controller.status().review, 1);
  assert.equal(env.controller.hasUnresolved(), true);
  assert.deepEqual(env.calls[0].payload, env.calls[1].payload);
  await assert.rejects(env.controller.assertDrained(), /transaksi tertunda/);
  env.respond(async (action, p) => acknowledgment(action, p));
  await env.controller.retry("one");
  await env.controller.flush();
  assert.equal(env.controller.status().pending, 0);
  assert.equal(env.controller.status().review, 0);
  env.close();
});

test("reset during an in-flight sale keeps old acknowledgment in review and out of the new ledger", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  const started = deferred(),
    release = deferred();
  env.respond(async (action, p) => {
    started.resolve();
    await release.promise;
    return acknowledgment(action, p);
  });
  env.online(true);
  const flushing = env.controller.flush();
  await started.promise;
  await env.controller.acceptServer({
    ...env.initial,
    dataEpoch: "epoch-two",
    checkoutTerminals: [],
  });
  release.resolve();
  await flushing;
  const row = (await env.outbox.list())[0];
  assert.equal(row.status, "review");
  assert.equal(row.payload.dataEpoch, "epoch-one");
  assert.equal(env.controller.status().pending, 0);
  assert.equal(env.changes.at(-1).orders.length, 0);
  assert.equal(env.changes.at(-1).unitLots[0].qty, 25);
  await assert.rejects(env.controller.retry("one"), /sebelum reset/);
  env.close();
});

test("reset during terminal claim cannot restore the old terminal into the new epoch", async () => {
  const env = await environment();
  const started = deferred(),
    release = deferred();
  env.respond(async (action, p) => {
    started.resolve();
    await release.promise;
    return acknowledgment(action, p);
  });
  env.online(true);
  const claiming = env.controller.claim("store");
  await started.promise;
  await env.controller.acceptServer({
    ...env.initial,
    dataEpoch: "epoch-two",
    checkoutTerminals: [],
  });
  release.resolve();
  await assert.rejects(claiming, /Data operasional berubah/);
  assert.deepEqual(env.controller.status().terminals, []);
  assert.equal((await env.outbox.readSnapshot()).state.state.dataEpoch, "epoch-two");
  env.close();
});

test("a stale tab cannot close a shift or release a device while another tab has pending sales", async () => {
  const env = await environment();
  const other = await env.open();
  assert.equal(other.controller.hasUnresolved(), false);
  await env.controller.submit("order_create", payload());
  assert.equal(
    other.controller.hasUnresolved(),
    false,
    "the test deliberately withholds BroadcastChannel hints",
  );
  let called = false;
  await assert.rejects(
    other.controller.withDrained(() => {
      called = true;
    }),
    /transaksi tertunda/,
  );
  assert.equal(called, false);
  env.online(true);
  await assert.rejects(other.controller.claim("store", true), /transaksi tertunda/);
  assert.equal(env.calls.length, 0);
  env.close();
});

test("a server-read watermark supports the first snapshot and is single use", async () => {
  const env = await environment({}, { initialize: false });
  const token = await env.controller.captureServerRead();
  assert.equal(env.controller.serverStateForRead(token), null);
  assert.equal(await env.outbox.readSnapshot(), null);
  assert.equal(await env.controller.acceptServer(env.initial, { token }), true);
  assert.equal((await env.outbox.readSnapshot()).revision, 1);
  assert.equal(await env.controller.acceptServer(env.initial, { token }), false);
  assert.equal(env.controller.status().error.checkoutBlocked, true);
  env.close();
});

test("explicit inactive watermark capture reads metadata without publishing state", async () => {
  const env = await environment();
  env.active(false);
  await assert.rejects(env.controller.captureServerRead(), /Sesi kasir berubah/);
  const changes = env.changes.length,
    statuses = env.statuses.length;
  const token = await env.controller.captureServerRead({ allowInactive: true });
  assert.equal(env.changes.length, changes);
  assert.equal(env.statuses.length, statuses);
  assert.equal(env.calls.length, 0);
  env.active(true);
  assert.equal(await env.controller.acceptServer(env.initial, { token }), true);
  env.close();
});

test("capture storage failure cannot be bypassed with an absent read token", async () => {
  const env = await environment();
  const readSnapshot = env.outbox.readSnapshot;
  env.outbox.readSnapshot = async () => {
    throw Object.assign(Error("unreadable snapshot"), { outboxStorage: true });
  };
  await assert.rejects(env.controller.captureServerRead(), /unreadable snapshot/);
  env.outbox.readSnapshot = readSnapshot;
  const before = await readSnapshot();
  assert.equal(await env.controller.acceptServer(env.initial, { token: null }), false);
  assert.deepEqual(await readSnapshot(), before);
  await assert.rejects(env.controller.submit("order_create", payload()), /dibaca ulang/);
  const token = await env.controller.captureServerRead();
  assert.equal(await env.controller.acceptServer(env.initial, { token }), true);
  assert.equal((await env.controller.submit("order_create", payload())).localSaved, true);
  env.close();
});

test("a delayed read cannot reopen a shift closed by another tab in the same clock tick", async () => {
  const env = await environment();
  const other = await env.open();
  const delayed = await other.controller.captureServerRead();
  const closed = structuredClone(env.initial);
  closed.cashierShifts[0].closedAt = new Date().toISOString();
  await env.controller.withDrained(async () => {
    const token = await env.controller.captureServerRead();
    assert.equal(await env.controller.acceptServer(closed, { token }), true);
  });
  assert.equal(
    await other.controller.acceptServer(env.initial, { token: delayed }),
    false,
  );
  assert.equal(
    (await env.outbox.readSnapshot()).state.state.cashierShifts[0].closedAt,
    closed.cashierShifts[0].closedAt,
  );
  await assert.rejects(other.controller.submit("order_create", payload()), /Buka kasir/);
  assert.equal((await env.outbox.list()).length, 0);
  env.close();
});

test("a delayed read cannot restore a terminal released before broadcast delivery", async () => {
  const env = await environment();
  const other = await env.open();
  const delayed = await other.controller.captureServerRead();
  env.online(true);
  await env.controller.claim("store", true);
  assert.equal(
    other.controller.status().terminals.length,
    1,
    "the second tab still has its old in-memory state",
  );
  assert.equal(
    await other.controller.acceptServer(env.initial, { token: delayed }),
    false,
  );
  assert.deepEqual(other.controller.status().terminals, []);
  assert.deepEqual((await env.outbox.readSnapshot()).state.state.checkoutTerminals, []);
  await assert.rejects(
    other.controller.submit("order_create", payload()),
    /Aktifkan perangkat/,
  );
  env.close();
});

test("a rejected confirmed-mutation snapshot fences other tabs until a new read is accepted", async () => {
  const env = await environment();
  const other = await env.open();
  const mutationToken = await env.controller.captureServerRead();
  await other.controller.acceptServer(env.initial);
  const oldReadToken = await other.controller.captureServerRead();
  const changed = structuredClone(env.initial);
  changed.unitLots[0].qty = 20;
  await env.controller.withDrained(async () => {
    assert.equal(
      await env.controller.acceptServer(changed, { token: mutationToken }),
      false,
    );
    await env.controller.invalidateSnapshot();
  });
  assert.equal((await env.outbox.readSnapshot()).state.verifiedAt, 0);
  assert.equal(
    await other.controller.acceptServer(env.initial, { token: oldReadToken }),
    false,
  );
  await assert.rejects(
    other.controller.submit("order_create", payload()),
    /perlu diperbarui/,
  );
  assert.equal((await env.outbox.list()).length, 0);
  const token = await other.controller.captureServerRead();
  assert.equal(await other.controller.acceptServer(changed, { token }), true);
  assert.equal(
    (await other.controller.submit("order_create", payload())).localSaved,
    true,
  );
  assert.equal(env.changes.at(-1).unitLots[0].qty, 19);
  env.close();
});

test(
  "shift transition holds enqueue lock until its new server snapshot is durable",
  { timeout: 4000 },
  async () => {
    const env = await environment();
    const other = await env.open();
    const entered = deferred(),
      release = deferred();
    const closing = env.controller.withDrained(async () => {
      entered.resolve();
      await release.promise;
      const closed = structuredClone(env.initial);
      closed.cashierShifts[0].closedAt = new Date().toISOString();
      await env.controller.acceptServer(closed);
    });
    await entered.promise;
    let checkoutSettled = false;
    const checkout = other.controller.submit("order_create", payload()).then(
      () => {
        checkoutSettled = true;
      },
      (error) => {
        checkoutSettled = true;
        return error;
      },
    );
    await Promise.resolve();
    assert.equal(checkoutSettled, false);
    release.resolve();
    await closing;
    assert.match((await checkout).message, /Buka kasir/);
    assert.equal((await env.outbox.list()).length, 0);
    env.close();
  },
);

test("view and broadcast failures cannot report a durable checkout as unsaved", async () => {
  let throwing = false;
  const env = await environment({
    onChange: () => {
      if (throwing) throw Error("render failed");
    },
    onStatus: () => {
      if (throwing) throw Error("banner failed");
    },
    channelFactory: () => ({
      postMessage: () => {
        throw Error("channel closed");
      },
      close: () => {},
    }),
  });
  throwing = true;
  const result = await env.controller.submit("order_create", payload());
  assert.equal(result.localSaved, true);
  assert.equal((await env.outbox.list()).length, 1);
  assert.equal(env.controller.status().error.checkoutView, true);
  env.close();
});

test("a full server snapshot incorporates synced operations before historical orders are omitted", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  env.online(true);
  await env.controller.flush();
  const row = (await env.outbox.list())[0];
  const full = structuredClone(env.initial);
  full.unitLots[0].qty = 24;
  full.orders = [{ ...row.order, payment_status: "paid" }];
  await env.controller.acceptServer(full);
  assert.equal(typeof (await env.outbox.list())[0].incorporatedAt, "number");
  await env.controller.acceptServer({ ...full, orders: [] });
  assert.equal(env.changes.at(-1).unitLots[0].qty, 24);
  assert.equal(env.changes.at(-1).cashierShiftEntries.length, 0);
  assert.equal(env.controller.receipt("one").total, 10000);
  assert.equal(env.controller.receipt("one").localSync, "synced");
  const external = env.controller.receipt("one");
  external.total = 1;
  assert.equal(env.controller.receipt("one").total, 10000);
  env.close();
});

test("receipt scan delta merges the durable server base without freezing a local sale as pending", async () => {
  const env = await environment();
  const other = await env.open();
  await env.controller.acceptServer({
    ...env.initial,
    receiptPlans: [{ id: "plan", receiving: { status: "open", revision: 0, scans: [] } }],
  });
  const verifiedAt = env.controller.status().verifiedAt;
  await env.controller.submit("order_create", payload());
  assert.equal(env.changes.at(-1).orders[0].localSync, "pending");
  assert.equal(env.changes.at(-1).unitLots[0].qty, 24);
  env.advance(60 * 60 * 1000);
  const token = await other.controller.captureServerRead();
  const input = other.controller.serverStateForRead(token);
  assert.deepEqual(input.orders, []);
  assert.equal(input.unitLots[0].qty, 25);
  assert.equal(
    input.receiptPlans[0].id,
    "plan",
    "capture reads the durable state even before another tab's broadcast",
  );
  const independent = other.controller.serverStateForRead(token);
  independent.unitLots[0].qty = 999;
  assert.equal(other.controller.serverStateForRead(token).unitLots[0].qty, 25);
  const scanPayload = { id: "scan-one", planId: "plan", barcode: "000123" };
  const scanResponse = {
    supplyDelta: true,
    planId: "plan",
    receiving: {
      status: "open",
      revision: 1,
      scanChanges: [{ barcode: "000123", productId: "fruit", grams: 2000 }],
    },
    event: { id: scanPayload.id, action: "receipt_scan" },
  };
  const fresh = await commitMutation(
    input,
    "receipt_scan",
    scanPayload,
    async () => scanResponse,
  );
  assert.equal(
    await other.controller.acceptServer(fresh, { token, partial: true }),
    true,
  );
  const cached = await env.outbox.readSnapshot();
  assert.equal(cached.state.verifiedAt, verifiedAt);
  assert.deepEqual(cached.state.state.orders, []);
  assert.equal(cached.state.state.unitLots[0].qty, 25);
  assert.equal(env.changes.at(-1).unitLots[0].qty, 24);
  assert.equal(env.changes.at(-1).receiptPlans[0].receiving.scans[0].barcode, "000123");
  env.online(true);
  await other.controller.flush();
  assert.equal((await env.outbox.list())[0].status, "synced");
  assert.equal((await env.outbox.list())[0].incorporatedAt, null);
  assert.equal(env.changes.at(-1).orders[0].localSync, "synced");
  assert.equal(env.changes.at(-1).unitLots[0].qty, 24);
  assert.equal(env.changes.at(-1).cashierShiftEntries.length, 1);
  env.advance(checkoutSnapshotMaxAge - 60 * 60 * 1000 + 1);
  await assert.rejects(
    other.controller.submit("order_create", payload("two")),
    /perlu diperbarui/,
  );
  env.close();
});

test("a partial snapshot does not incorporate a newly acknowledged payment or renew an invalidated snapshot", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  const row = (await env.outbox.list())[0];
  const full = structuredClone(env.initial);
  full.orders = [{ ...row.order, payment_status: "paid" }];
  full.unitLots[0].qty = 24;
  delete full.orders[0].localSync;
  delete full.orders[0].localOperationId;
  await env.controller.acceptServer(full);
  env.online(true);
  await env.controller.flush();
  assert.equal((await env.outbox.list())[0].incorporatedAt, null);
  await env.controller.invalidateSnapshot();
  const token = await env.controller.captureServerRead();
  const partial = env.controller.serverStateForRead(token);
  partial.supplyEvents = [{ id: "scan", action: "transfer_scan" }];
  assert.equal(
    await env.controller.acceptServer(partial, { token, partial: true }),
    true,
  );
  assert.equal((await env.outbox.list())[0].incorporatedAt, null);
  assert.equal(env.controller.status().verifiedAt, 0);
  assert.equal((await env.outbox.readSnapshot()).state.verifiedAt, 0);
  await assert.rejects(
    env.controller.submit("order_create", payload("two")),
    /perlu diperbarui/,
  );
  const freshToken = await env.controller.captureServerRead();
  assert.equal(await env.controller.acceptServer(full, { token: freshToken }), true);
  assert.equal(typeof (await env.outbox.list())[0].incorporatedAt, "number");
  assert(env.controller.status().verifiedAt > 0);
  env.close();
});

test("snapshot write failure cannot incorporate sales against an older persisted stock snapshot", async () => {
  const env = await environment();
  await env.controller.submit("order_create", payload());
  env.online(true);
  await env.controller.flush();
  const row = (await env.outbox.list())[0];
  const save = env.outbox.saveSnapshot;
  env.outbox.saveSnapshot = async () => {
    throw Object.assign(Error("snapshot full"), { outboxStorage: true });
  };
  const full = structuredClone(env.initial);
  full.unitLots[0].qty = 24;
  full.orders = [{ ...row.order, payment_status: "paid" }];
  await env.controller.acceptServer(full);
  assert.equal((await env.outbox.list())[0].incorporatedAt, null);
  env.outbox.saveSnapshot = save;
  env.controller.close();
  const restored = await env.open();
  assert.equal(restored.restored, true);
  assert.equal(env.changes.at(-1).unitLots[0].qty, 24);
  env.close();
});

test("offline sales stop when the verified snapshot exceeds its permitted age", async () => {
  const env = await environment();
  env.advance(checkoutSnapshotMaxAge + 1);
  await assert.rejects(
    env.controller.submit("order_create", payload()),
    /perlu diperbarui/,
  );
  assert.equal((await env.outbox.list()).length, 0);
  env.close();
});

async function onlineEnvironment(overrides = {}) {
  const env = await environment(overrides, { initialize: false });
  env.online(true);
  const credentials = await env.outbox.deviceCredentials();
  const fresh = {
    ...state(credentials.id),
    checkoutVersion: 160,
    checkoutOnlineRequired: true,
  };
  await env.controller.acceptServer(fresh);
  return { ...env, credentials, initial: fresh };
}

test("160 blocks disconnected payment before saving intent or displaying a paid receipt", async () => {
  const env = await onlineEnvironment();
  try {
    env.online(false);
    await assert.rejects(
      env.controller.submit("order_create", payload()),
      (error) => error.offline && error.notSent,
    );
    assert.equal(env.calls.length, 0);
    assert.deepEqual(await env.outbox.list(), []);
    assert.equal(env.controller.receipt("one"), null);
    assert.deepEqual(env.changes.at(-1).orders, []);
  } finally {
    env.close();
  }
});

test("160 waits for a matching server acknowledgment and never publishes an in-flight intent as paid", async () => {
  const confirmed = [];
  const env = await onlineEnvironment({ onConfirmed: (value) => confirmed.push(value) });
  try {
    const sent = deferred(),
      reply = deferred();
    env.respond(async (action, p) => {
      sent.resolve();
      await reply.promise;
      return acknowledgment(action, p);
    });
    let completed = false;
    const saving = env.controller.submit("order_create", payload()).then((value) => {
      completed = true;
      return value;
    });
    await sent.promise;
    assert.equal(completed, false);
    assert.equal(env.controller.receipt("one"), null);
    assert.deepEqual(env.changes.at(-1).orders, []);
    assert.equal(env.controller.status().pending, 1);
    await assert.rejects(
      env.controller.submit("order_create", payload("two")),
      /belum terkonfirmasi/,
    );
    const rows = await env.outbox.list();
    assert.equal(rows[0].payload.checkoutOnline, true);
    assert.ok(!JSON.stringify(rows).includes(env.credentials.proof));
    assert.ok(!JSON.stringify(env.controller.status()).includes(env.credentials.proof));
    assert.equal(env.calls[0].payload.checkoutDeviceProof, env.credentials.proof);
    reply.resolve();
    assert.equal((await saving).serverConfirmed, true);
    assert.equal(env.controller.receipt("one").localSync, "synced");
    assert.deepEqual(confirmed, [{ id: "one", action: "order_create" }]);
  } finally {
    env.close();
  }
});

test("160 lost response keeps the exact intent blocked and recovers with the original ID", async () => {
  const env = await onlineEnvironment();
  try {
    env.respond(async () => {
      throw Error("Respons terputus setelah commit");
    });
    await assert.rejects(
      env.controller.submit("order_create", payload()),
      (e) => e.checkoutPending && !e.definitive,
    );
    const original = (await env.outbox.list())[0];
    assert.equal(original.status, "pending");
    assert.equal(env.controller.receipt("one"), null);
    await assert.rejects(
      env.controller.submit("order_create", payload("two")),
      /belum terkonfirmasi/,
    );
    env.respond(async (action, p) => acknowledgment(action, p));
    assert.equal(
      (await env.controller.submit("order_create", payload())).serverConfirmed,
      true,
    );
    assert.deepEqual((await env.outbox.list())[0].payload, original.payload);
    assert.deepEqual(
      env.calls.map((x) => x.payload.id),
      ["one", "one"],
    );
    assert.equal(env.changes.at(-1).orders.length, 1);
  } finally {
    env.close();
  }
});

test("160 authoritative rejection releases the cashier without inventing a paid receipt or retrying declined IDs", async () => {
  const declined = [];
  const env = await onlineEnvironment({ onRejected: (value) => declined.push(value) });
  try {
    env.respond(async (action, p) => {
      throw Object.assign(Error("Stok sudah dipakai kasir lain"), {
        definitive: true,
        checkoutRejected: true,
        acknowledgement: {
          checkoutRejected: true,
          checkoutVersion: 160,
          operationId: p.id,
          action,
          dataEpoch: p.dataEpoch,
          reason: "Stok sudah dipakai kasir lain",
        },
      });
    });
    await assert.rejects(
      env.controller.submit("order_create", payload()),
      (e) => e.definitive && !e.checkoutPending,
    );
    assert.equal((await env.outbox.list())[0].status, "rejected");
    assert.deepEqual(declined, [
      { id: "one", action: "order_create", reason: "Stok sudah dipakai kasir lain" },
    ]);
    assert.equal(env.controller.hasUnresolved(), false);
    assert.equal(env.controller.receipt("one"), null);
    assert.equal(env.changes.at(-1).orders.length, 0);
    await env.controller.flush();
    assert.equal(env.calls.length, 1);
    env.respond(async (action, p) => acknowledgment(action, p));
    assert.equal(
      (await env.controller.submit("order_create", payload("two"))).serverConfirmed,
      true,
    );
    assert.equal(env.changes.at(-1).orders.length, 1);
  } finally {
    env.close();
  }
});

test("160 upgrade authenticates and drains old saved payments without changing their immutable payload", async () => {
  const env = await environment();
  try {
    await env.controller.submit("order_create", payload("legacy"));
    const original = (await env.outbox.list())[0].payload;
    const credentials = await env.outbox.deviceCredentials();
    env.online(true);
    await env.controller.acceptServer({ ...state(credentials.id), checkoutVersion: 160 });
    await env.controller.flush();
    assert.deepEqual((await env.outbox.list())[0].payload, original);
    assert.equal(env.calls[0].payload.checkoutTerminalId, original.checkoutTerminalId);
    assert.equal(env.calls[0].payload.checkoutDeviceId, credentials.id);
    assert.equal(env.calls[0].payload.checkoutDeviceProof, credentials.proof);
    assert.equal((await env.outbox.list())[0].status, "synced");
  } finally {
    env.close();
  }
});

test("160 claiming one device preserves other online devices for the same branch", async () => {
  const env = await onlineEnvironment();
  try {
    await env.controller.acceptServer({
      ...env.initial,
      checkoutTerminals: [
        ...env.initial.checkoutTerminals,
        { storeId: "store", terminalId: "another-device" },
      ],
    });
    await env.controller.claim("store", true);
    assert.deepEqual(env.controller.status().terminals, [
      { storeId: "store", terminalId: "another-device" },
    ]);
    await env.controller.claim("store");
    assert.equal(env.controller.status().terminals.length, 2);
    const next = await env.open({}, "another-account");
    assert.deepEqual(await next.outbox.deviceCredentials(), env.credentials);
    const unrelated = await env.open({}, "another-account", "other-backend");
    assert.notEqual((await unrelated.outbox.deviceCredentials()).id, env.credentials.id);
  } finally {
    env.close();
  }
});
