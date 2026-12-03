import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { checkoutTotals } from "../pos/cashier.mjs";
import { transactions } from "../pos/reports.mjs";
import { customerSnapshot } from "../pos/customer-display-channel.mjs";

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
