import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import {
  installHistoricalPhotoFix,
  readPerformanceDatabase,
} from "./helpers/read-performance-db.mjs";

const migration = fs.readFileSync("database/read-performance-154.sql", "utf8");

test("154 keeps exact complete responses for every role and removes repeated large JSON work", async (t) => {
  const f = await readPerformanceDatabase();
  try {
    await f.as(f.owner);
    const standardOwner = await f.read();
    await installHistoricalPhotoFix(f);
    assert.deepEqual(
      await f.read(),
      standardOwner,
      "fixture 040 must match live placement without changing output",
    );

    // Count authorization work in the actual reader, without changing the
    // authorization decision or relying on timing thresholds on shared CI.
    const permissionDefinition = (
      await f.one(
        "select pg_get_functiondef('public.pos_allowed(text,uuid)'::regprocedure) d",
      )
    ).d;
    await f.db.exec(
      permissionDefinition.replace(
        "FUNCTION public.pos_allowed(",
        "FUNCTION public.pos_allowed_read_performance_test(",
      ),
    );
    await f.db.exec(`
      create temporary sequence read_permission_calls;
      create or replace function public.pos_allowed(permission text,store uuid default null)
      returns boolean language plpgsql stable security definer set search_path='' as $$
      begin
       perform nextval('pg_temp.read_permission_calls');
       return public.pos_allowed_read_performance_test(permission,store);
      end $$;
    `);
    const resetPermissions = () =>
      f.db.exec("select setval('pg_temp.read_permission_calls',1,false)");
    const permissionCount = async () =>
      (
        await f.one(
          "select case when is_called then last_value::int else 0 end n from pg_temp.read_permission_calls",
        )
      ).n;

    const before = new Map();
    const timings = new Map();
    const permissionCounts = new Map();
    for (const [role, user] of f.people) {
      await f.as(user);
      await resetPermissions();
      const started = performance.now();
      before.set(role, await f.read());
      timings.set(role, performance.now() - started);
      permissionCounts.set(role, await permissionCount());
    }
    assert.equal(before.get("owner").fruitUnits.length, 3202);
    assert.equal(before.get("cashier").fruitUnits.length, 1602);
    assert.equal(before.get("other branch").fruitUnits.length, 1600);
    assert.equal(
      before.get("owner").products.find((p) => p.id === f.fruit).photo,
      f.photo,
    );
    const dataBefore = await f.fingerprint();
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(
      await f.fingerprint(),
      dataBefore,
      "install/reinstall cannot change operational data or photos",
    );

    for (const [role, user] of f.people) {
      await t.test(
        `complete ${role} response, ordering, photos and branch visibility stay identical`,
        async () => {
          await f.as(user);
          await resetPermissions();
          const started = performance.now();
          const after = await f.read();
          const elapsed = performance.now() - started;
          assert.deepEqual(after, before.get(role));
          const calls = await permissionCount();
          assert.ok(
            calls < permissionCounts.get(role) - 1000,
            "permission work must not scale with ledger/event rows",
          );
          t.diagnostic(
            `${role}: ${Math.round(timings.get(role))} ms before, ${Math.round(elapsed)} ms after; authorization calls ${permissionCounts.get(role)} to ${calls}; ${after.fruitUnits.length} fruit units retained`,
          );
        },
      );
    }
    await t.test(
      "receipt-scoped empty snapshots and later reads stay intact",
      async () => {
        await f.as(f.worker);
        const receipt = id();
        await f.db.query(
          "select set_config('md_supply.receipt_snapshot_scope',$1,false),set_config('md_supply.receipt_commit',$2,false)",
          [`${receipt}:${f.worker}`, receipt],
        );
        assert.deepEqual(await f.read(), {});
        await f.db.exec(
          "select set_config('md_supply.receipt_snapshot_scope','',false),set_config('md_supply.receipt_commit','',false)",
        );
        assert.deepEqual(await f.read(), before.get("warehouse"));
      },
    );
    await t.test(
      "unauthorized, inactive and private helper access stays denied",
      async () => {
        await f.as("");
        await assert.rejects(f.read(), /akses|login/i);
        await f.as(id());
        await assert.rejects(f.read(), /akses|login/i);
        await f.db.query("update md_pos_employees set active=false where user_id=$1", [
          f.cashier,
        ]);
        await f.as(f.cashier);
        await assert.rejects(f.read(), /akses|nonaktif/i);
        await f.db.query("update md_pos_employees set active=true where user_id=$1", [
          f.cashier,
        ]);
        const exposed = await f.db.query(`select p.proname from pg_proc p where p.oid in (
        'public.pos_read_before_performance_154()'::regprocedure,
        'public.pos_read_photos_before_154()'::regprocedure,
        'public.pos_read_before_054()'::regprocedure,
        'public.pos_read_before_105()'::regprocedure)
        and (has_function_privilege('anon',p.oid,'execute')
          or has_function_privilege('authenticated',p.oid,'execute')
          or has_function_privilege('service_role',p.oid,'execute'))`);
        assert.deepEqual(exposed.rows, []);
        const currentAuthorized = await f.read();
        await f.db.exec("set role authenticated");
        assert.deepEqual(await f.read(), currentAuthorized);
        await assert.rejects(
          f.db.query("select public.pos_read_before_performance_154()"),
          /permission denied/,
        );
        await f.db.exec("reset role");
      },
    );
  } finally {
    await f.db.close();
  }
});

test("154 also upgrades a feature-complete installation without optional photo fix 040", async () => {
  const f = await openingStockDatabase();
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
      "void-stock-correction-152",
      "cash-rounding-down500-153",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    await f.db.query("update md_pos_employees set profile_photo=$1 where user_id=$2", [
      "data:image/png;base64,AAA=",
      f.owner,
    ]);
    await f.as(f.owner);
    const before = await f.read();
    await f.db.exec(migration);
    assert.deepEqual(await f.read(), before);
    await f.db.exec(migration);
    assert.deepEqual(await f.read(), before);
  } finally {
    await f.db.close();
  }
});
