import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { cashFlowSheets } from "../pos/transaksi/cash-flow.mjs";

test("branch wholesale follows the complete migration chain and keeps stock, payment and access consistent", async (t) => {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const patch of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
      "void-stock-correction-152",
      "cash-rounding-down500-153",
      "read-performance-154",
      "supply-read-performance-155",
      "read-memory-156",
      "wholesale-branch-stock-157",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const epoch = id();
    const otherStore = id();
    await f.db.query(
      "insert into md_pos_stores(id,name) values($1,'Cabang lain fixture')",
      [otherStore],
    );
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    const request = (extra) => ({ id: id(), dataEpoch: epoch, ...extra });
    const create = (extra = {}) =>
      request({
        storeId: f.store,
        kind: "wholesale",
        buyer: { name: "Pelanggan wholesale fixture" },
        carrier: "Petugas fixture",
        paymentMode: "pending",
        rates: [
          { productId: f.fruit, sourceLotId: f.fruitLot, unit: "kg", price: 70000 },
        ],
        ...extra,
      });
    const order = async (orderId) =>
      (await f.read()).outboundOrders.find((row) => row.id === orderId);
    const act = async (action, orderId, extra = {}) => {
      const current = await order(orderId);
      const payload = request({ orderId, expectedRevision: current.revision, ...extra });
      await f.mutate(action, payload);
      return payload;
    };
    const fingerprint = () =>
      f.one(`select md5(jsonb_build_object(
       'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
       'fruit',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
       'orders',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.outbound_orders x),
       'items',(select jsonb_agg(to_jsonb(x) order by order_id,barcode) from md_supply.outbound_items x),
       'payments',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.outbound_payments x),
       'sales',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_sales x),
       'journal',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
       'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x),
       'events',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.events x)
      )::text) value`);
    const functions = () =>
      f.db
        .query(`select p.oid::regprocedure::text signature,p.prosecdef,p.proconfig,p.proacl::text
       from pg_proc p where p.oid in (
        'public.pos_warehouse_mutate(text,jsonb)'::regprocedure,
        'public.pos_warehouse_mutate_before_epoch_142(text,jsonb)'::regprocedure,
        'public.pos_cash_flow_read(jsonb)'::regprocedure,
        'public.pos_read()'::regprocedure)
       order by 1`);
    const payment = {
      date: day,
      method: "transfer",
      reference: "Bukti pembayaran fixture",
      paymentConfirmed: true,
    };
    const flow = async (store = "") =>
      (
        await f.one("select public.pos_cash_flow_read($1::jsonb) r", [
          JSON.stringify({ from: day, to: day, store }),
        ])
      ).r;
    const total = (report, kind) =>
      report.rows
        .filter((row) => row.kind === kind)
        .reduce((sum, row) => sum + row.amount, 0);
    const repair = fs.readFileSync("database/wholesale-branch-repair-158.sql", "utf8");
    const first = create();

    await t.test(
      "157 reproduces the blocker and 158 preserves privileges and data",
      async () => {
        const before = await fingerprint();
        const beforeFunctions = (await functions()).rows;
        await assert.rejects(
          f.mutate("outbound_save", first),
          /Distribusi dinonaktifkan/,
        );
        assert.deepEqual(await fingerprint(), before);
        await f.db.exec(repair);
        await f.db.exec(repair);
        assert.deepEqual(await fingerprint(), before);
        assert.deepEqual((await functions()).rows, beforeFunctions);
        assert.equal(
          (
            await f.one(
              "select has_function_privilege('authenticated','public.pos_warehouse_mutate_before_epoch_142(text,jsonb)','EXECUTE') allowed",
            )
          ).allowed,
          false,
        );
      },
    );

    await t.test(
      "only back office creates a branch wholesale note and retries preserve one note",
      async () => {
        await f.as(f.cashier);
        await assert.rejects(f.mutate("outbound_save", first), /akses/i);
        await f.as(f.worker);
        await assert.rejects(f.mutate("outbound_save", first), /akses/i);
        await f.as(f.owner);
        await assert.rejects(
          f.mutate("outbound_save", { ...first, dataEpoch: id() }),
          /generasi|reset|data.*berubah/i,
        );
        await assert.rejects(
          f.mutate("outbound_save", create({ kind: "transfer", targetId: f.warehouse })),
          /Distribusi dinonaktifkan/,
        );
        await assert.rejects(
          f.mutate("outbound_save", create({ storeId: f.warehouse })),
          /Lokasi store tidak sesuai/,
        );
        await f.mutate("outbound_save", first);
        const once = await fingerprint();
        await f.mutate("outbound_save", first);
        assert.deepEqual(await fingerprint(), once);
        await assert.rejects(
          f.mutate("outbound_save", { ...first, carrier: "Isi berbeda" }),
          /ID operasi/,
        );
        assert.equal((await order(first.id)).status, "packing");
        assert.equal((await f.read()).lots.find((lot) => lot.id === f.fruitLot).kg, 5);
      },
    );

    await t.test(
      "assigned branch prepares labels without seeing cost or issuing invoices",
      async () => {
        await f.as(f.other);
        assert.equal(
          (await f.read()).outboundOrders.some((row) => row.id === first.id),
          false,
        );
        await assert.rejects(
          f.mutate(
            "outbound_scan",
            request({ orderId: first.id, expectedRevision: 1, barcode: f.barcodes[0] }),
          ),
          /akses/i,
        );
        await f.as(f.worker);
        const view = await order(first.id);
        assert.equal(view.rates[0].price, undefined);
        assert.equal(view.total, undefined);
        await act("outbound_scan", first.id, { barcode: f.barcodes[0] });
        const scan = await order(first.id);
        assert.equal(scan.items.length, 1);
        await act("outbound_scan", first.id, { barcode: f.barcodes[0] });
        assert.equal((await order(first.id)).items.length, 1);
        await act("outbound_ready", first.id);
        await assert.rejects(
          act("outbound_issue", first.id, { paymentMode: "pending" }),
          /akses/i,
        );
        assert.equal((await f.read()).lots.find((lot) => lot.id === f.fruitLot).kg, 5);
      },
    );

    await t.test(
      "reserved wholesale fruit cannot also be packed for a branch transfer",
      async () => {
        await f.as(f.owner);
        const target = id();
        await f.db.query(
          "insert into md_pos_stores(id,name) values($1,'Tujuan transfer fixture')",
          [target],
        );
        const note = request({
          storeId: f.store,
          toStoreId: target,
          senderEmployeeId: f.worker,
          lines: [{ productId: f.fruit, qty: 2 }],
        });
        await f.mutate("branch_note_create", note);
        await f.as(f.worker);
        const before = await fingerprint();
        await assert.rejects(
          f.mutate(
            "branch_note_pack",
            request({
              noteId: note.id,
              revision: 0,
              barcodes: [f.barcodes[0]],
              quantities: [],
            }),
          ),
          /Barcode.*tidak tersedia/i,
        );
        assert.deepEqual(await fingerprint(), before);
        await f.as(f.owner);
        await f.mutate("branch_note_cancel", request({ noteId: note.id, revision: 0 }));
      },
    );

    await t.test(
      "pending invoice, partial payment and handover post stock and HPP exactly once",
      async () => {
        await f.as(f.owner);
        const invoice = await act("outbound_issue", first.id, { paymentMode: "pending" });
        assert.equal((await order(first.id)).total, 140000);
        assert.equal((await order(first.id)).paid, 0);
        assert.equal(
          (await f.read()).sales.some((sale) => sale.id === first.id),
          false,
        );
        let once = await fingerprint();
        await f.mutate("outbound_issue", invoice);
        assert.deepEqual(await fingerprint(), once);
        const partial = await act("outbound_payment", first.id, {
          ...payment,
          amount: 50000,
        });
        once = await fingerprint();
        await f.mutate("outbound_payment", partial);
        assert.deepEqual(await fingerprint(), once);
        await assert.rejects(
          act("outbound_payment", first.id, { ...payment, amount: 90001 }),
          /melebihi sisa/,
        );
        await f.as(f.worker);
        const dispatch = await act("outbound_dispatch", first.id, { confirmed: true });
        once = await fingerprint();
        await f.mutate("outbound_dispatch", dispatch);
        assert.deepEqual(await fingerprint(), once);
        await f.as(f.owner);
        const state = await f.read();
        assert.equal(state.lots.find((lot) => lot.id === f.fruitLot).kg, 3);
        assert.equal(state.lots.find((lot) => lot.id === f.fruitLot).pieces, 1);
        assert.equal(
          state.fruitUnits.find((unit) => unit.barcode === f.barcodes[0]).status,
          "sold",
        );
        assert.equal(
          state.fruitUnits.find((unit) => unit.barcode === f.barcodes[1]).status,
          "available",
        );
        const sale = state.sales.find((row) => row.id === first.id);
        assert.equal(sale.total, 140000);
        assert.equal(sale.paid, 50000);
        assert.equal(sale.paymentStatus, "partial");
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_sales where wholesale_order_id=$1",
              [first.id],
            )
          ).n,
          1,
        );
        assert.equal(
          (
            await f.one(
              "select sum(cost)::float8 cost from md_pos_money_journal where event_id=$1",
              [dispatch.id],
            )
          ).cost,
          100000,
        );
        assert.equal(
          (
            await f.one(
              "select sum(qty)::float8 kg from md_pos_stock_journal where event_id=$1",
              [dispatch.id],
            )
          ).kg,
          -2,
        );
      },
    );

    await t.test(
      "branch report includes wholesale once and keeps historical distribution separate",
      async () => {
        const branch = await flow(f.store);
        const all = await flow();
        assert.equal(total(branch, "branch_wholesale_invoice"), 140000);
        assert.equal(total(branch, "branch_wholesale_collection"), 50000);
        assert.equal(branch.receivables.branch_wholesale, 90000);
        assert.equal(total(branch, "wholesale_collection"), 0);
        assert.equal(total(all, "branch_wholesale_collection"), 50000);
        assert.equal(total(await flow(otherStore), "branch_wholesale_collection"), 0);
        const sheets = cashFlowSheets(branch, f.store, day, day);
        assert(sheets.some((sheet) => sheet.name === "Wholesale cabang"));
        assert(!sheets.some((sheet) => /Distribusi/.test(sheet.name)));
        assert.equal(
          (await f.one("select public.pos_deposit_summary($1) s", [f.store])).s.pending,
          0,
          "wholesale collection is not silently assigned to the retail deposit ledger",
        );
        await act("outbound_payment", first.id, { ...payment, amount: 90000 });
        assert.equal((await order(first.id)).paid, 140000);
        assert.equal((await flow(f.store)).receivables.branch_wholesale, 0);
      },
    );

    await t.test(
      "pay-now invoice records payment only with confirmation and dispatches remaining fruit",
      async () => {
        const second = create({
          rates: [
            { productId: f.fruit, sourceLotId: f.fruitLot, unit: "kg", price: 75000 },
          ],
        });
        await f.mutate("outbound_save", second);
        await f.as(f.worker);
        await act("outbound_scan", second.id, { barcode: f.barcodes[1] });
        await act("outbound_ready", second.id);
        await f.as(f.owner);
        const before = await fingerprint();
        await assert.rejects(
          act("outbound_issue", second.id, { paymentMode: "paid" }),
          /Konfirmasi uang/,
        );
        assert.deepEqual(await fingerprint(), before);
        await act("outbound_issue", second.id, { paymentMode: "paid", ...payment });
        assert.equal((await order(second.id)).paid, 225000);
        await f.as(f.worker);
        await act("outbound_dispatch", second.id, { confirmed: true });
        await f.as(f.owner);
        assert.equal((await f.read()).lots.find((lot) => lot.id === f.fruitLot).kg, 0);
        assert.equal(total(await flow(f.store), "branch_wholesale_collection"), 365000);
      },
    );

    await t.test(
      "historical warehouse wholesale remains cancellable under its original permission",
      async () => {
        const legacy = id();
        await f.db.query(
          "insert into md_supply.outbound_orders(id,kind,source_id,rates,payment_mode,carrier,created_by) values($1,'wholesale',$2,'[]','pending','Legacy fixture',$3)",
          [legacy, f.warehouse, f.owner],
        );
        await f.as(f.worker);
        await assert.rejects(
          f.mutate(
            "outbound_cancel",
            request({
              orderId: legacy,
              expectedRevision: 0,
              reason: "Koreksi dokumen historis",
            }),
          ),
          /akses/i,
        );
        await f.as(f.owner);
        await act("outbound_cancel", legacy, { reason: "Koreksi dokumen historis" });
        assert.equal((await order(legacy)).status, "cancelled");
      },
    );
  } finally {
    await f.db.close();
  }
});
