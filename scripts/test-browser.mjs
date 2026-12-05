import { fileURLToPath } from "node:url";
import { runBrowserSuites } from "./lib/browser-suite.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
// The first SQL suite supplies the document fixture required by the next two.
const files = [
  "cash-rounding-browser.mjs",
  "live-data-browser.mjs",
  "void-owner-approval-browser.mjs",
  "opening-stock-browser.mjs",
  "stock-opname-browser.mjs",
  "connection-recovery-browser.mjs",
  "checkout-outbox-browser.mjs",
  "checkout-online-browser.mjs",
  "checkout-upgrade-browser.mjs",
  "operation-epoch-browser.mjs",
  "input-fields-browser.mjs",
  "reports-admin-sql.test.mjs",
  "reports-admin-browser.mjs",
  "reports-app-smoke.mjs",
  "cashier-shifts-app-browser.mjs",
  "cashier-shifts-browser.mjs",
  "kitchen-browser.cjs",
  "payment-methods-browser.mjs",
  "crm-browser.mjs",
  "receipt-shipment-browser.mjs",
  "thermal-receipt-browser.mjs",
  "employee-details-browser.cjs",
  "employees-browser.cjs",
  "employee-account-recovery-browser.mjs",
  "reject-report-browser.mjs",
  "reject-processing-browser.mjs",
  "batch-metrics-browser.mjs",
  "batch-profit-browser.mjs",
  "ui-audit-browser.mjs",
  "public-browser.mjs",
  "warehouse-browser.mjs",
  "warehouse-workflow-browser.mjs",
  "outbound-invoices-browser.mjs",
  "wholesale-completion-browser.mjs",
];
const report = await runBrowserSuites({
  root,
  suites: files.map((file) => ({
    file,
    requires: ["reports-admin-browser.mjs", "reports-app-smoke.mjs"].includes(file)
      ? ["reports-admin-sql.test.mjs"]
      : [],
  })),
});
process.exitCode = report.failed || report.blocked ? 1 : 0;
