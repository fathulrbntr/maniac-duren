import { test } from "node:test";
import { randomUUID as id } from "node:crypto";
import assert from "node:assert/strict";
import { scanSessionsDatabase } from "./helpers/scan-sessions-db.mjs";

test("scan windows fence three kinds of document and commit 2,000 supplier labels once", async (t) => {
  const f = await scanSessionsDatabase();
  t.after(() => f.db.close());

  const epoch = id(),
    token = id(),
    rival = id(),
    planId = id(),
    orderId = id();
  await f.db.query(
    "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
    [epoch],
  );
  assert.equal((await f.read()).scanSessionVersion, 173);
  const mut = (action, body) => f.mutate(action, { id: id(), dataEpoch: epoch, ...body });
  const session = (kind, documentId, command = "open", key = token) =>
    mut("scan_session", { kind, documentId, command, token: key });
  const create = (pid) =>
    mut("receipt_plan_save", {
      id: pid,
      storeId: f.store,
      supplierId: f.supplier,
      date: "2026-12-03",
      shippingCost: 0,
      lines: [
        { productId: f.fruit, purchaseCost: 1e8, expectedKg: 4000, expectedPieces: 2000 },
      ],
    });
  await create(planId);
  const separate = id();
  await create(separate);
  const supplier = (...args) => session("supplier", planId, ...args);
  const expire = () =>
    f.db.query(
      "update md_supply.scan_sessions set expires_at=now()-interval '1 second' where document_id=$1",
      [planId],
    );
  const label = (n) => "9201031226" + String(n + 100).padStart(6, "0") + "0013002000";
  const first = {
    id: id(),
    planId,
    barcode: label(0),
    expectedSessionRevision: 0,
    scanToken: token,
  };
  await f.as(f.worker);
  assert((await supplier()).granted);
  assert((await supplier("renew")).granted);
  assert(!(await supplier("open", rival)).granted);
  await f.as(f.owner);
  assert(!(await supplier("open", rival)).granted);
  assert(!(await supplier("close")).released);
  assert((await session("supplier", separate)).granted);
  await assert.rejects(mut("receipt_scan", first), /akun lain/);
  await assert.rejects(
    mut("receipt_pause", { planId, expectedSessionRevision: 0 }),
    /akun lain/,
  );
  await expire();
  assert(!(await supplier("renew", rival)).granted);
  assert((await supplier("open", rival)).granted);
  await f.as(f.worker);
  assert(!(await supplier("close")).released);
  await assert.rejects(mut("receipt_scan", first), /akun lain/);
  await f.as(f.owner);
  assert((await supplier("close", rival)).released);
  await f.as(f.other);
  await assert.rejects(supplier());
  await f.as(f.worker);
  await assert.rejects(mut("receipt_scan", first), /Sesi scan/);
  await supplier();
  await assert.rejects(mut("receipt_scan", { ...first, scanToken: rival }), /Sesi scan/);
  const result = await mut("receipt_scan", first);
  assert.equal(result.receiving.scanChanges[0].barcode, first.barcode);
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.receipt_scans where plan_id=$1",
        [planId],
      )
    ).n,
    1,
  );
  await supplier("close");
  await supplier("open", rival);
  const replay = await mut("receipt_scan", { ...first, scanToken: rival });
  const repeated = replay.receiptPlans.find((p) => p.id === planId).receiving;
  assert.equal(repeated.scans.length, 1);
  assert.equal(repeated.revision, 1);
  const started = performance.now();
  for (let n = 1; n < 2000; n++) {
    const data = await mut("receipt_scan", {
      planId,
      barcode: label(n),
      expectedSessionRevision: n,
      scanToken: rival,
    });
    assert.equal(data.receiving.revision, n + 1);
    assert.equal(data.receiving.scanChanges[0].barcode, label(n));
  }
  console.log(
    "2,000 supplier labels (local SQL), ms",
    Math.round(performance.now() - started),
  );
  assert.deepEqual(
    await f.one(
      "select count(distinct barcode)::int n,sum(grams)::int g from md_supply.receipt_scans where plan_id=$1",
      [planId],
    ),
    { n: 2000, g: 4000000 },
  );
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.events where request ? 'scanToken'",
      )
    ).n,
    0,
  );
  await supplier("close", rival);
  await f.as(f.owner);
  await mut("outbound_save", {
    orderId,
    storeId: f.store,
    kind: "wholesale",
    buyer: { name: "Uji" },
    carrier: "Mobil",
    paymentMode: "pending",
    rates: [{ productId: f.fruit, unit: "kg", price: 70000, estimateQty: 2 }],
  });
  const wholesale = (...args) => session("wholesale", orderId, ...args);
  await f.as(f.admin);
  await assert.rejects(wholesale(), /owner/);
  await f.as(f.worker);
  assert((await wholesale()).granted);
  const sale = { orderId, barcode: f.barcodes[0], expectedRevision: 1, scanToken: token };
  await f.as(f.owner);
  assert(!(await wholesale("open", rival)).granted);
  await assert.rejects(
    mut("outbound_scan", { ...sale, packingStoreId: f.store }),
    /akun lain/,
  );
  await f.as(f.worker);
  assert.equal(
    (await mut("outbound_scan", sale)).outbound.items[0].barcode,
    sale.barcode,
  );
  await wholesale("close");
  await f.as(f.owner);
  const target = id(),
    noteId = id();
  await f.db.query("insert into md_pos_stores(id,name) values($1,'Tujuan sesi')", [
    target,
  ]);
  await mut("branch_note_create", {
    id: noteId,
    storeId: f.store,
    toStoreId: target,
    senderEmployeeId: f.worker,
    lines: [{ productId: f.fruit, qty: 3 }],
  });
  await f.as(f.worker);
  await mut("branch_note_pack", {
    noteId,
    revision: 0,
    barcodes: [f.barcodes[1]],
    quantities: [],
  });
  await f.as(f.owner);
  await mut("branch_note_approve", { noteId, revision: 1 });
  await f.as(f.worker);
  await mut("branch_note_ship", { noteId, revision: 2 });
  const { transferId, deliveryNo } = (await f.read()).branchNotes.find(
    (n) => n.id === noteId,
  );
  const transfer = (...args) => session("transfer", transferId, ...args);
  await assert.rejects(transfer());
  await f.as(f.owner);
  assert((await transfer()).granted);
  const incoming = {
    transferId,
    deliveryNo,
    barcodes: [f.barcodes[1]],
    scanToken: token,
  };
  await f.as(f.admin);
  assert(!(await transfer("open", rival)).granted);
  await assert.rejects(mut("transfer_scan", incoming), /akun lain/);
  await f.as(f.owner);
  assert((await mut("transfer_scan", incoming)).scans[0].scannedAt);
  await transfer("close");
  assert((await transfer("open", rival)).granted);
  assert.equal(
    (
      await f.one(
        "select has_table_privilege('authenticated','md_supply.scan_sessions','SELECT') visible",
      )
    ).visible,
    false,
  );
});
