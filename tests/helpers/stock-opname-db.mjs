import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { warehouseDatabase } from "./warehouse-db.mjs";

export async function stockOpnameDatabase({ install = true, seed = true } = {}) {
  const db = await warehouseDatabase();
  try {
    for (const name of [
      "supplier-notes-112",
      "warehouse-workflow-114",
      "transfer-receive-119",
      "supplier-stock-122",
      "branch-sale-prices-123",
      "outbound-batches-126",
      "cash-flow-127",
      "cashier-expenses-128",
      "petty-cash-130",
      "outbound-units-131",
      "branch-stock-132",
      "office-stock-transfers-133",
      "supplier-note-cancel-134",
      "branch-transfer-notes-135",
      "branch-receipt-barcode-136",
      "supplier-note-proof-137",
      "branch-turnover-deposits-138",
      "company-name-139",
      "store-receiving-access-140",
      ...(install ? ["stock-opname-141"] : []),
    ])
      await db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const one = async (query, args = []) => (await db.query(query, args)).rows[0];
    const as = (user) =>
      one("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    const read = async () => (await one("select public.pos_read() s")).s;
    const mutate = async (action, payload) =>
      (
        await one("select public.pos_warehouse_mutate($1,$2::jsonb) s", [
          action,
          JSON.stringify(payload),
        ])
      ).s;
    const opname = async (action, payload) =>
      (
        await one("select public.pos_stock_opname_mutate($1,$2::jsonb) s", [
          action,
          JSON.stringify(payload),
        ])
      ).s;
    const warehouse = (
      await one("select id from md_pos_stores where location_type='warehouse'")
    ).id;
    const store = id(),
      owner = id(),
      admin = id(),
      worker = id(),
      cashier = id(),
      other = id(),
      supplier = id();
    await db.query("insert into md_pos_stores(id,name) values($1,'Toko opname')", [
      store,
    ]);
    await db.query("insert into md_pos_suppliers(id,name) values($1,'Supplier opname')", [
      supplier,
    ]);
    for (const [user, role, branch] of [
      [owner, "owner", warehouse],
      [admin, "admin", warehouse],
      [worker, "warehouse", store],
      [cashier, "cashier", store],
      [other, "warehouse", warehouse],
    ]) {
      await db.query("insert into auth.users values($1,$2)", [
        user,
        `${user}@test.local`,
      ]);
      await db.query("insert into md_pos_staff values($1)", [user]);
      await db.query(
        "insert into md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,$2,$2,$3)",
        [user, role, [branch]],
      );
    }
    const fruit = (
      await one(
        "select id from md_pos_products where stock_unit='kg_butir' order by sku limit 1",
      )
    ).id;
    const unit = (
      await one(
        "select id from md_pos_products where stock_unit='pcs' and item_type<>'recipe' order by sku limit 1",
      )
    ).id;
    await db.query("update md_pos_products set barcode='0013' where id=$1", [fruit]);
    const barcodes = ["92010312260000010013002000", "92010312260000020013003000"];
    let fruitLot = null,
      unitLot = null;
    await as(owner);
    if (seed) {
      const plan = id();
      await mutate("receipt_plan_save", {
        id: plan,
        storeId: store,
        supplierId: supplier,
        date: "2026-12-03",
        shippingCost: 0,
        lines: [
          { productId: fruit, purchaseCost: 250000, expectedKg: 5, expectedPieces: 2 },
          { productId: unit, purchaseCost: 10000, expectedQty: 10 },
        ],
      });
      for (const [revision, barcode] of barcodes.entries())
        await mutate("receipt_scan", {
          id: id(),
          planId: plan,
          expectedSessionRevision: revision,
          barcode,
        });
      await mutate("receipt_quantity", {
        id: id(),
        planId: plan,
        expectedSessionRevision: 2,
        productId: unit,
        qty: 10,
      });
      const state = await mutate("receipt_finish", {
        id: id(),
        planId: plan,
        expectedSessionRevision: 3,
        confirmed: true,
      });
      const receipt = state.receiptPlans.find((p) => p.id === plan);
      fruitLot = state.lots.find((l) => l.shipmentId === receipt.receivedId).id;
      unitLot = state.unitLots.find((l) => l.planId === plan).id;
    }
    return {
      db,
      one,
      as,
      read,
      mutate,
      opname,
      owner,
      admin,
      worker,
      cashier,
      other,
      warehouse,
      store,
      supplier,
      fruit,
      unit,
      barcodes,
      fruitLot,
      unitLot,
    };
  } catch (error) {
    await db.close();
    throw error;
  }
}
