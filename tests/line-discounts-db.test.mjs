import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { checkoutTotals } from "../pos/cashier/cashier.mjs";
import { transactions } from "../pos/laporan/reports.mjs";
import { customerSnapshot } from "../pos/perangkat/customer-display-channel.mjs";

test("cashier selects active promotions independently per fruit, with net payment, immutable terms and replay", async () => {
  const f = await openingStockDatabase();
  const { db, one, read, opening, as, owner, cashier, fruit, store, barcodes } = f;
  const mut = async (action, p, rpc = "pos_mutate_027") =>
    (await one(`select public.${rpc}($1,$2::jsonb) as s`, [action, JSON.stringify(p)])).s;
  try {
    const sql = fs.readFileSync("database/line-discounts-146.sql", "utf8");
    await db.exec(sql);
    await db.exec(sql);
    const day = (await one("select (now() at time zone 'Asia/Jakarta')::date::text as d"))
      .d;
    const fixed = id(),
      percent = id(),
      lot = id();
    await db.query("update md_pos_products set price_kg=85000 where id=$1", [fruit]);
    await opening("opening_stock_create", {
      id: lot,
      storeId: store,
      date: day,
      productId: fruit,
      costUnit: "kg",
      unitCost: 50000,
      barcodes,
    });
    const policy = (discountId, name, kind, value, version = 0, active = true) => ({
      id: id(),
      storeId: store,
      date: day,
      discountId,
      name,
      kind,
      value,
      active,
      expectedVersion: version,
    });
    await mut("discount_save", policy(fixed, "Wrap", "amount", 10000));
    await mut("discount_save", policy(percent, "Promo", "percent", 10));
    await as(cashier);
    await mut(
      "cashier_shift_open",
      { id: id(), storeId: store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    const p = {
      id: id(),
      storeId: store,
      date: day,
      payment: "QRIS",
      paid: 389500,
      lines: barcodes.map((barcode, i) => ({
        barcode,
        productId: fruit,
        lotId: lot,
        unit: "KG",
        kg: i + 2,
        qty: i + 2,
        pieces: 1,
        price: 85000,
        lineDiscount: {
          id: i ? percent : fixed,
          version: 1,
          kind: "amount",
          name: "Untrusted",
          value: 1,
          amount: 1,
        },
      })),
    };
    const state = await read();
    const totals = checkoutTotals(state, p);
    assert.equal(totals.subtotal, 425000);
    assert.equal(totals.discountAmount, 35500);
    assert.equal(totals.total, 389500);
    const invalid = structuredClone(p);
    invalid.lines[1].lineDiscount.version = 2;
    await assert.rejects(mut("order_create", invalid), /tidak aktif|Pilih ulang/);
    await assert.rejects(mut("order_create", { ...p, paid: 389499 }), /Pembayaran/);
    // Order discounts require approval and are calculated after the two selected item promotions.
    const request = {
      id: id(),
      storeId: store,
      date: day,
      kind: "discount",
      discountId: percent,
      expectedVersion: 1,
      checkout: p,
    };
    await mut("cashier_approval_request", request);
    await as(owner);
    await mut("cashier_approval_decide", {
      id: id(),
      storeId: store,
      date: day,
      approvalId: request.id,
      decision: "approved",
    });
    await as(cashier);
    const changed = structuredClone(p);
    delete changed.lines[0].lineDiscount;
    await assert.rejects(
      mut("order_create", { ...changed, discountApprovalId: request.id }),
      /pesanan berubah|belum disetujui/,
    );
    const paid = { ...p, paid: 350550, discountApprovalId: request.id };
    assert.equal(checkoutTotals(await read(), paid).total, paid.paid);
    const result = await mut("order_create", paid);
    const order = result.orders.find((o) => o.id === paid.id);
    assert.deepEqual(
      order.lines.map((l) => [l.barcode, l.lineDiscount.name, l.lineDiscount.amount]),
      [
        [barcodes[0], "Wrap", 10000],
        [barcodes[1], "Promo", 25500],
      ],
    );
    assert.equal(order.subtotal, 425000);
    assert.equal(order.total, paid.paid);
    assert.equal(order.discount.amount, 38950);
    assert.deepEqual(
      transactions(result)
        .find((t) => t.id === paid.id)
        .lines.map((l) => l.revenue),
      [144000, 206550],
    );
    assert.deepEqual(
      customerSnapshot(result, order, totals).lines.map((l) => l.subtotal),
      [160000, 229500],
    );
    assert.equal(
      Number(
        (
          await one(
            "select revenue from md_pos_money_journal where event_id=$1 and category='sale'",
            [paid.id],
          )
        ).revenue,
      ),
      paid.paid,
    );
    await as(owner);
    await mut("discount_save", policy(fixed, "Wrap", "amount", 20000, 1, false));
    await as(cashier);
    assert.deepEqual(
      (await mut("order_create", paid)).orders.find((o) => o.id === paid.id).lines,
      order.lines,
    );
    await assert.rejects(
      mut("cashier_approval_request", { ...request, id: id() }),
      /tidak aktif/,
    );
  } finally {
    await db.close();
  }
});
test("per-kg discount uses verified fractional weight and branch price, never a piece count or the whole ticket", async () => {
  const f = await openingStockDatabase();
  const { db, one, opening, as, read, owner, cashier, fruit, unit, store } = f;
  const mutate = async (action, p, rpc = "pos_mutate_027") =>
    (await one(`select public.${rpc}($1,$2::jsonb) as s`, [action, JSON.stringify(p)])).s;
  try {
    await db.exec(fs.readFileSync("database/line-discounts-146.sql", "utf8"));
    const sql = fs.readFileSync("database/per-kg-discounts-148.sql", "utf8");
    await db.exec(sql);
    await db.exec(sql);
    const day = (await one("select (now() at time zone 'Asia/Jakarta')::date::text as d"))
      .d;
    const promo = id(),
      lot = id(),
      barcode = "92010312260000010013003412";
    await db.query(
      "update md_pos_products set price_kg=140000,price_piece=250000 where id=$1",
      [fruit],
    );
    await db.query(
      "insert into md_supply.branch_prices(store_id,product_id,stock_unit,price_kg,price_piece,revision) values($1,$2,'kg_butir',135000,250000,1)",
      [store, fruit],
    );
    await db.query("update md_pos_products set sale_price=3000 where id=$1", [unit]);
    await opening("opening_stock_create", {
      id: lot,
      storeId: store,
      date: day,
      productId: fruit,
      costUnit: "kg",
      unitCost: 50000,
      barcodes: [barcode],
    });
    const policy = {
      id: id(),
      discountId: promo,
      storeId: store,
      date: day,
      name: "Wrap kg",
      kind: "per_kg",
      value: 10000,
      expectedVersion: 0,
      active: true,
    };
    await mutate("discount_save", policy);
    await as(cashier);
    await mutate(
      "cashier_shift_open",
      { id: id(), storeId: store, openingCash: 0 },
      "pos_cashier_shift_mutate",
    );
    const line = {
      barcode,
      productId: fruit,
      lotId: lot,
      unit: "KG",
      qty: 3.412,
      kg: 3.412,
      pieces: 1,
      price: 135000,
      lineDiscount: { id: promo, version: 1, basis: "kg", value: 90000 },
    };
    const p = {
      id: id(),
      storeId: store,
      date: day,
      payment: "QRIS",
      paid: 426500,
      lines: [line],
    };
    const s = await read();
    assert.equal(s.lineDiscountVersion, 148);
    const t = checkoutTotals(s, p);
    assert.deepEqual([t.subtotal, t.discountAmount, t.total], [460620, 34120, 426500]);
    await assert.rejects(
      mutate("cashier_approval_request", {
        id: id(),
        storeId: store,
        date: day,
        kind: "discount",
        discountId: promo,
        expectedVersion: 1,
        checkout: p,
      }),
      /pada baris produk/,
    );
    const sqlQuote = async (l) =>
      (
        await one("select public.pos_cashier_quote($1::jsonb) q", [
          JSON.stringify({ ...p, lines: [l] }),
        ])
      ).q;
    for (const bad of [
      { ...line, unit: "BUTIR", price: 250000 },
      { ...line, productId: unit, price: 3000, qty: 1 },
    ]) {
      await assert.rejects(sqlQuote(bad), /hanya berlaku/);
      assert.throws(() => checkoutTotals(s, { ...p, lines: [bad] }), /hanya berlaku/);
    }
    await assert.rejects(
      sqlQuote({ ...line, lineDiscount: { id: promo, version: 1 } }),
      /Muat ulang/,
    );
    // Ignore the untrusted quantity, rate and supplied discount amount when weighing a label.
    const real = await sqlQuote({
      ...line,
      qty: 1,
      lineDiscount: { ...line.lineDiscount, amount: 1 },
    });
    assert.equal(real.subtotal, 426500);
    assert.equal(real.lines[0].lineDiscount.amount, 34120);
    await assert.rejects(mutate("order_create", { ...p, paid: 450620 }), /Pembayaran/);
    const saved = await mutate("order_create", p);
    const order = saved.orders.find((o) => o.id === p.id);
    assert.deepEqual(
      [
        order.lines[0].price,
        order.lines[0].lineDiscount.value,
        order.lines[0].lineDiscount.amount,
        order.total,
      ],
      [135000, 10000, 34120, 426500],
    );
    assert.equal(customerSnapshot(saved, order, t).lines[0].price, 125000);
    assert.equal(transactions(saved).find((o) => o.id === p.id).lines[0].revenue, 426500);
    const journal = await one(
      "select revenue::float8 r from md_pos_money_journal where event_id=$1 and category='sale'",
      [p.id],
    );
    assert.equal(journal.r, 426500);
    await as(owner);
    await mutate("discount_save", {
      ...policy,
      id: id(),
      expectedVersion: 1,
      value: 150000,
    });
    assert.equal(
      (await sqlQuote({ ...line, lineDiscount: { id: promo, version: 2, basis: "kg" } }))
        .subtotal,
      0,
    );
    await as(cashier);
    assert.deepEqual(
      (await mutate("order_create", p)).orders.find((o) => o.id === p.id),
      order,
    );
  } finally {
    await db.close();
  }
});
