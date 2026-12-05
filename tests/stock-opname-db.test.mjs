import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";
import { financialSummary } from "../pos/transaksi/finance.mjs";
import { batchReports } from "../pos/inventory/batch-report.mjs";
import { transactions, stockReport } from "../pos/laporan/reports.mjs";

const f = await stockOpnameDatabase();
const {
  db,
  one,
  as,
  read,
  opname,
  owner,
  admin,
  worker,
  cashier,
  other,
  store,
  warehouse,
  fruitLot,
  unitLot,
  barcodes,
} = f;
try {
  const migration = fs.readFileSync("database/stock-opname-141.sql", "utf8");
  await db.exec(migration);
  const session = async (sid) => (await read()).stockOpnames.find((n) => n.id === sid);
  const request = async (sid, extra = {}) => ({
    id: id(),
    sessionId: sid,
    expectedRevision: (await session(sid)).revision,
    ...extra,
  });
  const count = async (sid, extra) =>
    opname("stock_opname_count", await request(sid, extra));
  const create = async () => {
    const sid = id();
    await opname("stock_opname_create", {
      id: sid,
      storeId: store,
      note: "Hitung fisik harian",
    });
    return sid;
  };
  const countAll = async (sid, values = {}) => {
    for (const ln of (await session(sid)).lines)
      await count(sid, {
        lotId: ln.lotId,
        kind: ln.kind,
        reason: "Selisih hasil hitung fisik",
        ...(ln.kind === "fruit"
          ? {
              barcodes:
                values.barcodes ??
                ln.availableBarcodes
                  .filter((b) => b.status !== "missing")
                  .map((b) => b.barcode),
            }
          : { qty: values.qty ?? ln.systemQty }),
      });
  };
  const submit = async (sid) => opname("stock_opname_submit", await request(sid));
  const approve = async (sid) => opname("stock_opname_approve", await request(sid));
  const cancel = async (sid) =>
    opname(
      "stock_opname_cancel",
      await request(sid, { reason: "Hitung ulang setelah perubahan" }),
    );
  const balances = async () => ({
    fruit: await one(
      "select kg,pieces,received_kg,received_pieces,unit_cost,total_cost from md_pos_lots where id=$1",
      [fruitLot],
    ),
    unit: await one(
      "select qty,received_qty,unit_cost from md_pos_unit_lots where id=$1",
      [unitLot],
    ),
  });
  const initial = await balances();
  const empty = { id: id(), storeId: warehouse };
  await assert.rejects(opname("stock_opname_create", empty), /Stok masih kosong/);
  await assert.rejects(
    opname("stock_opname_create", { id: id(), storeId: store, demo: true }),
    /data operasional/,
  );
  await as(cashier);
  await assert.rejects(
    opname("stock_opname_create", { id: id(), storeId: store }),
    /Hak akses/,
  );
  await as(other);
  await assert.rejects(
    opname("stock_opname_create", { id: id(), storeId: store }),
    /Hak akses/,
  );
  await as(worker);
  const sid = id(),
    start = { id: sid, storeId: store, note: "Sesi stok pertama" };
  await opname("stock_opname_create", start);
  await opname("stock_opname_create", start);
  await assert.rejects(
    opname("stock_opname_create", { ...start, note: "Berbeda" }),
    /ID operasi/,
  );
  await assert.rejects(
    opname("stock_opname_create", { ...start, id: id() }),
    /opname aktif/,
  );
  assert.equal((await session(sid)).lines.length, 2);
  for (const ln of (await session(sid)).lines) {
    assert.equal(ln.physicalQty, null);
    assert.equal(ln.physicalPieces, null);
    assert(!("unitCost" in ln));
    assert(!("batchSignature" in ln));
    assert(!("deltaCost" in ln));
  }
  await assert.rejects(submit(sid), /Semua batch/);
  const badFruit = { lotId: fruitLot, kind: "fruit", reason: "Uji barcode" };
  await assert.rejects(
    count(sid, { ...badFruit, barcodes: [barcodes[0], barcodes[0]] }),
    /Barcode ganda/,
  );
  await assert.rejects(
    count(sid, { ...badFruit, barcodes: [92010312260000010013002000] }),
    /tidak valid/,
  );
  await assert.rejects(
    count(sid, { ...badFruit, barcodes: ["92010312260000990013002000"] }),
    /tidak terdaftar/,
  );
  await assert.rejects(
    count(sid, { ...badFruit, lotId: unitLot, barcodes: [] }),
    /Batch tidak ada/,
  );
  for (const qty of [-1, 11, 1.5, "2", null])
    await assert.rejects(
      count(sid, { lotId: unitLot, kind: "unit", qty }),
      /Jumlah fisik/,
    );
  const stale = await request(sid, {
    lotId: unitLot,
    kind: "unit",
    qty: 0,
    reason: "Barang tidak ditemukan",
  });
  await opname("stock_opname_count", stale);
  await opname("stock_opname_count", stale);
  assert.equal((await session(sid)).revision, 1);
  await assert.rejects(
    opname("stock_opname_count", { ...stale, id: id() }),
    /opname berubah/,
  );
  await assert.rejects(opname("stock_opname_count", { ...stale, qty: 1 }), /ID operasi/);
  await count(sid, { ...badFruit, barcodes: [barcodes[0]], reason: "" });
  await assert.rejects(submit(sid), /Alasan selisih/);
  await count(sid, {
    ...badFruit,
    barcodes: [barcodes[0]],
    reason: "Satu buah tidak ditemukan",
  });
  assert.deepEqual(await balances(), initial, "draft counts must never mutate stock");
  await submit(sid);
  await assert.rejects(approve(sid), /Hak akses/);
  await assert.rejects(count(sid, { ...badFruit, barcodes }), /Hanya.*draf/);
  await as(other);
  assert.equal((await read()).stockOpnames.length, 0);
  await assert.rejects(
    opname("stock_opname_cancel", {
      id: id(),
      sessionId: sid,
      expectedRevision: 4,
      reason: "Salah lokasi",
    }),
    /Hak akses/,
  );
  await as(cashier);
  assert.equal((await read()).stockOpnames.length, 0);
  await as(owner);
  const finish = await request(sid);
  await opname("stock_opname_approve", finish);
  const after = await balances();
  assert.equal(Number(after.fruit.kg), 2);
  assert.equal(after.fruit.pieces, 1);
  assert.equal(Number(after.unit.qty), 0);
  assert.equal(after.fruit.received_kg, initial.fruit.received_kg);
  assert.equal(after.fruit.received_pieces, initial.fruit.received_pieces);
  assert.equal(after.fruit.unit_cost, initial.fruit.unit_cost);
  assert.equal(after.fruit.total_cost, initial.fruit.total_cost);
  assert.equal(after.unit.received_qty, initial.unit.received_qty);
  assert.equal(after.unit.unit_cost, initial.unit.unit_cost);
  assert.equal(
    (await one("select status from md_pos_fruit_units where barcode=$1", [barcodes[1]]))
      .status,
    "missing",
  );
  assert.equal((await session(sid)).status, "completed");
  assert.equal((await session(sid)).approvedBy, owner);
  assert.equal((await one("select count(*) n from md_pos_stock_adjustments")).n, 2);
  assert.equal(
    (
      await one("select count(*) n from md_pos_stock_journal where event_id=$1", [
        finish.id,
      ])
    ).n,
    2,
  );
  const money = await one(
    "select sum(cost) cost,sum(revenue) revenue from md_pos_money_journal where event_id=$1 and category='adjustment'",
    [finish.id],
  );
  assert.equal(Number(money.cost), 160000);
  assert.equal(Number(money.revenue), 0);
  const afterState = await read();
  const adjustmentDay = afterState.events.find((e) => e.id === finish.id).business_date;
  const reportFilter = { store, from: adjustmentDay, to: adjustmentDay };
  const financial = financialSummary(afterState, reportFilter, transactions(afterState));
  assert.equal(financial.totals.adjustment, 160000);
  assert.equal(financial.totals.loss, 0);
  assert.equal(financial.totals.result, -160000);
  for (const row of stockReport(afterState, reportFilter).rows) {
    assert.equal(row.sold, 0);
    assert.equal(row.rejected, 0);
  }
  const batchReport = batchReports(afterState).find((r) => r.root.id === fruitLot);
  assert.equal(batchReport.untraced, 0);
  assert.equal(batchReport.adjustmentCost, 150000);
  await opname("stock_opname_approve", finish);
  assert.deepEqual(await balances(), after);
  assert.equal((await one("select count(*) n from md_pos_stock_adjustments")).n, 2);
  await assert.rejects(approve(sid), /Tahap.*tidak sesuai/);
  await assert.rejects(cancel(sid), /sudah selesai/);

  // Known missing labels can be found in a later count, retaining their source cost.
  await as(worker);
  const recovered = await create();
  assert.equal(
    (await session(recovered)).lines[0].availableBarcodes.find(
      (b) => b.barcode === barcodes[1],
    ).status,
    "missing",
  );
  await countAll(recovered, { barcodes, qty: 3 });
  await submit(recovered);
  await as(admin);
  await approve(recovered);
  assert.equal(Number((await balances()).fruit.kg), 5);
  assert.equal(Number((await balances()).unit.qty), 3);
  assert.equal(
    (await one("select status from md_pos_fruit_units where barcode=$1", [barcodes[1]]))
      .status,
    "available",
  );

  // A stock movement after submission rejects the whole approval, including fruit.
  const changed = await create();
  await countAll(changed, { barcodes: [barcodes[0]], qty: 2 });
  await submit(changed);
  await db.query("update md_pos_unit_lots set qty=qty-1 where id=$1", [unitLot]);
  const beforeRejected = await balances();
  const rejected = await request(changed);
  await assert.rejects(opname("stock_opname_approve", rejected), /Stok.*berubah/);
  assert.deepEqual(await balances(), beforeRejected);
  assert.equal(
    (await one("select count(*) n from md_pos_events where id=$1", [rejected.id])).n,
    0,
  );
  await cancel(changed);

  // Even a zero-net stock movement invalidates the immutable snapshot.
  const reversed = await create();
  await countAll(reversed);
  await submit(reversed);
  const movement = id();
  await db.query(
    "insert into md_pos_events(id,action,store_id,actor,business_date,payload) values($1,'fixture_reversal',$2,$3,current_date,'{}')",
    [movement, store, owner],
  );
  await db.query(
    "insert into md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost) select $1,id,product_id,store_id,supplier_id,0,0,unit,0 from md_pos_unit_lots where id=$2",
    [movement, unitLot],
  );
  await assert.rejects(approve(reversed), /Stok.*berubah/);
  await cancel(reversed);

  // Packing a transfer after counting blocks approval and preserves the reservation.
  const reserved = await create();
  await countAll(reserved);
  await submit(reserved);
  const transfer = id();
  await db.query(
    "insert into md_supply.branch_notes(id,number,source_id,target_id,sender_id,sender_name,note,requested,items) values($1,'TEST-HOLD',$2,$3,$4,'Fixture','Test','[]',$5)",
    [transfer, store, warehouse, owner, JSON.stringify([{ barcode: barcodes[0] }])],
  );
  await assert.rejects(approve(reserved), /penyiapan pengiriman/);
  await cancel(reserved);
  await assert.rejects(create(), /penyiapan pengiriman/);
  await db.query("update md_supply.branch_notes set status='cancelled' where id=$1", [
    transfer,
  ]);

  // A failing downstream stock trigger rolls back all earlier fruit changes/events.
  const atomic = await create();
  await countAll(atomic, { barcodes: [barcodes[0]], qty: 0 });
  await submit(atomic);
  await db.exec(
    "create function md_supply.fixture_stock_failure() returns trigger language plpgsql as $$begin raise exception 'fixture stock failure';end$$;create trigger fixture_stock_failure before update on md_pos_unit_lots for each row execute function md_supply.fixture_stock_failure();",
  );
  const atomicRequest = await request(atomic);
  const atomicBefore = await balances();
  await assert.rejects(
    opname("stock_opname_approve", atomicRequest),
    /fixture stock failure/,
  );
  assert.deepEqual(await balances(), atomicBefore);
  assert.equal(
    (await one("select status from md_pos_fruit_units where barcode=$1", [barcodes[1]]))
      .status,
    "available",
  );
  assert.equal(
    (await one("select count(*) n from md_pos_events where id=$1", [atomicRequest.id])).n,
    0,
  );
  assert.equal(
    (
      await one("select count(*) n from md_pos_fruit_events where event_id=$1", [
        atomicRequest.id,
      ])
    ).n,
    0,
  );
  await db.exec(
    "drop trigger fixture_stock_failure on md_pos_unit_lots;drop function md_supply.fixture_stock_failure();",
  );
  await opname("stock_opname_approve", atomicRequest);
  assert.equal((await session(atomic)).status, "completed");

  // Missing reject stock recovers as reject, never as saleable fruit.
  await db.query("update md_pos_lots set quality='reject' where id=$1", [fruitLot]);
  await db.query("update md_pos_fruit_units set status='reject' where barcode=$1", [
    barcodes[0],
  ]);
  const rejectedFruit = await create();
  await countAll(rejectedFruit, { barcodes: [] });
  await submit(rejectedFruit);
  await approve(rejectedFruit);
  const foundReject = await create();
  await countAll(foundReject, { barcodes: [barcodes[0]] });
  await submit(foundReject);
  await approve(foundReject);
  assert.equal(
    (await one("select status from md_pos_fruit_units where barcode=$1", [barcodes[0]]))
      .status,
    "reject",
  );

  // SQL access is enforced independently of UI roles and hidden controls.
  const grants = await one(
    "select has_function_privilege('anon','public.pos_stock_opname_mutate(text,jsonb)','execute') anonymous,has_function_privilege('authenticated','public.pos_stock_opname_mutate(text,jsonb)','execute') signed_in,has_function_privilege('authenticated','public.pos_read_before_141()','execute') wrapper,has_function_privilege('authenticated','md_supply.stock_opname_snapshot(uuid)','execute') helper,has_table_privilege('authenticated','md_supply.stock_opnames','select') direct_read",
  );
  assert.deepEqual(grants, {
    anonymous: false,
    signed_in: true,
    wrapper: false,
    helper: false,
    direct_read: false,
  });
  assert.equal(
    (
      await one(
        "select relrowsecurity enabled from pg_class where oid='md_supply.stock_opnames'::regclass",
      )
    ).enabled,
    true,
  );
  await as("");
  await assert.rejects(
    opname("stock_opname_create", { id: id(), storeId: store }),
    /Login/,
  );
  await as(worker);
  await db.query("update md_pos_employees set active=false where user_id=$1", [worker]);
  await assert.rejects(
    opname("stock_opname_create", { id: id(), storeId: store }),
    /Hak akses/,
  );
  console.log(
    "PASS stock opname: barcode/batch counts, explicit zero, immutable snapshots, approval, costs, missing/recovery, stale movements, reservations, rollback, retries, roles and RLS",
  );
} finally {
  await db.close();
}
