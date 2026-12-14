import { assertScanColor } from "./helpers/browser-scan-feedback.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

const fixture = await stockOpnameDatabase();
const root = process.cwd(),
  errors = [];
let origin = "",
  server,
  browser,
  page,
  serial = Promise.resolve();
const queue = (work) => {
  const operation = serial.then(work);
  serial = operation.catch(() => {});
  return operation;
};
try {
  server = http.createServer(async (req, res) => {
    const json = (value, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url, origin);
      if (url.pathname === "/api/pos-config")
        return json({ configured: true, url: origin, key: "opname-fixture" });
      if (["/api/pos-login", "/auth/v1/token"].includes(url.pathname))
        return json({
          access_token: fixture.owner,
          refresh_token: fixture.owner,
          expires_in: 3600,
          user: { id: fixture.owner },
        });
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
          rpc = url.pathname.split("/").at(-1);
        if (rpc === "pos_product_photos") return json([]);
        if (rpc === "pos_store_logo") return json({ logo: null });
        const result = await queue(async () => {
          await fixture.as(fixture.owner);
          if (rpc === "pos_read") return fixture.read();
          if (rpc === "pos_stock_opname_mutate")
            return fixture.opname(body.action, body.payload);
          throw Error("Unexpected stock opname fixture RPC " + rpc);
        });
        return json(result);
      }
      const file = path.resolve(
        root,
        "dist",
        "." + (url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname),
      );
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
        res.writeHead(404);
        return res.end();
      }
      const type = /\.m?js$/.test(file)
        ? "text/javascript"
        : file.endsWith(".html")
          ? "text/html"
          : file.endsWith(".css")
            ? "text/css"
            : file.endsWith(".woff2")
              ? "font/woff2"
              : "image/png";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(fs.readFileSync(file));
    } catch (error) {
      errors.push(error.message);
      if (!res.headersSent)
        json({ message: error.message, code: error.code || "P0001" }, 400);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);
  const navigate = async () => {
    await openSidebar(page);
    const button = page.locator('#pos-navigation [data-view="stockOpname"]'),
      group = button.locator("xpath=ancestor::details");
    if ((await group.count()) && (await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
    await page.locator("[data-stock-opname]").waitFor({ state: "visible" });
  };
  await page.goto(origin + "/pos/");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.locator("[name=identifier]").fill("owner");
  await page.locator("[name=password]").fill("fixture");
  await page.locator("#login-form [type=submit]").click();
  await navigate();
  await page.locator("[data-opname-create]").click();
  await page.locator('dialog[open] [name="storeId"]').selectOption(fixture.store);
  await page.locator('dialog[open] [name="note"]').fill("Uji hitungan nyata per batch");
  await page.locator('dialog[open] button[type="submit"]').click();
  // Saving a line closes and replaces the summary before the old dialog's
  // queued close event removes it. Actions must target the open session view.
  const sessionDialog = page
    .locator("dialog.opname-modal[open]")
    .filter({ has: page.locator(".opname-summary") });
  await sessionDialog.locator("[data-opname-submit]").waitFor();
  assert.equal(await sessionDialog.locator("[data-opname-submit]").isDisabled(), true);
  const session = (await queue(() => fixture.read())).stockOpnames[0];
  const fruitIndex = session.lines.findIndex((line) => line.kind === "fruit"),
    unitIndex = session.lines.findIndex((line) => line.kind === "unit");
  assert(fruitIndex >= 0 && unitIndex >= 0);
  await sessionDialog.locator(`[data-opname-line="${fruitIndex}"]`).click();
  const input = page.locator("[data-opname-code]");
  assert.equal(await input.evaluate((node) => node === document.activeElement), true);
  await input.fill(fixture.barcodes[0]);
  await input.press("Enter");
  await page.locator("[data-opname-physical]").filter({ hasText: "2 kg" }).waitFor();
  await assertScanColor(page.locator("[data-opname-scan-message]"), "success");
  await input.fill(fixture.barcodes[0]);
  await input.press("Enter");
  await page
    .locator("[data-opname-scan-message]")
    .filter({ hasText: "sudah dihitung" })
    .waitFor();
  await assertScanColor(page.locator("[data-opname-scan-message]"), "danger");
  await input.fill("000099999");
  await input.press("Enter");
  await page
    .locator("[data-opname-scan-message]")
    .filter({ hasText: "nota supplier" })
    .waitFor();
  const countDialog = page.locator("dialog[open]").filter({ has: input });
  await countDialog.locator('[name="reason"]').fill("Satu buah tidak ditemukan");
  await countDialog.locator('button[type="submit"]').click();
  await input.waitFor({ state: "hidden" });
  await sessionDialog.locator(`[data-opname-line="${unitIndex}"]`).click();
  const unitDialog = page
    .locator("dialog[open]")
    .filter({ has: page.locator("[data-opname-qty]") });
  await unitDialog.locator("[data-opname-qty]").fill("7");
  await unitDialog.locator('[name="reason"]').fill("Tiga kemasan tidak ditemukan");
  await unitDialog.locator('button[type="submit"]').click();
  await page.locator("[data-opname-qty]").waitFor({ state: "hidden" });
  const before = await queue(() =>
    fixture.one(
      "select (select kg from md_pos_lots where id=$1)::float8 kg,(select qty from md_pos_unit_lots where id=$2)::float8 qty",
      [fixture.fruitLot, fixture.unitLot],
    ),
  );
  assert.deepEqual(
    before,
    { kg: 5, qty: 10 },
    "Counting alone must not change inventory",
  );
  await sessionDialog
    .locator("[data-opname-submit]:enabled")
    .waitFor({ state: "visible" });
  await sessionDialog.locator("[data-opname-submit]").click();
  await sessionDialog.locator("[data-opname-approve]").waitFor({ state: "visible" });
  await sessionDialog.locator("[data-opname-approve]").click();
  await page
    .getByText(
      "Stok sudah disesuaikan. Hasil ini terkunci dan tersimpan di riwayat mutasi.",
    )
    .waitFor();
  const after = await queue(() =>
    fixture.one(
      "select (select kg from md_pos_lots where id=$1)::float8 kg,(select qty from md_pos_unit_lots where id=$2)::float8 qty,(select status from md_pos_fruit_units where barcode=$3) status",
      [fixture.fruitLot, fixture.unitLot, fixture.barcodes[1]],
    ),
  );
  assert.deepEqual(after, { kg: 2, qty: 7, status: "missing" });
  // Native dialog.close() removes the previous dialog on the next close event.
  await page.locator("[data-opname-approve]").waitFor({ state: "detached" });
  await page.locator("[data-opname-submit]").waitFor({ state: "detached" });
  fs.mkdirSync("test-results/stock-opname", { recursive: true });
  await page.screenshot({
    path: "test-results/stock-opname/completed-desktop.png",
    fullPage: true,
  });
  await page.reload();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await navigate();
  await page.locator(`[data-opname-open="${session.id}"]`).click();
  await page
    .getByText(
      "Stok sudah disesuaikan. Hasil ini terkunci dan tersimpan di riwayat mutasi.",
    )
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    assert(
      await page
        .locator("dialog[open]")
        .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      `No modal overflow in ${theme} phone layout`,
    );
    await page.screenshot({
      path: `test-results/stock-opname/completed-mobile-${theme}.png`,
      fullPage: true,
    });
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS stock opname browser: create, exact scans, duplicate/unknown refusal, pending counts, approval, persisted history, responsive themes",
  );
} catch (error) {
  if (page) {
    fs.mkdirSync("test-results/stock-opname", { recursive: true });
    await page
      .screenshot({ path: "test-results/stock-opname/failure.png", fullPage: true })
      .catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await serial;
  await fixture.db.close();
}
