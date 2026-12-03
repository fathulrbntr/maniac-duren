import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

const migration = fs.readFileSync("database/checkout-outbox-149.sql", "utf8");
const rpc = (f, name, action, payload) =>
  f
    .one(`select public.${name}($1,$2::jsonb) s`, [action, JSON.stringify(payload)])
    .then((row) => row.s);
const commit = (f, payload, action = "order_create") =>
  rpc(f, "pos_checkout_commit", action, payload);
const terminal = (f, action, payload) =>
  rpc(f, "pos_checkout_terminal_mutate", action, payload);
const sale = (f, payload, endpoint = "pos_mutate_027", action = "order_create") =>
  rpc(f, endpoint, action, payload);

async function fixture() {
  const f = await openingStockDatabase();
  try {
    for (const name of ["line-discounts-146", "per-kg-discounts-148"])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    await f.db.query("update md_pos_products set sale_price=10000 where id=$1", [f.unit]);
    const lot = id();
    await f.opening("opening_stock_create", {
      id: lot,
      storeId: f.store,
      date: day,
      productId: f.unit,
      costUnit: "pcs",
      unitCost: 2000,
      qty: 100,
    });
    await f.as(f.cashier);
    const shift = id();
    await rpc(f, "pos_cashier_shift_mutate", "cashier_shift_open", {
      id: shift,
      storeId: f.store,
      openingCash: 0,
    });
    await f.db.exec(migration);
    const device = id();
    const request = () => ({
      id: id(),
      storeId: f.store,
      checkoutTerminalId: device,
    });
    const payment = (extra = {}) => ({
      ...request(),
      date: day,
      checkoutShiftId: shift,
      payment: "Tunai",
      paid: 10000,
      lines: [{ productId: f.unit, qty: 1, price: 10000 }],
      ...extra,
    });
    const counts = () =>
      f.one(`select
       (select count(*)::int from md_pos_order_runs) orders,
       (select count(*)::int from md_pos_events where action='order_create') events,
       (select count(*)::int from md_pos_money_journal where category='sale') payments,
       (select count(*)::int from md_pos_cashier_shift_entries where kind='sale') shifts,
       (select count(*)::int from md_supply.checkout_operations) acknowledgements,
       (select qty::float8 from md_pos_unit_lots where id='${lot}') quantity`);
    return { ...f, day, lot, shift, device, request, payment, counts };
  } catch (error) {
    await f.db.close();
    throw error;
  }
}

