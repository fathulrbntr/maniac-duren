import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { cashFlowSheets } from "../pos/transaksi/cash-flow.mjs";
import { salesReport, marginReport } from "../pos/laporan/reports.mjs";
import { applySupplyResponse } from "../pos/sistem/warehouse-flow.mjs";

test("wholesale goods, collection dates and branch deposits share one ledger", async (t) => {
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
      "wholesale-branch-repair-158",
      "attendance-read-access-159",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const epoch = id();
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    const dates = await f.one(
      "select (now() at time zone 'Asia/Jakarta')::date::text today, ((now() at time zone 'Asia/Jakarta')::date-1)::text yesterday",
    );
    const day = dates.today,
      yesterday = dates.yesterday;
    const request = (extra) => ({ id: id(), dataEpoch: epoch, ...extra });
    const unitRate = {
      kind: "unit",
      productId: f.unit,
      sourceLotId: f.unitLot,
      unit: "pcs",
      qty: 4,
      price: 1500,
    };
    const create = (rates, extra = {}) =>
      request({
        storeId: f.store,
        kind: "wholesale",
        buyer: { name: "Wholesale fixture" },
        carrier: "Petugas fixture",
        paymentMode: "pending",
        rates,
        ...extra,
      });
    const mixed = create([
      { productId: f.fruit, sourceLotId: f.fruitLot, unit: "kg", price: 70000 },
      unitRate,
    ]);
    const order = async (key) =>
      (await f.read()).outboundOrders.find((row) => row.id === key);
    const act = async (action, key, extra = {}) => {
      const payload = request({
        orderId: key,
        expectedRevision: (await order(key)).revision,
        ...extra,
      });
      const response = await f.mutate(action, payload);
      return { payload, response };
    };
    const summary = async (store = f.store) =>
      (await f.one("select public.pos_deposit_summary($1) s", [store])).s;
    const flow = async (from = day, to = day, store = f.store) =>
      (
        await f.one("select public.pos_cash_flow_read($1::jsonb) s", [
          JSON.stringify({ store, from, to }),
        ])
      ).s;
    const total = (report, kind, column = "amount") =>
      report.rows
        .filter((row) => row.kind === kind)
        .reduce((sum, row) => sum + row[column], 0);
    const fingerprint = () =>
      f.one(`select md5(jsonb_build_object(
      'units',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
      'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
      'orders',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.outbound_orders x),
      'payments',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.outbound_payments x),
      'sales',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_sales x),
      'journal',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
      'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x),
      'deposits',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cash_deposits x),
      'events',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.events x)
    )::text) value`);
    const payment = {
      date: day,
      method: "transfer",
      reference: "Bukti fixture",
      paymentConfirmed: true,
    };

    await t.test(
      "reproduce nonfruit blocker and install without touching operations or RPC settings",
      async () => {
        await assert.rejects(f.mutate("outbound_save", mixed), /transfer toko/);
        await assert.rejects(
          f.one("select public.pos_cash_deposit_mutate('cash_deposit_save',$1::jsonb)", [
            JSON.stringify(
              request({
                storeId: f.store,
                amount: 1,
                bank: "Bank PT",
                proof: "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA==",
              }),
            ),
          ]),
          /Tanggal dan identitas setoran.*isian tidak dikenal/,
        );
        const before = await fingerprint();
        const settings = async () =>
          (
            await f.db.query(
              "select oid::regprocedure::text signature,prosecdef,proconfig,proacl::text from pg_proc where oid in ('public.pos_read()'::regprocedure,'public.pos_cash_flow_read(jsonb)'::regprocedure,'md_supply.outbound_result(uuid,uuid)'::regprocedure) order by 1",
            )
          ).rows;
        const original = await settings();
        for (const patch of [
          "wholesale-units-161",
          "wholesale-branch-deposits-162",
          "wholesale-units-161",
          "wholesale-branch-deposits-162",
        ])
          await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
        assert.deepEqual(await fingerprint(), before);
        assert.deepEqual(await settings(), original);
        assert.equal((await f.read()).wholesaleUnitVersion, 161);
        assert.equal((await f.read()).wholesaleDepositVersion, 162);
      },
    );

    await t.test(
      "scan invoice saves exact labels atomically and keeps store confirmation",
      async () => {
        const sql = fs.readFileSync("database/wholesale-invoice-scans-163.sql", "utf8");
        const before = await fingerprint();
        await f.db.exec(sql);
        await f.db.exec(sql);
        assert.deepEqual(await fingerprint(), before);
        assert.equal((await f.read()).wholesaleScanVersion, 163);
        const scan = (index) => ({
          barcode: f.barcodes[index],
          productId: f.fruit,
          sourceLotId: f.fruitLot,
          grams: index ? 3000 : 2000,
        });
        const draft = (fruitScans) => create([mixed.rates[0]], { fruitScans });
        for (const bad of [
          [scan(0), scan(0)],
          [scan(0), { ...scan(1), grams: 2000 }],
          [{ ...scan(0), barcode: "92010312260000090013002000" }],
          [{ ...scan(0), productId: f.unit }],
          [{ ...scan(0), sourceLotId: id() }],
        ])
          await assert.rejects(f.mutate("outbound_save", draft(bad)), /Barcode/);
        assert.deepEqual(await fingerprint(), before);
        const doc = draft([scan(0)]);
        await f.as(f.worker);
        await assert.rejects(f.mutate("outbound_save", doc), /akses/i);
        await f.as(f.owner);
        const result = await f.mutate("outbound_save", doc);
        assert.equal(result.outbound.status, "packing");
        assert.equal(result.outbound.items[0].barcode, f.barcodes[0]);
        const once = await fingerprint();
        await f.mutate("outbound_save", doc);
        await assert.rejects(
          f.mutate("outbound_save", draft([scan(1), scan(0)])),
          /Barcode/,
        );
        assert.deepEqual(await fingerprint(), once);
        const extra = {
          ...draft([scan(1)]),
          orderId: doc.id,
          expectedRevision: result.outbound.revision,
        };
        const updated = await f.mutate("outbound_save", extra);
        assert.deepEqual(updated.outbound.items.map((i) => i.barcode).sort(), f.barcodes);
        await f.as(f.worker);
        await act("outbound_ready", doc.id);
        await f.as(f.owner);
        assert.equal((await order(doc.id)).total, 350000);
        await assert.rejects(
          f.mutate("outbound_save", {
            ...draft([scan(1)]),
            orderId: doc.id,
            expectedRevision: (await order(doc.id)).revision,
          }),
          /penyiapan/,
        );
        await act("outbound_cancel", doc.id, { reason: "Batalkan nota uji barcode" });
      },
    );

    await t.test("batch quantity and common reservations remain enforced", async () => {
      await assert.rejects(
        f.mutate("outbound_save", create([{ ...unitRate, qty: 1.5 }])),
        /bulat/,
      );
      await assert.rejects(
        f.mutate("outbound_save", create([{ ...unitRate, unit: "ml" }])),
        /satuan/,
      );
      await assert.rejects(
        f.mutate("outbound_save", create([unitRate, unitRate])),
        /sama/,
      );
      await f.mutate("outbound_save", mixed);
      const once = await fingerprint();
      await f.mutate("outbound_save", mixed);
      assert.deepEqual(await fingerprint(), once);
      await assert.rejects(
        f.mutate("outbound_save", create([{ ...unitRate, qty: 7 }])),
        /melebihi stok/,
      );
      await assert.rejects(
        f.db.query("update md_pos_unit_lots set qty=3 where id=$1", [f.unitLot]),
        /dipesan/,
      );
      assert.deepEqual(await fingerprint(), once);
      const cancelled = create([{ ...unitRate, qty: 6 }]);
      await f.mutate("outbound_save", cancelled);
      await f.as(f.worker);
      await act("outbound_ready", cancelled.id, { unitCounts: { [f.unitLot]: 6 } });
      await f.as(f.owner);
      await act("outbound_issue", cancelled.id, { paymentMode: "pending" });
      await act("outbound_cancel", cancelled.id, {
        reason: "Koreksi nota belum dibayar",
      });
      assert.equal((await order(cancelled.id)).status, "cancelled");
      assert.equal((await summary()).pending, 0);
      assert.equal((await f.read()).unitLots.find((lot) => lot.id === f.unitLot).qty, 10);
    });

    await t.test(
      "branch staff prepare physical counts and fruit, never invoice or see costs",
      async () => {
        await f.as(f.worker);
        const current = await order(mixed.id);
        assert.equal(current.rates[1].price, undefined);
        assert.equal(current.total, undefined);
        await assert.rejects(act("outbound_ready", mixed.id), /jumlah fisik/);
        await act("outbound_scan", mixed.id, { barcode: f.barcodes[0] });
        await assert.rejects(
          act("outbound_ready", mixed.id, { unitCounts: { [f.unitLot]: 3 } }),
          /Jumlah fisik/,
        );
        await act("outbound_ready", mixed.id, { unitCounts: { [f.unitLot]: 4 } });
        await assert.rejects(act("outbound_issue", mixed.id), /akses/i);
        await f.as(f.owner);
        await act("outbound_issue", mixed.id, { paymentMode: "pending" });
        assert.equal((await order(mixed.id)).total, 146000);
        assert.equal((await order(mixed.id)).collectionStoreId, f.store);
        assert.equal((await summary()).pending, 0);
        await f.db.query(
          "update md_supply.outbound_orders set issued_at=issued_at-interval '1 day' where id=$1",
          [mixed.id],
        );
      },
    );

    await t.test(
      "only received money joins deposits, on its payment day, including before handover",
      async () => {
        await act("outbound_payment", mixed.id, {
          ...payment,
          date: yesterday,
          method: "cash",
          amount: 10000,
        });
        let sums = await summary();
        assert.equal(sums.netSales, 0);
        assert.equal(sums.netCash, 10000);
        assert.equal(sums.wholesaleCollected, 10000);
        assert.equal(sums.wholesaleToday, 0);
        assert.equal(sums.receiptsTotal, 10000);
        assert.equal(sums.pending, 10000);
        assert.equal(
          total(await flow(), "branch_wholesale_collection", "opening"),
          10000,
        );
        assert.equal(total(await flow(), "branch_wholesale_collection"), 0);
        const state = await f.read();
        const { payload, response } = await act("outbound_payment", mixed.id, {
          ...payment,
          amount: 5000,
        });
        const once = await fingerprint();
        await f.mutate("outbound_payment", payload);
        assert.deepEqual(await fingerprint(), once);
        assert.equal(response.cashDepositSummary[0].pending, 15000);
        const merged = applySupplyResponse(state, response);
        assert.equal(
          merged.cashDepositSummary.find((row) => row.storeId === f.store).pending,
          15000,
        );
        sums = await summary();
        assert.equal(sums.wholesaleCollected, 15000);
        assert.equal(sums.receiptsToday, 5000);
        assert.equal(sums.salesToday, 0);
        assert.equal((await flow()).receivables.branch_wholesale, 131000);
        await assert.rejects(
          act("outbound_payment", mixed.id, { ...payment, amount: 131001 }),
          /melebihi/,
        );
        await assert.rejects(
          act("outbound_cancel", mixed.id, { reason: "Koreksi invoice" }),
          /belum dibayar/,
        );
      },
    );

    await t.test(
      "deposit guard, PT cash flow and cancellation use received money once",
      async () => {
        const proof = "data:image/png;base64,iVBORw0KGgoAAAAAAAAAAA==";
        const record = request({
          storeId: f.store,
          amount: 10000,
          bank: "Bank PT",
          proof,
        });
        const deposit = (payload) =>
          f.one(
            "select public.pos_cash_deposit_mutate('cash_deposit_save',$1::jsonb) s",
            [JSON.stringify(payload)],
          );
        await assert.rejects(
          deposit({ ...record, dataEpoch: id() }),
          /generasi|reset|data.*berubah/i,
        );
        await assert.rejects(
          deposit({ ...record, depositDate: yesterday }),
          /isian tidak dikenal/i,
        );
        await assert.rejects(deposit({ ...record, amount: 15001 }), /melebihi/);
        await deposit(record);
        const once = await fingerprint();
        await deposit(record);
        assert.deepEqual(await fingerprint(), once);
        assert.equal((await summary()).pending, 5000);
        assert.equal(total(await flow(), "deposit"), 10000);
        assert.equal(total(await flow(), "branch_wholesale_collection"), 5000);
        const sheets = cashFlowSheets(await flow(), f.store, day, day);
        const branch = sheets.find((sheet) => sheet.name === "Transaksi Toko");
        assert.equal(branch.rows.at(-1)[1], 5000);
        const company = sheets.find(
          (sheet) => sheet.name === "PT. Altara Rasa Nusantara",
        );
        assert.equal(
          company.rows.find(([label]) => label === "Setoran dari toko")[1],
          10000,
        );
        await f.one(
          "select public.pos_cash_deposit_mutate('cash_deposit_void',$1::jsonb) s",
          [
            JSON.stringify(
              request({ depositId: record.id, reason: "Koreksi setoran fixture" }),
            ),
          ],
        );
        assert.equal((await summary()).pending, 15000);
      },
    );

    await t.test(
      "mixed wholesale posts each stock and cost once and is visible in product profit reports",
      async () => {
        await f.as(f.worker);
        const { payload } = await act("outbound_dispatch", mixed.id, { confirmed: true });
        const once = await fingerprint();
        await f.mutate("outbound_dispatch", payload);
        assert.deepEqual(await fingerprint(), once);
        await f.as(f.owner);
        const state = await f.read();
        assert.equal(state.unitLots.find((lot) => lot.id === f.unitLot).qty, 6);
        assert.equal(state.lots.find((lot) => lot.id === f.fruitLot).kg, 3);
        const sale = state.sales.find((row) => row.id === mixed.id);
        assert.equal(sale.lines.length, 2);
        assert.equal(sale.lines.find((line) => line.kind === "unit").qty, 4);
        assert.equal(sale.lines.find((line) => line.kind === "unit").unitCost, 1000);
        const journal = await f.one(
          "select sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where event_id=$1",
          [payload.id],
        );
        assert.deepEqual(journal, { revenue: 146000, cost: 104000 });
        const report = salesReport(state, { store: f.store, from: day, to: day });
        assert.equal(report.products.find((product) => product.id === f.unit).qty, 4);
        assert.equal(
          report.products.find((product) => product.id === f.unit).revenue,
          6000,
        );
        const margins = marginReport(state, { store: f.store, from: day, to: day });
        assert.equal(margins.cogs, 104000);
        assert.equal(margins.revenue - margins.cogs, 42000);
        assert.equal((await summary()).pending, 15000);
        await f.as(f.cashier);
        const cashState = await f.read();
        assert(
          cashState.sales
            .flatMap((row) => row.lines)
            .every((line) => line.unitCost === undefined),
        );
        await f.as(f.other);
        assert(!(await f.read()).sales.some((row) => row.id === mixed.id));
        await f.as(f.owner);
      },
    );

    await t.test(
      "later settlement changes collections and receivables, not income, HPP or stock",
      async () => {
        const before = await f.one(
          "select count(*)::int count,sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where category='sale'",
        );
        await act("outbound_payment", mixed.id, { ...payment, amount: 131000 });
        const after = await f.one(
          "select count(*)::int count,sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where category='sale'",
        );
        assert.deepEqual(after, before);
        assert.equal((await summary()).pending, 146000);
        assert.equal((await summary()).wholesaleToday, 136000);
        assert.equal((await flow()).receivables.branch_wholesale, 0);
        assert.equal(
          total(await flow(yesterday, yesterday), "branch_wholesale_collection"),
          10000,
        );
        assert.equal(
          (await flow(yesterday, yesterday)).receivables.branch_wholesale,
          136000,
        );
      },
    );

    await t.test(
      "unit-only pay-now invoice, cancellation and permission checks keep their original contracts",
      async () => {
        const second = create([{ ...unitRate, qty: 6 }]);
        await f.mutate("outbound_save", second);
        await f.as(f.worker);
        await act("outbound_ready", second.id, { unitCounts: { [f.unitLot]: 6 } });
        await f.as(f.owner);
        await assert.rejects(
          act("outbound_issue", second.id, { paymentMode: "paid" }),
          /Konfirmasi uang/,
        );
        await act("outbound_issue", second.id, {
          ...payment,
          paymentMode: "paid",
          method: "cash",
        });
        assert.equal((await summary()).pending, 155000);
        await f.as(f.worker);
        await act("outbound_dispatch", second.id, { confirmed: true });
        await f.as(f.owner);
        assert.equal(
          (await f.read()).unitLots.find((lot) => lot.id === f.unitLot).qty,
          0,
        );
        assert.equal(
          (await f.read()).sales.find((row) => row.id === second.id).lines.length,
          1,
        );
        await assert.rejects(
          f.one("select public.pos_mutate_027('void',$1::jsonb)", [
            JSON.stringify(
              request({ saleId: second.id, storeId: f.store, reason: "Batal fixture" }),
            ),
          ]),
          /wholesale|owner|void/i,
        );
        const legacy = id();
        await f.db.query(
          "insert into md_supply.outbound_orders(id,kind,source_id,rates,payment_mode,carrier,created_by,total,paid,status,invoice_no,issued_at) values($1,'wholesale',$2,'[]','pending','Legacy',$3,50000,50000,'approved','LEGACY-162',now())",
          [legacy, f.warehouse, f.owner],
        );
        const legacyPayment = request({ orderId: legacy });
        await f.db.query(
          "insert into md_supply.events(id,action,actor,request) values($1,'outbound_payment',$2,$3)",
          [legacyPayment.id, f.owner, JSON.stringify(legacyPayment)],
        );
        await f.db.query(
          "insert into md_supply.outbound_payments(id,order_id,amount,date,method,reference) values($1,$2,50000,$3,'cash','Legacy')",
          [legacyPayment.id, legacy, day],
        );
        assert.equal((await summary()).pending, 155000);
        assert.equal((await summary(f.warehouse)).pending, 0);
        assert.equal(total(await flow(day, day, ""), "wholesale_collection"), 50000);
        assert.equal(
          total(await flow(day, day, ""), "branch_wholesale_collection"),
          145000,
        );
        for (const signature of [
          "md_supply.branch_wholesale_collections(uuid,date)",
          "md_supply.wholesale_unit_sale_lines(md_supply.outbound_orders)",
        ])
          assert.equal(
            (
              await f.one(
                "select has_function_privilege('authenticated',$1,'EXECUTE') allowed",
                [signature],
              )
            ).allowed,
            false,
          );
      },
    );
  } finally {
    await f.db.close();
  }
});
