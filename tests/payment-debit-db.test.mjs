import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";
import {
  defaultPaymentSettings,
  paymentMethods,
  paymentSettingsFor,
} from "../pos/pengaturan/payment-methods.mjs";

test("debit bank migration preserves transfer history, retries, settings and the active epoch guard", async () => {
  const f = await stockOpnameDatabase();
  const { db, one, as, read, owner, cashier, other, store, fruit, fruitLot, unit } = f;
  try {
    await db.exec(fs.readFileSync("database/operation-epoch-142.sql", "utf8"));
    const epoch = id();
    await db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    await db.query("update md_pos_products set sale_price=10000 where id=$1", [unit]);
    const date = (
      await one("select (now() at time zone 'Asia/Jakarta')::date::text as local_date")
    ).local_date;
    const rpc = async (action, payload, endpoint = "pos_mutate_027") =>
      (
        await one(`select public.${endpoint}($1,$2::jsonb) s`, [
          action,
          JSON.stringify(payload),
        ])
      ).s;
    const settings = async (payload) =>
      (
        await one("select public.pos_payment_settings_save($1::jsonb) s", [
          JSON.stringify(payload),
        ])
      ).s;
    const shift = (action, payload) =>
      rpc(`cashier_shift_${action}`, payload, "pos_cashier_shift_mutate");
    const config = (await one("select public.pos_payment_defaults() c")).c;
    config.methods.transfer.enabled = false;
    config.methods.transfer.accountName = "Rekening umum";
    config.methods.bca.enabled = true;
    config.methods.bca.accountNumber = "0012345678";
    config.methods.bca.accountName = "Rekening transfer lama";
    config.groups.cash = false;
    config.groups.qris = false;
    const originalSetting = {
      id: id(),
      storeId: store,
      expectedRevision: 0,
      config,
      dataEpoch: epoch,
    };
    await settings(originalSetting);
    await as(cashier);
    const cashierShift = id();
    await shift("open", {
      id: cashierShift,
      storeId: store,
      openingCash: 70000,
      dataEpoch: epoch,
    });
    const originalSale = {
      id: id(),
      storeId: store,
      date,
      payment: "Transfer BCA",
      paid: 10000,
      lines: [{ productId: unit, qty: 1, price: 10000 }],
      dataEpoch: epoch,
    };
    await rpc("order_create", originalSale);
    await as(owner);
    const ownerShift = id();
    await shift("open", {
      id: ownerShift,
      storeId: store,
      openingCash: 5000,
      dataEpoch: epoch,
    });
    const originalFruitSale = {
      id: id(),
      storeId: store,
      date,
      payment: "Transfer BCA",
      paid: 100000,
      dataEpoch: epoch,
      lines: [
        {
          productId: fruit,
          lotId: fruitLot,
          barcode: f.barcodes[0],
          kg: 2,
          pieces: 1,
          unit: "KG",
          price: 50000,
        },
      ],
    };
    await rpc("sale", originalFruitSale);

    const history = () =>
      one(`select jsonb_build_object(
        'settings',(select jsonb_agg(to_jsonb(t) order by store_id) from md_pos_payment_settings t),
        'settingsEvents',(select jsonb_agg(to_jsonb(t) order by id) from md_pos_payment_setting_events t),
        'sales',(select jsonb_agg(to_jsonb(t) order by id) from md_pos_sales t),
        'orders',(select jsonb_agg(to_jsonb(t) order by id) from md_pos_order_runs t),
        'shiftEntries',(select jsonb_agg(to_jsonb(t) order by id) from md_pos_cashier_shift_entries t),
        'epoch',(select to_jsonb(t) from md_supply.operation_epoch t)
      ) snapshot`);
    const guardedRpcs = () =>
      db.query(`select p.proname,pg_get_functiondef(p.oid) definition,p.proacl
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public' and p.proname in
        ('pos_payment_settings_save','pos_mutate','pos_mutate_027','pos_cashier_mutate')
        order by p.proname`);
    const beforeHistory = await history();
    const beforeGuards = (await guardedRpcs()).rows;
    const sql = fs.readFileSync("database/payment-transfer-debit-143.sql", "utf8");
    await db.exec(sql);
    await db.exec(sql);
    assert.deepEqual(
      await history(),
      beforeHistory,
      "Migration must not rewrite history",
    );
    assert.deepEqual(
      (await guardedRpcs()).rows,
      beforeGuards,
      "142 guards stay unchanged",
    );
    assert.deepEqual(
      (await one("select public.pos_payment_defaults() c")).c,
      defaultPaymentSettings(),
    );
    assert.deepEqual(
      (
        await db.query(
          "select key id,group_key as group,label from md_pos_payment_catalog where group_key<>'legacy_bank' order by key",
        )
      ).rows,
      [...paymentMethods].sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.deepEqual(
      (
        await db.query(
          "select key,label from md_pos_payment_catalog where group_key='bank' order by key",
        )
      ).rows,
      [{ key: "transfer", label: "Transfer" }],
    );
    assert.equal(
      Number(
        (
          await one(
            "select count(*) n from md_pos_payment_catalog where group_key='legacy_bank'",
          )
        ).n,
      ),
      7,
    );
    let state = await read();
    assert.equal(state.paymentMethodsVersion, 143);
    assert.equal(state.dataEpoch, epoch);
    assert.equal(state.stockOpnameVersion, 141);
    const projected = state.paymentSettings[0].config;
    assert.equal(projected.methods.bca, undefined);
    assert.equal(projected.methods.transfer.enabled, true);
    assert.equal(projected.methods.transfer.accountName, "Rekening umum");
    assert.equal(projected.methods.transfer.accountNumber, "");
    assert.equal(projected.methods.debit_bca.enabled, false);
    assert.equal(projected.methods.debit_bca.accountNumber, "");
    assert.equal(projected.groups.card, false);
    assert.deepEqual(
      projected,
      paymentSettingsFor(
        { ...state, paymentSettings: [{ storeId: store, config }] },
        store,
      ).config,
      "SQL and browser project legacy settings identically",
    );
    const disabledBank = structuredClone(config);
    disabledBank.groups.bank = false;
    assert.equal(
      (
        await one("select public.pos_payment_config_143($1::jsonb) c", [
          JSON.stringify(disabledBank),
        ])
      ).c.groups.bank,
      false,
      "Legacy transfer projection does not enable a disabled group",
    );
    assert.deepEqual(
      await one(
        "select public.pos_payment_enabled($1,'Transfer') generic,public.pos_payment_enabled($1,'Transfer BCA') retired,public.pos_payment_enabled($1,'Debit BCA') debit",
        [store],
      ),
      { generic: true, retired: false, debit: false },
    );

    // Exact requests committed before deployment still deduplicate before shape
    // validation; their stored IDs, payloads, payment labels and stock do not change.
    await settings(originalSetting);
    await rpc("sale", originalFruitSale);
    await as(cashier);
    await rpc("order_create", originalSale);
    assert.deepEqual(await history(), beforeHistory);
    await assert.rejects(
      rpc("order_create", { ...originalSale, id: id() }),
      /tidak aktif/,
    );
    await as(owner);
    await assert.rejects(
      settings({ ...originalSetting, id: id(), expectedRevision: 1 }),
      /diperbarui.*Muat ulang/,
    );
    assert.deepEqual(await history(), beforeHistory, "Rejected writes are atomic");

    const currentConfig = structuredClone(projected);
    currentConfig.groups.card = true;
    currentConfig.methods.debit_bca.enabled = true;
    currentConfig.methods.debit_bca.accountNumber = " 000789 ";
    const currentSetting = {
      ...originalSetting,
      id: id(),
      expectedRevision: 1,
      config: currentConfig,
    };
    state = await settings(currentSetting);
    assert.equal(state.paymentSettings[0].revision, 2);
    assert.equal(
      state.paymentSettings[0].config.methods.debit_bca.accountNumber,
      "000789",
    );
    await settings(currentSetting);
    await assert.rejects(settings({ ...currentSetting, id: id() }), /Pengaturan berubah/);
    await assert.rejects(
      settings({ ...currentSetting, config: defaultPaymentSettings() }),
      /ID sudah/,
    );
    await as(cashier);
    await assert.rejects(
      settings({ ...currentSetting, id: id(), expectedRevision: 2 }),
      /Hanya owner/,
    );
    const debitSale = { ...originalSale, id: id(), payment: "Debit BCA" };
    state = await rpc("order_create", debitSale, "pos_mutate");
    assert.equal(state.orders.find((x) => x.id === debitSale.id).payment, "Debit BCA");
    await rpc("order_create", debitSale, "pos_mutate");
    const afterDebit = await history();
    await assert.rejects(
      rpc("order_create", { ...debitSale, id: id(), payment: "Debit BRI" }),
      /tidak aktif/,
    );
    await assert.rejects(
      rpc("order_create", { ...debitSale, id: id(), paid: 10001 }),
      /sesuai total/,
    );
    for (const dataEpoch of [undefined, id()]) {
      await assert.rejects(
        rpc("order_create", { ...debitSale, id: id(), dataEpoch }),
        (error) => error.code === "P0142",
      );
      await assert.rejects(
        settings({ ...currentSetting, id: id(), expectedRevision: 2, dataEpoch }),
        (error) => error.code === "P0142",
      );
    }
    assert.deepEqual(
      await history(),
      afterDebit,
      "Failed requests cannot persist partial writes",
    );

    // The older unpaid-order settlement engine uses the new Debit labels too.
    const unpaid = id();
    await db.query(
      "insert into md_pos_order_runs(id,store_id,business_date,status,total,lines,created_by) values($1,$2,$3,'queued',20000,'[]',$4)",
      [unpaid, store, date, cashier],
    );
    state = await rpc("order_pay", {
      id: id(),
      orderId: unpaid,
      storeId: store,
      date,
      payment: "Debit BCA",
      paid: 20000,
      dataEpoch: epoch,
    });
    assert.equal(state.orders.find((x) => x.id === unpaid).payment, "Debit BCA");

    // Retired transfers stay distinct in refunds and do not enter the cash box.
    await as(owner);
    const approval = {
      id: id(),
      storeId: store,
      date,
      kind: "void",
      orderId: originalSale.id,
      reason: "Uji pengembalian transfer lama",
      returnStock: true,
      dataEpoch: epoch,
    };
    await rpc("cashier_approval_request", approval);
    state = await rpc("order_void", {
      id: id(),
      storeId: store,
      date,
      orderId: originalSale.id,
      approvalId: approval.id,
      refundConfirmed: true,
      dataEpoch: epoch,
    });
    assert.equal(
      state.orders.find((x) => x.id === originalSale.id).payment,
      "Transfer BCA",
    );
    assert.equal(
      (
        await one("select payment_status status from md_pos_order_runs where id=$1", [
          originalSale.id,
        ])
      ).status,
      "refunded",
    );
    assert.equal(
      Number(
        (await one("select qty from md_pos_unit_lots where id=$1", [f.unitLot])).qty,
      ),
      9,
    );
    const ownerSummary = (await one("select public.pos_shift_totals($1) s", [ownerShift]))
      .s;
    assert.equal(ownerSummary.expectedCash, 5000);
    assert.equal(
      ownerSummary.payments.find((x) => x.payment === "Transfer BCA").refunds,
      10000,
    );
    const cashierSummary = (
      await one("select public.pos_shift_totals($1) s", [cashierShift])
    ).s;
    assert.equal(cashierSummary.expectedCash, 70000);
    assert.equal(
      cashierSummary.payments.find((x) => x.payment === "Transfer BCA").sales,
      10000,
    );
    assert.equal(
      cashierSummary.payments.find((x) => x.payment === "Debit BCA").sales,
      30000,
    );
    await as(other);
    assert.equal((await read()).paymentSettings.length, 0);
    await as(owner);

    const afterOperations = await history();
    await db.exec(sql);
    assert.deepEqual(await history(), afterOperations);
    assert.deepEqual((await guardedRpcs()).rows, beforeGuards);
    assert.deepEqual(
      (
        await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
          where n.nspname='public' and (p.proname like '%before_epoch_142' or
          p.proname in ('pos_payment_config_143','pos_read_before_143')) and
          (has_function_privilege('authenticated',p.oid,'EXECUTE') or
           has_function_privilege('anon',p.oid,'EXECUTE'))`)
      ).rows,
      [],
    );
    await db.exec("set role authenticated");
    assert.equal((await read()).dataEpoch, epoch);
    await assert.rejects(
      db.query("select public.pos_payment_config_143(null)"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select public.pos_read_before_143()"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select public.pos_payment_settings_save_before_epoch_142('{}')"),
      /permission denied/,
    );
    await db.exec("reset role");
  } finally {
    await db.close();
  }
});
