import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

test("large supplier receipts build one final snapshot and preserve atomic stock and replay", async (t) => {
  const f = await openingStockDatabase();
  try {
    for (const patch of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));

    const epoch = id();
    await f.db.query("update md_supply.operation_epoch set epoch=$1 where singleton", [
      epoch,
    ]);
    const products = (
      await f.db.query(
        "select id from md_pos_products where stock_unit='kg_butir' order by sku limit 4",
      )
    ).rows.map((row, index) => ({
      ...row,
      code: String(7001 + index),
      pieces: [998, 46, 1, 41][index],
      grams: [2741797, 77970, 1934, 87008][index],
      purchaseCost: [190000000, 14000000, 500000, 6000000][index],
    }));
    assert.equal(products.length, 4);
    for (const product of products)
      await f.db.query("update md_pos_products set barcode=$1 where id=$2", [
        product.code,
        product.id,
      ]);

    const planId = id();
    await f.mutate("receipt_plan_save", {
      id: planId,
      dataEpoch: epoch,
      storeId: f.store,
      supplierId: f.supplier,
      date: "2026-12-04",
      shippingCost: 123456,
      lines: products.map((product) => ({
        productId: product.id,
        purchaseCost: product.purchaseCost,
        expectedKg: product.grams / 1000,
        expectedPieces: product.pieces,
      })),
    });

    // This fixture starts where the incident starts: all labels already saved.
    // Bulk seeding avoids making 1,086 unrelated scan RPCs before measuring finish.
    let sequence = 0;
    const scans = products.flatMap((product) =>
      Array.from({ length: product.pieces }, (_, index) => {
        const grams =
          Math.floor(product.grams / product.pieces) +
          (index < product.grams % product.pieces ? 1 : 0);
        const barcode =
          "9201041226" +
          String(++sequence).padStart(6, "0") +
          product.code +
          String(grams).padStart(6, "0");
        return { barcode, product_id: product.id, grams };
      }),
    );
    await f.db.query(
      `insert into md_supply.receipt_scans(plan_id,barcode,product_id,grams,actor)
       select $1::uuid,barcode,product_id,grams,$2::uuid
       from jsonb_to_recordset($3::jsonb) as x(barcode text,product_id uuid,grams integer)`,
      [planId, f.worker, JSON.stringify(scans)],
    );
    await f.db.query(
      "update md_supply.receipt_sessions set revision=$2 where plan_id=$1",
      [planId, scans.length],
    );
    const request = {
      id: id(),
      dataEpoch: epoch,
      planId,
      expectedSessionRevision: scans.length,
      confirmed: true,
    };
    const call = (payload = request) => f.mutate("receipt_finish", payload);
    const counts = () =>
      f.one(`select
       (select count(*)::int from md_pos_lots) lots,
       (select count(*)::int from md_pos_fruit_units) units,
       (select count(*)::int from md_pos_fruit_events) tracking,
       (select count(*)::int from md_pos_stock_journal) journal,
       (select count(*)::int from md_pos_receipt_shipments) shipments,
       (select count(*)::int from md_supply.events where action='receipt_finish') finishes,
       (select sum(grams)::int from md_supply.receipt_scans) scanned_grams`);
    const empty = await counts();
    assert.equal(empty.units, 0);
    assert.equal(empty.scanned_grams, 2908709);

    // Count execution of the full production reader, not calls that the new
    // batch scope suppresses. The real reader still builds every returned state.
    await f.db.exec(`
      create temporary sequence receipt_full_reads;
      alter function public.pos_read() rename to pos_read_receipt_test_original;
      create function public.pos_read() returns jsonb
      language plpgsql security definer set search_path='' as $$
      begin
       perform nextval('pg_temp.receipt_full_reads');
       if current_setting('test.fail_receipt_snapshot',true)='on' then
        raise exception 'Test final snapshot failed';
       end if;
       return public.pos_read_receipt_test_original();
      end $$;
      revoke all on function public.pos_read() from public,anon,authenticated,service_role;
      grant execute on function public.pos_read() to authenticated;
    `);
    const resetReads = () =>
      f.db.exec("select setval('pg_temp.receipt_full_reads',1,false)");
    const reads = async () =>
      (
        await f.one(
          "select case when is_called then last_value::int else 0 end n from pg_temp.receipt_full_reads",
        )
      ).n;

    await f.as(f.worker);
    await resetReads();
    await f.db.exec("begin");
    const baselineStarted = performance.now();
    const before = await call();
    const baselineMs = performance.now() - baselineStarted;
    assert.equal(
      before.receiptPlans.find((plan) => plan.id === planId).receiving.status,
      "completed",
    );
    const baselineReads = await reads();
    assert.ok(baselineReads > 1, "the original finish repeats full snapshot work");
    await f.db.exec("rollback");
    assert.deepEqual(await counts(), empty);
    t.diagnostic(
      `Original four-product finish: ${baselineReads} full snapshots in ${Math.round(baselineMs)} ms`,
    );

    const migration = fs.readFileSync(
      "database/receipt-finish-performance-151.sql",
      "utf8",
    );
    await f.db.exec(migration);
    await f.db.exec(migration);
    await f.db.exec(fs.readFileSync("database/void-stock-correction-152.sql", "utf8"));
    assert.deepEqual(await counts(), empty, "installing twice changes no stock");

    await t.test(
      "snapshot deferral is bound to the same active receipt and actor",
      async () => {
        for (const [scope, receipt] of [
          [planId + ":" + f.worker, ""],
          [planId + ":" + f.owner, planId],
          [planId + ":" + f.worker, id()],
        ]) {
          await f.db.query(
            "select set_config('md_supply.receipt_snapshot_scope',$1,false),set_config('md_supply.receipt_commit',$2,false)",
            [scope, receipt],
          );
          await resetReads();
          assert.ok((await f.read()).products.length > 0);
          assert.equal(await reads(), 1);
        }
        await f.db.exec(
          "select set_config('md_supply.receipt_snapshot_scope','',false),set_config('md_supply.receipt_commit','',false)",
        );
        const privileges = await f.db.query(`select p.proname from pg_proc p
        where p.oid in (
         'md_supply.finish_receipt(md_supply.receipt_plans,uuid)'::regprocedure,
         'md_supply.finish_receipt_before_151(md_supply.receipt_plans,uuid)'::regprocedure,
         'public.pos_read_before_receipt_151()'::regprocedure)
        and (has_function_privilege('authenticated',p.oid,'EXECUTE')
         or has_function_privilege('anon',p.oid,'EXECUTE')
         or has_function_privilege('service_role',p.oid,'EXECUTE'))`);
        assert.deepEqual(privileges.rows, []);
      },
    );

    await t.test("authorization, epoch and confirmation remain mandatory", async () => {
      for (const user of [f.other, f.cashier]) {
        await f.as(user);
        await assert.rejects(call(), /akses|izin|hak|gudang|toko/i);
      }
      await f.as(f.worker);
      await assert.rejects(
        call({ ...request, dataEpoch: id() }),
        (error) => error.code === "P0142",
      );
      await assert.rejects(call({ ...request, confirmed: false }), /Konfirmasi/);
      assert.deepEqual(await counts(), empty);
    });

    await t.test(
      "a failed final read rolls back receipt and preserves saved scans",
      async () => {
        await f.db.exec("select set_config('test.fail_receipt_snapshot','on',false)");
        await assert.rejects(call(), /Test final snapshot failed/);
        await f.db.exec("select set_config('test.fail_receipt_snapshot','off',false)");
        assert.deepEqual(await counts(), empty);
        await resetReads();
        const state = await f.read();
        assert.equal(await reads(), 1, "read suppression must not survive failure");
        assert.equal(
          state.receiptPlans.find((plan) => plan.id === planId).receiving.status,
          "open",
        );
      },
    );

    await t.test(
      "successful finish returns complete state after one full read",
      async () => {
        await resetReads();
        const started = performance.now();
        const state = await call();
        t.diagnostic(
          `Optimized four-product finish: ${Math.round(performance.now() - started)} ms`,
        );
        assert.equal(await reads(), 1);
        assert.ok(Array.isArray(state.products));
        assert.ok(Array.isArray(state.lots));
        assert.equal(state.dataEpoch, epoch);
        assert.equal(state.me.userId, f.worker);
        const plan = state.receiptPlans.find((entry) => entry.id === planId);
        assert.equal(plan.receiving.status, "completed");
        assert.equal(plan.receiving.revision, scans.length + 1);
        assert.equal(plan.receiving.scans.length, scans.length);
        assert.ok(plan.receivedId);
        const lots = (
          await f.db.query(
            `select product_id,received_pieces,pieces,received_kg::float8,kg::float8,
            purchase_cost::float8,shipping_cost::float8,unit_cost::float8
           from md_pos_lots where shipment_id=$1`,
            [plan.receivedId],
          )
        ).rows;
        assert.equal(lots.length, products.length);
        for (const product of products) {
          const lot = lots.find((entry) => entry.product_id === product.id);
          assert.equal(lot.pieces, product.pieces);
          assert.equal(lot.received_pieces, product.pieces);
          assert.equal(lot.kg, product.grams / 1000);
          assert.equal(lot.received_kg, product.grams / 1000);
          assert.equal(lot.purchase_cost, product.purchaseCost);
          assert.ok(
            Math.abs(lot.unit_cost * lot.kg - (lot.purchase_cost + lot.shipping_cost)) <
              0.01,
          );
        }
        assert.ok(
          Math.abs(lots.reduce((sum, lot) => sum + lot.shipping_cost, 0) - 123456) < 0.01,
        );
        const posted = await counts();
        assert.deepEqual(posted, {
          lots: 4,
          units: 1086,
          tracking: 1086,
          journal: 4,
          shipments: 1,
          finishes: 1,
          scanned_grams: 2908709,
        });
        const tracking = await f.one(`select count(*)::int n,
        sum(grams)::int grams,count(distinct barcode)::int unique_barcodes
        from md_pos_fruit_units where status='available'`);
        assert.deepEqual(tracking, { n: 1086, grams: 2908709, unique_barcodes: 1086 });
        // A lost HTTP response retries the same operation against the completed
        // receipt, even though its original session revision is now behind.
        await resetReads();
        const replay = await call();
        assert.equal(await reads(), 1);
        assert.equal(
          replay.receiptPlans.find((entry) => entry.id === planId).receivedId,
          plan.receivedId,
        );
        assert.deepEqual(await counts(), posted);
        await assert.rejects(call({ ...request, confirmed: false }), /ID operasi/);
        await f.as(f.other);
        await assert.rejects(call(), /akses|izin|hak|gudang|toko/i);
        await f.as(f.worker);
        assert.deepEqual(await counts(), posted);
        await resetReads();
        assert.ok((await f.read()).products.length > 0);
        assert.equal(await reads(), 1, "later reads must remain complete");
      },
    );
  } finally {
    await f.db.close();
  }
});
