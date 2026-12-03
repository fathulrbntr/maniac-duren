import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";

const mutationRpcs = [
  "pos_mutate",
  "pos_mutate_027",
  "pos_cashier_mutate",
  "pos_cashier_shift_mutate",
  "pos_cash_deposit_mutate",
  "pos_reject_mutate",
  "pos_petty_mutate",
  "pos_warehouse_mutate",
  "pos_stock_opname_mutate",
];
const payloadRpcs = [
  "pos_menu_category_save",
  "pos_payment_settings_save",
  "pos_product_variants_save",
  "pos_receive_shipment",
  "pos_sync_order",
];

test("reset fence preserves authorization and blocks old payloads through every public write path", async () => {
  const f = await stockOpnameDatabase();
  const { db, one, as, read, owner, cashier, store } = f;
  try {
    // Legacy sync envelopes derive an inner mutation payload. Exercise that
    // nesting without changing the fixture's current sale/shift prerequisites.
    await db.exec(`
      create or replace function public.pos_sync_order(payload jsonb) returns jsonb
      language plpgsql security definer set search_path='' as $$
      begin
        return public.pos_mutate('master',jsonb_build_object('id',payload->>'id','kind','suppliers','name',payload->>'name'));
      end $$;
      revoke all on function public.pos_sync_order(jsonb) from public,anon;
      grant execute on function public.pos_sync_order(jsonb) to authenticated;
      revoke execute on function public.pos_cashier_mutate(text,jsonb) from authenticated;
    `);
    const acl = await db.query(
      `select p.proname, has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') anon,
      has_function_privilege('service_role',p.oid,'EXECUTE') service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname=any($1) order by p.proname`,
      [mutationRpcs.concat(payloadRpcs)],
    );
    const sql = fs.readFileSync("database/operation-epoch-142.sql", "utf8");
    await db.exec(sql);
    await db.exec(sql);
    const currentAcl = await db.query(
      `select p.proname, has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated,
      has_function_privilege('anon',p.oid,'EXECUTE') anon,
      has_function_privilege('service_role',p.oid,'EXECUTE') service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname=any($1) order by p.proname`,
      [mutationRpcs.concat(payloadRpcs)],
    );
    assert.deepEqual(
      currentAcl.rows,
      acl.rows,
      "Migration must never widen existing RPC grants",
    );
    const privateFunctions =
      await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where p.proname like '%before_epoch_142' and
      (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE'))`);
    assert.deepEqual(privateFunctions.rows, []);
    assert.equal(
      (
        await one(
          "select has_table_privilege('authenticated','md_supply.operation_epoch','SELECT') allowed",
        )
      ).allowed,
      false,
    );
    assert.equal(
      (await read()).dataEpoch,
      null,
      "Install alone must not reset or reject older clients",
    );
    const mutation = async (payload, rpc = "pos_mutate_027") =>
      (await one(`select public.${rpc}('master',$1::jsonb) s`, [JSON.stringify(payload)]))
        .s;
    const before = Number((await one("select count(*) n from md_pos_suppliers")).n);
    await mutation({ id: id(), kind: "suppliers", name: "Before fence" });
    const epochA = id();
    await db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epochA],
    );
    assert.equal((await read()).dataEpoch, epochA);
    for (const rpc of mutationRpcs) {
      await assert.rejects(
        db.query(`select public.${rpc}($1,$2::jsonb)`, [
          "master",
          JSON.stringify({ id: id() }),
        ]),
        (error) => error.code === "P0142",
        rpc + " without epoch",
      );
    }
    for (const rpc of payloadRpcs) {
      await assert.rejects(
        db.query(`select public.${rpc}($1::jsonb)`, [
          JSON.stringify({ id: id(), dataEpoch: "old" }),
        ]),
        (error) => error.code === "P0142",
        rpc + " stale epoch",
      );
    }
    assert.equal(
      Number((await one("select count(*) n from md_pos_suppliers")).n),
      before + 1,
    );
    const fresh = await mutation({
      id: id(),
      kind: "suppliers",
      name: "After fence",
      dataEpoch: epochA,
    });
    assert.equal(fresh.dataEpoch, epochA);
    await db.query("select public.pos_sync_order($1::jsonb)", [
      JSON.stringify({ id: id(), name: "Nested envelope", dataEpoch: epochA }),
    ]);
    assert.equal(
      Number((await one("select count(*) n from md_pos_suppliers")).n),
      before + 3,
    );
    // Guards must run before stale snapshots or new operation IDs reach opname.
    await assert.rejects(
      f.opname("stock_opname_create", { id: id(), storeId: store, dataEpoch: "old" }),
      (error) => error.code === "P0142",
    );
    const session = id();
    const counted = await f.opname("stock_opname_create", {
      id: session,
      storeId: store,
      dataEpoch: epochA,
    });
    assert(counted.stockOpnames.some((row) => row.id === session));
    await as(cashier);
    await assert.rejects(
      mutation({ id: id(), kind: "suppliers", name: "No access", dataEpoch: epochA }),
      /akses|Akses|izin/,
    );
    await as(owner);
    const epochB = id();
    await db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epochB],
    );
    await assert.rejects(
      mutation({ id: id(), kind: "suppliers", name: "Stale again", dataEpoch: epochA }),
      (error) => error.code === "P0142",
    );
    await mutation({
      id: id(),
      kind: "suppliers",
      name: "New generation",
      dataEpoch: epochB,
    });
    await as("");
    await assert.rejects(mutation({ id: id(), dataEpoch: epochB }), /Login/);
    assert.equal(
      Number((await one("select count(*) n from md_pos_suppliers")).n),
      before + 4,
    );
  } finally {
    await db.close();
  }
});