test("checkout terminal is persistent, authorized, replay-safe, and fences old client paths", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.read()).checkoutVersion, 149);
    assert.deepEqual((await f.read()).checkoutTerminals, []);
    const old = f.payment();
    delete old.checkoutTerminalId;
    delete old.checkoutShiftId;
    await sale(f, old);
    const before = await f.counts();
    const claim = f.request();
    let response = await terminal(f, "checkout_terminal_claim", claim);
    assert.equal(response.terminal.terminalId, f.device);
    assert.equal(response.operationId, claim.id);
    assert.deepEqual(response.me, { id: f.cashier, userId: f.cashier });
    assert.deepEqual(await terminal(f, "checkout_terminal_claim", claim), response);
    await f.db.exec(migration);
    assert.equal((await f.read()).checkoutTerminals[0].terminalId, f.device);
    assert.deepEqual(await f.counts(), before);
    // A payment committed before rollout can still recover its lost response.
    await sale(f, old);
    assert.deepEqual(await f.counts(), before);
    const rival = { ...f.request(), checkoutTerminalId: id() };
    await assert.rejects(
      terminal(f, "checkout_terminal_claim", rival),
      (error) => error.code === "P0149",
    );
    await assert.rejects(
      terminal(f, "checkout_terminal_release", rival),
      (error) => error.code === "P0149",
    );
    for (const name of ["pos_mutate", "pos_mutate_027", "pos_cashier_mutate"])
      await assert.rejects(
        sale(f, { ...old, id: id() }, name),
        (error) => error.code === "P0149",
        name,
      );
    // The trigger is a final fence even for a privileged invocation of a
    // retained implementation that bypasses the newly wrapped public RPC.
    await assert.rejects(
      sale(f, { ...old, id: id() }, "pos_mutate_027_before_checkout_149"),
      (error) => error.code === "P0149",
    );
    assert.deepEqual(await f.counts(), before);
    await f.as(f.other);
    await assert.rejects(terminal(f, "checkout_terminal_claim", f.request()), /akses/i);
    await f.as(f.cashier);
    await assert.rejects(
      terminal(f, "checkout_terminal_claim", { ...claim, checkoutTerminalId: id() }),
      /ID operasi/,
    );
    const release = f.request();
    response = await terminal(f, "checkout_terminal_release", release);
    assert.equal(response.terminal, null);
    assert.deepEqual((await f.read()).checkoutTerminals, []);
    await terminal(f, "checkout_terminal_claim", rival);
    assert.equal(
      (await f.read()).checkoutTerminals[0].terminalId,
      rival.checkoutTerminalId,
    );
    // Delayed claim/release responses report the present owner, so the client
    // can reject a stale acknowledgement instead of restoring obsolete rights.
    for (const [action, payload] of [
      ["checkout_terminal_claim", claim],
      ["checkout_terminal_release", release],
    ]) {
      const replay = await terminal(f, action, payload);
      assert.equal(replay.terminal.terminalId, rival.checkoutTerminalId);
    }
    const privateAccess = await f.db.query(`select p.proname from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where ((n.nspname='md_supply' and p.proname in
       ('checkout_terminal','require_checkout_terminal','checkout_sale_guard'))
       or p.proname like '%before_checkout_149') and
      (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE'))`);
    assert.deepEqual(privateAccess.rows, []);
    const tableAccess = await f.one(`select
      has_table_privilege('authenticated','md_supply.checkout_operations','SELECT') readable,
      (select relrowsecurity from pg_class where oid='md_supply.checkout_operations'::regclass) rls`);
    assert.deepEqual(tableAccess, { readable: false, rls: true });
  } finally {
    await f.db.close();
  }
});

test("compact checkout commits once with intact accounting, stock, payment and price validation", async () => {
  const f = await fixture();
  try {
    await terminal(f, "checkout_terminal_claim", f.request());
    const first = f.payment();
    const ack = await commit(f, first);
    assert.equal(ack.checkoutDelta, true);
    assert.equal(ack.operationId, first.id);
    assert.equal(ack.action, "order_create");
    assert.equal(ack.actorId, f.cashier);
    assert.equal(ack.order.id, first.id);
    assert.equal(ack.order.payment_status, "paid");
    assert.equal(ack.order.total, 10000);
    assert.equal(ack.order.cashierShiftId, f.shift);
    assert.equal("products" in ack, false);
    assert.equal("consumption" in ack.order, false);
    assert.equal("cost" in ack.order, false);
    assert.ok(JSON.stringify(ack).length < 5000);
    const once = await f.counts();
    assert.deepEqual(once, {
      orders: 1,
      events: 1,
      payments: 1,
      shifts: 1,
      acknowledgements: 1,
      quantity: 99,
    });
    assert.deepEqual(await commit(f, first), ack);
    assert.deepEqual(await f.counts(), once);
    await assert.rejects(commit(f, { ...first, paid: 20000 }), /ID transaksi/);
    await assert.rejects(
      commit(f, f.payment({ checkoutTerminalId: id() })),
      (error) => error.code === "P0149",
    );
    await assert.rejects(commit(f, f.payment({ payment: "QRIS" })), /Konfirmasi/);
    await assert.rejects(commit(f, f.payment({ paid: 9999 })), /Pembayaran/);
    await assert.rejects(
      commit(f, f.payment({ lines: [{ productId: f.unit, qty: 1, price: 1 }] })),
      /Harga/,
    );
    await assert.rejects(
      commit(
        f,
        f.payment({
          lines: [{ productId: f.unit, qty: 100, price: 10000 }],
          paid: 1000000,
        }),
      ),
      /Stok|stok/,
    );
    assert.deepEqual(await f.counts(), once, "Failed commits must roll back all ledgers");
    const noncash = f.payment({ payment: "QRIS", paymentConfirmed: true });
    await commit(f, noncash);
    assert.equal((await f.counts()).orders, 2);
    const firstPrice = f.payment();
    await f.db.query("update md_pos_products set sale_price=12000 where id=$1", [f.unit]);
    await assert.rejects(commit(f, firstPrice), /Harga/);
    assert.deepEqual(
      await commit(f, first),
      ack,
      "An exact replay ignores later price changes",
    );
    await f.as(f.other);
    await assert.rejects(commit(f, first), /akses/i);
  } finally {
    await f.db.close();
  }
});

