import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";

const fixture = await stockOpnameDatabase();
const { db, owner, store } = fixture;
const reset = fs.readFileSync("database/reset-operasional-current.sql", "utf8");
const epochSql = fs.readFileSync("database/operation-epoch-142.sql", "utf8");
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const rows = async (table) =>
  (await db.query(`select to_jsonb(t) value from ${table} t order by to_jsonb(t)::text`))
    .rows;

try {
  await db.exec(epochSql);
  await fixture.as(owner);
  const pending = { id: randomUUID(), storeId: store, note: "Sebelum reset" };
  await db.query("select public.pos_stock_opname_mutate($1,$2::jsonb)", [
    "stock_opname_create",
    JSON.stringify(pending),
  ]);
  const preserve = [
    "public.md_pos_products",
    "public.md_pos_employees",
    "public.md_pos_employee_documents",
    "public.md_pos_staff",
    "public.md_pos_stores",
    "public.md_pos_menu_categories",
    "public.md_pos_menu_category_products",
    "public.md_pos_recipes",
    "public.md_pos_recipe_items",
    "md_supply.branch_prices",
    "auth.users",
  ];
  const before = new Map();
  for (const table of preserve) before.set(table, await rows(table));
  const originalFruit = await rows("public.md_pos_fruit_units");
  assert.ok(originalFruit.length, "test has received, barcode-tracked inventory");
  const rollback = async (pattern) => {
    await assert.rejects(db.exec(reset), pattern);
    await db.exec("rollback");
    assert.deepEqual(await rows("public.md_pos_fruit_units"), originalFruit);
    assert.equal((await one("select epoch from md_supply.operation_epoch")).epoch, null);
    for (const table of preserve) assert.deepEqual(await rows(table), before.get(table));
  };

  await db.exec("create table md_supply.unreviewed_reset_data(id integer)");
  await rollback(/Tabel belum ditinjau/);
  await db.exec("drop table md_supply.unreviewed_reset_data");
  await db.exec(
    "create table public.external_opname_refs(id uuid references md_supply.stock_opnames(id))",
  );
  await rollback(/foreign key constraint/);
  await db.exec("drop table public.external_opname_refs");

  const originalGuard = (
    await one(
      "select pg_get_functiondef('public.pos_mutate_027(text,jsonb)'::regprocedure) definition",
    )
  ).definition;
  await db.exec(
    "create or replace function public.pos_mutate_027(action text,payload jsonb) returns jsonb language sql as $$select '{}'::jsonb$$",
  );
  await rollback(/Pengaman reset RPC/);
  await db.exec(originalGuard);

  const results = await db.exec(reset);
  const report = results.at(-1).rows[0].reset_report;
  assert.equal(report.status, "verified");
  assert.equal(report.dataEpochRotated, true);
  const epoch = (await one("select epoch from md_supply.operation_epoch")).epoch;
  assert.match(epoch, /^[0-9a-f-]{36}$/);
  for (const table of report.tables) {
    assert.equal(table.verified, true, table.table);
    assert.equal(table.after, table.action === "reset" ? 0 : table.before, table.table);
  }
  assert.ok(
    report.tables.some((t) => t.table === "md_supply.stock_opnames" && t.before > 0),
  );
  assert.ok(
    report.tables.some((t) => t.table === "md_supply.receipt_plans" && t.before > 0),
  );
  for (const table of preserve) assert.deepEqual(await rows(table), before.get(table));

  await fixture.as(owner);
  const state = (await one("select public.pos_read() state")).state;
  assert.equal(state.me.id, owner);
  assert.equal(state.dataEpoch, epoch);
  for (const key of ["lots", "unitLots", "orders", "fruitUnits", "stockOpnames"])
    assert.deepEqual(state[key], [], key);
  assert.equal(state.products.length, before.get("public.md_pos_products").length);

  // The old id no longer exists in the operation log, but still cannot replay.
  await assert.rejects(
    db.query("select public.pos_stock_opname_mutate($1,$2::jsonb)", [
      "stock_opname_create",
      JSON.stringify(pending),
    ]),
    /reset|epoch|muat ulang/i,
  );
  assert.equal((await one("select count(*)::int n from md_supply.stock_opnames")).n, 0);
  const second = await db.exec(reset);
  assert.equal(second.at(-1).rows[0].reset_report.status, "verified");
  assert.notEqual(
    (await one("select epoch from md_supply.operation_epoch")).epoch,
    epoch,
  );
  for (const table of preserve) assert.deepEqual(await rows(table), before.get(table));
  console.log(
    "PASS current reset: received stock, supplier operations and opname clear atomically; all masters, staff and Auth remain identical; unknown tables/external FKs roll back; old pending operations cannot replay.",
  );
} finally {
  await db.close();
}

// A registered terminal, concluded payment and stale retry records are operational data.
const { checkoutOnlineDatabase } = await import("./helpers/checkout-online-db.mjs");
const checkout = await checkoutOnlineDatabase();
try {
  const device = checkout.device();
  await checkout.claim(device);
  const payment = checkout.payment(device);
  await checkout.commit(device, payment);
  const result = (await checkout.db.exec(reset)).at(-1).rows[0].reset_report;
  for (const name of [
    "checkout_devices",
    "checkout_terminals",
    "checkout_terminal_events",
    "checkout_operations",
    "checkout_declines",
  ]) {
    const table = result.tables.find((row) => row.table === "md_supply." + name);
    assert.equal(table.action, "reset", name);
    assert.equal(table.after, 0, name);
  }
  assert(
    result.tables.find((row) => row.table === "md_supply.checkout_operations").before > 0,
  );
  assert.notEqual(
    (await checkout.one("select epoch from md_supply.operation_epoch")).epoch,
    checkout.epoch,
  );
  await assert.rejects(checkout.commit(device, payment), /reset|epoch|muat ulang/i);
} finally {
  await checkout.db.close();
}
