import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

const migration = fs.readFileSync("database/void-stock-correction-152.sql", "utf8");
test("owner corrects void stock exactly once without repeating refund or overwriting later use", async (t) => {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    const epoch = id();
    await f.db.query("update md_supply.operation_epoch set epoch=$1 where singleton", [
      epoch,
    ]);
    await f.db.query("update md_pos_products set sale_price=10000 where id=$1", [f.unit]);
    await f.db.query("update md_pos_products set price_kg=50000 where id=$1", [f.fruit]);
    const call = (action, payload, endpoint = "pos_mutate_027") =>
      f
        .one(`select public.${endpoint}($1,$2::jsonb) s`, [
          action,
          JSON.stringify({ dataEpoch: epoch, ...payload }),
        ])
        .then((row) => row.s);
    const snapshot = () =>
      f.one(`select jsonb_build_object(
      'orders',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_order_runs x),
      'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
      'units',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
      'barcodes',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
      'events',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_events x),
      'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x),
      'stock',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
      'fruitEvents',(select jsonb_agg(to_jsonb(x) order by event_id,barcode) from md_pos_fruit_events x)
    ) data`);
    const paymentState = () =>
      f.one(`select jsonb_build_object(
      'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x where category in ('sale','reversal')),
      'shifts',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cashier_shifts x),
      'entries',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cashier_shift_entries x),
      'points',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_point_ledger x)
    ) data`);
    const mixedLines = () => [
      { productId: f.unit, qty: 1, price: 10000 },
      {
        productId: f.fruit,
        lotId: f.fruitLot,
        unit: "KG",
        kg: 2,
        pieces: 1,
        price: 50000,
        barcode: f.barcodes[0],
      },
    ];
    const sale = async (mixed = true) => {
      await f.as(f.cashier);
      const orderId = id();
      await call("order_create", {
        id: orderId,
        storeId: f.store,
        date: day,
        payment: "Tunai",
        paid: mixed ? 110000 : 10000,
        lines: mixed ? mixedLines() : [mixedLines()[0]],
      });
      return orderId;
    };
    const request = async (orderId, returnStock) => {
      await f.as(f.cashier);
      const requestId = id();
      await call("cashier_approval_request", {
        id: requestId,
        storeId: f.store,
        date: day,
        kind: "void",
        orderId,
        reason: "Salah input barang",
        returnStock,
      });
      return requestId;
    };
    const approve = async (approvalId, extra = {}) => {
      await f.as(f.owner);
      return call("cashier_approval_decide", {
        id: id(),
        approvalId,
        decision: "approved",
        refundConfirmed: true,
        ...extra,
      });
    };
    const correction = async (orderId, returnStock, extra = {}) => {
      const o = await f.one("select void_meta from md_pos_order_runs where id=$1", [
        orderId,
      ]);
      return {
        id: id(),
        storeId: f.store,
        orderId,
        voidEventId: o.void_meta.eventId,
        expectedRevision: o.void_meta.stockCorrectionRevision || 0,
        returnStock,
        reason: "Kondisi barang diperiksa ulang",
        physicalConfirmed: true,
        ...extra,
      };
    };
    const correct = (p) => call("order_void_stock_correct", p, "pos_void_stock_mutate");
    await f.as(f.cashier);
    await call(
      "cashier_shift_open",
      { id: id(), storeId: f.store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    const preOrder = await sale();
    const preRequest = await request(preOrder, false);
    await f.as(f.owner);
    const beforeInstall = await snapshot();
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(await snapshot(), beforeInstall);
    assert.equal((await f.read()).voidStockVersion, 152);

    await t.test(
      "owner can fix requested waste before approval; original request stays audited",
      async () => {
        const state = await approve(preRequest, { returnStock: true });
        const approval = state.cashierApprovals.find((a) => a.id === preRequest);
        assert.equal(approval.details.returnStock, true);
        assert.equal(approval.details.requestedReturnStock, false);
        assert.equal(
          state.orders.find((o) => o.id === preOrder).void_meta.returnStock,
          true,
        );
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).kg, 5);
        assert.equal(state.unitLots.find((l) => l.id === f.unitLot).qty, 10);
        assert.equal(
          state.fruitUnits.find((u) => u.barcode === f.barcodes[0]).status,
          "available",
        );
      },
    );

    const orderId = await sale();
    const requestId = await request(orderId, false);
    await approve(requestId);
    const originalVoid = (
      await f.one("select void_meta from md_pos_order_runs where id=$1", [orderId])
    ).void_meta;
    const payments = await paymentState();
    const restore = await correction(orderId, true);

    await t.test(
      "changed fruit identity rolls back every stock line in a restore",
      async () => {
        await f.db.query("update md_pos_fruit_units set last_event=$1 where barcode=$2", [
          id(),
          f.barcodes[0],
        ]);
        const before = await snapshot();
        await assert.rejects(correct(restore), /sudah berubah setelah void/);
        assert.deepEqual(await snapshot(), before);
        await f.db.query("update md_pos_fruit_units set last_event=$1 where barcode=$2", [
          originalVoid.eventId,
          f.barcodes[0],
        ]);
      },
    );

    await t.test(
      "non-owner, stale version, wrong reference, unconfirmed goods and old epoch cannot change stock",
      async () => {
        const before = await snapshot();
        for (const who of [f.cashier, f.admin, f.worker]) {
          await f.as(who);
          await assert.rejects(correct(restore), /Hanya akun owner/);
        }
        await f.as(f.owner);
        for (const [changes, error] of [
          [{ expectedRevision: 9 }, /sudah berubah/],
          [{ voidEventId: id() }, /Referensi void/],
          [{ storeId: f.warehouse }, /Referensi void/],
          [{ physicalConfirmed: false }, /keberadaan barang/],
          [{ dataEpoch: id() }, /direset/],
        ])
          await assert.rejects(correct({ ...restore, ...changes }), error);
        assert.deepEqual(await snapshot(), before);
      },
    );

    await t.test(
      "restore updates original batches, barcodes and loss only; replay never adds stock twice",
      async () => {
        const state = await correct(restore);
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).kg, 5);
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).pieces, 2);
        assert.equal(state.unitLots.find((l) => l.id === f.unitLot).qty, 10);
        assert.equal(
          state.fruitUnits.find((u) => u.barcode === f.barcodes[0]).status,
          "available",
        );
        const meta = state.orders.find((o) => o.id === orderId).void_meta;
        assert.equal(meta.eventId, originalVoid.eventId);
        assert.equal(meta.decisionEventId, originalVoid.decisionEventId);
        assert.equal(meta.stockCorrectionRevision, 1);
        assert.equal(meta.stockCorrection.eventId, restore.id);
        assert.equal(meta.returned.length, 2);
        assert.deepEqual(await paymentState(), payments);
        const loss = await f.one(
          "select sum(cost) total from md_pos_money_journal where category='loss' and event_id=any($1::uuid[])",
          [[originalVoid.eventId, restore.id]],
        );
        assert.equal(Number(loss.total), 0);
        const once = await snapshot();
        await correct(restore);
        assert.deepEqual(await snapshot(), once);
        await assert.rejects(correct({ ...restore, returnStock: false }), /ID operasi/);
        await assert.rejects(correct({ ...restore, id: id() }), /sudah berubah/);
        assert.deepEqual(await snapshot(), once);
      },
    );

    await t.test(
      "owner can correct back to waste, with revision history and no second refund",
      async () => {
        const waste = await correction(orderId, false);
        const state = await correct(waste);
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).kg, 3);
        assert.equal(state.unitLots.find((l) => l.id === f.unitLot).qty, 9);
        assert.equal(
          state.fruitUnits.find((u) => u.barcode === f.barcodes[0]).status,
          "waste",
        );
        assert.equal(
          state.orders.find((o) => o.id === orderId).void_meta.stockCorrections.length,
          2,
        );
        assert.deepEqual(await paymentState(), payments);
        const afterWaste = await snapshot();
        assert.equal((await correct(restore)).voidStockCorrection.eventId, restore.id);
        assert.deepEqual(
          await snapshot(),
          afterWaste,
          "replaying an earlier correction does not replace the later condition",
        );
        await correct(await correction(orderId, true));
      },
    );

    await t.test(
      "later barcode sale prevents correction atomically, including earlier unit edits",
      async () => {
        const stale = await correction(orderId, false);
        await f.as(f.cashier);
        await call("order_create", {
          id: id(),
          storeId: f.store,
          date: day,
          payment: "Tunai",
          paid: 100000,
          lines: [mixedLines()[1]],
        });
        await f.as(f.owner);
        const before = await snapshot();
        await assert.rejects(correct(stale), /sudah berubah setelah void/);
        assert.deepEqual(await snapshot(), before);
      },
    );

    await t.test("nonbarcode goods cannot be removed after later stock use", async () => {
      const unitOrder = await sale(false);
      await approve(await request(unitOrder, true));
      const stale = await correction(unitOrder, false);
      await sale(false);
      await f.as(f.owner);
      const before = await snapshot();
      await assert.rejects(correct(stale), /mutasi sesudah pengembalian/);
      assert.deepEqual(await snapshot(), before);
    });

    await t.test(
      "stock opname that already restored nonbarcode goods prevents a duplicate correction",
      async () => {
        const unitOrder = await sale(false);
        await approve(await request(unitOrder, false));
        const restoreUnit = await correction(unitOrder, true);
        const sid = id();
        const opname = (action, p) => call(action, p, "pos_stock_opname_mutate");
        await opname("stock_opname_create", {
          id: sid,
          storeId: f.store,
          note: "Koreksi hitungan fisik",
        });
        const session = async () =>
          (await f.read()).stockOpnames.find((s) => s.id === sid);
        for (const line of (await session()).lines)
          await opname("stock_opname_count", {
            id: id(),
            sessionId: sid,
            expectedRevision: (await session()).revision,
            lotId: line.lotId,
            kind: line.kind,
            reason: "Hitungan barang fisik",
            ...(line.kind === "fruit"
              ? {
                  barcodes: line.availableBarcodes
                    .filter((b) => b.status !== "missing")
                    .map((b) => b.barcode),
                }
              : { qty: line.systemQty + (line.lotId === f.unitLot ? 1 : 0) }),
          });
        await opname("stock_opname_submit", {
          id: id(),
          sessionId: sid,
          expectedRevision: (await session()).revision,
        });
        await opname("stock_opname_approve", {
          id: id(),
          sessionId: sid,
          expectedRevision: (await session()).revision,
        });
        const before = await snapshot();
        await assert.rejects(correct(restoreUnit), /tambahan stok setelah void/);
        assert.deepEqual(await snapshot(), before);
      },
    );

    await t.test(
      "internal readers remain private and anonymous RPC execution is denied",
      async () => {
        for (const role of ["anon", "authenticated", "service_role"])
          assert.equal(
            (
              await f.one(
                "select has_function_privilege($1,'md_supply.void_stock_read(uuid,uuid)','EXECUTE') allowed",
                [role],
              )
            ).allowed,
            false,
          );
        assert.equal(
          (
            await f.one(
              "select has_function_privilege('anon','public.pos_void_stock_mutate(text,jsonb)','EXECUTE') allowed",
            )
          ).allowed,
          false,
        );
        assert.equal(
          (
            await f.one(
              "select has_function_privilege('authenticated','public.pos_void_stock_mutate(text,jsonb)','EXECUTE') allowed",
            )
          ).allowed,
          true,
        );
      },
    );
  } finally {
    await f.db.close();
  }
});
