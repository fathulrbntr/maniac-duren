import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./opening-stock-db.mjs";

export async function installHistoricalPhotoFix(f) {
  // The live installation applied optional 040 before cashier patch 054.
  // Standard fixtures omit it. Recreate that exact position in the chain;
  // applying 040 on top of 153 would hide the production regression.
  const definition = async (name) =>
    (await f.one("select pg_get_functiondef($1::regprocedure) d", [`public.${name}()`]))
      .d;
  const latest = await definition("pos_read");
  const historical = await definition("pos_read_before_054");
  await f.db.exec(
    historical.replace(
      "FUNCTION public.pos_read_before_054()",
      "FUNCTION public.pos_read()",
    ),
  );
  await f.db.exec(fs.readFileSync("database/fix-pos-read-photos.sql", "utf8"));
  const photoReader = await definition("pos_read");
  await f.db.exec(
    photoReader.replace(
      "FUNCTION public.pos_read()",
      "FUNCTION public.pos_read_before_054()",
    ),
  );
  await f.db.exec(latest);
  await f.db.exec(
    "revoke all on function public.pos_read_before_054() from public,anon,authenticated,service_role",
  );
}

export async function readPerformanceDatabase() {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
      "void-stock-correction-152",
      "cash-rounding-down500-153",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));

    const people = [
      ["owner", f.owner],
      ["admin", f.admin],
      ["cashier", f.cashier],
      ["warehouse", f.worker],
      ["other branch", f.other],
    ];
    for (const role of ["manager", "kitchen", "waitress", "cutter", "staff"]) {
      const user = id();
      await f.db.query("insert into auth.users values($1,$2)", [
        user,
        `${user}@test.local`,
      ]);
      await f.db.query("insert into md_pos_staff values($1)", [user]);
      await f.db.query(
        "insert into md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,$2,$2,$3)",
        [user, role, [f.store]],
      );
      people.push([role, user]);
    }
    // Match the live incident's photo sizes; photos must still be returned.
    const photo = "data:image/png;base64," + "A".repeat(70 * 1024);
    await f.db.query("update md_pos_employees set profile_photo=$1", [photo]);
    await f.db.query("update md_pos_products set photo=$1 where id=$2", [photo, f.fruit]);
    // Extra lots belong to two branches and derive from a known receipt lot.
    // This seeds the reader directly, without thousands of unrelated mutating RPCs.
    await f.db.query(
      `insert into md_pos_lots(id,store_id,supplier_id,product_id,received_date,
        received_kg,received_pieces,kg,pieces,source_lot_id,created_by,quality,unit_cost)
       select gen_random_uuid(),case when i%2=0 then $1::uuid else $2::uuid end,
        $3,$4,'2026-12-04',40,40,40,40,$5,$6,'ready',50000
       from generate_series(1,80) i`,
      [f.store, f.warehouse, f.supplier, f.fruit, f.fruitLot, f.owner],
    );
    await f.db.query(
      `insert into md_pos_fruit_units(barcode,product_id,receipt_lot_id,lot_id,
        store_id,grams,status,last_event)
       select '9201051226'||lpad((10000+row_number() over(order by l.id,n))::text,6,'0')||'0013001000',
        l.product_id,$1,l.id,l.store_id,1000,'available',l.id
       from md_pos_lots l cross join generate_series(1,40) n where l.source_lot_id=$1`,
      [f.fruitLot],
    );
    await f.db.query(
      `with events as (
        insert into md_pos_events(id,action,store_id,actor,employee_id,business_date,payload)
        select gen_random_uuid(),'performance_fixture',case when n%2=0 then $1::uuid else $2::uuid end,
         $3,$3,'2026-12-04',jsonb_build_object('fixture',n)
        from generate_series(1,1000) n returning id,store_id
       )
       insert into md_pos_stock_journal(event_id,lot_id,product_id,store_id,supplier_id,qty,pieces,unit,cost)
       select id,$4,$5,store_id,$6,0,0,'KG',0 from events`,
      [f.store, f.warehouse, f.owner, f.fruitLot, f.fruit, f.supplier],
    );
    await f.db.exec(`update md_pos_lots l set weighings=(
      select jsonb_agg(jsonb_build_object('barcode',u.barcode,'kg',u.grams/1000.0,'pieces',1)
       order by u.barcode) from md_pos_fruit_units u where u.lot_id=l.id
     ) where l.source_lot_id is not null`);
    const pendingPlan = id();
    await f.mutate("receipt_plan_save", {
      id: pendingPlan,
      storeId: f.store,
      supplierId: f.supplier,
      date: "2026-12-04",
      shippingCost: 100000,
      lines: [
        {
          productId: f.fruit,
          purchaseCost: 78550000,
          expectedKg: 1571,
          expectedPieces: 1571,
        },
      ],
    });
    await f.db.query(
      `insert into md_supply.receipt_scans(plan_id,barcode,product_id,grams,actor)
       select $1,'9201051226'||lpad((200000+n)::text,6,'0')||'0013001000',$2,1000,$3
       from generate_series(1,1571) n`,
      [pendingPlan, f.fruit, f.worker],
    );
    await f.db.query(
      "update md_supply.receipt_sessions set revision=1571 where plan_id=$1",
      [pendingPlan],
    );
    await f.db.query(
      `insert into md_supply.events(id,action,actor,request)
       select gen_random_uuid(),'read_performance_fixture',$1,
        jsonb_build_object('planId',$2::text,'fixture',n,'expectedSessionRevision',n,
         'barcode','9201051226'||lpad((200000+n)::text,6,'0')||'0013001000')
       from generate_series(1,2843) n`,
      [f.worker, pendingPlan],
    );
    const fingerprint = () =>
      f.one(`select md5(jsonb_build_object(
        'employees',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_employees x),
        'products',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_products x),
        'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
        'units',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
        'orders',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_order_runs x),
        'journal',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_stock_journal x),
        'money',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_money_journal x),
        'receipts',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.receipt_plans x),
        'scans',(select jsonb_agg(to_jsonb(x) order by plan_id,barcode) from md_supply.receipt_scans x),
        'supplyEvents',(select jsonb_agg(to_jsonb(x) order by id) from md_supply.events x)
      )::text) value`);
    return { ...f, people, photo, fingerprint };
  } catch (error) {
    await f.db.close();
    throw error;
  }
}