test("queued payments retain original shift and reset generation instead of moving into a later shift", async () => {
  const f = await fixture();
  try {
    await terminal(f, "checkout_terminal_claim", f.request());
    const complete = f.payment();
    const delayed = f.payment();
    await commit(f, complete);
    const revision = (
      await f.one("select revision from md_pos_cashier_shifts where id=$1", [f.shift])
    ).revision;
    await rpc(f, "pos_cashier_shift_mutate", "cashier_shift_close", {
      id: id(),
      shiftId: f.shift,
      expectedRevision: revision,
      closingCash: 10000,
    });
    await assert.rejects(commit(f, delayed), /Buka kasir/);
    const secondShift = id();
    await rpc(f, "pos_cashier_shift_mutate", "cashier_shift_open", {
      id: secondShift,
      storeId: f.store,
      openingCash: 0,
    });
    await assert.rejects(commit(f, delayed), /Shift transaksi berbeda/);
    const replay = await commit(f, complete);
    assert.equal(replay.order.cashierShiftId, f.shift);
    assert.equal((await f.counts()).orders, 1);
    const epoch = id();
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    await assert.rejects(commit(f, complete), (error) => error.code === "P0142");
    await assert.rejects(
      terminal(f, "checkout_terminal_claim", f.request()),
      (error) => error.code === "P0142",
    );
    assert.deepEqual((await f.read()).checkoutTerminals, []);
    const newDevice = id();
    await terminal(f, "checkout_terminal_claim", {
      ...f.request(),
      checkoutTerminalId: newDevice,
      dataEpoch: epoch,
    });
    assert.equal((await f.read()).checkoutTerminals[0].terminalId, newDevice);
    assert.equal((await f.counts()).orders, 1);
  } finally {
    await f.db.close();
  }
});

