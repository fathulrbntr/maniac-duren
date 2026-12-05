import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";

function hideMoneyDefinition(source) {
  const definition = source.match(
    /create or replace function md_supply\.hide_money\(v jsonb\) returns jsonb[\s\S]*?end\s*\$\$;/i,
  )?.[0];
  assert.ok(definition, "migration must contain the actual hide_money function");
  return definition;
}

const original = hideMoneyDefinition(
  fs.readFileSync("database/warehouse-workflow-114.sql", "utf8"),
);
const rounding = fs
  .readFileSync("database/cash-rounding-down500-153.sql", "utf8")
  .match(
    /previous:=\$old\$(k in \([^\n]*\))\$old\$;\s*updated:=\$new\$(k in \([^\n]*\))\$new\$;/,
  );
assert.ok(rounding, "read the exact monetary keys added by installed patch 153");
assert.ok(original.includes(rounding[1]));
const before = original.replace(rounding[1], rounding[2]);
const legacy = before.replaceAll("md_supply.hide_money(", "md_supply.hide_money_legacy(");
const after = hideMoneyDefinition(
  fs.readFileSync("database/read-performance-154.sql", "utf8"),
);

test("154 preserves every warehouse monetary redaction while reducing JSON work", async (t) => {
  const db = new PGlite();
  try {
    await db.exec(
      "create schema md_supply; create role anon; create role authenticated; create role service_role",
    );
    await db.exec(before);
    await db.exec(legacy);
    await db.exec(
      "revoke all on function md_supply.hide_money(jsonb) from public,anon,authenticated,service_role",
    );
    const functionContract = async () =>
      (
        await db.query(`select proacl::text acl,provolatile,proisstrict,prosecdef,proconfig
          from pg_proc where oid='md_supply.hide_money(jsonb)'::regprocedure`)
      ).rows[0];
    const originalContract = await functionContract();
    await db.exec(after);
    await db.exec(after);

    await t.test(
      "replacement preserves private access, volatility, null handling and search path",
      async () => {
        assert.deepEqual(await functionContract(), originalContract);
        const { rows } = await db.query(`select role,
        has_function_privilege(role,'md_supply.hide_money(jsonb)','execute') allowed
        from unnest(array['anon','authenticated','service_role']) role`);
        assert.ok(rows.every((row) => row.allowed === false));
      },
    );

    await t.test(
      "SQL null, JSON null, scalars, empty containers and nested array order match the installed function",
      async () => {
        const cases = [
          ["SQL null", null],
          ["JSON null", "null"],
          ["false", "false"],
          ["true", "true"],
          ["zero", "0"],
          ["negative fraction", "-12.345"],
          ["exact numeric", "123456789012345678901234567890.123456789"],
          ["empty text", '""'],
          ["monetary words in a scalar remain intact", '"cost paid money total"'],
          ["empty object", "{}"],
          ["empty array", "[]"],
          ["empty results", '[{"total":1},{"money":null},{"unitCost":0}]'],
          [
            "nested mixed array",
            '[3,null,false,"000123",[{},[],0],{"keep":null,"payment":{"id":1}},3]',
          ],
        ].map(([label, doc]) => ({ label, doc }));
        let nested = { barcode: "0000123456789", total: 12000 };
        for (let i = 0; i < 20; i++) nested = { level: i, next: [nested, null, false] };
        cases.push({ label: "deep operational objects", doc: JSON.stringify(nested) });
        const { rows } = await db.query(
          `select label,md_supply.hide_money_legacy(doc::jsonb)::text expected,
          md_supply.hide_money(doc::jsonb)::text actual
         from jsonb_to_recordset($1::jsonb) cases(label text,doc text)`,
          [JSON.stringify(cases)],
        );
        for (const row of rows) assert.equal(row.actual, row.expected, row.label);
      },
    );

    await t.test(
      "all sensitive keys are removed at every depth and operational values are unchanged",
      async () => {
        const sensitive = [
          "cost",
          "COST",
          "unitCost",
          "costume",
          "price",
          "salePrice",
          "PRICE",
          "paid",
          "unpaid",
          "payment",
          "payment_meta",
          "revenue",
          "margin",
          "profit",
          "subtotal",
          "discount",
          "shipping",
          "freight",
          "total",
          "change",
          "money",
          "consumption",
          "cash_rounding",
          "cash_rounding_rule",
        ];
        const retained = {
          barcode: "0001230000000",
          grams: 1000,
          status: "available",
          zero: 0,
          empty: "",
          absent: null,
          disabled: false,
          label: "cost price paid total",
          // Exact-key exclusions remain case-sensitive; preserve the installed policy.
          Total: 1,
          MONEY: 2,
          Consumption: 3,
          cash_Rounding: 4,
          cash_rounding_Rule: 5,
        };
        const document = {
          ...Object.fromEntries(sensitive.map((key) => [key, { private: 999 }])),
          ...retained,
          nested: [
            { ...retained, ...Object.fromEntries(sensitive.map((key) => [key, 0])) },
            null,
          ],
        };
        const { rows } = await db.query(
          `select md_supply.hide_money_legacy($1::jsonb) expected,
          md_supply.hide_money($1::jsonb) actual`,
          [JSON.stringify(document)],
        );
        assert.deepEqual(rows[0].actual, rows[0].expected);
        assert.deepEqual(rows[0].actual, { ...retained, nested: [retained, null] });
      },
    );

    await t.test(
      "a complete operational snapshot retains scans, events and fruit units in order",
      async () => {
        const scans = Array.from({ length: 1571 }, (_, n) => ({
          barcode: String(n).padStart(26, "0"),
          productId: `product-${n % 4}`,
          grams: 1000 + n,
          at: "2026-12-05T01:00:00Z",
        }));
        const snapshot = {
          access: { stock: true, backoffice: false, finance: false },
          lots: Array.from({ length: 21 }, (_, n) => ({
            id: `lot-${n}`,
            storeId: "warehouse",
            unitCost: 50000,
            weighings: scans
              .filter((_, i) => i % 21 === n)
              .map((scan) => ({
                barcode: scan.barcode,
                kg: scan.grams / 1000,
                pieces: 1,
              })),
          })),
          receiptPlans: [
            {
              id: "plan",
              shippingCost: 1000,
              receiving: { status: "open", revision: 1571, scans },
            },
          ],
          fruitUnits: Array.from({ length: 2287 }, (_, n) => ({
            barcode: String(n).padStart(26, "0"),
            productId: "fruit",
            receiptLotId: "receipt",
            lotId: `lot-${n % 21}`,
            storeId: "warehouse",
            grams: 1000,
            status: "available",
            lastEvent: `event-${n}`,
            supplierUnitCost: 50000,
          })),
          supplyEvents: Array.from({ length: 2843 }, (_, n) => ({
            id: `event-${n}`,
            action: "receipt_scan",
            actor: "Employee",
            at: "2026-12-05T01:00:00Z",
            details: {
              barcode: scans[n % scans.length].barcode,
              planId: "plan",
              payment: { amount: 50000 },
            },
          })),
        };
        const input = JSON.stringify(snapshot);
        const run = async (functionName) => {
          const started = performance.now();
          const { rows } = await db.query(
            `select md_supply.${functionName}($1::jsonb)::text value`,
            [input],
          );
          return { text: rows[0].value, elapsed: performance.now() - started };
        };
        const originalResult = await run("hide_money_legacy");
        const optimizedResult = await run("hide_money");
        assert.equal(optimizedResult.text, originalResult.text);
        const output = JSON.parse(optimizedResult.text);
        assert.deepEqual(output.receiptPlans[0].receiving.scans, scans);
        assert.equal(output.fruitUnits.length, 2287);
        assert.equal(output.supplyEvents.length, 2843);
        t.diagnostic(
          `local redaction ${input.length} bytes: ${Math.round(originalResult.elapsed)} ms before, ${Math.round(optimizedResult.elapsed)} ms after`,
        );
      },
    );
  } finally {
    await db.close();
  }
});
