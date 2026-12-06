import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

test("branch packs labels, admin approves and posts wholesale exactly once", async () => {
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
      "wholesale-units-161",
      "wholesale-branch-deposits-162",
      "wholesale-invoice-scans-163",
      "wholesale-branch-approval-164",
      "wholesale-branch-approval-164",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const epoch = id();
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    const day = (
      await f.one("select (now() at time zone 'Asia/Jakarta')::date::text today")
    ).today;

    assert.equal((await f.read()).wholesaleApprovalVersion, 164);
    const orderId = id();
    const rate = { productId: f.fruit, unit: "kg", price: 70000 };
    const create = (rates = [rate], more = {}) =>
      f.mutate("outbound_save", {
        id: id(),
        orderId,
        dataEpoch: epoch,
        storeId: f.store,
        kind: "wholesale",
        buyer: { name: "Toko uji" },
        carrier: "Mobil",
        paymentMode: "pending",
        rates,
        ...more,
      });
    const current = async () =>
      (await f.read()).outboundOrders.find((o) => o.id === orderId);
    const act = async (action, more = {}) =>
      f.mutate(action, {
        id: id(),
        orderId,
        dataEpoch: epoch,
        expectedRevision: (await current())?.revision,
        ...more,
      });
    const untouched = async () =>
      assert.deepEqual(
        await f.one(
          "select kg::float8 kg,pieces,(select count(*)::int from md_pos_sales where id=$2) sales from md_pos_lots where id=$1",
          [f.fruitLot, orderId],
        ),
        { kg: 5, pieces: 2, sales: 0 },
      );
    const scan = { barcode: f.barcodes[0] };
    const confirm = {
      approveDispatch: true,
      paymentMode: "paid",
      date: day,
      method: "transfer",
      reference: "Bank uji",
      paymentConfirmed: true,
    };
    await assert.rejects(create([rate], { fruitScans: [scan] }), /petugas cabang/);
    await assert.rejects(create([{ ...rate, sourceLotId: f.fruitLot }]), /per kg/);
    await assert.rejects(create([{ ...rate, unit: "butir" }]), /per kg/);
    await assert.rejects(create([rate, rate]), /satu harga/);
    await assert.rejects(create([{ ...rate, productId: id() }]), /tidak tersedia/);
    await assert.rejects(create([{ ...rate, price: 0 }]));
    // A second receipt of the same SKU carries another supplier cost.
    const planId = id(),
      third = "92010312260000030013001000";
    await f.mutate("receipt_plan_save", {
      id: planId,
      storeId: f.store,
      supplierId: f.supplier,
      dataEpoch: epoch,
      date: day,
      shippingCost: 0,
      lines: [
        { productId: f.fruit, purchaseCost: 60000, expectedKg: 1, expectedPieces: 1 },
      ],
    });
    await f.mutate("receipt_scan", {
      id: id(),
      planId,
      dataEpoch: epoch,
      barcode: third,
      expectedSessionRevision: 0,
    });
    await f.mutate("receipt_finish", {
      id: id(),
      planId,
      dataEpoch: epoch,
      confirmed: true,
      expectedSessionRevision: 1,
    });
    await f.as(f.admin);
    await create();
    assert.deepEqual((await current()).rates, [rate]);
    assert.deepEqual((await current()).items, []);
    await assert.rejects(act("outbound_scan", scan), /petugas cabang/);
    await assert.rejects(act("outbound_ready"), /petugas cabang/);
    await assert.rejects(act("outbound_issue", confirm), /scan/);
    await f.as(f.other);
    await assert.rejects(act("outbound_scan", scan));
    await f.as(f.worker);
    await assert.rejects(act("outbound_ready"), /scan setiap SKU/);
    await assert.rejects(act("outbound_scan", { barcode: "0013" }), /26 digit/);
    await assert.rejects(act("outbound_issue", confirm));
    await assert.rejects(act("outbound_dispatch", { confirmed: true }));
    await act("outbound_scan", scan);
    await assert.rejects(act("outbound_scan", scan), /sudah ada/);
    await act("outbound_scan_remove", scan);
    await assert.rejects(act("outbound_ready"), /scan setiap SKU/);
    await act("outbound_scan", scan);
    await act("outbound_ready");
    assert.equal((await current()).status, "ready");
    await untouched();
    await f.as(f.admin);
    await assert.rejects(act("outbound_issue", { paymentMode: "pending" }), /Konfirmasi/);
    await assert.rejects(
      act("outbound_issue", { ...confirm, expectedRevision: 0 }),
      /berubah/,
    );
    await assert.rejects(
      act("outbound_issue", { ...confirm, paymentConfirmed: false }),
      /uang diterima/,
    );
    assert.equal((await current()).invoiceNo, null);
    await untouched();
    await act("outbound_repack");
    await f.as(f.worker);
    await act("outbound_scan", { barcode: f.barcodes[1] });
    await act("outbound_scan", { barcode: third });
    await act("outbound_ready");
    await f.as(f.admin);
    const approve = {
      id: id(),
      orderId,
      dataEpoch: epoch,
      expectedRevision: (await current()).revision,
      ...confirm,
    };
    await f.mutate("outbound_issue", approve);
    await f.mutate("outbound_issue", approve);
    await assert.rejects(act("outbound_issue", confirm));
    const order = await current();
    assert.equal(order.status, "dispatched");
    assert.equal(order.lines.length, 2);
    assert.deepEqual(
      order.lines.map((line) => line.price),
      [70000, 70000],
    );
    assert.deepEqual(order.lines.map((line) => line.unitCost).sort(), [50000, 60000]);
    assert.equal(order.total, 420000);
    assert.equal(order.paid, 420000);
    assert.ok(order.deliveryNo && order.invoiceNo && order.dispatchedAt);
    assert.deepEqual(
      await f.one(
        "select kg::float8 kg,pieces,(select count(*)::int from md_pos_sales where id=$2) sales from md_pos_lots where id=$1",
        [f.fruitLot, orderId],
      ),
      { kg: 0, pieces: 0, sales: 1 },
    );
    assert.deepEqual(
      await f.one(
        "select sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where category='sale'",
      ),
      { revenue: 420000, cost: 310000 },
    );
    assert.equal(
      (await f.one("select public.pos_deposit_summary($1) s", [f.store])).s.pending,
      420000,
    );
  } finally {
    await f.db.close();
  }
});
