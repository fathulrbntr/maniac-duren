import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id, createHash } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

const migration = fs.readFileSync("database/void-owner-approval-150.sql", "utf8");
const childId = (value) =>
  createHash("md5")
    .update(value + ":void")
    .digest("hex")
    .replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");

test("owner approval alone atomically finalizes void, preserving drawers, stock and audit", async (t) => {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const patch of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    const epoch = id();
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
    const open = async () => {
      const shiftId = id();
      await call(
        "cashier_shift_open",
        { id: shiftId, storeId: f.store, openingCash: 0 },
        "pos_cashier_shift_mutate",
      );
      return shiftId;
    };
    const sale = async (extra = {}) => {
      const payload = {
        id: id(),
        storeId: f.store,
        date: day,
        payment: "Tunai",
        paid: 10000,
        lines: [{ productId: f.unit, qty: 1, price: 10000 }],
        ...extra,
      };
      await call("order_create", payload);
      return payload;
    };
    const request = async (orderId, extra = {}) => {
      const payload = {
        id: id(),
        storeId: f.store,
        date: day,
        kind: "void",
        orderId,
        reason: "Salah input transaksi",
        returnStock: true,
        ...extra,
      };
      await call("cashier_approval_request", payload);
      return payload;
    };
    const decision = (approval, extra = {}) => ({
      id: id(),
      approvalId: approval.id,
      decision: "approved",
      note: "Disetujui setelah pemeriksaan",
      refundConfirmed: true,
      ...extra,
    });
    const operational = () =>
      f.one(`select jsonb_build_object(
      'orders',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_order_runs x),
      'sales',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_sales x),
      'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
      'units',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
      'labels',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
      'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x),
      'stock',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
      'drawers',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cashier_shifts x),
      'entries',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cashier_shift_entries x),
      'points',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_point_ledger x)
    ) data`);
    const allState = async () => ({
      operations: await operational(),
      audit: await f.one(`select jsonb_build_object(
       'approvals',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_cashier_approvals x),
       'events',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_events x),
       'requests',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_fruit_requests x)
      ) data`),
    });
    await f.db.query("update md_pos_products set sale_price=10000 where id=$1", [f.unit]);
    await f.as(f.owner);
    await f.opening("opening_stock_create", {
      id: id(),
      dataEpoch: epoch,
      storeId: f.store,
      date: day,
      productId: f.unit,
      costUnit: "pcs",
      unitCost: 2000,
      qty: 100,
    });
    await call("crm_rule_save", {
      id: id(),
      productId: f.unit,
      expectedRevision: 0,
      unit: "pcs",
      stepQty: 1,
      points: 5,
      active: true,
    });
    await f.as(f.cashier);
    let shift = await open();
    const memberId = id();
    await call("crm_member_save", {
      id: id(),
      memberId,
      expectedRevision: 0,
      name: "Member fixture void",
      phone: "081234560150",
      email: "",
      waOptIn: false,
      active: true,
    });
    const legacyOrder = await sale({ memberId });
    const legacy = await request(legacyOrder.id);
    await f.as(f.owner);
    await call("cashier_approval_decide", decision(legacy));
    assert.equal(
      (
        await f.one("select status from md_pos_cashier_approvals where id=$1", [
          legacy.id,
        ])
      ).status,
      "approved",
    );

    await t.test(
      "migration and rerun preserve transactions and advertised chain",
      async () => {
        const before = await allState();
        await f.db.exec(
          "grant execute on function public.pos_read(),public.pos_cashier_mutate(text,jsonb) to service_role",
        );
        // Production SQL installed from Windows keeps CRLF inside function
        // bodies. Patch matching must accept those exact installed definitions.
        for (const signature of [
          "public.pos_cashier_mutate_before_101(text,jsonb)",
          "public.pos_shift_guard()",
          "public.pos_shift_record()",
        ]) {
          const { definition } = await f.one(
            "select pg_get_functiondef($1::regprocedure) definition",
            [signature],
          );
          await f.db.exec(definition.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"));
          assert.equal(
            (
              await f.one(
                "select strpos(prosrc,chr(13))>0 crlf from pg_proc where oid=$1::regprocedure",
                [signature],
              )
            ).crlf,
            true,
          );
        }
        await f.db.exec(migration);
        await f.db.exec(migration);
        assert.deepEqual(await allState(), before);
        const state = await f.read();
        assert.equal(state.voidApprovalVersion, 150);
        assert.equal(state.checkoutVersion, 149);
        assert.equal(state.lineDiscountVersion, 148);
        assert.deepEqual(
          await f.one(`select
          has_function_privilege('service_role','public.pos_read()','EXECUTE') read,
          has_function_privilege('service_role','public.pos_cashier_mutate(text,jsonb)','EXECUTE') mutate`),
          { read: true, mutate: true },
        );
      },
    );

    await t.test(
      "a retained approved request cannot be finalized by its cashier",
      async () => {
        await f.as(f.cashier);
        const legacySale = id();
        await f.db.query(
          "insert into md_pos_sales(id,store_id,sale_date,payment,paid,total,change,created_by) values($1,$2,$3,'Tunai',0,0,0,$4)",
          [legacySale, f.store, day, f.cashier],
        );
        const before = await allState();
        const payload = {
          id: id(),
          storeId: f.store,
          date: day,
          orderId: legacyOrder.id,
          approvalId: legacy.id,
          refundConfirmed: true,
        };
        await f.db.query(
          "update md_pos_employees set permissions=array['cancel'] where id=$1",
          [f.cashier],
        );
        for (const actor of [f.cashier, f.admin]) {
          await f.as(actor);
          for (const endpoint of [
            "pos_mutate",
            "pos_mutate_027",
            "pos_cashier_mutate",
            "pos_reject_mutate",
          ])
            for (const action of ["order_void", "order_cancel", "void"])
              await assert.rejects(
                call(action, { ...payload, saleId: id() }, endpoint),
                /owner/i,
                endpoint + action,
              );
          await assert.rejects(
            call("cashier_approval_decide", decision(legacy)),
            /owner/i,
          );
        }
        await f.as(f.cashier);
        await assert.rejects(
          f.db.query("update md_pos_order_runs set status='cancelled' where id=$1", [
            legacyOrder.id,
          ]),
          /owner/i,
        );
        await assert.rejects(
          f.db.query("update md_pos_sales set voided=true where id=$1", [legacySale]),
          /owner/i,
        );
        assert.deepEqual(await allState(), before);
      },
    );

    await t.test(
      "owner completes old approved request without an owner shift and retries once",
      async () => {
        await f.as(f.owner);
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_cashier_shifts where cashier_id=$1",
              [f.owner],
            )
          ).n,
          0,
        );
        const choice = decision(legacy);
        const state = await call("cashier_approval_decide", choice);
        const order = state.orders.find((o) => o.id === legacyOrder.id);
        const approval = state.cashierApprovals.find((a) => a.id === legacy.id);
        assert.equal(order.status, "cancelled");
        assert.equal(order.payment_status, "refunded");
        assert.equal(order.void_meta.approvalId, legacy.id);
        assert.equal(order.void_meta.decisionEventId, choice.id);
        assert.equal(order.void_meta.eventId, childId(choice.id));
        assert.equal(order.void_meta.by, f.owner);
        assert.equal(order.void_meta.approvedBy, f.owner);
        assert.equal(order.void_meta.requestedBy, f.cashier);
        assert.equal(order.void_meta.refundShiftId, shift);
        assert.equal(approval.status, "used");
        assert.equal(approval.used_by, order.void_meta.eventId);
        assert.equal(approval.details.decisionEventId, choice.id);
        const entries = (
          await f.db.query(
            "select kind,shift_id,cashier_id,amount::float8 from md_pos_cashier_shift_entries where source_id=$1 order by kind",
            [legacyOrder.id],
          )
        ).rows;
        assert.deepEqual(entries, [
          { kind: "refund", shift_id: shift, cashier_id: f.cashier, amount: 10000 },
          { kind: "sale", shift_id: shift, cashier_id: f.cashier, amount: 10000 },
        ]);
        const events = (
          await f.db.query(
            "select action,actor,employee_id from md_pos_events where id=any($1::uuid[]) order by action",
            [[choice.id, childId(choice.id)]],
          )
        ).rows;
        assert.deepEqual(events, [
          { action: "cashier_approval_decide", actor: f.owner, employee_id: f.owner },
          { action: "order_void", actor: f.owner, employee_id: f.owner },
        ]);
        const points = (
          await f.db.query(
            "select kind,points,actor from md_pos_point_ledger where source_id=$1 order by kind",
            [legacyOrder.id],
          )
        ).rows;
        assert(
          points.some(
            (entry) =>
              entry.kind === "refund" &&
              Number(entry.points) === -5 &&
              entry.actor === f.owner,
          ),
        );
        const before = await allState();
        await call("cashier_approval_decide", choice);
        assert.deepEqual(await allState(), before);
        await assert.rejects(
          call("cashier_approval_decide", { ...choice, note: "Diubah" }),
          /ID sudah/,
        );
        await assert.rejects(
          call("cashier_approval_decide", { ...choice, id: id() }),
          /sudah diproses/,
        );
        // Ordinary history is bounded; an exact retry must still acknowledge
        // this decision without refunding again after that row leaves history.
        await f.db.query(
          "update md_pos_cashier_approvals set created_at=now()-interval '2 days' where id=$1",
          [legacy.id],
        );
        assert.equal(
          (await f.read()).cashierApprovals.some((a) => a.id === legacy.id),
          false,
        );
        const aged = await allState();
        const recovered = await call("cashier_approval_decide", choice);
        assert.equal(
          recovered.cashierApprovals.find((a) => a.id === legacy.id).details
            .decisionEventId,
          choice.id,
        );
        assert.equal(
          recovered.orders.find((o) => o.id === legacyOrder.id).void_meta.decisionEventId,
          choice.id,
        );
        assert.deepEqual(await allState(), aged);
        await f.db.query(
          "update md_pos_cashier_approvals set created_at=now()-interval '1 minute' where id=$1",
          [legacy.id],
        );
        await f.db.query(
          "insert into md_pos_cashier_approvals(id,store_id,kind,requested_by,requested_name,status,details) select gen_random_uuid(),$1,'discount',$2,'Kasir fixture','rejected','{}' from generate_series(1,205)",
          [f.store, f.cashier],
        );
        assert.equal(
          (await f.read()).cashierApprovals.some((a) => a.id === legacy.id),
          false,
        );
        const evicted = await allState();
        assert.equal(
          (await call("cashier_approval_decide", choice)).cashierApprovals.find(
            (a) => a.id === legacy.id,
          ).status,
          "used",
        );
        assert.deepEqual(await allState(), evicted);
      },
    );

    await t.test(
      "owner requests remain pending and unpaid cancellation creates no refund",
      async () => {
        await f.as(f.cashier);
        const orderId = id();
        await f.db.query(
          "insert into md_pos_order_runs(id,store_id,created_by,business_date,status,lines,total) values($1,$2,$3,$4,'queued','[]',10000)",
          [orderId, f.store, f.cashier, day],
        );
        await f.as(f.owner);
        const before = await operational();
        const pending = await request(orderId);
        assert.deepEqual(await operational(), before);
        assert.equal(
          (
            await f.one("select status from md_pos_cashier_approvals where id=$1", [
              pending.id,
            ])
          ).status,
          "pending",
        );
        const state = await call(
          "cashier_approval_decide",
          decision(pending, { refundConfirmed: false }),
        );
        const order = state.orders.find((o) => o.id === orderId);
        assert.equal(order.status, "cancelled");
        assert.equal(order.payment_status, "unpaid");
        assert.equal(order.void_meta.refundShiftId, null);
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_cashier_shift_entries where source_id=$1",
              [orderId],
            )
          ).n,
          0,
        );
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_money_journal where event_id=$1",
              [order.void_meta.eventId],
            )
          ).n,
          0,
        );
      },
    );

    await t.test(
      "request, duplicate and rejection never alter stock or finance",
      async () => {
        await f.as(f.cashier);
        const order = await sale();
        const before = await operational();
        const pending = await request(order.id);
        assert.deepEqual(await operational(), before);
        const row = await f.one("select * from md_pos_cashier_approvals where id=$1", [
          pending.id,
        ]);
        assert.equal(row.status, "pending");
        assert.equal(row.decided_by, null);
        assert.equal(row.details.refundShiftId, shift);
        assert.equal(row.details.paymentStatus, "paid");
        assert.equal(row.details.refundRequired, true);
        await call("cashier_approval_request", pending);
        await assert.rejects(request(order.id), /masih menunggu owner/);
        await f.as(f.owner);
        const rejected = decision(pending, {
          decision: "rejected",
          refundConfirmed: false,
        });
        await call("cashier_approval_decide", rejected);
        assert.deepEqual(await operational(), before);
        assert.equal(
          (
            await f.one(
              "select details->>'decisionEventId' id from md_pos_cashier_approvals where id=$1",
              [pending.id],
            )
          ).id,
          rejected.id,
        );
        await f.as(f.cashier);
        assert.equal((await request(order.id)).orderId, order.id);
      },
    );

    await t.test(
      "refund confirmation and failing stock restoration roll back the whole decision",
      async () => {
        await f.as(f.cashier);
        const order = await sale({
          lines: [
            {
              productId: f.fruit,
              lotId: f.fruitLot,
              barcode: f.barcodes[0],
              kg: 2,
              pieces: 1,
              unit: "KG",
              price: 50000,
            },
          ],
          paid: 100000,
        });
        const pending = await request(order.id);
        await f.as(f.owner);
        const choice = decision(pending);
        const before = await allState();
        await assert.rejects(
          call("cashier_approval_decide", { ...choice, refundConfirmed: false }),
          /pengembalian pembayaran/,
        );
        assert.deepEqual(await allState(), before);
        await f.db.query("update md_pos_fruit_units set last_event=$1 where barcode=$2", [
          id(),
          f.barcodes[0],
        ]);
        const damaged = await allState();
        await assert.rejects(
          call("cashier_approval_decide", choice),
          /Status buah sudah berubah/,
        );
        assert.deepEqual(await allState(), damaged);
        await f.db.query("update md_pos_fruit_units set last_event=$1 where barcode=$2", [
          order.id,
          f.barcodes[0],
        ]);
        const state = await call("cashier_approval_decide", choice);
        assert.equal(
          state.fruitUnits.find((u) => u.barcode === f.barcodes[0]).status,
          "available",
        );
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).kg, 5);
        assert.equal(
          state.orders.find((o) => o.id === order.id).void_meta.returnStock,
          true,
        );
      },
    );

    await t.test(
      "closed request drawer is never silently replaced by a later shift",
      async () => {
        await f.as(f.cashier);
        const order = await sale();
        const pending = await request(order.id);
        const current = (await f.read()).cashierShifts.find((s) => s.id === shift);
        await call(
          "cashier_shift_close",
          {
            id: id(),
            shiftId: shift,
            expectedRevision: current.revision,
            closingCash: current.summary.expectedCash,
            note: "Tutup fixture",
          },
          "pos_cashier_shift_mutate",
        );
        const oldShift = shift;
        shift = await open();
        await f.as(f.owner);
        const before = await allState();
        await assert.rejects(
          call("cashier_approval_decide", decision(pending)),
          /Shift kasir pengaju sudah ditutup/,
        );
        assert.deepEqual(await allState(), before);
        await f.as(f.cashier);
        const replacement = await request(order.id);
        const stale = await f.one(
          "select expires_at<=now() expired,details->>'supersededBy' successor from md_pos_cashier_approvals where id=$1",
          [pending.id],
        );
        assert.deepEqual(stale, { expired: true, successor: replacement.id });
        await f.as(f.owner);
        const state = await call("cashier_approval_decide", decision(replacement));
        assert.equal(
          state.orders.find((o) => o.id === order.id).void_meta.refundShiftId,
          shift,
        );
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_cashier_shift_entries where source_id=$1 and kind='refund' and shift_id=$2",
              [order.id, oldShift],
            )
          ).n,
          0,
        );
      },
    );

    await t.test(
      "expiry, stale epoch, branch scope and inactive owner fail closed",
      async () => {
        await f.as(f.cashier);
        const order = await sale();
        await assert.rejects(
          request(order.id, { storeId: f.warehouse }),
          /akses|outlet|Pesanan/i,
        );
        const pending = await request(order.id);
        await f.db.query(
          "update md_pos_cashier_approvals set expires_at=now()-interval '1 second' where id=$1",
          [pending.id],
        );
        await f.as(f.owner);
        await assert.rejects(
          call("cashier_approval_decide", decision(pending)),
          /kedaluwarsa/,
        );
        await f.as(f.cashier);
        const replacement = await request(order.id);
        await f.as(f.owner);
        const choice = decision(replacement);
        const before = await allState();
        await assert.rejects(
          call("cashier_approval_decide", { ...choice, dataEpoch: id() }),
          (error) => error.code === "P0142",
        );
        await f.db.query("update md_pos_employees set active=false where id=$1", [
          f.owner,
        ]);
        await assert.rejects(
          call("cashier_approval_decide", choice),
          /aktif|akses|owner/i,
        );
        await f.db.query("update md_pos_employees set active=true where id=$1", [
          f.owner,
        ]);
        assert.deepEqual(await allState(), before);
        await call(
          "cashier_approval_decide",
          decision(replacement, { decision: "rejected", refundConfirmed: false }),
        );
      },
    );

    await t.test(
      "private helpers and retained implementations are not client RPCs",
      async () => {
        const rows = (
          await f.db
            .query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where ((n.nspname='md_supply' and p.proname in ('require_void_owner','void_refund_shift','cashier_void_mutate','void_decision_read','void_owner_row_guard'))
        or p.proname like '%before_void_150') and
       (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE'))`)
        ).rows;
        assert.deepEqual(rows, []);
        const tables = await f.one(`select
       has_table_privilege('authenticated','public.md_pos_cashier_approvals','UPDATE') approvals,
       has_table_privilege('authenticated','public.md_pos_order_runs','UPDATE') orders,
       has_table_privilege('authenticated','public.md_pos_sales','UPDATE') sales`);
        assert.deepEqual(tables, { approvals: false, orders: false, sales: false });
      },
    );
  } finally {
    await f.db.close();
  }
});
