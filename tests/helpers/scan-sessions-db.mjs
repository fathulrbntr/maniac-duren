import fs from "node:fs";
import { openingStockDatabase } from "./opening-stock-db.mjs";
export async function scanSessionsDatabase() {
  const f = await openingStockDatabase({ seed: true });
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
      "attendance-read-access-159",
      "wholesale-units-161",
      "wholesale-branch-deposits-162",
      "wholesale-invoice-scans-163",
      "wholesale-branch-approval-164",
      "wholesale-estimates-165",
      "wholesale-store-scanner-172",
      "scan-sessions-173",
      "scan-sessions-173",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    return f;
  } catch (error) {
    await f.db.close();
    throw error;
  }
}
