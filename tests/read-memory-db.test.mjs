import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import {
  installHistoricalPhotoFix,
  readPerformanceDatabase,
} from "./helpers/read-performance-db.mjs";

const migration = fs.readFileSync("database/read-memory-156.sql", "utf8");
const apiQuery = `with pgrst_source as (
  select public.pos_read() pgrst_scalar
 ) select coalesce(json_agg(t.pgrst_scalar)->0,'null') body
 from (select * from pgrst_source limit 1000 offset 0) t`;

test("156 scopes read workspace without changing complete responses or privileges", async (t) => {
  const f = await readPerformanceDatabase();
  try {
    await installHistoricalPhotoFix(f);
    for (const name of ["read-performance-154", "supply-read-performance-155"])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    // Live reads also traverse three waste records holding about 2 MB of proof,
    // even though later readers remove that proof from the returned snapshot.
    await f.db.query(
      `insert into public.md_pos_waste_runs(id,store_id,source_lot_id,waste_date,
        snapshot,created_by)
       select gen_random_uuid(),$1,$2,'2026-12-04',
        jsonb_build_object('kg',1,'outputKg',0,'outputs','[]'::jsonb,
         'evidence',jsonb_build_object('reject','data:image/png;base64,'||repeat('A',655000))),$3
       from generate_series(1,3)`,
      [f.store, f.fruitLot, f.owner],
    );
    await f.db.exec("set work_mem='2184kB'; set statement_timeout='8s'");
    const settings = () =>
      f.one(`select current_setting('work_mem') workspace,
        current_setting('statement_timeout') timeout, current_user caller`);
    const metadata = () =>
      f.one(`select prosrc,proacl::text,proowner::text,prosecdef,proparallel,
        provolatile,proconfig from pg_proc where oid='public.pos_read()'::regprocedure`);
    const beforeMetadata = await metadata();
    const beforeSettings = await settings();
    const before = new Map();
    await f.db.exec("set role authenticated");
    for (const [role, user] of f.people) {
      await f.as(user);
      before.set(role, await f.read());
    }
    await f.db.exec("reset role");
    await f.as(f.owner);
    const explain = async () =>
      (await f.one(`explain(analyze,buffers,format json) ${apiQuery}`))["QUERY PLAN"][0];
    const beforePlan = await explain();
    const dataBefore = await f.fingerprint();
    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(await f.fingerprint(), dataBefore);
    assert.deepEqual(await settings(), beforeSettings);
    const afterMetadata = await metadata();
    assert.ok(afterMetadata.proconfig.includes("work_mem=16MB"));
    assert.deepEqual(
      {
        ...afterMetadata,
        proconfig: afterMetadata.proconfig.filter(
          (value) => !value.startsWith("work_mem="),
        ),
      },
      beforeMetadata,
      "ALTER must preserve the body, owner, ACL and every other function attribute",
    );
    const afterPlan = await explain();
    const internal = (plan) =>
      plan.Plan.Plans.find((entry) => entry["Subplan Name"] === "CTE pgrst_source");
    assert.equal(internal(afterPlan)["Temp Read Blocks"], 0);
    assert.equal(internal(afterPlan)["Temp Written Blocks"], 0);
    t.diagnostic(
      `API fixture ${beforePlan["Execution Time"]} to ${afterPlan["Execution Time"]} ms; internal temp read/write ${internal(beforePlan)["Temp Read Blocks"]}/${internal(beforePlan)["Temp Written Blocks"]} to ${internal(afterPlan)["Temp Read Blocks"]}/${internal(afterPlan)["Temp Written Blocks"]}; outer total after ${afterPlan.Plan["Temp Read Blocks"]}/${afterPlan.Plan["Temp Written Blocks"]} blocks`,
    );
    assert.deepEqual(await settings(), beforeSettings);

    await f.db.exec("set role authenticated");
    for (const [role, user] of f.people) {
      await t.test(`complete ${role} response remains identical`, async () => {
        await f.as(user);
        assert.deepEqual(await f.read(), before.get(role));
        assert.equal((await settings()).workspace, "2184kB");
      });
    }
    await t.test("anonymous and private-helper access remain denied", async () => {
      await f.as("");
      await assert.rejects(f.read(), /akses|login/i);
      await f.as(f.owner);
      await assert.rejects(
        f.db.query("select public.pos_read_before_supply_performance_155()"),
        /permission denied/i,
      );
      await f.db.exec("reset role; set role anon");
      await assert.rejects(f.read(), /permission denied/i);
      await f.db.exec("reset role");
      assert.deepEqual(await settings(), beforeSettings);
    });

    // Observe the setting inside a real nested reader, without replacing the
    // public entrypoint or its configuration. This instrumentation is fixture-only.
    const definition = (
      await f.one(
        "select pg_get_functiondef('public.pos_read_before_supply_performance_155()'::regprocedure) d",
      )
    ).d;
    const observed = definition.replace(
      /\nbegin\n/i,
      `\nbegin
       perform pg_catalog.set_config('md_pos.test_read_workspace',
        pg_catalog.current_setting('work_mem'),false);
       if pg_catalog.current_setting('md_pos.test_read_raise',true)='yes' then
        raise exception 'fixture_read_workspace=%',pg_catalog.current_setting('work_mem');
       end if;
`,
    );
    assert.notEqual(observed, definition);
    await f.db.exec(observed);

    for (const workspace of ["2184kB", "32MB"]) {
      await t.test(
        `restores caller ${workspace} after success and caught failure`,
        async () => {
          await f.db.query("select set_config('work_mem',$1,false)", [workspace]);
          await f.as(f.owner);
          await f.db.exec("set role authenticated");
          const caller = await settings();
          assert.deepEqual(await f.read(), before.get("owner"));
          assert.equal(
            (await f.one("select current_setting('md_pos.test_read_workspace') value"))
              .value,
            "16MB",
          );
          assert.deepEqual(await settings(), caller);
          await f.db.exec("select set_config('md_pos.test_read_raise','yes',false)");
          await f.db.exec(`do $$
         declare failed boolean:=false; prior text:=current_setting('work_mem');
         begin
          begin
           perform public.pos_read();
          exception when raise_exception then
           if sqlerrm<>'fixture_read_workspace=16MB' then raise;end if;
           failed:=true;
          end;
          if not failed then raise exception 'Expected fixture failure';end if;
          if current_setting('work_mem')<>prior then
           raise exception 'Caller workspace leaked after error';
          end if;
         end $$`);
          assert.deepEqual(await settings(), caller);
          await f.db.exec(
            "select set_config('md_pos.test_read_raise','',false); reset role",
          );
        },
      );
    }
    await t.test(
      "receipt suppression still returns an empty snapshot and restores settings",
      async () => {
        await f.db.exec("set work_mem='2184kB'; set role authenticated");
        await f.as(f.worker);
        const plan = id();
        await f.db.query(
          "select set_config('md_supply.receipt_snapshot_scope',$1,false),set_config('md_supply.receipt_commit',$2,false)",
          [`${plan}:${f.worker}`, plan],
        );
        const caller = await settings();
        assert.deepEqual(await f.read(), {});
        assert.deepEqual(await settings(), caller);
        await f.db.exec(
          "select set_config('md_supply.receipt_snapshot_scope','',false),set_config('md_supply.receipt_commit','',false); reset role",
        );
      },
    );
  } finally {
    await f.db.close();
  }
});
