import fs from "node:fs";
import { stockOpnameDatabase } from "./stock-opname-db.mjs";

export async function openingStockDatabase({ seed = false, install = true } = {}) {
  const fixture = await stockOpnameDatabase({ seed });
  try {
    // Production retains this optional historical flag, with DEFAULT true.
    await fixture.db.exec(
      "alter table public.md_pos_lots add column if not exists cost_finalized boolean not null default true",
    );
    for (const name of [
      "operation-epoch-142",
      "payment-transfer-debit-143",
      ...(install
        ? ["opening-stock-144", "opening-stock-supplier-145", "opening-stock-batch-147"]
        : []),
    ])
      await fixture.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    return {
      ...fixture,
      opening: async (action, payload) =>
        (
          await fixture.one(
            action === "opening_stock_supplier"
              ? "select public.pos_opening_supplier_mutate($1,$2::jsonb) s"
              : "select public.pos_opening_stock_mutate($1,$2::jsonb) s",
            [action, JSON.stringify(payload)],
          )
        ).s,
    };
  } catch (error) {
    await fixture.db.close();
    throw error;
  }
}
