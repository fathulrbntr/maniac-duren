import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";

test("159 limits attendance-only reads while preserving operational grants and attendance retry", async (t) => {
  const f = await openingStockDatabase({ seed: true });
  t.beforeEach(async () => f.db.exec("reset role"));
  t.afterEach(async () => f.db.exec("reset role"));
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
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));

    const staff = id();
    const people = [
      ["owner", f.owner],
      ["admin", f.admin],
      ["cashier", f.cashier],
      ["warehouse", f.worker],
      ["other branch", f.other],
    ];
    for (const [label, role, permissions] of [
      ["attendance only", "staff", []],
      ["staff stock", "staff", ["stock", "produce"]],
      ["staff sell", "staff", ["sell"]],
      ["staff reports", "staff", ["reports"]],
      ["staff trace", "staff", ["trace"]],
      ["kitchen", "kitchen", []],
      ["waitress", "waitress", []],
      ["cutter", "cutter", []],
    ]) {
      const user = label === "attendance only" ? staff : id();
      await f.db.query("insert into auth.users values($1,$2)", [
        user,
        `${user}@fixture.local`,
      ]);
      await f.db.query("insert into md_pos_staff values($1)", [user]);
      await f.db.query(
        "insert into md_pos_employees(id,user_id,name,role,store_ids,permissions,profile_photo) values($1,$1,$2,$3,$4,$5,'data:image/png;base64,AA==')",
        [user, label, role, [f.store], permissions],
      );
      if (user !== staff) people.push([label, user]);
    }
    const epoch = id();
    await f.db.query(
      "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
      [epoch],
    );
    await f.db.query(
      "insert into md_pos_work_hours(store_id,start_time,end_time,updated_by) values($1,'08:00','17:00',$2)",
      [f.store, f.owner],
    );
    // Recreate the harmless but unnecessary default grants found in production.
    await f.db.exec(
      "grant truncate,references,trigger on md_pos_schema_versions to anon,authenticated",
    );
    const rpc = async (action, payload) =>
      (
        await f.one("select public.pos_mutate_027($1,$2::jsonb) s", [
          action,
          JSON.stringify(payload),
        ])
      ).s;
    const attendanceIn = { id: id(), storeId: f.store, dataEpoch: epoch };
    await f.as(staff);
    const leaked = await rpc("attendance_in", attendanceIn);
    assert.equal(leaked.access.attendance, true);
    for (const permission of ["stock", "viewStock", "sell", "trace", "reports"])
      assert.equal(leaked.access[permission], false);
    assert.ok(
      leaked.lots.length > 0,
      "the pre-159 reader leaks stock without permission",
    );
    assert.ok(leaked.unitLots.length > 0);
    assert.ok(leaked.fruitUnits.length > 0);
    assert.ok(leaked.suppliers.length > 0);
    await assert.rejects(
      rpc("attendance_in", attendanceIn),
      /missing FROM-clause entry for table "pos_mutate"/,
      "the retained attendance handler must reproduce its renamed-parameter retry bug",
    );

    const before = new Map();
    for (const [role, user] of people) {
      await f.as(user);
      before.set(role, await f.read());
    }
    const attributes = () =>
      f.one(`select prosecdef,proconfig,proacl::text from pg_proc
       where oid='public.pos_read()'::regprocedure`);
    const fingerprint = () =>
      f.one(`select md5(jsonb_build_object(
       'lots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_lots x),
       'unitLots',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_unit_lots x),
       'barcodes',(select jsonb_agg(to_jsonb(x) order by barcode) from md_pos_fruit_units x),
       'attendance',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_attendance x),
       'events',(select jsonb_agg(to_jsonb(x) order by id) from md_pos_events x)
      )::text) value`);
    const priorAttributes = await attributes();
    const priorData = await fingerprint();
    const migration = fs.readFileSync("database/attendance-read-access-159.sql", "utf8");
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(await attributes(), priorAttributes);
    assert.deepEqual(await fingerprint(), priorData);

    await t.test(
      "attendance-only response contains no operational data and retains required context",
      async () => {
        await f.as(staff);
        await f.db.exec("set role authenticated");
        const state = await f.read();
        for (const key of [
          "products",
          "suppliers",
          "lots",
          "unitLots",
          "fruitUnits",
          "recipes",
          "sales",
          "orders",
          "movements",
          "productions",
          "stockAdjustments",
          "wasteRuns",
          "journal",
          "money",
          "receiptPlans",
          "transfers",
          "outboundOrders",
          "branchNotes",
          "stockOpnames",
          "openingStocks",
          "supplyEvents",
          "branchPrices",
        ]) {
          assert.deepEqual(
            state[key],
            [],
            `${key} must not be sent to an attendance-only account`,
          );
        }
        for (const key of [
          "me",
          "access",
          "stores",
          "employees",
          "attendance",
          "workHours",
          "dataEpoch",
          "dataResetAt",
        ])
          assert.deepEqual(state[key], leaked[key], `${key} must remain usable`);
        for (const key of Object.keys(leaked).filter((key) => key.endsWith("Version")))
          assert.equal(
            state[key],
            leaked[key],
            `${key} must retain capability compatibility`,
          );
        assert.deepEqual(state.people, [{ id: staff, name: "attendance only" }]);
        assert.deepEqual(state.events, [
          { id: attendanceIn.id, action: "attendance_in" },
        ]);
        assert.equal(state.employees.length, 1);
        assert.equal(state.employees[0].profile_photo, "data:image/png;base64,AA==");
        assert.equal(state.workHours[0].store_id, f.store);
        await assert.rejects(
          f.one("select md_supply.attendance_only_state('{}'::jsonb)"),
          /permission denied/i,
        );
        await f.db.exec("reset role");
      },
    );

    for (const [role, user] of people) {
      await t.test(
        `${role} retains exactly the authorized operational snapshot`,
        async () => {
          await f.as(user);
          await f.db.exec("set role authenticated");
          assert.deepEqual(await f.read(), before.get(role));
          await f.db.exec("reset role");
        },
      );
    }

    await t.test(
      "attendance mutations and exact retries still reconcile without duplicate attendance",
      async () => {
        await f.as(staff);
        await f.db.exec("set role authenticated");
        const replay = await rpc("attendance_in", attendanceIn);
        assert.equal(replay.attendance.length, 1);
        assert.equal(replay.attendance[0].id, attendanceIn.id);
        assert.deepEqual(replay.lots, []);
        assert.ok(replay.events.some((event) => event.id === attendanceIn.id));
        const attendanceOut = { id: id(), storeId: f.store, dataEpoch: epoch };
        const checkedOut = await rpc("attendance_out", attendanceOut);
        assert.ok(checkedOut.attendance[0].clock_out);
        assert.equal(checkedOut.attendance.length, 1);
        assert.ok(checkedOut.events.some((event) => event.id === attendanceOut.id));
        assert.deepEqual(await rpc("attendance_out", attendanceOut), checkedOut);
        await assert.rejects(
          rpc("attendance_in", { ...attendanceIn, note: "Changed payload" }),
          /ID sudah digunakan/i,
        );
        await f.as(people.find(([label]) => label === "staff stock")[1]);
        await assert.rejects(rpc("attendance_in", attendanceIn), /ID sudah digunakan/i);
        await f.as(staff);
        await assert.rejects(
          rpc("attendance_in", { id: id(), storeId: f.warehouse, dataEpoch: epoch }),
          /akses/i,
        );
        await f.db.exec("reset role");
      },
    );

    await t.test(
      "permission changes apply on the next read and unknown features default to empty",
      async () => {
        const stockUser = people.find(([label]) => label === "staff stock")[1];
        await f.as(stockUser);
        assert.ok((await f.read()).lots.length > 0);
        await f.db.query("update md_pos_employees set permissions='{}' where id=$1", [
          stockUser,
        ]);
        const restricted = await f.read();
        assert.deepEqual(restricted.lots, []);
        assert.deepEqual(restricted.fruitUnits, []);
        const future = (
          await f.one("select md_supply.attendance_only_state($1::jsonb) s", [
            JSON.stringify({
              ...restricted,
              futureRecords: [{ secret: "must not escape" }],
              futureLedger: { balance: 123456 },
              futureBalance: 123456,
              futureIdentifier: "sensitive",
            }),
          ])
        ).s;
        assert.deepEqual(future.futureRecords, []);
        assert.deepEqual(future.futureLedger, {});
        assert.equal(future.futureBalance, 0);
        assert.equal(future.futureIdentifier, "");
      },
    );

    await t.test(
      "legacy helper ACLs, metadata privileges, inactive and anonymous guards remain closed",
      async () => {
        for (const role of ["anon", "authenticated"]) {
          for (const privilege of [
            "SELECT",
            "INSERT",
            "UPDATE",
            "DELETE",
            "TRUNCATE",
            "REFERENCES",
            "TRIGGER",
          ])
            assert.equal(
              (
                await f.one(
                  "select has_table_privilege($1,'public.md_pos_schema_versions',$2) allowed",
                  [role, privilege],
                )
              ).allowed,
              false,
            );
        }
        for (const role of ["anon", "authenticated", "service_role"])
          assert.equal(
            (
              await f.one(
                "select has_function_privilege($1,'md_supply.attendance_only_state(jsonb)','EXECUTE') allowed",
                [role],
              )
            ).allowed,
            false,
          );
        await f.as(staff);
        await f.db.exec("set role anon");
        await assert.rejects(f.read(), /permission denied/i);
        await f.db.exec("reset role");
        await f.db.query("update md_pos_employees set active=false where id=$1", [staff]);
        await assert.rejects(f.read(), /akses|nonaktif/i);
        await f.as("");
        await assert.rejects(f.read(), /akses|login/i);
      },
    );

    await t.test("receipt-scoped suppression is unchanged", async () => {
      await f.as(f.worker);
      const plan = id();
      await f.db.query(
        "select set_config('md_supply.receipt_snapshot_scope',$1,false),set_config('md_supply.receipt_commit',$2,false)",
        [`${plan}:${f.worker}`, plan],
      );
      assert.deepEqual(await f.read(), {});
    });
  } finally {
    await f.db.close();
  }
});