test("outbox keeps barcode and per-kilogram discount rules, and acknowledges existing-order payment once", async () => {
  const f = await fixture();
  try {
    // An unpaid ready order can exist from a retained service/import workflow.
    // The payment operation ID must remain separate from this order ID.
    const unpaid = id();
    await f.db.query(
      `insert into md_pos_order_runs
      (id,store_id,created_by,business_date,status,note,lines,total,payment_status)
      values($1,$2,$3,$4,'ready','Pesanan lama',$5::jsonb,10000,'unpaid')`,
      [
        unpaid,
        f.store,
        f.cashier,
        f.day,
        JSON.stringify([
          {
            productId: f.unit,
            name: "Barang uji",
            itemType: "direct",
            qty: 1,
            price: 10000,
          },
        ]),
      ],
    );
    await terminal(f, "checkout_terminal_claim", f.request());
    const settlement = f.payment({ orderId: unpaid });
    const paidAck = await commit(f, settlement, "order_pay");
    assert.equal(paidAck.operationId, settlement.id);
    assert.equal(paidAck.order.id, unpaid);
    assert.equal(paidAck.order.payment_status, "paid");
    assert.equal(paidAck.order.cashierShiftId, f.shift);
    assert.deepEqual(await commit(f, settlement, "order_pay"), paidAck);
    assert.equal(
      Number(
        (await f.one("select count(*) n from md_pos_events where action='order_pay'")).n,
      ),
      1,
    );
    assert.equal(
      Number(
        (await f.one("select count(*) n from md_pos_money_journal where category='sale'"))
          .n,
      ),
      1,
    );
    assert.equal(
      Number(
        (
          await f.one(
            "select count(*) n from md_pos_cashier_shift_entries where source_id=$1",
            [unpaid],
          )
        ).n,
      ),
      1,
    );
    await assert.rejects(
      commit(f, { ...settlement, id: id() }, "order_pay"),
      /dibayar|lunas|Pembayaran|tidak dapat|sudah/i,
    );

    await f.as(f.owner);
    await f.db.query("update md_pos_products set price_kg=85000 where id=$1", [f.fruit]);
    const lot = id(),
      discount = id();
    await f.opening("opening_stock_create", {
      id: lot,
      storeId: f.store,
      date: f.day,
      productId: f.fruit,
      costUnit: "kg",
      unitCost: 50000,
      barcodes: f.barcodes,
    });
    await sale(
      f,
      {
        id: id(),
        storeId: f.store,
        discountId: discount,
        name: "Potongan per kg",
        kind: "per_kg",
        value: 10000,
        active: true,
        expectedVersion: 0,
      },
      "pos_mutate_027",
      "discount_save",
    );
    await f.as(f.cashier);
    const fruitSale = f.payment({
      paid: 150000,
      lines: [
        {
          productId: f.fruit,
          lotId: lot,
          barcode: f.barcodes[0],
          unit: "KG",
          qty: 2,
          kg: 2,
          pieces: 1,
          price: 85000,
          lineDiscount: { id: discount, version: 1, basis: "kg" },
        },
      ],
    });
    const fruitAck = await commit(f, fruitSale);
    assert.equal(fruitAck.order.total, 150000);
    assert.equal(fruitAck.order.lines[0].lineDiscount.amount, 20000);
    assert.equal(fruitAck.order.lines[0].barcode, f.barcodes[0]);
    assert.equal(
      (
        await f.one("select status from md_pos_fruit_units where barcode=$1", [
          f.barcodes[0],
        ])
      ).status,
      "sold",
    );
    assert.deepEqual(await commit(f, fruitSale), fruitAck);
    await assert.rejects(
      commit(f, { ...fruitSale, id: id() }),
      /berstatus|terjual|stok|Stok/,
    );
    assert.equal(
      Number((await f.one("select kg from md_pos_lots where id=$1", [lot])).kg),
      3,
    );
    assert.equal(
      Number(
        (
          await f.one(
            "select count(*) n from md_pos_fruit_events where action='order_create' and barcode=$1",
            [f.barcodes[0]],
          )
        ).n,
      ),
      1,
    );
  } finally {
    await f.db.close();
  }
});

test("queued recipe sales reject a changed recipe while already committed IDs still replay", async () => {
  const f = await fixture();
  try {
    await f.as(f.owner);
    const product = id(),
      recipe = id();
    await sale(
      f,
      {
        id: product,
        name: "Menu uji antrean",
        sku: "OUTBOX-RECIPE",
        itemType: "recipe",
        stockUnit: "porsi",
        salePrice: 20000,
      },
      "pos_mutate_027",
      "product_save",
    );
    const definition = {
      id: recipe,
      name: "Resep antrean",
      outputId: product,
      yieldQty: 1,
      version: 0,
      ingredients: [{ productId: f.unit, qty: 1 }],
    };
    await sale(f, definition, "pos_mutate_027", "recipe_save");
    await f.as(f.cashier);
    await terminal(f, "checkout_terminal_claim", f.request());
    const payload = f.payment({
      paid: 20000,
      lines: [{ productId: product, qty: 1, price: 20000 }],
      checkoutRecipeVersions: { [product]: { recipeId: recipe, version: 1 } },
    });
    await assert.rejects(
      commit(f, { ...payload, checkoutRecipeVersions: undefined }),
      /Resep berubah/,
    );
    const ack = await commit(f, payload);
    assert.equal(ack.order.status, "queued");
    assert.equal(ack.order.lines[0].recipeVersion, 1);
    await f.as(f.owner);
    await sale(
      f,
      { ...definition, version: 1, ingredients: [{ productId: f.unit, qty: 2 }] },
      "pos_mutate_027",
      "recipe_save",
    );
    await f.as(f.cashier);
    await assert.rejects(commit(f, { ...payload, id: id() }), /Resep berubah/);
    assert.deepEqual(await commit(f, payload), ack);
    assert.equal((await f.counts()).orders, 1);
  } finally {
    await f.db.close();
  }
});

