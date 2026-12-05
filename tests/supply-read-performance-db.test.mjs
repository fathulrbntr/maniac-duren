import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import {
  installHistoricalPhotoFix,
  readPerformanceDatabase,
} from "./helpers/read-performance-db.mjs";

test("155 returns complete supplier history once without copying it through intermediate readers", async (t) => {
  const f = await readPerformanceDatabase();
  try {
    await installHistoricalPhotoFix(f);
    await f.db.exec(fs.readFileSync("database/read-performance-154.sql", "utf8"));
    const inactive = id(),
      orphan = id(),
      unlinked = id();
    for (const user of [inactive, orphan])
      await f.db.query("insert into auth.users values($1,$2)", [
        user,
        `${user}@test.local`,
      ]);
    await f.db.query(
      "insert into md_pos_employees(id,user_id,name,role,active,store_ids) values($1,$1,'Inactive history actor','staff',false,$2),($3,null,'Unlinked employee','staff',true,$2)",
      [inactive, [f.store], unlinked],
    );
    const extras = [];
    for (const actor of [inactive, orphan, f.cashier]) {
      const event = id();
      extras.push({ actor, event });
      await f.db.query(
        "insert into md_supply.events(id,action,actor,request) values($1,'read_fixture',$2,$3::jsonb)",
        [
          event,
          actor,
          JSON.stringify({
            id: event,
            price: 98765,
            nested: { cash_rounding: -321, barcode: "0013" },
          }),
        ],
      );
    }
    const before = new Map(),
      timings = new Map();
    for (const [role, user] of f.people) {
      await f.as(user);
      const started = performance.now();
      before.set(role, await f.read());
      timings.set(role, performance.now() - started);
    }
    const ownerEvents = before.get("owner").supplyEvents;
    assert.ok(ownerEvents.length >= 2846);
    assert.equal(
      ownerEvents.find((event) => event.id === extras[0].event).actor,
      "Inactive history actor",
    );
    assert.equal(ownerEvents.find((event) => event.id === extras[1].event).actor, null);
    assert.equal(
      ownerEvents.find((event) => event.id === extras[2].event).details.price,
      98765,
    );
    const cashierEvent = before
      .get("cashier")
      .supplyEvents.find((event) => event.id === extras[2].event);
    assert.equal(cashierEvent.details, null);
    assert.ok(
      !before.get("cashier").supplyEvents.some((event) => event.id === extras[0].event),
    );
    await f.as(f.owner);
    const intermediate = await f.one(
      "select octet_length(public.pos_read_before_114()::text) bytes",
    );
    const dataBefore = await f.fingerprint();
    const migration = fs.readFileSync("database/supply-read-performance-155.sql", "utf8");
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(await f.fingerprint(), dataBefore);
    const lighter = await f.one(
      "select octet_length(public.pos_read_before_114()::text) bytes",
    );
    assert.ok(
      intermediate.bytes - lighter.bytes > 500000,
      "supplier history should not inflate intermediate snapshots",
    );
    t.diagnostic(
      `Intermediate owner snapshot: ${intermediate.bytes} to ${lighter.bytes} bytes; the complete final history must remain identical`,
    );

    for (const [role, user] of f.people) {
      await t.test(
        `complete ${role} response preserves authorization, history order and every field`,
        async () => {
          await f.as(user);
          const started = performance.now();
          const after = await f.read();
          const elapsed = performance.now() - started;
          assert.deepEqual(after, before.get(role));
          t.diagnostic(
            `${role}: ${Math.round(timings.get(role))} ms before, ${Math.round(elapsed)} ms after; ${after.supplyEvents.length} supplier events retained`,
          );
        },
      );
    }
    await t.test(
      "receipt suppression, private helpers and unauthorized access remain intact",
      async () => {
        await f.as(f.worker);
        const plan = id();
        await f.db.query(
          "select set_config('md_supply.receipt_snapshot_scope',$1,false),set_config('md_supply.receipt_commit',$2,false)",
          [`${plan}:${f.worker}`, plan],
        );
        assert.deepEqual(await f.read(), {});
        await f.db.exec(
          "select set_config('md_supply.receipt_snapshot_scope','',false),set_config('md_supply.receipt_commit','',false)",
        );
        assert.deepEqual(await f.read(), before.get("warehouse"));
        const exposed = await f.db
          .query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname like '%155%'
       and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute'))`);
        assert.deepEqual(exposed.rows, []);
        await f.db.exec("set role authenticated");
        assert.deepEqual(await f.read(), before.get("warehouse"));
        await f.db.exec("reset role");
        await f.as("");
        await assert.rejects(f.read(), /akses|login/i);
        await f.as(inactive);
        await assert.rejects(f.read(), /akses|login|nonaktif/i);
      },
    );
  } finally {
    await f.db.close();
  }
});
