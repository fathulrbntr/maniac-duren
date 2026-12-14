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
      "checkout-device-proof-160",
      "wholesale-units-161",
      "wholesale-branch-deposits-162",
      "wholesale-invoice-scans-163",
      "wholesale-branch-approval-164",
      "wholesale-branch-approval-164",
      "wholesale-estimates-165",
      "wholesale-estimates-165",
      "wholesale-store-scanner-172",
      "wholesale-store-scanner-172",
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
    let orderId = id();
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
    assert.equal((await f.read()).wholesaleEstimateVersion, 165);
    // An estimated quantity is not a reservation, even if no batch exists yet.
    const loose =
      (await f.one("select id from md_pos_products where stock_unit='kg' limit 1"))?.id ||
      f.unit;
    const planned = {
      kind: "unit",
      productId: loose,
      unit: "kg",
      estimateQty: 25.8,
      price: 75000,
    };
    const target = { ...rate, estimateQty: 0.5 };
    if (loose === f.unit)
      await f.db.query("update md_pos_products set stock_unit='kg' where id=$1", [loose]);
    const plan = [target, planned];
    await assert.rejects(create([planned, planned]), /satu baris/);
    await assert.rejects(create([{ ...planned, estimateQty: -1 }]));
    await assert.rejects(
      create([{ ...planned, sourceLotId: f.unitLot }]),
      /tanpa menentukan/,
    );
    await create(plan);
    assert.deepEqual((await current()).rates, plan);
    assert.equal((await current()).total, null);
    await f.as(f.worker);
    const staff = await current();
    assert.equal(staff.rates[1].estimateQty, 25.8);
    assert.equal(staff.rates[1].price, undefined);
    await act("outbound_scan", { barcode: f.barcodes[0] });
    await assert.rejects(act("outbound_ready"), /aktual/);
    const prepare = (qty) => act("outbound_ready", { unitActuals: { [loose]: qty } });
    await assert.rejects(prepare(1), /melebihi stok/);
    assert.equal((await current()).status, "packing");
    await f.as(f.owner);
    for (const [date, qty] of [
      ["2026-12-01", 1.75],
      ["2026-12-02", 2.5],
    ]) {
      const pid = id();
      await f.mutate("receipt_plan_save", {
        id: pid,
        dataEpoch: epoch,
        storeId: f.store,
        supplierId: f.supplier,
        date,
        shippingCost: 0,
        lines: [{ productId: loose, purchaseCost: qty * 20000, expectedQty: qty }],
      });
      await f.mutate("receipt_quantity", {
        id: id(),
        dataEpoch: epoch,
        planId: pid,
        expectedSessionRevision: 0,
        productId: loose,
        qty,
      });
      await f.mutate("receipt_finish", {
        id: id(),
        dataEpoch: epoch,
        planId: pid,
        expectedSessionRevision: 1,
        confirmed: true,
      });
    }
    const held = async () =>
      Number(
        (
          await f.one(
            "select sum(md_supply.reserved_unit_qty(id,null)) held from md_pos_unit_lots where product_id=$1 and store_id=$2 and unit='kg'",
            [loose, f.store],
          )
        ).held,
      );
    assert.equal(await held(), 0);
    await f.as(f.worker);
    await assert.rejects(prepare(4.26), /melebihi stok/);
    await assert.rejects(
      act("outbound_ready", { unitActuals: { [loose]: 1, [f.fruit]: 2 } }),
      /tidak sesuai/,
    );
    assert.equal(await held(), 0);
    await prepare(3.25);
    await f.as(f.owner);
    const packed = await current();
    assert.deepEqual(
      packed.rates.filter((r) => r.kind === "unit").map((r) => r.qty),
      [1.75, 1.5],
    );
    assert.equal(packed.total, 2 * 70000 + 3.25 * 75000);
    assert.equal(await held(), 3.25);
    await act("outbound_repack");
    assert.deepEqual((await current()).rates, plan);
    assert.equal(await held(), 0);
    await f.as(f.worker);
    await prepare(2);
    await f.as(f.owner);
    assert.equal((await current()).total, 290000);
    await act("outbound_cancel", { reason: "Selesai pengujian estimasi" });
    assert.equal(await held(), 0);
    orderId = id();
    const scan = { barcode: f.barcodes[0] };
    // An owner can prepare an existing fruit note only in its source store.
    await create([{ ...rate, estimateQty: 6 }]);
    const storeScope = { packingStoreId: f.store };
    const scopedScan = { ...scan, ...storeScope };
    await assert.rejects(act("outbound_scan", scan), /petugas cabang/);
    await assert.rejects(
      act("outbound_scan", { ...scan, packingStoreId: id() }),
      /petugas cabang/,
    );
    await f.as(f.admin);
    await assert.rejects(act("outbound_scan", scopedScan), /petugas cabang/);
    await f.as(f.other);
    await assert.rejects(act("outbound_scan", scopedScan));
    await f.as(f.owner);
    await act("outbound_scan", scopedScan);
    await assert.rejects(act("outbound_scan_remove", scan), /petugas cabang/);
    await act("outbound_scan_remove", scopedScan);
    assert.deepEqual((await current()).items, []);
    await act("outbound_scan", scopedScan);
    await assert.rejects(act("outbound_ready"), /petugas cabang/);
    await f.as(f.admin);
    await assert.rejects(act("outbound_scan_remove", scopedScan), /petugas cabang/);
    await assert.rejects(act("outbound_ready", storeScope), /petugas cabang/);
    await f.as(f.owner);
    await act("outbound_ready", storeScope);
    assert.equal((await current()).status, "ready");
    await untouched();
    await act("outbound_cancel", { reason: "Selesai pengujian owner" });
    orderId = id();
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
    // Dispatch a stock estimate spanning two lots through the current approval path.
    orderId = id();
    await create([planned]);
    await f.as(f.worker);
    await prepare(3.25);
    await f.as(f.admin);
    const approveUnits = {
      ...approve,
      id: id(),
      orderId,
      expectedRevision: (await current()).revision,
      paymentMode: "pending",
    };
    await f.mutate("outbound_issue", approveUnits);
    await f.mutate("outbound_issue", approveUnits);
    const issued = await current();
    assert.equal(issued.status, "dispatched");
    assert.equal(issued.total, 243750);
    assert.equal(issued.paid, 0);
    assert.equal(await held(), 0);
    assert.deepEqual(
      (
        await f.db.query(
          "select qty::float8 qty from md_pos_unit_lots where product_id=$1 and store_id=$2 and unit='kg' order by received_date,id",
          [loose, f.store],
        )
      ).rows,
      [{ qty: 0 }, { qty: 1 }],
    );
    assert.deepEqual(
      await f.one(
        "select count(*)::int lines,(-sum(qty))::float8 qty,(-sum(cost))::float8 cost from md_pos_stock_journal where event_id=$1",
        [approveUnits.id],
      ),
      { lines: 2, qty: 3.25, cost: 65000 },
    );
    const pending = async () =>
      (await f.one("select public.pos_deposit_summary($1) s", [f.store])).s.pending;
    assert.equal(await pending(), 420000);
    await act("outbound_payment", { ...confirm, amount: 100000 });
    assert.equal(await pending(), 520000);
    assert.equal((await current()).paid, 100000);
    assert.deepEqual(
      await f.one(
        "select count(*)::int sales,sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where category='sale'",
      ),
      { sales: 2, revenue: 663750, cost: 375000 },
    );
  } finally {
    await f.db.close();
  }
});
