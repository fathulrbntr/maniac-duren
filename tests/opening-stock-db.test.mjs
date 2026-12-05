import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

import { barcodeProduct } from "../pos/perangkat/barcode-scanner.mjs";
import { fruitSaleLine } from "../pos/inventory/fruit-stock.mjs";
import { pricesForBranch } from "../pos/produk/branch-prices.mjs";
import { openingStockAcknowledged } from "../pos/inventory/opening-stock.mjs";

const migration = fs.readFileSync("database/opening-stock-144.sql", "utf8");
const dateFor = async (f) =>
  (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text as local_date"))
    .local_date;
const mutate = (f, action, payload, endpoint = "pos_mutate_027") =>
  f
    .one(`select public.${endpoint}($1,$2::jsonb) s`, [action, JSON.stringify(payload)])
    .then((row) => row.s);
const snapshot = (f) =>
  f.one(`select jsonb_build_object(
    'openings',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.opening_stocks x),
    'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
    'units',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
    'labels',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
    'events',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_events x),
    'journal',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x)
  ) data`);

test("opening inventory validates cost and provenance, preserves retries, privacy and guarded unused-only void", async () => {
  const f = await openingStockDatabase({ install: false });
  const {
    db,
    one,
    as,
    read,
    opening,
    owner,
    admin,
    worker,
    cashier,
    other,
    store,
    warehouse,
    fruit,
    unit,
    supplier,
    barcodes,
  } = f;
  try {
    const guards = () =>
      db.query(`select p.proname,pg_get_functiondef(p.oid) definition,p.proacl
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
      and p.proname in ('pos_mutate','pos_mutate_027','pos_warehouse_mutate','pos_stock_opname_mutate','pos_payment_settings_save')
      order by p.proname`);
    const originalGuards = (await guards()).rows;
    const epoch = id();
    await db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual((await guards()).rows, originalGuards);
    assert.equal((await read()).dataEpoch, epoch);
    assert.equal((await read()).paymentMethodsVersion, 143);
    const date = await dateFor(f);
    const fruitPayload = {
      id: id(),
      storeId: store,
      date,
      productId: fruit,
      supplierId: null,
      costUnit: "butir",
      unitCost: 100000,
      barcodes,
      note: "Saldo awal buah",
      dataEpoch: epoch,
    };
    const unitPayload = {
      id: id(),
      storeId: store,
      date,
      productId: unit,
      supplierId: supplier,
      costUnit: "pcs",
      unitCost: 1250,
      qty: 10,
      note: "Saldo awal barang",
      dataEpoch: epoch,
    };
    for (const who of [worker, cashier, other]) {
      await as(who);
      await assert.rejects(opening("opening_stock_create", fruitPayload), /akses/i);
    }
    await as(owner);
    for (const dataEpoch of [undefined, id()])
      await assert.rejects(
        opening("opening_stock_create", { ...fruitPayload, dataEpoch }),
        (error) => error.code === "P0142",
      );
    for (const extra of [
      { unitCost: null },
      { unitCost: "1000" },
      { unitCost: -1 },
      { unitCost: 1.001 },
      { unitCost: 1000000000000 },
      { costUnit: "kg" },
      { qty: 0 },
      { qty: -1 },
      { qty: 1.5 },
      { qty: 1000000001 },
      { qty: 1, unitCost: undefined },
      { date: "2099-01-01" },
      { supplierId: id() },
      { note: "x".repeat(301) },
      { demo: true },
    ])
      await assert.rejects(opening("opening_stock_create", { ...unitPayload, ...extra }));
    for (const extra of [
      { barcodes: [] },
      { barcodes: [barcodes[0], barcodes[0]] },
      { barcodes: [barcodes[0], barcodes[0].slice(0, 20) + "003000"] },
      { barcodes: [barcodes[0].slice(0, 16) + "9999002000"] },
      { barcodes: [123] },
      { barcodes: ["123"] },
      { qty: 5 },
      { costUnit: "pcs" },
    ])
      await assert.rejects(
        opening("opening_stock_create", { ...fruitPayload, ...extra }),
      );
    assert.equal(Number((await one("select count(*) n from md_pos_events")).n), 0);
    assert.equal(
      Number((await one("select count(*) n from md_supply.opening_stocks")).n),
      0,
    );

    let state = await opening("opening_stock_create", fruitPayload);
    const fruitRecord = state.openingStocks.find((x) => x.id === fruitPayload.id);
    assert.equal(fruitRecord.qty, 5);
    assert.equal(fruitRecord.pieces, 2);
    assert.equal(fruitRecord.totalCost, 200000);
    assert.equal(fruitRecord.stockUnitCost, 40000);
    assert.equal(fruitRecord.unitCost, 100000);
    assert.equal(fruitRecord.canVoid, true);
    assert.equal(state.lots[0].kind, "opening");
    assert.equal(state.lots[0].openingStockId, fruitPayload.id);
    assert.equal(state.lots[0].supplierId, null);
    assert.equal(
      (await one("select cost_finalized from md_pos_lots where id=$1", [fruitPayload.id]))
        .cost_finalized,
      true,
    );
    const afterFruit = await snapshot(f);
    await opening("opening_stock_create", fruitPayload);
    assert.deepEqual(await snapshot(f), afterFruit);
    await assert.rejects(
      opening("opening_stock_create", { ...fruitPayload, unitCost: 1 }),
      /ID operasi/,
    );
    await assert.rejects(
      opening("opening_stock_create", { ...fruitPayload, id: id() }),
      /sudah tercatat/,
    );
    await assert.rejects(
      opening("opening_stock_create", { ...fruitPayload, id: id(), storeId: warehouse }),
      /sudah tercatat/,
    );
    assert.deepEqual(await snapshot(f), afterFruit);
    await as(admin);
    state = await opening("opening_stock_create", unitPayload);
    assert.equal(state.unitLots.find((x) => x.id === unitPayload.id).unitCost, 1250);
    const zero = {
      ...unitPayload,
      id: id(),
      storeId: warehouse,
      supplierId: null,
      unitCost: 0,
      qty: 2,
    };
    state = await opening("opening_stock_create", zero);
    assert.equal(state.openingStocks.find((x) => x.id === zero.id).totalCost, 0);
    assert.equal(state.unitLots.find((x) => x.id === zero.id).unitCost, 0);
    assert.equal(
      Number((await one("select count(*) n from md_supply.receipt_plans")).n),
      0,
    );
    assert.equal(
      Number((await one("select count(*) n from md_supply.note_payments")).n),
      0,
    );
    assert.equal(Number((await one("select count(*) n from md_pos_money_journal")).n), 0);
    assert.equal(Number((await one("select count(*) n from md_pos_sales")).n), 0);

    // Back-office detail is withheld from every ordinary role. Physical source
    // tags remain visible, while journal/event/fruit metadata cannot reveal cost.
    const viewers = [worker, cashier];
    for (const role of ["manager", "kitchen", "staff", "waitress", "cutter"]) {
      const user = id();
      await db.query("insert into auth.users values($1,$2)", [
        user,
        user + "@test.local",
      ]);
      await db.query("insert into md_pos_staff values($1)", [user]);
      await db.query(
        "insert into md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,$2,$2,$3)",
        [user, role, [store]],
      );
      viewers.push(user);
    }
    for (const who of viewers) {
      await as(who);
      const visible = await read();
      assert.deepEqual(visible.openingStocks, []);
      for (const lot of [...visible.lots, ...visible.unitLots]) {
        if (![fruitPayload.id, unitPayload.id].includes(lot.id)) continue;
        assert.equal(lot.kind, "opening");
        assert.equal(lot.openingStockId, lot.id);
        for (const key of ["unitCost", "supplierUnitCost", "purchaseCost", "totalCost"])
          assert(lot[key] == null, `${who}: ${key}`);
      }
      for (const event of visible.events) {
        assert.equal(event.payload, undefined);
        assert.equal(event.details, undefined);
      }
      for (const row of visible.journal) assert.equal(row.cost, undefined);
      assert(!JSON.stringify(visible.fruitUnits).includes("unit_cost"));
      await assert.rejects(
        opening("opening_stock_void", {
          id: id(),
          openingId: fruitPayload.id,
          expectedRevision: 1,
          reason: "Tidak diizinkan",
          dataEpoch: epoch,
        }),
        /akses/i,
      );
    }
    await as(other);
    assert(!(await read()).lots.some((x) => x.id === fruitPayload.id));
    await as(owner);

    // Generic opening/purchase and master-stock writes remain blocked by 122.
    const beforeBypass = await snapshot(f);
    await assert.rejects(
      mutate(f, "unit_receipt", {
        ...unitPayload,
        id: id(),
        kind: "opening",
        totalCost: 12500,
      }),
      /nota supplier|stok awal resmi/i,
    );
    await assert.rejects(
      db.query("select public.pos_adjust_product_stock($1::jsonb)", [
        JSON.stringify({ id: unit, stock: { storeId: store, qty: 50 } }),
      ]),
      /nota supplier/,
    );
    await assert.rejects(
      db.query("update md_pos_products set stock_unit='g' where id=$1", [unit]),
      /mempertahankan/,
    );
    await assert.rejects(
      db.query(
        "insert into md_pos_lots(id,store_id,product_id,supplier_id,received_date,received_kg,received_pieces,kg,pieces,quality,unit_cost) values($1,$2,$3,null,$4,2,1,2,1,'ready',1000)",
        [id(), store, fruit, date],
      ),
      /wajib melalui/,
    );
    assert.deepEqual(await snapshot(f), beforeBypass);

    const holdingDestination = id(),
      holdingNote = id();
    await db.query("insert into md_pos_stores(id,name) values($1,'Lokasi reservasi')", [
      holdingDestination,
    ]);
    await f.mutate("branch_note_create", {
      id: holdingNote,
      storeId: store,
      toStoreId: holdingDestination,
      senderEmployeeId: owner,
      lines: [
        { productId: fruit, qty: 5 },
        { productId: unit, qty: 2 },
      ],
      dataEpoch: epoch,
    });
    await f.mutate("branch_note_pack", {
      id: id(),
      noteId: holdingNote,
      revision: 0,
      barcodes,
      quantities: [{ productId: unit, qty: 2 }],
      dataEpoch: epoch,
    });
    for (const openingId of [fruitPayload.id, unitPayload.id]) {
      assert.equal(
        (await read()).openingStocks.find((x) => x.id === openingId).canVoid,
        false,
      );
      await assert.rejects(
        opening("opening_stock_void", {
          id: id(),
          openingId,
          expectedRevision: 1,
          reason: "Masih dipesan transfer",
          dataEpoch: epoch,
        }),
        /direservasi/,
      );
    }
    await f.mutate("branch_note_cancel", {
      id: id(),
      noteId: holdingNote,
      revision: 1,
      dataEpoch: epoch,
    });

    const voidPayload = {
      id: id(),
      openingId: fruitPayload.id,
      expectedRevision: 1,
      reason: "Salah pencatatan stok awal",
      dataEpoch: epoch,
    };
    await assert.rejects(
      opening("opening_stock_void", { ...voidPayload, expectedRevision: 0 }),
      /berubah/,
    );
    state = await opening("opening_stock_void", voidPayload);
    const cancelled = state.openingStocks.find((x) => x.id === fruitPayload.id);
    assert.equal(cancelled.status, "voided");
    assert.equal(cancelled.revision, 2);
    assert.equal(cancelled.voidEventId, voidPayload.id);
    assert.equal(cancelled.totalCost, 200000);
    assert.equal(cancelled.remainingQty, 0);
    assert.equal(cancelled.canVoid, false);
    assert.equal(state.lots[0].receivedKg, 5);
    assert.equal(state.lots[0].openingStatus, "voided");
    assert(state.fruitUnits.every((x) => x.status === "void"));
    const afterVoid = await snapshot(f);
    await opening("opening_stock_void", voidPayload);
    assert.deepEqual(await snapshot(f), afterVoid);
    await assert.rejects(
      opening("opening_stock_void", { ...voidPayload, id: id(), expectedRevision: 2 }),
      /dibatalkan/,
    );
    await assert.rejects(
      opening("opening_stock_create", { ...fruitPayload, id: id() }),
      /sudah tercatat/,
    );
    assert.equal(
      Number(
        (
          await one("select sum(cost) cost from md_pos_stock_journal where lot_id=$1", [
            fruitPayload.id,
          ])
        ).cost,
      ),
      0,
    );
    assert.equal(Number((await one("select count(*) n from md_pos_money_journal")).n), 0);
    await db.exec(migration);
    assert.deepEqual(await snapshot(f), afterVoid);
    assert.deepEqual((await guards()).rows, originalGuards);
    await db.exec("set role authenticated");
    await assert.rejects(
      db.query("select * from md_supply.opening_stocks"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select public.pos_read_before_144()"),
      /permission denied/,
    );
    await assert.rejects(
      db.query("select md_supply.opening_stock_unused(null)"),
      /permission denied/,
    );
    await db.exec("reset role;set role anon");
    await assert.rejects(
      opening("opening_stock_create", { ...unitPayload, id: id() }),
      /permission denied/,
    );
    await db.exec("reset role");
  } finally {
    await db.close();
  }
});

test("opening and supplier receipt origins coexist; an authorized local reset clears opening records and fences their old payloads", async () => {
  const f = await openingStockDatabase();
  const { db, one, read, opening, owner, store, fruit, unit, supplier, barcodes } = f;
  try {
    const date = await dateFor(f),
      epoch = id();
    await db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    const masters = () =>
      one(`select jsonb_build_object(
      'products',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_products x),
      'employees',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_employees x),
      'stores',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stores x),
      'users',(select jsonb_agg(to_jsonb(x) order by id) from auth.users x)) data`);
    const beforeMasters = await masters();
    const payload = {
      id: id(),
      storeId: store,
      date,
      productId: fruit,
      supplierId: null,
      costUnit: "kg",
      unitCost: 50000,
      barcodes,
      note: "Pembukaan sebelum reset fixture",
      dataEpoch: epoch,
    };
    await opening("opening_stock_create", payload);
    const unitId = id();
    await opening("opening_stock_create", {
      id: unitId,
      storeId: store,
      date,
      productId: unit,
      supplierId: null,
      costUnit: "pcs",
      unitCost: 1000,
      qty: 3,
      note: "Uji pembatalan barang",
      dataEpoch: epoch,
    });
    const cancellation = {
      id: id(),
      openingId: unitId,
      expectedRevision: 1,
      reason: "Koreksi sebelum barang dipakai",
      dataEpoch: epoch,
    };
    await opening("opening_stock_void", cancellation);
    await opening("opening_stock_void", cancellation);
    const unitBatch = await one(
      "select qty,received_qty,unit_cost from md_pos_unit_lots where id=$1",
      [unitId],
    );
    assert.equal(Number(unitBatch.qty), 0);
    assert.equal(Number(unitBatch.received_qty), 3);
    assert.equal(Number(unitBatch.unit_cost), 1000);
    assert.equal(
      (await read()).openingStocks.find((x) => x.id === unitId).voidEventId,
      cancellation.id,
    );
    const plan = id(),
      pendingBarcode = "92010312260000030013001000";
    await f.mutate("receipt_plan_save", {
      id: plan,
      storeId: store,
      supplierId: supplier,
      date,
      shippingCost: 0,
      lines: [
        { productId: fruit, purchaseCost: 50000, expectedKg: 1, expectedPieces: 1 },
        { productId: unit, purchaseCost: 2000, expectedQty: 2 },
      ],
      dataEpoch: epoch,
    });
    await f.mutate("receipt_scan", {
      id: id(),
      planId: plan,
      expectedSessionRevision: 0,
      barcode: pendingBarcode,
      dataEpoch: epoch,
    });
    await assert.rejects(
      opening("opening_stock_create", {
        ...payload,
        id: id(),
        barcodes: [pendingBarcode],
      }),
      /sudah tercatat/,
    );
    await f.mutate("receipt_quantity", {
      id: id(),
      planId: plan,
      expectedSessionRevision: 1,
      productId: unit,
      qty: 2,
      dataEpoch: epoch,
    });
    const state = await f.mutate("receipt_finish", {
      id: id(),
      planId: plan,
      expectedSessionRevision: 2,
      confirmed: true,
      dataEpoch: epoch,
    });
    const receipt = state.receiptPlans.find((x) => x.id === plan);
    const purchasedFruit = state.lots.find((x) => x.shipmentId === receipt.receivedId);
    const purchasedUnit = state.unitLots.find((x) => x.planId === plan);
    assert.equal(purchasedFruit.unitCost, 50000);
    assert.equal(purchasedFruit.supplierId, supplier);
    assert.equal(purchasedFruit.openingStockId, undefined);
    assert.equal(purchasedUnit.unitCost, 1000);
    assert.equal(state.openingStocks.length, 2);
    assert.deepEqual(await masters(), beforeMasters);

    // This destructive statement runs only in this ephemeral PGlite fixture.
    const results = await db.exec(
      fs.readFileSync("database/reset-operasional-current.sql", "utf8"),
    );
    const report = results.at(-1).rows[0].reset_report;
    assert.equal(report.status, "verified");
    assert(
      report.tables.some(
        (x) => x.table === "md_supply.opening_stocks" && x.before === 2 && x.after === 0,
      ),
    );
    assert.deepEqual(await masters(), beforeMasters);
    const fresh = await read();
    assert.equal(fresh.me.id, owner);
    assert.notEqual(fresh.dataEpoch, epoch);
    for (const key of ["openingStocks", "lots", "unitLots", "fruitUnits", "orders"])
      assert.deepEqual(fresh[key], []);
    await assert.rejects(
      opening("opening_stock_create", payload),
      (error) => error.code === "P0142",
    );
    assert.equal(
      Number((await one("select count(*) n from md_supply.opening_stocks")).n),
      0,
    );
  } finally {
    await db.close();
  }
});

test("opening batches with an unknown supplier support sale, refund, transfer, reject and stock opname", async () => {
  const f = await openingStockDatabase();
  const { db, one, as, read, opening, owner, store, fruit, unit, barcodes } = f;
  try {
    const date = await dateFor(f);
    await db.query("update md_pos_products set sale_price=10000 where id=$1", [unit]);
    const fruitPayload = {
      id: id(),
      storeId: store,
      date,
      productId: fruit,
      supplierId: null,
      costUnit: "kg",
      unitCost: 50000,
      barcodes,
      note: "Pembukaan buah",
    };
    const unitPayload = {
      id: id(),
      storeId: store,
      date,
      productId: unit,
      supplierId: null,
      costUnit: "pcs",
      unitCost: 1000,
      qty: 10,
      note: "Pembukaan barang",
    };
    await opening("opening_stock_create", fruitPayload);
    await opening("opening_stock_create", unitPayload);
    const shift = id();
    await mutate(
      f,
      "cashier_shift_open",
      { id: shift, storeId: store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    const sale = {
      id: id(),
      storeId: store,
      date,
      payment: "Tunai",
      paid: 100000,
      lines: [
        {
          productId: fruit,
          lotId: fruitPayload.id,
          barcode: barcodes[0],
          kg: 2,
          pieces: 1,
          unit: "KG",
          price: 50000,
        },
      ],
    };
    await mutate(f, "sale", sale);
    assert.equal(
      (await one("select supplier_id from md_pos_sale_items where sale_id=$1", [sale.id]))
        .supplier_id,
      null,
    );
    assert.equal(
      Number(
        (
          await one(
            "select cost from md_pos_money_journal where event_id=$1 and category='sale'",
            [sale.id],
          )
        ).cost,
      ),
      100000,
    );
    await mutate(f, "void", {
      id: id(),
      saleId: sale.id,
      storeId: store,
      date,
      reason: "Refund buah uji",
    });
    assert.equal(
      (await one("select status from md_pos_fruit_units where barcode=$1", [barcodes[0]]))
        .status,
      "available",
    );
    await assert.rejects(
      opening("opening_stock_void", {
        id: id(),
        openingId: fruitPayload.id,
        expectedRevision: 1,
        reason: "Sudah pernah terjual",
      }),
      /sudah dipakai/,
    );
    const order = {
      id: id(),
      storeId: store,
      date,
      payment: "Tunai",
      paid: 20000,
      lines: [{ productId: unit, qty: 2, price: 10000 }],
    };
    await mutate(f, "order_create", order);
    assert.equal(
      Number(
        (await one("select cost from md_pos_order_runs where id=$1", [order.id])).cost,
      ),
      2000,
    );
    const approval = {
      id: id(),
      storeId: store,
      date,
      kind: "void",
      orderId: order.id,
      reason: "Refund barang uji",
      returnStock: true,
    };
    await mutate(f, "cashier_approval_request", approval);
    await mutate(f, "order_void", {
      id: id(),
      storeId: store,
      date,
      orderId: order.id,
      approvalId: approval.id,
      refundConfirmed: true,
    });
    assert.equal(
      Number(
        (await one("select qty from md_pos_unit_lots where id=$1", [unitPayload.id])).qty,
      ),
      10,
    );
    await assert.rejects(
      opening("opening_stock_void", {
        id: id(),
        openingId: unitPayload.id,
        expectedRevision: 1,
        reason: "Pernah dipakai walau kembali",
      }),
      /sudah dipakai/,
    );

    const destination = id();
    await db.query("insert into md_pos_stores(id,name) values($1,'Tujuan stok awal')", [
      destination,
    ]);
    const transferNote = {
      id: id(),
      storeId: store,
      toStoreId: destination,
      senderEmployeeId: owner,
      note: "Mutasi stok awal",
      lines: [
        { productId: fruit, qty: 3 },
        { productId: unit, qty: 3 },
      ],
    };
    await f.mutate("branch_note_create", transferNote);
    await f.mutate("branch_note_pack", {
      id: id(),
      noteId: transferNote.id,
      revision: 0,
      barcodes: [barcodes[1]],
      quantities: [{ productId: unit, qty: 3 }],
    });
    await f.mutate("branch_note_approve", {
      id: id(),
      noteId: transferNote.id,
      revision: 1,
    });
    let state = await f.mutate("branch_note_ship", {
      id: id(),
      noteId: transferNote.id,
      revision: 2,
    });
    const transferId = state.branchNotes.find((x) => x.id === transferNote.id).transferId;
    const manifest = state.transfers.find((x) => x.id === transferId);
    await f.mutate("transfer_scan", {
      id: id(),
      transferId,
      deliveryNo: manifest.deliveryNo,
      barcodes: [barcodes[1]],
    });
    state = await f.mutate("transfer_receive", {
      id: id(),
      transferId,
      deliveryNo: manifest.deliveryNo,
      confirmed: true,
      fruitCounts: { [fruitPayload.id]: 1 },
      units: [{ lotId: unitPayload.id, qty: 3 }],
    });
    const targetFruit = state.lots.find(
      (x) => x.sourceLotId === fruitPayload.id && x.storeId === destination,
    );
    const targetUnit = state.unitLots.find(
      (x) => x.sourceLotId === unitPayload.id && x.storeId === destination,
    );
    assert.equal(targetFruit.kg, 3);
    assert.equal(targetFruit.unitCost, 50000);
    assert.equal(targetFruit.supplierId, null);
    assert.equal(targetUnit.qty, 3);
    assert.equal(targetUnit.unitCost, 1000);
    assert.equal(targetUnit.supplierId, null);
    assert.equal(manifest.invoiceNo, null);
    assert.equal(manifest.total, 0);

    const rejectLot = id();
    state = await mutate(
      f,
      "reject_mark",
      {
        id: id(),
        storeId: store,
        date,
        sourceLotId: fruitPayload.id,
        rejectLotId: rejectLot,
        barcodes: [barcodes[0]],
        kg: 2,
        pieces: 1,
        reason: "Uji mutu stok awal",
        cause: "taste",
        processNow: false,
        evidence: {
          reject:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=",
        },
      },
      "pos_reject_mutate",
    );
    assert.equal(state.lots.find((x) => x.id === rejectLot).supplierId, null);
    assert.equal(state.lots.find((x) => x.id === rejectLot).unitCost, 50000);
    assert.equal(
      state.fruitUnits.find((x) => x.barcode === barcodes[0]).status,
      "reject",
    );
    const session = id();
    state = await f.opname("stock_opname_create", {
      id: session,
      storeId: destination,
      note: "Opname sumber stok awal",
    });
    const countSession = () =>
      read().then((s) => s.stockOpnames.find((x) => x.id === session));
    for (const line of (await countSession()).lines) {
      await f.opname("stock_opname_count", {
        id: id(),
        sessionId: session,
        expectedRevision: (await countSession()).revision,
        lotId: line.lotId,
        kind: line.kind,
        ...(line.kind === "fruit"
          ? { barcodes: line.availableBarcodes.map((b) => b.barcode) }
          : { qty: line.systemQty }),
      });
    }
    await f.opname("stock_opname_submit", {
      id: id(),
      sessionId: session,
      expectedRevision: (await countSession()).revision,
    });
    await f.opname("stock_opname_approve", {
      id: id(),
      sessionId: session,
      expectedRevision: (await countSession()).revision,
    });
    assert.equal((await countSession()).status, "completed");
    assert.equal(
      Number((await one("select count(*) n from md_supply.receipt_plans")).n),
      0,
    );
    assert.equal(
      Number(
        (
          await one(
            "select count(*) n from md_pos_money_journal where category='adjustment'",
          )
        ).n,
      ),
      0,
    );
    assert.equal((await read()).openingStocks.length, 2);
    await as(owner);
    const current = await read();
    const scan = barcodeProduct(pricesForBranch(current, destination), barcodes[1]);
    assert.equal(fruitSaleLine(current, destination, scan).lotId, targetFruit.id);
    for (const openingId of [fruitPayload.id, unitPayload.id])
      state = await opening("opening_stock_supplier", {
        id: id(),
        openingId,
        expectedSupplierRevision: 0,
        supplierId: f.supplier,
      });
    for (const lotId of [targetFruit.id, rejectLot])
      assert.equal(state.lots.find((x) => x.id === lotId).supplierId, f.supplier);
    assert.equal(
      state.unitLots.find((x) => x.id === targetUnit.id).supplierId,
      f.supplier,
    );
    assert.equal(
      state.transfers.find((x) => x.id === transferId).lines[0].supplierId,
      null,
    );
  } finally {
    await db.close();
  }
});

test("cashier checkout and audited opening supplier corrections use the same existing batch", async () => {
  const f = await openingStockDatabase();
  const { db, as, one, read, opening, owner, store, fruit, barcodes, cashier, supplier } =
    f;
  try {
    const day = await dateFor(f),
      batchId = id(),
      action = "opening_stock_supplier";
    await db.query("update md_pos_products set price_kg=100000 where id=$1", [fruit]);
    await opening("opening_stock_create", {
      id: batchId,
      storeId: store,
      productId: fruit,
      date: day,
      supplierId: null,
      barcodes,
      costUnit: "kg",
      unitCost: 50000,
    });
    const edit = {
      id: id(),
      openingId: batchId,
      supplierId: supplier,
      expectedSupplierRevision: 0,
    };
    await as(cashier);
    await assert.rejects(opening(action, edit), /akses/i);
    await mutate(
      f,
      "cashier_shift_open",
      { id: id(), storeId: store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    const sell = async (code) => {
      const state = pricesForBranch(await read(), store);
      const line = fruitSaleLine(state, store, barcodeProduct(state, code));
      const sale = {
        id: id(),
        storeId: store,
        date: day,
        payment: "Tunai",
        paid: line.kg * line.price,
        lines: [line],
      };
      const result = await mutate(f, "order_create", sale);
      assert.equal(result.fruitUnits.find((x) => x.barcode === code).status, "sold");
      const order = result.orders.find((x) => x.id === sale.id);
      assert.equal(order.lines[0].barcode, code);
      assert.equal(order.total, sale.paid);
      return sale.id;
    };
    const sale = await sell(barcodes[0]);
    await as(owner);
    await assert.rejects(
      opening(action, { ...edit, supplierId: id() }),
      /Supplier tidak ditemukan/,
    );
    let state = await opening(action, edit);
    assert.equal(openingStockAcknowledged(state, action, edit), true);
    assert.equal(state.lots.find((l) => l.id === batchId).supplierId, supplier);
    assert.equal(state.lots.find((l) => l.id === batchId).unitCost, 50000);
    assert.equal(state.lots.find((l) => l.id === batchId).kg, 3);
    await assert.rejects(
      opening(action, { ...edit, id: id(), supplierId: null }),
      /sudah berubah/,
    );
    await assert.rejects(opening(action, { ...edit, supplierId: null }), /isi berbeda/);
    const second = { ...edit, id: id(), supplierId: null, expectedSupplierRevision: 1 };
    await opening(action, second);
    state = await opening(action, edit);
    assert.equal(openingStockAcknowledged(state, action, edit), true);
    assert.equal(state.openingStocks[0].supplierEdits.length, 2);
    await opening(action, { ...edit, id: id(), expectedSupplierRevision: 2 });
    await as(cashier);
    assert.deepEqual((await read()).openingStocks, []);
    const next = await sell(barcodes[1]);
    const eventSupplier = async (eventId) =>
      (
        await one(
          "select supplier_id from public.md_pos_stock_journal where event_id=$1 and lot_id=$2",
          [eventId, batchId],
        )
      ).supplier_id;
    assert.equal(await eventSupplier(sale), null);
    assert.equal(await eventSupplier(next), supplier);
  } finally {
    await db.close();
  }
});

test("multi-product opening is atomic across mixed lots, permissions, epoch and interrupted retries", async () => {
  const f = await openingStockDatabase();
  try {
    const migration = fs.readFileSync("database/opening-stock-batch-147.sql", "utf8");
    await f.db.exec(migration);
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [id()],
    );
    const action = "opening_stock_create_many";
    const unit = { productId: f.unit, costUnit: "pcs", unitCost: 2500.25, qty: 4 };
    const fruit = {
      productId: f.fruit,
      supplierId: f.supplier,
      costUnit: "butir",
      unitCost: 80000,
      barcodes: f.barcodes,
    };
    const payload = {
      id: id(),
      storeId: f.store,
      date: await dateFor(f),
      dataEpoch: (await f.read()).dataEpoch,
      lines: [unit, fruit, { ...unit, unitCost: 3000 }],
    };
    const before = await snapshot(f);
    await f.as(f.cashier);
    await assert.rejects(f.opening(action, payload), /akses/i);
    await f.as(f.owner);
    await assert.rejects(
      f.opening(action, { ...payload, dataEpoch: id() }),
      (e) => e.code === "P0142",
    );
    for (const bad of [{ ...unit, qty: 0 }, fruit, { ...unit, storeId: f.warehouse }]) {
      await assert.rejects(
        f.opening(action, { ...payload, lines: [unit, fruit, bad] }),
        /Produk 3/,
      );
      assert.deepEqual(await snapshot(f), before);
    }
    const saved = await f.opening(action, payload);
    assert.equal(openingStockAcknowledged(saved, action, payload), true);
    assert.equal(saved.openingStocks.length, 3);
    const ids = saved.openingStocks.find((r) => r.id === payload.id).batchIds;
    const records = ids.map((id) => saved.openingStocks.find((r) => r.id === id));
    assert.deepEqual(
      records.map((r) => r.totalCost),
      [10001, 160000, 12000],
    );
    assert.deepEqual(
      records.map((r) => r.supplierId),
      [null, f.supplier, null],
    );
    assert.deepEqual(records[1].barcodes, f.barcodes);
    assert.equal(saved.fruitUnits.length, 2);
    assert.equal(saved.unitLots.length, 2);
    assert.equal(
      openingStockAcknowledged(
        { ...saved, openingStocks: records.slice(0, 2) },
        action,
        payload,
      ),
      false,
    );
    const after = await snapshot(f);
    await f.opening(action, payload);
    assert.deepEqual(await snapshot(f), after);
    await assert.rejects(
      f.opening(action, { ...payload, lines: [unit, fruit, { ...unit, unitCost: 10 }] }),
      /isi berbeda/,
    );
    await assert.rejects(
      f.opening(action, { ...payload, lines: [unit, fruit] }),
      /isi berbeda/,
    );
    await f.as(f.admin);
    await assert.rejects(f.opening(action, payload), /isi berbeda/);
    assert.deepEqual(await snapshot(f), after);
  } finally {
    await f.db.close();
  }
});