test("designated checkout terminal preserves kitchen and existing paid order stock transitions", async () => {
  const f = await fixture();
  try {
    await f.as(f.owner);
    const product = id(),
      recipe = id(),
      historicalOrder = id();
    await sale(
      f,
      {
        id: product,
        name: "Menu kitchen uji",
        sku: "OUTBOX-KITCHEN",
        itemType: "recipe",
        stockUnit: "porsi",
        salePrice: 20000,
      },
      "pos_mutate_027",
      "product_save",
    );
    await sale(
      f,
      {
        id: recipe,
        name: "Resep kitchen uji",
        outputId: product,
        yieldQty: 1,
        version: 0,
        ingredients: [{ productId: f.unit, qty: 1 }],
      },
      "pos_mutate_027",
      "recipe_save",
    );
    await f.as(f.cashier);
    await f.db.query(
      `insert into md_pos_order_runs
       (id,store_id,created_by,business_date,status,lines,total,payment_status,paid,payment)
       values($1,$2,$3,$4,'queued',$5::jsonb,20000,'paid',20000,'Tunai')`,
      [
        historicalOrder,
        f.store,
        f.cashier,
        f.day,
        JSON.stringify([
          {
            lineId: id(),
            productId: f.unit,
            name: "Pesanan siap jual sebelumnya",
            itemType: "direct",
            unit: "pcs",
            qty: 2,
            price: 10000,
          },
        ]),
      ],
    );
    await terminal(f, "checkout_terminal_claim", f.request());
    const recipePayment = f.payment({
      paid: 20000,
      lines: [{ productId: product, qty: 1, price: 20000 }],
      checkoutRecipeVersions: { [product]: { recipeId: recipe, version: 1 } },
    });
    await commit(f, recipePayment);
    assert.equal((await f.counts()).quantity, 100, "Recipe stock waits for kitchen");
    await f.as(f.owner);
    const start = { id: id(), orderId: recipePayment.id, date: f.day };
    await sale(f, start, "pos_mutate_027", "order_start");
    assert.equal((await f.counts()).quantity, 99);
    await sale(f, start, "pos_mutate_027", "order_start");
    assert.equal((await f.counts()).quantity, 99, "Kitchen replay consumes once");
    for (const action of ["order_ready", "order_complete"])
      await sale(
        f,
        { id: id(), orderId: recipePayment.id, date: f.day },
        "pos_mutate_027",
        action,
      );
    const direct = { id: id(), orderId: historicalOrder, date: f.day };
    await sale(f, direct, "pos_mutate_027", "order_direct");
    await sale(f, direct, "pos_mutate_027", "order_direct");
    const final = await f.counts();
    assert.equal(final.quantity, 97);
    assert.equal(final.payments, 1, "Service transitions do not book a second payment");
    assert.equal(final.acknowledgements, 1);
    assert.equal(
      (
        await f.one("select status from md_pos_order_runs where id=$1", [
          recipePayment.id,
        ])
      ).status,
      "paid",
    );
    const unregisteredSale = f.payment();
    delete unregisteredSale.checkoutTerminalId;
    await assert.rejects(
      sale(f, unregisteredSale),
      (error) => error.code === "P0149",
      "Kitchen access does not bypass the checkout ownership guard",
    );
  } finally {
    await f.db.close();
  }
});
