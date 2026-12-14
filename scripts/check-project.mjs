// Repository checks require no browser, credentials or production connection.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { moduleSpecifiers } from "./lib/architecture.mjs";
import { publicFiles, validatePublicFiles } from "./lib/public-build.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
await import("./check-architecture.mjs");
if (process.exitCode) process.exit(process.exitCode);
const published = publicFiles(root).files;
validatePublicFiles(published);
const publicAssetExists = (ref) => {
  const name = ref.replace(/^\//, "").split(/[?#]/)[0];
  return published.has(name) || published.has(name.replace(/\/$/, "") + "/index.html");
};
const failures = [],
  sources = [];
const walk = (directory) => {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (
      [
        ".git",
        "node_modules",
        "backup",
        "dist",
        "test-results",
        "playwright-report",
      ].includes(entry.name) ||
      entry.name.startsWith("maniac-foto-")
    )
      continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(js|mjs|cjs|html|css)$/.test(file)) sources.push(file);
  }
};
walk(root);
const identities = new Map();
for (const file of sources) {
  const relative = path.relative(root, file),
    source = fs.readFileSync(file, "utf8");
  if (/\.(js|mjs|cjs)$/.test(file)) {
    const result = spawnSync(process.execPath, ["--check", file], {
      encoding: "utf8",
    });
    if (result.status !== 0) failures.push(relative + ": " + result.stderr);
  }
  // Parse JavaScript imports; text fixtures and comments are not dependencies.
  // Inline module imports in HTML are checked by check-architecture.mjs.
  const specifiers = /\.(js|mjs|cjs)$/.test(file) ? moduleSpecifiers(source) : [];
  for (const specifier of specifiers.filter((s) => /^\.{1,2}\//.test(s))) {
    const target = path.resolve(path.dirname(file), specifier.split(/[?#]/)[0]);
    if (!fs.existsSync(target)) failures.push(relative + ": missing " + specifier);
    if (relative.startsWith("pos" + path.sep)) {
      if (!identities.has(target)) identities.set(target, new Set());
      identities.get(target).add(specifier.includes("?") ? specifier.split("?")[1] : "");
    }
  }
  if (file.endsWith(".html"))
    for (const match of source.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
      const ref = match[1];
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref) || ref.includes("${")) continue;
      const target = path.resolve(
        ref.startsWith("/") ? root : path.dirname(file),
        ref.replace(/^\//, "").split(/[?#]/)[0],
      );
      if (!fs.existsSync(target) && !(ref.startsWith("/") && publicAssetExists(ref)))
        failures.push(relative + ": missing asset " + ref);
    }
}
for (const [file, versions] of identities)
  if (versions.size > 1)
    failures.push(path.relative(root, file) + ": multiple module URL identities");
const { sections } = await import("../pos/sistem/navigation.mjs");
const pages = sections.flatMap((s) => s.pages);
if (new Set(pages).size !== pages.length) failures.push("Duplicate sidebar page");
const html = fs.readFileSync(path.join(root, "pos/index.html"), "utf8");
const styles = [...html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"?]+)/g)].map(
  (m) => m[1],
);
if (new Set(styles).size !== styles.length) failures.push("Duplicate stylesheet");
if (!styles.length) failures.push("POS stylesheets were not detected");

// CSS and menu photos are independent assets, not embedded in menu.json.
for (const file of sources.filter((name) => name.endsWith(".css"))) {
  const source = fs.readFileSync(file, "utf8");
  for (const match of source.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) {
    const ref = match[1];
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref)) continue;
    const target = path.resolve(
      ref.startsWith("/") ? root : path.dirname(file),
      ref.replace(/^\//, "").split(/[?#]/)[0],
    );
    if (!fs.existsSync(target) && !(ref.startsWith("/") && publicAssetExists(ref)))
      failures.push(path.relative(root, file) + ": missing CSS asset " + ref);
  }
}
const menu = JSON.parse(fs.readFileSync(path.join(root, "web/menu/menu.json"), "utf8"));
for (const product of Array.isArray(menu) ? menu : menu.products) {
  if (
    product.image?.startsWith("/") &&
    !product.image.startsWith("//") &&
    !publicAssetExists(product.image)
  )
    failures.push("Missing menu photo: " + product.image);
}
const deployment = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
if (
  deployment.outputDirectory !== "dist" ||
  deployment.installCommand !== "npm ci --include=dev" ||
  deployment.buildCommand !== "npm run build"
)
  failures.push("Deployment must run the build only and serve the generated dist output");
for (const name of published.keys())
  if (
    /^(api|database|supabase|tests|scripts|docs)\//.test(name) ||
    name.startsWith("pos/server/") ||
    /(^|\/)\.env/.test(name)
  )
    failures.push("Private development/server file in public output: " + name);
// These copies have existing CLI migration identities; never silently fork their SQL.
for (const [source, migration] of [
  ["scan-sessions-173.sql", "20261214080744_scan_sessions_173.sql"],
  ["wholesale-store-scanner-172.sql", "20261214070849_wholesale_store_scanner_172.sql"],
  ["employee-chatroom-171.sql", "20261214051746_employee_chatroom_171.sql"],
  ["reject-cost-ratio-170.sql", "20261212182152_reject_cost_ratio_170.sql"],
  [
    "remove-legacy-label-registration-168.sql",
    "20261211184515_remove_legacy_label_registration_168.sql",
  ],
  ["read-snapshot-scalar-167.sql", "20261209063036_read_snapshot_scalar_167.sql"],
  ["read-efficiency-166.sql", "20261209062808_read_efficiency_166.sql"],
  ["wholesale-estimates-165.sql", "20261206080053_wholesale_estimates_165.sql"],
  [
    "wholesale-branch-approval-164.sql",
    "20261206073740_wholesale_branch_approval_164.sql",
  ],
  ["wholesale-invoice-scans-163.sql", "20261206063931_wholesale_invoice_scans_163.sql"],
  ["checkout-device-proof-160.sql", "20261205113359_checkout_device_proof_160.sql"],
  ["wholesale-units-161.sql", "20261205113407_wholesale_units_161.sql"],
  [
    "wholesale-branch-deposits-162.sql",
    "20261205113413_wholesale_branch_deposits_162.sql",
  ],
  ["wholesale-branch-repair-158.sql", "20261205095250_wholesale_branch_repair_158.sql"],
  ["attendance-read-access-159.sql", "20261205095257_attendance_read_access_159.sql"],
  ["wholesale-branch-stock-157.sql", "20261205093000_wholesale_branch_stock_157.sql"],
  ["read-memory-156.sql", "20261205073736_read_memory_156.sql"],
  ["supply-read-performance-155.sql", "20261205071708_supply_read_performance_155.sql"],
  ["read-performance-154.sql", "20261205070730_read_performance_154.sql"],
  [
    "receipt-finish-performance-151.sql",
    "20261204160549_receipt_finish_performance_151.sql",
  ],
  ["void-owner-approval-150.sql", "20261204065742_void_owner_approval_150.sql"],
  ["void-stock-correction-152.sql", "20261204194214_void_stock_correction_152.sql"],
  ["cash-rounding-down500-153.sql", "20261205033152_cash_rounding_down500_153.sql"],
  ["checkout-outbox-149.sql", "20261203123828_checkout_outbox_149.sql"],
  ["per-kg-discounts-148.sql", "20261203094803_per_kg_discounts_148.sql"],
  ["opening-stock-batch-147.sql", "20261203093036_opening_stock_batch_147.sql"],
  ["opening-stock-144.sql", "20261203045544_opening_stock_144.sql"],
  ["stock-opname-141.sql", "20261203030130_stock_opname_141.sql"],
  ["operation-epoch-142.sql", "20261203030135_operation_epoch_142.sql"],
  ["payment-transfer-debit-143.sql", "20261203042135_payment_transfer_debit_143.sql"],
  ["fruit-stock-barcode-105.sql", "20261108132813_fruit_stock_barcode.sql"],
  ["fruit-batch-strict-scan-106.sql", "20261108140738_fruit_batch_strict_scan.sql"],
  ["supplier-notes-112.sql", "20261116112253_supplier_note_payments_112.sql"],
  ["branch-sale-prices-123.sql", "20261123190000_branch_sale_prices_123.sql"],
  ["cash-flow-127.sql", "20261126220000_cash_flow_127.sql"],
  ["office-stock-transfers-133.sql", "20261127102631_office_stock_transfers_133.sql"],
  ["branch-receipt-barcode-136.sql", "20261127135212_branch_receipt_barcode_136.sql"],
  ["supplier-note-proof-137.sql", "20261128071537_supplier_note_proof_137.sql"],
  ["store-receiving-access-140.sql", "20261128191837_store_receiving_access_140.sql"],
  ["company-name-139.sql", "20261128081052_company_name_139.sql"],
  ["branch-turnover-deposits-138.sql", "20261128075343_branch_turnover_deposits_138.sql"],
  ["branch-transfer-notes-135.sql", "20261127131647_branch_transfer_notes_135.sql"],
  ["branch-stock-132.sql", "20261127090000_branch_stock_132.sql"],
  ["outbound-units-131.sql", "20261126234500_outbound_units_131.sql"],
  ["petty-cash-130.sql", "20261126233000_petty_cash_130.sql"],
  ["cashier-expenses-128.sql", "20261126230000_cashier_expenses_128.sql"],
  ["outbound-batches-126.sql", "20261126160000_outbound_batches_126.sql"],
  ["supplier-stock-122.sql", "20261123180000_supplier_stock_122.sql"],
  ["warehouse-workflow-114.sql", "20261116130125_warehouse_receiving_wholesale_114.sql"],
]) {
  if (
    !fs
      .readFileSync(path.join(root, "database", source))
      .equals(fs.readFileSync(path.join(root, "supabase/migrations", migration)))
  )
    failures.push("SQL copy differs from CLI migration: " + source);
}
const build = spawnSync(process.execPath, ["scripts/build-database.mjs", "--check"], {
  cwd: root,
  encoding: "utf8",
});
if (build.status !== 0) failures.push(build.stderr || build.stdout);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else
  console.log(
    `PASS project checks: ${sources.length} source files, syntax, local imports/assets, single module identities, unique navigation/styles and SQL build consistency.`,
  );
