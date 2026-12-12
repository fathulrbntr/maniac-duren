import { batchReports } from "../pos/inventory/batch-report.mjs";
import { batchReportSheets } from "../pos/laporan/reports.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

const photo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1kAAAAASUVORK5CYII=";
const keys = ["durpas500", "durpas1000", "coral"];
const rpc = (f, action, payload) =>
  f
    .one("select public.pos_mutate_027($1,$2::jsonb) s", [
      action,
      JSON.stringify(payload),
    ])
    .then((row) => row.s);
const snapshot = (f) =>
  f.one(`select jsonb_build_object(
    'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
    'units',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
    'labels',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
    'events',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_events x),
    'requests',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_fruit_requests x),
    'fruitEvents',(select jsonb_agg(to_jsonb(x) order by event_id,barcode) from md_pos_fruit_events x),
    'rejects',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_reject_records x),
    'waste',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_waste_runs x),
    'stock',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
    'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x)
  ) data`);

test("scanned reject results preserve stock, evidence, inherited cost and retries on the current SQL chain", async (t) => {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const date = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    const epoch = id();
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    const kitchen = id();
    await f.db.query("insert into auth.users values($1,$2)", [
      kitchen,
      `${kitchen}@test.local`,
    ]);
    await f.db.query("insert into md_pos_staff values($1)", [kitchen]);
    await f.db.query(
      "insert into md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,'Kitchen','kitchen',$2)",
      [kitchen, [f.store]],
    );
    const products = (await f.read()).products;
    const outputs = (quantities = [2, 1, 0.75]) =>
      keys.map((key, index) => ({
        key,
        productId: products.find(
          (p) => p.durianSourceId === f.fruit && p.durianOutput === key,
        ).id,
        qty: quantities[index],
        lotId: id(),
        expiry: "",
      }));
    const evidence = Object.fromEntries(["reject", ...keys].map((key) => [key, photo]));
    const direct = (extra = {}) => ({
      id: id(),
      dataEpoch: epoch,
      storeId: f.store,
      date,
      sourceLotId: f.fruitLot,
      rejectLotId: id(),
      fruitStockMode: "barcode",
      barcodes: f.barcodes,
      kg: 5,
      pieces: 2,
      cause: "taste",
      reason: "Rasa buah tidak sesuai",
      processNow: true,
      outputs: outputs(),
      evidence,
      ...extra,
    });
    const undo = (recordId) =>
      rpc(f, "reject_void", {
        id: id(),
        dataEpoch: epoch,
        date,
        storeId: f.store,
        recordId,
        reason: "Koreksi pengujian hasil reject",
      });

    const scenario = (name, run) =>
      t.test(name, async () => {
        await f.as(f.owner);
        await run();
      });

    await scenario(
      "invalid evidence, scans, units, weight and access leave no partial movement",
      async () => {
        const request = direct();
        const before = await snapshot(f);
        for (const extra of [
          { evidence: { ...evidence, reject: "" } },
          { evidence: { ...evidence, durpas500: "" } },
          { evidence: { ...evidence, coral: "" } },
          { barcodes: [] },
          { barcodes: [f.barcodes[0], f.barcodes[0]] },
          { kg: 4.9 },
          { pieces: 1 },
          { outputs: outputs([1.5, 0, 0]) },
          { outputs: outputs([0, 0, 5.001]) },
          { storeId: f.warehouse },
          { dataEpoch: id() },
        ])
          await assert.rejects(rpc(f, "reject_mark", { ...request, ...extra }));
        await f.as(f.cashier);
        await assert.rejects(rpc(f, "reject_mark", request), /akses/i);
        await f.as(f.other);
        await assert.rejects(rpc(f, "reject_mark", request), /akses/i);
        await f.as(f.owner);
        assert.deepEqual(await snapshot(f), before);
      },
    );

    await scenario(
      "finish transfers source value to actual Durpas and Coral once",
      async () => {
        const request = direct();
        const state = await rpc(f, "reject_mark", request);
        assert.equal(state.checkoutVersion, 149);
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).kg, 0);
        assert.equal(state.lots.find((l) => l.id === f.fruitLot).pieces, 0);
        assert.equal(state.lots.find((l) => l.id === request.rejectLotId).kg, 0);
        const record = state.rejectRecords.find((r) => r.id === request.id);
        assert.equal(record.kind, "direct");
        assert.equal(record.kg, 5);
        assert.equal(record.pieces, 2);
        assert.equal(record.inputCost, 250000);
        assert.equal(record.outputKg, 2.75);
        assert.equal(record.lossKg, 2.25);
        assert.equal(record.processedBy, state.me.name);
        const batch = batchReports(state).find((r) => r.root.id === f.fruitLot);
        assert.equal(batch.root.supplierId, f.supplier);
        assert.equal(batch.records.filter((r) => r.id === request.id).length, 1);
        assert.deepEqual(
          [batch.markedKg, batch.processedKg, batch.firstLossKg],
          [5, 5, 2.25],
        );
        const compact = batchReports({ ...state, origins: [], wasteRuns: [] }).find(
          (r) => r.root.id === f.fruitLot,
        );
        assert(Math.abs(compact.remainingCost - batch.remainingCost) < 0.000001);
        assert.equal(compact.stock.length, 3);
        const ledger = batchReportSheets(state, { supplier: f.supplier }).find(
          (sheet) => sheet.name === "Pengolahan reject",
        );
        const line = ledger.rows.find((r) => r[0] === f.fruitLot);
        assert.deepEqual(line.slice(3, 8), [state.me.name, 2, 5, 2.75, 2.25]);
        assert(line[8].includes(record.outputs[0].name));
        for (const output of request.outputs) {
          const lot = state.unitLots.find((l) => l.id === output.lotId);
          const weight = output.qty * (output.key === "durpas500" ? 0.5 : 1);
          assert.equal(lot.qty, output.qty);
          assert.equal(lot.storeId, f.store);
          assert.equal(lot.supplierId, f.supplier);
          assert(Math.abs(lot.unitCost * lot.qty - (250000 * weight) / 2.75) < 1e-6);
          const origin = state.origins.find((o) => o.lot_id === lot.id);
          assert.equal(origin.inputs[0].lotId, request.rejectLotId);
        }
        const values = await f.one(
          "select sum(qty*unit_cost)::float8 value from md_pos_unit_lots where id=any($1::uuid[])",
          [request.outputs.map((o) => o.lotId)],
        );
        assert(Math.abs(values.value - 250000) < 1e-6);
        const journal = await f.one(
          "select coalesce(sum(cost),0)::float8 value from md_pos_stock_journal where event_id=$1",
          [request.id],
        );
        assert(Math.abs(journal.value) < 1e-6, "input value becomes output inventory");
        assert.equal(
          (
            await f.one(
              "select count(*)::int n from md_pos_money_journal where event_id=$1",
              [request.id],
            )
          ).n,
          0,
          "recovered stock is not also charged as a loss",
        );
        for (const code of f.barcodes) {
          const unit = state.fruitUnits.find((u) => u.barcode === code);
          assert.equal(unit.status, "processed");
          assert.equal(unit.receiptLotId, f.fruitLot);
        }
        assert(!JSON.stringify(state).includes(photo), "photos stay out of normal reads");
        const proof = (
          await f.one("select public.pos_reject_evidence($1) p", [request.id])
        ).p;
        for (const key of ["reject", ...keys]) assert.equal(proof[key], photo);
        const once = await snapshot(f);
        await rpc(f, "reject_mark", request);
        assert.deepEqual(await snapshot(f), once);
        await assert.rejects(
          rpc(f, "reject_mark", { ...request, reason: "Isi yang berubah" }),
          /isi berbeda|data lain|batch|outlet/,
        );
        await assert.rejects(rpc(f, "reject_mark", { ...request, id: id() }));
        assert.deepEqual(await snapshot(f), once);
        const restored = await undo(request.id);
        assert.equal(restored.lots.find((l) => l.id === f.fruitLot).kg, 5);
        for (const code of f.barcodes)
          assert.equal(
            restored.fruitUnits.find((u) => u.barcode === code).status,
            "available",
          );
      },
    );

    await scenario(
      "existing waiting reject is consumed without deducting source fruit again",
      async () => {
        const mark = direct({ processNow: false, outputs: undefined });
        await f.as(kitchen);
        const marked = await rpc(f, "reject_mark", mark);
        assert.equal(
          marked.rejectRecords.find((r) => r.id === mark.id).inputCost,
          undefined,
        );
        const process = {
          ...direct(),
          processedBy: "Nama dari perangkat",
          sourceLotId: mark.rejectLotId,
          processNow: false,
          evidence: Object.fromEntries(keys.map((key) => [key, photo])),
        };
        const result = await rpc(f, "reject_process", process);
        assert.equal(
          result.rejectRecords.find((row) => row.id === process.id).processedBy,
          "Kitchen",
        );
        assert.equal(result.lots.find((l) => l.id === f.fruitLot).kg, 0);
        assert.equal(result.lots.find((l) => l.id === mark.rejectLotId).kg, 0);
        const proof = (
          await f.one("select public.pos_reject_evidence($1) p", [process.id])
        ).p;
        assert.equal(proof.reject, photo, "initial reject evidence is inherited");
        const once = await snapshot(f);
        await rpc(f, "reject_process", process);
        assert.deepEqual(await snapshot(f), once);
        await f.as(f.owner);
        await undo(process.id);
        await undo(mark.id);
        assert.equal((await f.read()).lots.find((l) => l.id === f.fruitLot).kg, 5);
      },
    );

    await scenario(
      "opening stock with unknown supplier keeps its actual cost and provenance",
      async () => {
        const codes = ["92010312260001010013002000", "92010312260001020013003000"];
        const opening = {
          id: id(),
          dataEpoch: epoch,
          storeId: f.store,
          date,
          productId: f.fruit,
          supplierId: null,
          costUnit: "butir",
          unitCost: 100000,
          barcodes: codes,
        };
        await f.opening("opening_stock_create", opening);
        const request = direct({ sourceLotId: opening.id, barcodes: codes });
        const before = await snapshot(f);
        await assert.rejects(
          rpc(f, "reject_mark", { ...request, barcodes: f.barcodes }),
          /batch|outlet/i,
        );
        assert.deepEqual(await snapshot(f), before);
        const result = await rpc(f, "reject_mark", request);
        const lots = result.unitLots.filter((l) =>
          request.outputs.some((o) => o.lotId === l.id),
        );
        assert(lots.every((lot) => lot.supplierId === null));
        assert(
          Math.abs(lots.reduce((sum, lot) => sum + lot.qty * lot.unitCost, 0) - 200000) <
            1e-6,
        );
        assert.equal(
          result.rejectRecords.find((r) => r.id === request.id).inputCost,
          200000,
        );
        for (const code of codes) {
          const unit = result.fruitUnits.find((u) => u.barcode === code);
          assert.equal(unit.receiptLotId, opening.id);
          assert.equal(unit.status, "processed");
        }
        await undo(request.id);
      },
    );

    await scenario(
      "zero recovery records one loss without creating empty output lots",
      async () => {
        const request = direct({
          outputs: outputs([0, 0, 0]),
          evidence: { reject: photo },
        });
        const result = await rpc(f, "reject_mark", request);
        const record = result.rejectRecords.find((r) => r.id === request.id);
        assert.equal(record.outputKg, 0);
        assert.equal(record.lossKg, 5);
        assert.deepEqual(record.outputs, []);
        assert(
          result.unitLots.every((l) => !request.outputs.some((o) => o.lotId === l.id)),
        );
        const loss = result.money.filter(
          (m) => m.event_id === request.id && m.category === "loss",
        );
        assert.equal(loss.length, 1);
        assert.equal(loss[0].cost, 250000);
        const once = await snapshot(f);
        await rpc(f, "reject_mark", request);
        assert.deepEqual(await snapshot(f), once);
        await undo(request.id);
        assert.equal((await f.read()).lots.find((l) => l.id === f.fruitLot).kg, 5);
      },
    );
  } finally {
    await f.db.close();
  }
});
