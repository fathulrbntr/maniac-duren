import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

const migration = fs.readFileSync("database/cash-rounding-down500-153.sql", "utf8");

async function fixture() {
  const f = await openingStockDatabase();
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
      "void-stock-correction-152",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    const epoch = id(),
      lot = id(),
      shift = id(),
      device = id();
    await f.db.query("update md_supply.operation_epoch set epoch=$1 where singleton", [
      epoch,
    ]);
    const call = (action, payload, endpoint = "pos_mutate_027") =>
      f
        .one(`select public.${endpoint}($1,$2::jsonb) s`, [
          action,
          JSON.stringify({ dataEpoch: epoch, ...payload }),
        ])
        .then((row) => row.s);
    const price = (amount) =>
      f.db.query("update md_pos_products set sale_price=$1 where id=$2", [
        amount,
        f.unit,
      ]);
    await price(512321);
    await f.opening("opening_stock_create", {
      id: lot,
      storeId: f.store,
      date: day,
      productId: f.unit,
      costUnit: "pcs",
      unitCost: 2000,
      qty: 100,
      dataEpoch: epoch,
    });
    await f.as(f.cashier);
    await call(
      "cashier_shift_open",
      { id: shift, storeId: f.store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    await call(
      "checkout_terminal_claim",
      { id: id(), storeId: f.store, checkoutTerminalId: device },
      "pos_checkout_terminal_mutate",
    );
    const payload = (extra = {}) => ({
      id: id(),
      storeId: f.store,
      date: day,
      dataEpoch: epoch,
      checkoutTerminalId: device,
      checkoutShiftId: shift,
      payment: "Tunai",
      paid: 600000,
      lines: [{ productId: f.unit, qty: 1, price: 512321 }],
      ...extra,
    });
    const commit = (p, action = "order_create") => call(action, p, "pos_checkout_commit");
    const monetaryState = () =>
      f.one(`select jsonb_build_object(
        'totals',(select jsonb_agg(jsonb_build_object('id',id,'total',total,'paid',paid,'payment',payment,'status',payment_status) order by id) from md_pos_order_runs),
        'events',(select jsonb_agg(to_jsonb(e) order by id) from md_pos_events e),
        'money',(select jsonb_agg(to_jsonb(m) order by id) from md_pos_money_journal m),
        'stock',(select jsonb_agg(to_jsonb(j) order by id) from md_pos_stock_journal j),
        'shifts',(select jsonb_agg(to_jsonb(s) order by id) from md_pos_cashier_shifts s),
        'entries',(select jsonb_agg(to_jsonb(e) order by id) from md_pos_cashier_shift_entries e),
        'crm',(select jsonb_agg(to_jsonb(r) order by source_id) from md_pos_crm_receipts r),
        'acks',(select jsonb_agg(to_jsonb(a) order by id) from md_supply.checkout_operations a),
        'qty',(select qty from md_pos_unit_lots where id='${lot}')
      ) value`);
    return {
      ...f,
      day,
      epoch,
      lot,
      shift,
      device,
      call,
      price,
      payload,
      commit,
      monetaryState,
    };
  } catch (error) {
    await f.db.close();
    throw error;
  }
}

test("cash rounding 153 preserves legacy retries and books only the final cash total", async (t) => {
  const f = await fixture();
  try {
    const old = f.payload({ paid: 512321 });
    const queuedBeforeUpgrade = f.payload({ paid: 512321 });
    await f.commit(old);
    const beforeInstall = await f.monetaryState();
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(
      await f.monetaryState(),
      beforeInstall,
      "Installation cannot reprice history or change stock",
    );
    const fresh = await f.read();
    assert.equal(fresh.checkoutVersion, 149);
    assert.equal(fresh.voidStockVersion, 152);
    assert.equal(fresh.cashRoundingVersion, 153);
    const historical = fresh.orders.find((o) => o.id === old.id);
    assert.equal(historical.total, 512321);
    assert.equal(historical.cash_rounding, 0);
    assert.equal(historical.cash_rounding_rule, null);
    const cash = f.payload({ cashDown500: true });
    let cashOrder;

    await t.test(
      "marked cash rounds after pricing, returns exact metadata and retries once",
      async () => {
        const acknowledgement = await f.commit(cash);
        cashOrder = acknowledgement.order;
        assert.equal(acknowledgement.checkoutVersion, 149);
        assert.equal(cashOrder.total, 512000);
        assert.equal(cashOrder.paid, 600000);
        assert.equal(cashOrder.paid - cashOrder.total, 88000);
        assert.equal(cashOrder.subtotal, 512321);
        assert.equal(cashOrder.cash_rounding, -321);
        assert.equal(cashOrder.cash_rounding_rule, "down500");
        const amounts = await f.one(
          `select
        (select revenue::float8 from md_pos_money_journal where event_id=$1 and category='sale') revenue,
        (select amount::float8 from md_pos_cashier_shift_entries where source_id=$1 and kind='sale') drawer,
        (select total::float8 from md_pos_crm_receipts where source_id=$1) crm,
        (select count(*)::int from md_pos_cashier_shift_entries where source_id=$1) entries,
        (select payload from md_pos_events where id=$1) request,
        (select request from md_supply.checkout_operations where id=$1) acknowledgement`,
          [cash.id],
        );
        assert.equal(amounts.revenue, 512000);
        assert.equal(amounts.drawer, 512000);
        assert.equal(amounts.crm, 512000);
        assert.equal(amounts.entries, 1);
        assert.deepEqual(amounts.request, cash);
        assert.deepEqual(amounts.acknowledgement, cash);
        const shift = await f.one("select public.pos_shift_totals($1) summary", [
          f.shift,
        ]);
        assert.equal(shift.summary.cashSales, 1024321);
        assert.equal(shift.summary.expectedCash, 1024321);
        const committed = await f.monetaryState();
        assert.deepEqual(
          await f.commit(cash),
          acknowledgement,
          "Lost acknowledgement replays the original receipt",
        );
        assert.deepEqual(await f.monetaryState(), committed);
        await assert.rejects(
          f.commit({ ...cash, payment: "QRIS", paid: 512000, paymentConfirmed: true }),
          /ID transaksi/,
        );
        const withoutMarker = { ...cash };
        delete withoutMarker.cashDown500;
        await assert.rejects(f.commit(withoutMarker), /ID transaksi/);
        assert.deepEqual(await f.monetaryState(), committed);
      },
    );

    await t.test(
      "pre-upgrade lost replies and saved unmarked requests keep exact unrounded amounts",
      async () => {
        const state = await f.monetaryState();
        await f.price(999999);
        const retry = await f.commit(old);
        assert.equal(retry.order.total, 512321);
        assert.equal(retry.order.cash_rounding, 0);
        assert.equal(retry.order.cash_rounding_rule, null);
        assert.deepEqual(
          await f.monetaryState(),
          state,
          "Replay happens before changed price validation",
        );
        await f.price(512321);
        const saved = await f.commit(queuedBeforeUpgrade);
        assert.equal(saved.order.total, 512321);
        assert.equal(saved.order.cash_rounding, 0);
        const savedState = await f.monetaryState();
        await f.commit(queuedBeforeUpgrade);
        assert.deepEqual(await f.monetaryState(), savedState);
      },
    );

    await t.test(
      "noncash remains exact and invalid markers, methods, cash, epoch and access roll back",
      async () => {
        const noncash = f.payload({
          payment: "QRIS",
          paid: 512321,
          paymentConfirmed: true,
        });
        const settled = await f.commit(noncash);
        assert.equal(settled.order.total, 512321);
        assert.equal(settled.order.cash_rounding, 0);
        assert.equal(settled.order.cash_rounding_rule, null);
        const state = await f.monetaryState();
        for (const cashDown500 of [false, "true", null, 1])
          await assert.rejects(
            f.commit(f.payload({ cashDown500 })),
            /Penanda pembulatan/,
          );
        await assert.rejects(
          f.commit(
            f.payload({
              payment: "QRIS",
              paid: 512000,
              paymentConfirmed: true,
              cashDown500: true,
            }),
          ),
          /hanya.*Tunai/,
        );
        await assert.rejects(
          f.commit(f.payload({ payment: "QRIS", paid: 512000, paymentConfirmed: true })),
          /Pembayaran/,
        );
        await assert.rejects(
          f.commit(f.payload({ paid: 511999, cashDown500: true })),
          /Pembayaran/,
        );
        await assert.rejects(
          f.call("sale", f.payload({ cashDown500: true })),
          /POS terbaru/,
        );
        await assert.rejects(
          f.commit(f.payload({ dataEpoch: id(), cashDown500: true })),
          (error) => error.code === "P0142",
        );
        await f.as(f.worker);
        await assert.rejects(f.commit(f.payload({ cashDown500: true })), /akses/i);
        await f.as(f.cashier);
        assert.deepEqual(await f.monetaryState(), state);
      },
    );

    await t.test(
      "line promotion and approved order discount remain separate from the signed adjustment",
      async () => {
        await f.as(f.owner);
        const lineDiscount = id(),
          orderDiscount = id();
        for (const [discountId, value] of [
          [lineDiscount, 100.25],
          [orderDiscount, 77.2],
        ])
          await f.call("discount_save", {
            id: id(),
            storeId: f.store,
            date: f.day,
            discountId,
            name: "Promo fixture",
            kind: "amount",
            value,
            active: true,
            expectedVersion: 0,
          });
        await f.as(f.cashier);
        const discounted = f.payload({
          cashDown500: true,
          paid: 512000,
          lines: [
            {
              productId: f.unit,
              qty: 1,
              price: 512321,
              lineDiscount: { id: lineDiscount, version: 1 },
            },
          ],
        });
        const approvalId = id();
        await f.call("cashier_approval_request", {
          id: approvalId,
          storeId: f.store,
          date: f.day,
          kind: "discount",
          discountId: orderDiscount,
          expectedVersion: 1,
          checkout: discounted,
        });
        await f.as(f.owner);
        await f.call("cashier_approval_decide", {
          id: id(),
          approvalId,
          decision: "approved",
        });
        await f.as(f.cashier);
        const result = await f.commit({ ...discounted, discountApprovalId: approvalId });
        assert.equal(result.order.subtotal, 512321);
        assert.equal(result.order.lines[0].lineDiscount.amount, 100.25);
        assert.equal(result.order.discount.amount, 77.2);
        assert.equal(result.order.total, 512000);
        assert.equal(result.order.cash_rounding, -143.55);
        const state = await f.monetaryState();
        const changed = structuredClone(discounted);
        changed.id = id();
        changed.lines[0].lineDiscount.version = 2;
        await assert.rejects(f.commit(changed), /Diskon.*berubah|tidak aktif/);
        assert.deepEqual(await f.monetaryState(), state);
      },
    );

    await t.test(
      "exact Rp500 multiples and totals below Rp500 obey the same floor rule",
      async () => {
        for (const [base, final, adjustment] of [
          [512500, 512500, 0],
          [499.99, 0, -499.99],
          [500.01, 500, -0.01],
        ]) {
          await f.price(base);
          const result = await f.commit(
            f.payload({
              cashDown500: true,
              paid: final,
              lines: [{ productId: f.unit, qty: 1, price: base }],
            }),
          );
          assert.equal(result.order.total, final);
          assert.equal(result.order.cash_rounding, adjustment);
          assert.equal(result.order.cash_rounding_rule, "down500");
          const count = await f.one(
            "select amount::float8 amount from md_pos_cashier_shift_entries where source_id=$1 and kind='sale'",
            [result.order.id],
          );
          assert.equal(count.amount, final);
        }
        await f.price(512321);
      },
    );

    await t.test(
      "unpaid-order settlement uses the recorded price and is immutable after payment",
      async () => {
        // An old unpaid order can have a different price from today's catalog.
        const orderId = id(),
          lines = [
            {
              lineId: `${orderId}:0`,
              productId: f.unit,
              name: "Produk lama",
              itemType: "finished",
              unit: "pcs",
              qty: 1,
              price: 1001.99,
            },
          ];
        await f.db.exec("begin");
        await f.one("select set_config('md_pos.checkout_terminal_context',$1,true)", [
          `${f.store}:${f.device}:${f.cashier}`,
        ]);
        await f.db.query(
          `insert into md_pos_order_runs(id,store_id,created_by,business_date,status,note,lines,total,payment_status)
        values($1,$2,$3,$4,'queued','Pesanan belum lunas',$5::jsonb,1001.99,'unpaid')`,
          [orderId, f.store, f.cashier, f.day, JSON.stringify(lines)],
        );
        await f.db.exec("commit");
        const request = f.payload({ orderId, cashDown500: true, paid: 1000 });
        delete request.lines;
        const result = await f.commit(request, "order_pay");
        assert.equal(result.order.total, 1000);
        assert.equal(result.order.subtotal, 1001.99);
        assert.equal(result.order.cash_rounding, -1.99);
        assert.equal(result.order.cash_rounding_rule, "down500");
        assert.equal(result.order.lines[0].price, 1001.99);
        const state = await f.monetaryState();
        assert.deepEqual(await f.commit(request, "order_pay"), result);
        await assert.rejects(
          f.commit({ ...request, id: id() }, "order_pay"),
          /sudah dibayar/,
        );
        assert.deepEqual(await f.monetaryState(), state);
      },
    );

    await t.test("archived manual invoices remain unavailable", async () => {
      await f.as(f.owner);
      const state = await f.monetaryState();
      for (const kind of ["INV", "DO"]) {
        const documentId = id();
        await assert.rejects(
          f.call("document_save", {
            id: id(),
            documentId,
            storeId: f.store,
            kind,
            date: f.day,
            version: 0,
            body: { sourceType: "order", sourceId: cash.id, party: "Pelanggan fixture" },
          }),
          /Dokumen manual diarsipkan/,
        );
      }
      assert.deepEqual(await f.monetaryState(), state);
    });

    await t.test(
      "owner void refunds the rounded total once and stock correction does not repeat payment",
      async () => {
        await f.as(f.cashier);
        const approvalId = id();
        await f.call("cashier_approval_request", {
          id: approvalId,
          storeId: f.store,
          date: f.day,
          kind: "void",
          orderId: cash.id,
          reason: "Salah input fixture",
          returnStock: true,
        });
        await f.as(f.owner);
        const decision = {
          id: id(),
          approvalId,
          decision: "approved",
          refundConfirmed: true,
        };
        await f.call("cashier_approval_decide", decision);
        const refunded = await f.one(
          "select total::float8 total,cash_rounding::float8 cash_rounding,cash_rounding_rule,void_meta from md_pos_order_runs where id=$1",
          [cash.id],
        );
        assert.equal(refunded.total, 512000);
        assert.equal(refunded.cash_rounding, -321);
        const amounts = await f.one(
          `select
        (select amount::float8 from md_pos_cashier_shift_entries where source_id=$1 and kind='refund') drawer,
        (select revenue::float8 from md_pos_money_journal where event_id=$2 and category='reversal') revenue,
        (select count(*)::int from md_pos_cashier_shift_entries where source_id=$1 and kind='refund') refunds`,
          [cash.id, refunded.void_meta.eventId],
        );
        assert.deepEqual(amounts, { drawer: 512000, revenue: -512000, refunds: 1 });
        const state = await f.monetaryState();
        await f.call("cashier_approval_decide", decision);
        assert.deepEqual(await f.monetaryState(), state);
        const correction = {
          id: id(),
          storeId: f.store,
          orderId: cash.id,
          voidEventId: refunded.void_meta.eventId,
          expectedRevision: 0,
          returnStock: false,
          reason: "Barang sudah tidak layak",
          physicalConfirmed: true,
        };
        await f.call("order_void_stock_correct", correction, "pos_void_stock_mutate");
        await f.call("order_void_stock_correct", correction, "pos_void_stock_mutate");
        const after = await f.one(
          "select count(*)::int refunds,sum(amount)::float8 amount from md_pos_cashier_shift_entries where source_id=$1 and kind='refund'",
          [cash.id],
        );
        assert.deepEqual(after, { refunds: 1, amount: 512000 });
        assert.deepEqual(
          await f.one(
            "select total::float8 total,cash_rounding::float8 cash_rounding,cash_rounding_rule from md_pos_order_runs where id=$1",
            [cash.id],
          ),
          { total: 512000, cash_rounding: -321, cash_rounding_rule: "down500" },
        );
      },
    );

    await t.test(
      "full read retains 151 suppression and every new helper stays private",
      async () => {
        await f.db.exec("begin");
        const plan = id();
        await f.one(
          "select set_config('md_supply.receipt_commit',$1,true),set_config('md_supply.receipt_snapshot_scope',$2,true)",
          [plan, `${plan}:${f.owner}`],
        );
        assert.deepEqual(await f.read(), {});
        await f.db.exec("rollback");
        const access = await f.db
          .query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where (n.nspname='md_supply' and p.proname='cash_rounding_total' or n.nspname='public' and p.proname='pos_read_before_cash_rounding_153')
        and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('service_role',p.oid,'EXECUTE'))`);
        assert.deepEqual(access.rows, []);
      },
    );

    await t.test(
      "service-only and warehouse views retain monetary redaction",
      async () => {
        const hidden = await f.one("select md_supply.hide_money($1::jsonb) value", [
          JSON.stringify({
            orders: [
              {
                id: cash.id,
                total: 512000,
                cash_rounding: -321,
                cash_rounding_rule: "down500",
              },
            ],
            audit: { cash_rounding: -321, cash_rounding_rule: "down500", id: "visible" },
          }),
        ]);
        assert.deepEqual(hidden.value, {
          orders: [{ id: cash.id }],
          audit: { id: "visible" },
        });
        await f.db.query(
          "update md_pos_employees set role='waitress',store_ids=$1 where user_id=$2",
          [[f.store], f.other],
        );
        await f.as(f.other);
        const service = await f.read();
        assert(
          service.orders.length > 0,
          "The authorized service view still contains paid operational orders",
        );
        for (const order of service.orders) {
          assert(!Object.hasOwn(order, "total"));
          assert(!Object.hasOwn(order, "cash_rounding"));
          assert(!Object.hasOwn(order, "cash_rounding_rule"));
        }
        await f.as(f.owner);
        const owner = await f.read();
        assert.equal(owner.orders.find((o) => o.id === cash.id).cash_rounding, -321);
      },
    );

    await t.test(
      "optional wireless relay preserves a signed adjustment without broadening its whitelist",
      async () => {
        await f.db.exec(
          fs.readFileSync(
            "supabase/migrations/20261108022503_wireless_customer_display.sql",
            "utf8",
          ),
        );
        await f.db.exec(migration);
        const snapshot = {
          phase: "payment",
          demo: false,
          table: "Meja 1",
          lines: [
            { name: "Produk", qty: 1, unit: "pcs", price: 512321, subtotal: 512321 },
          ],
          subtotal: 512321,
          discount: 0,
          total: 512000,
          payment: "Tunai",
          rounding: -321,
          secret: "HIDDEN",
        };
        const relay = (value) =>
          f
            .one("select public.pos_display_snapshot($1::jsonb,'Outlet fixture') s", [
              JSON.stringify(value),
            ])
            .then((r) => r.s);
        const result = await relay(snapshot);
        assert.equal(result.rounding, -321);
        assert(!Object.hasOwn(result, "secret"));
        for (const rounding of [1, -500, "-321", null])
          await assert.rejects(
            relay({ ...snapshot, rounding }),
            /Invalid display rounding/,
          );
        const legacy = { ...snapshot };
        delete legacy.rounding;
        assert(!Object.hasOwn(await relay(legacy), "rounding"));
        const allowed = await f.one(
          "select has_function_privilege('authenticated','public.pos_display_snapshot(jsonb,text)','EXECUTE') allowed",
        );
        assert.equal(allowed.allowed, false);
      },
    );
  } finally {
    await f.db.close();
  }
});
