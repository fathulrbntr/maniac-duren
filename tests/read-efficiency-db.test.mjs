import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import {
  installHistoricalPhotoFix,
  readPerformanceDatabase,
} from "./helpers/read-performance-db.mjs";

const migration = fs.readFileSync("database/read-efficiency-166.sql", "utf8");
const scalarMigration = fs.readFileSync("database/read-snapshot-scalar-167.sql", "utf8");

test("166 avoids photo copies and adds an authenticated read revision", async (t) => {
  const f = await readPerformanceDatabase();
  try {
    await installHistoricalPhotoFix(f);
    for (const patch of [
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
      "wholesale-estimates-165",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));

    const permissions = () =>
      f.one(`select proacl::text grants,proowner owner,proconfig config,prosecdef definer
        from pg_proc where oid='public.pos_read()'::regprocedure`);
    const snapshot = (reader = "pos_read") =>
      f.one(`select md5((s-'readRevisionVersion')::text) fingerprint,
        (s->>'readRevisionVersion')::int revision
        from (select public.${reader}() s) source`);
    const revision = async () =>
      (await f.one("select public.pos_read_revision() value")).value;
    const intermediateBytes = async () =>
      (
        await f.one(
          "select octet_length(public.pos_read_before_supply_performance_155()::text) bytes",
        )
      ).bytes;
    const explainRead = async (reader) =>
      (
        await f.one(`explain(analyze,buffers,format json)
        with pgrst_source as (select public.${reader}() pgrst_scalar)
        select coalesce(json_agg(row.pgrst_scalar)->0,'null')
        from (select * from pgrst_source limit 1000 offset 0) row`)
      )["QUERY PLAN"][0];
    const medianRead = async (reader = "pos_read") => {
      const plans = [];
      for (let trial = 0; trial < 3; trial++) plans.push(await explainRead(reader));
      return plans.sort((a, b) => a["Execution Time"] - b["Execution Time"])[1];
    };
    await f.db.exec("set work_mem='2184kB'; set statement_timeout='8s'");
    const config = await permissions();
    const data = await f.fingerprint();
    assert.deepEqual(
      (
        await f.db.query(`select proname from pg_proc
        where position('public.pos_read_before_supply_performance_155()' in prosrc)>0`)
      ).rows,
      [{ proname: "pos_read" }],
      "Only the full snapshot may call the intermediate photo reader",
    );
    const snapshots = new Map();

    await f.db.exec("set role authenticated");
    for (const [role, user] of f.people) {
      await f.as(user);
      snapshots.set(role, (await snapshot()).fingerprint);
    }
    await f.as(f.owner);
    const before = await medianRead();
    await f.db.exec("reset role");
    const beforeBytes = await intermediateBytes();

    await f.db.exec(migration);
    await f.db.exec(migration);
    assert.deepEqual(await permissions(), config);
    assert.deepEqual(await f.fingerprint(), data);
    const afterBytes = await intermediateBytes();
    assert.ok(beforeBytes - afterBytes >= 2 * f.photo.length);

    await f.db.exec("set role authenticated");
    for (const [role, user] of f.people) {
      await f.as(user);
      const expected = { fingerprint: snapshots.get(role), revision: 166 };
      assert.deepEqual(await snapshot(), expected, role);
      assert.deepEqual(await snapshot("pos_read_snapshot"), expected, role);
    }
    await f.as(f.owner);
    const ownerState = await f.read();
    await f.db.exec("begin read only");
    try {
      const legacy = await medianRead();
      const stable = await medianRead("pos_read_snapshot");
      const hasResponseCte = (plan) =>
        plan.Plan.Plans.some((entry) => entry["Subplan Name"] === "CTE pgrst_source");
      assert.ok(hasResponseCte(legacy));
      assert.ok(legacy.Plan["Temp Written Blocks"] > 0);
      assert.ok(!hasResponseCte(stable));
      assert.equal(stable.Plan["Temp Written Blocks"], 0);
      t.diagnostic(
        `Owner fixture median API-shaped SQL: before ${before["Execution Time"]}, adjusted legacy ${legacy["Execution Time"]}, stable ${stable["Execution Time"]} ms; intermediate bytes ${beforeBytes} → ${afterBytes}; temp written blocks ${legacy.Plan["Temp Written Blocks"]} → ${stable.Plan["Temp Written Blocks"]}`,
      );
    } finally {
      await f.db.exec("rollback");
    }
    assert.equal(
      ownerState.employees.find((e) => e.id === f.owner).profile_photo,
      f.photo,
    );
    assert.equal(ownerState.products.find((p) => p.id === f.fruit).photo, f.photo);

    await t.test(
      "167 keeps the authenticated snapshot scalar with scoped memory",
      async () => {
        const metadata = () =>
          f.one(`select p.proacl::text grants,p.proowner owner,p.oid oid,p.proconfig config,
          p.prosecdef definer,p.provolatile volatility,l.lanname language
          from pg_proc p join pg_language l on l.oid=p.prolang
          where p.oid='public.pos_read_snapshot()'::regprocedure`);
        const prior = await metadata();
        assert.equal(prior.language, "sql");
        await f.db.exec("reset role");
        await f.db.exec(scalarMigration);
        await f.db.exec(scalarMigration);
        assert.ok(
          await f.one(
            "select version from public.md_pos_schema_versions where version=167",
          ),
        );
        assert.deepEqual(await metadata(), {
          ...prior,
          config: [...prior.config, "work_mem=16MB"],
          language: "plpgsql",
        });
        assert.deepEqual(await permissions(), config);
        assert.deepEqual(await f.fingerprint(), data);
        const caller = () =>
          f.one(`select current_setting('work_mem') workspace,
          current_setting('statement_timeout') timeout,current_user caller`);
        await f.db.exec("set role authenticated; begin read only");
        try {
          const settings = await caller();
          assert.deepEqual(settings, {
            workspace: "2184kB",
            timeout: "8s",
            caller: "authenticated",
          });
          for (const [role, user] of f.people) {
            await f.as(user);
            assert.deepEqual(
              await snapshot("pos_read_snapshot"),
              {
                fingerprint: snapshots.get(role),
                revision: 166,
              },
              role,
            );
          }
          await f.as(f.owner);
          const plan = await explainRead("pos_read_snapshot");
          assert.equal(plan.Plan["Temp Written Blocks"], 0);
          assert.ok(
            !plan.Plan.Plans.some(
              (entry) => entry["Subplan Name"] === "CTE pgrst_source",
            ),
          );
          assert.deepEqual(await caller(), settings);
        } finally {
          await f.db.exec("rollback");
        }
        await f.as("");
        const settings = await caller();
        await assert.rejects(snapshot("pos_read_snapshot"), /Akun tidak memiliki akses/);
        assert.deepEqual(await caller(), settings);
      },
    );

    await t.test("same read-only visibility returns the same token", async () => {
      await f.as(f.owner);
      await f.db.exec("begin read only");
      try {
        const first = await revision();
        assert.match(first, /^[0-9a-f]{64}$/);
        assert.equal(await revision(), first);
        await f.as(f.cashier);
        assert.notEqual(await revision(), first, "The revision is scoped to its subject");
      } finally {
        await f.db.exec("rollback");
      }
    });
    await t.test("a committed database change invalidates the token", async () => {
      await f.as(f.owner);
      const first = await revision();
      await f.db.exec("reset role");
      await f.db.query(
        "update public.md_pos_products set name=name || ' Uji' where id=$1",
        [f.fruit],
      );
      await f.db.exec("set role authenticated");
      await f.as(f.owner);
      const second = await revision();
      assert.notEqual(first, second);
      assert.equal(await revision(), second);
    });
    await t.test(
      "private helper and absent or inactive accounts are denied",
      async () => {
        await assert.rejects(
          f.db.query("select public.pos_read_before_supply_performance_155()"),
          /permission denied/,
        );
        await f.as("");
        await assert.rejects(revision(), /Akun tidak memiliki akses/);
        await assert.rejects(snapshot("pos_read_snapshot"), /Akun tidak memiliki akses/);
        await f.as(randomUUID());
        await assert.rejects(revision(), /Akun tidak memiliki akses/);

        await f.db.exec("reset role");
        await f.db.query(
          "update public.md_pos_employees set active=false where user_id=$1",
          [f.cashier],
        );
        await f.as(f.cashier);
        await f.db.exec("set role authenticated");
        await assert.rejects(revision(), /karyawan nonaktif/);
        await f.db.exec("reset role");

        for (const reader of ["pos_read_revision", "pos_read_snapshot"]) {
          const grants = await f.one(`select
          has_function_privilege('anon','public.${reader}()','execute') anon,
          has_function_privilege('authenticated','public.${reader}()','execute') authenticated,
          has_function_privilege('service_role','public.${reader}()','execute') service`);
          assert.deepEqual(grants, { anon: false, authenticated: true, service: false });
        }
      },
    );
  } finally {
    await f.db.close();
  }
});
