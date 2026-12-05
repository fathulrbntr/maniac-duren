import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { checkoutOnlineDatabase } from "./helpers/checkout-online-db.mjs";

const migration = fs.readFileSync("database/checkout-device-proof-160.sql", "utf8");
test("online cashier devices authorize possession, preserve retries and legacy queues, and serialize stock", async (t) => {
  const f = await checkoutOnlineDatabase({ install: false });
  try {
    const legacy = f.device();
    await f.rpc("pos_checkout_terminal_mutate", "checkout_terminal_claim", {
      id: id(),
      storeId: f.store,
      dataEpoch: f.epoch,
      checkoutTerminalId: legacy.terminalId,
    });
    const oldPaid = f.payment(legacy);
    delete oldPaid.checkoutOnline;
    await f.rpc("pos_checkout_commit", "order_create", oldPaid);
    const oldPending = f.payment(legacy);
    delete oldPending.checkoutOnline;
    const before = await f.one("select count(*)::int n from md_pos_order_runs");
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(
      await f.one("select count(*)::int n from md_pos_order_runs"),
      before,
    );
    const first = f.device(),
      second = f.device();
    await f.claim(first);
    await f.claim(second);

    await t.test(
      "two terminals register without replacing each other and public data never reveals proof",
      async () => {
        const s = await f.read();
        assert.equal(s.checkoutVersion, 160);
        assert.equal(s.checkoutOnlineRequired, true);
        assert.equal(s.checkoutTerminals.length, 2);
        assert.deepEqual(
          new Set(s.checkoutTerminals.map((x) => x.terminalId)),
          new Set([first.terminalId, second.terminalId]),
        );
        assert.ok(!JSON.stringify(s).includes(first.proof));
        assert.ok(!JSON.stringify(s).includes("secret_hash"));
        const privacy = await f.one(`select
        has_table_privilege('authenticated','md_supply.checkout_devices','SELECT') readable,
        has_function_privilege('authenticated','md_supply.require_checkout_device(uuid,uuid,text)','EXECUTE') helper,
        (select relrowsecurity from pg_class where oid='md_supply.checkout_devices'::regclass) rls`);
        assert.deepEqual(privacy, { readable: false, helper: false, rls: true });
      },
    );

    await t.test(
      "knowing a terminal ID cannot submit, release, or reclaim its registration",
      async () => {
        const forged = { ...first, proof: second.proof };
        for (const action of ["checkout_terminal_claim", "checkout_terminal_release"])
          await assert.rejects(f.claim(forged, action), (e) => e.code === "P0160");
        await assert.rejects(
          f.commit(forged, f.payment(first)),
          (e) => e.code === "P0160",
        );
        await assert.rejects(
          f.rpc("pos_checkout_commit", "order_create", f.payment(first)),
          (e) => e.code === "P0160",
        );
        for (const name of [
          "pos_mutate",
          "pos_mutate_027",
          "pos_cashier_mutate",
          "pos_mutate_027_before_checkout_149",
        ])
          await assert.rejects(
            f.rpc(name, "order_create", oldPending),
            (e) => e.code === "P0160",
            name,
          );
        await f.as(f.other);
        await assert.rejects(f.claim(first), /akses/i);
        await f.as(f.cashier);
      },
    );

    await t.test(
      "legacy acknowledgements and unpaid local queue retain original payload and actor",
      async () => {
        const replay = await f.rpc("pos_checkout_commit", "order_create", oldPaid);
        assert.equal(replay.order.id, oldPaid.id);
        await assert.rejects(
          f.rpc("pos_checkout_commit", "order_create", oldPending),
          (e) => e.code === "P0160",
        );
        const ack = await f.commit(first, oldPending);
        assert.equal(ack.order.id, oldPending.id);
        assert.deepEqual(
          (
            await f.one("select request from md_supply.checkout_operations where id=$1", [
              oldPending.id,
            ])
          ).request,
          oldPending,
        );
        await assert.rejects(
          f.commit(first, { ...oldPending, paid: 20000 }),
          /ID transaksi/,
        );
      },
    );

    await t.test(
      "online payment commits exactly once, secrets never enter business events",
      async () => {
        const p = f.payment(first, { cashDown500: true });
        const a = await f.commit(first, p);
        assert.equal(a.checkoutVersion, 160);
        assert.equal(a.order.total, 10000);
        assert.deepEqual(await f.commit(first, p), a);
        const records = await f.one(
          `select
       (select count(*)::int from md_pos_order_runs where id=$1) orders,
       (select count(*)::int from md_pos_events where id=$1) events,
       (select count(*)::int from md_supply.checkout_operations where id=$1) acks,
       (select count(*)::int from md_pos_cashier_shift_entries where source_id=$1) entries`,
          [p.id],
        );
        assert.deepEqual(records, { orders: 1, events: 1, acks: 1, entries: 1 });
        const logged = JSON.stringify(
          (
            await f.db.query(`select payload as data from md_pos_events union all
       select request from md_supply.checkout_operations union all select request from md_supply.checkout_terminal_events`)
          ).rows,
        );
        assert.ok(!logged.includes(first.proof));
        assert.ok(!logged.includes("checkoutDeviceProof"));
        await f.claim(first, "checkout_terminal_release");
        assert.deepEqual(
          await f.commit(first, p),
          a,
          "exact acknowledged operation survives device release",
        );
        await assert.rejects(
          f.commit(first, f.payment(first)),
          (e) => e.code === "P0160",
        );
        await assert.rejects(
          f.claim({ ...first, proof: second.proof }),
          (e) => e.code === "P0160",
        );
        assert.ok(
          (await f.read()).checkoutTerminals.some(
            (x) => x.terminalId === second.terminalId,
          ),
        );
        await f.claim(first);
      },
    );

    await t.test(
      "cashier handover keeps device proof while attribution and replay stay with the original account",
      async () => {
        await f.as(f.admin);
        const shift = id();
        await f.rpc("pos_cashier_shift_mutate", "cashier_shift_open", {
          id: shift,
          storeId: f.store,
          dataEpoch: f.epoch,
          openingCash: 0,
        });
        await f.claim(first);
        const p = f.payment(first, { checkoutShiftId: shift });
        const ack = await f.commit(first, p);
        assert.equal(ack.actorId, f.admin);
        assert.equal(ack.order.cashierId, f.admin);
        assert.equal(ack.order.cashierShiftId, shift);
        await assert.rejects(f.commit(first, oldPending), /ID transaksi/);
        await f.as(f.cashier);
        await assert.rejects(f.commit(first, p), /ID transaksi/);
      },
    );

    await t.test("two terminals cannot sell the last stock twice", async () => {
      await f.db.query(
        "update md_pos_unit_lots set qty=0 where product_id=$1 and store_id=$2",
        [f.unit, f.store],
      );
      await f.db.query("update md_pos_unit_lots set qty=1 where id=$1", [f.lot]);
      const p = f.payment(first),
        q = f.payment(second);
      const a = await f.commit(first, p);
      assert.equal(a.order.id, p.id);
      const rejected = await f.commit(second, q);
      assert.equal(rejected.checkoutRejected, true);
      assert.match(rejected.reason, /stok|bahan|persediaan/i);
      await f.db.query("update md_pos_unit_lots set qty=1 where id=$1", [f.lot]);
      assert.deepEqual(
        await f.commit(second, q),
        rejected,
        "late duplicate stays rejected after replenishment",
      );
      for (const endpoint of ["pos_mutate", "pos_mutate_027", "pos_cashier_mutate"])
        await assert.rejects(
          f.rpc(endpoint, "order_create", f.envelope(second, q)),
          (error) => error.code === "P0160",
          "declined IDs remain closed on " + endpoint,
        );
      await f.db.query("update md_pos_unit_lots set qty=0 where id=$1", [f.lot]);
      assert.equal(
        (await f.one("select qty::float8 n from md_pos_unit_lots where id=$1", [f.lot]))
          .n,
        0,
      );
      assert.equal(
        (await f.one("select count(*)::int n from md_pos_order_runs where id=$1", [q.id]))
          .n,
        0,
      );
      assert.equal(
        (
          await f.one(
            "select count(*)::int n from md_supply.checkout_operations where id=$1",
            [q.id],
          )
        ).n,
        0,
      );
    });
  } finally {
    await f.db.close();
  }
});
