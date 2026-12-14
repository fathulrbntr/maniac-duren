import { assertScanColor } from "./helpers/browser-scan-feedback.mjs";
import { pickSku } from "./helpers/browser-sku-picker.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

const fixture = await openingStockDatabase(),
  root = process.cwd(),
  screenshots = "test-results/opening-stock",
  errors = [],
  calls = [];
fs.mkdirSync(screenshots, { recursive: true });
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
        return json({ configured: true, url: origin, key: "opening-fixture" });
      if (["/api/pos-login", "/auth/v1/token"].includes(url.pathname)) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
          user =
            body.refresh_token ||
            (body.identifier === "worker" ? fixture.worker : fixture.owner);
        return json({
          access_token: user,
          refresh_token: user,
          expires_in: 3600,
          user: { id: user },
        });
      }
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
          rpc = url.pathname.split("/").at(-1),
          user = String(req.headers.authorization || "").replace(/^Bearer /, "");
        if (rpc === "pos_product_photos") return json([]);
        if (rpc === "pos_store_logo") return json({ logo: null });
        const result = await queue(async () => {
          await fixture.as(user || fixture.owner);
          if (rpc === "pos_read") return fixture.read();
          if (
            rpc === "pos_opening_stock_mutate" ||
            rpc === "pos_opening_supplier_mutate"
          ) {
            calls.push({ action: body.action, payload: body.payload });
            return fixture.opening(body.action, body.payload);
          }
          throw Error("Unexpected opening stock fixture RPC " + rpc);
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
  const login = async (username) => {
    await page.locator("#login-form").waitFor({ state: "visible" });
    await page.locator('[name="identifier"]').fill(username);
    await page.locator('[name="password"]').fill("fixture");
    await page.locator('#login-form [type="submit"]').click();
    await page.locator("#pos-main").waitFor({ state: "visible" });
  };
  const navigate = async (view) => {
    await openSidebar(page);
    const button = page.locator(`#pos-navigation [data-view="${view}"]`),
      group = button.locator("xpath=ancestor::details");
    if ((await group.count()) && (await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
  };
  const entry = () =>
    page.locator("dialog[open]").filter({ has: page.locator("[data-opening-total]") });
  const detail = () =>
    page
      .locator("dialog[open]")
      .filter({ has: page.locator("[data-opening-history-open]") });
  const ownerRead = () =>
    queue(async () => {
      await fixture.as(fixture.owner);
      return fixture.read();
    });
  await page.goto(origin + "/pos/");
  await login("owner");
  await navigate("officeInventory");
  await page.locator("[data-opening-stocks]").click();
  await page.locator("[data-opening-new]").click();
  await entry().locator('[name="storeId"]').selectOption(fixture.store);
  const catalog = (await ownerRead()).products;
  await pickSku(
    entry(),
    '[name="productId"]',
    catalog.find((p) => p.id === fixture.unit),
  );
  await entry().locator('[name="qty"]').fill("10");
  await entry().locator('[name="unitCost"]').fill("2500,50");
  await entry().locator('[name="note"]').fill("Persediaan fisik saat mulai POS");
  await entry().locator("[data-opening-total]").filter({ hasText: "25.005" }).waitFor();
  assert.equal(
    (await ownerRead()).openingStocks.length,
    0,
    "draft form does not add stock",
  );
  await entry().locator('.modal-actions [type="submit"]').click();
  await detail().waitFor({ state: "visible" });
  let state = await ownerRead();
  const unit = state.openingStocks.find((record) => record.productId === fixture.unit);
  assert.equal(unit.qty, 10);
  assert.equal(unit.unitCost, 2500.5);
  assert.equal(unit.totalCost, 25005);
  assert.equal(state.unitLots.find((lot) => lot.id === unit.lotId).qty, 10);
  assert.equal(state.unitLots.find((lot) => lot.id === unit.lotId).unitCost, 2500.5);
  assert.equal(
    state.receiptPlans.length,
    0,
    "opening stock does not fabricate a supplier invoice",
  );
  assert.equal(calls.filter((call) => call.action === "opening_stock_create").length, 1);
  await detail().getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog").filter({ hasText: "Edit supplier stok awal" });
  await edit.locator('[name="supplierId"]').selectOption(fixture.supplier);
  await edit.locator('[type="submit"]').click();
  await detail().getByText("Riwayat perubahan supplier (1)").waitFor();
  assert.equal(
    (await ownerRead()).unitLots.find((lot) => lot.id === unit.lotId).supplierId,
    fixture.supplier,
  );
  await page.screenshot({ path: `${screenshots}/unit-desktop.png`, fullPage: true });

  await page.reload();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await navigate("officeInventory");
  await page.locator("[data-opening-stocks]").click();
  await page.locator(`[data-opening-detail="${unit.id}"]`).click();
  assert.match(await detail().innerText(), /25\.005/);
  assert.match(await detail().innerText(), /2\.500,5/);
  await detail().locator('.modal-actions [type="submit"]').click();

  await navigate("stockOpname");
  await page.locator("[data-opening-create]").click();
  await entry().locator('[name="storeId"]').selectOption(fixture.store);
  await pickSku(
    entry(),
    '[name="productId"]',
    catalog.find((p) => p.id === fixture.fruit),
    "name",
  );
  const codeInput = entry().locator("[data-opening-code]");
  assert.equal(await codeInput.evaluate((node) => node === document.activeElement), true);
  for (const code of fixture.barcodes) {
    await codeInput.fill(code);
    await codeInput.press("Enter");
  }
  await entry()
    .locator("[data-opening-physical]")
    .filter({ hasText: "5 kg · 2 butir" })
    .waitFor();
  await assertScanColor(entry().locator("[data-opening-scan-status]"), "success");
  await codeInput.fill(fixture.barcodes[0]);
  await codeInput.press("Enter");
  await entry()
    .locator("[data-opening-scan-status]")
    .filter({ hasText: "sudah ditambahkan" })
    .waitFor();
  await assertScanColor(entry().locator("[data-opening-scan-status]"), "danger");
  await codeInput.fill("000123456");
  await codeInput.press("Enter");
  await entry()
    .locator("[data-opening-scan-status]")
    .filter({ hasText: "26 digit" })
    .waitFor();
  await entry().locator('[name="costUnit"]').selectOption("butir");
  await entry().locator('[name="unitCost"]').fill("100000");
  await entry().locator("[data-opening-total]").filter({ hasText: "200.000" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    assert(
      await entry().evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      `entry overflow in ${theme}`,
    );
    await entry().locator('[name="unitCost"]').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${screenshots}/entry-mobile-${theme}.png`,
      fullPage: true,
    });
  }
  await entry().locator('.modal-actions [type="submit"]').click();
  await detail().waitFor({ state: "visible" });
  state = await ownerRead();
  const fruit = state.openingStocks.find((record) => record.productId === fixture.fruit);
  assert.deepEqual(
    [fruit.qty, fruit.pieces, fruit.totalCost, fruit.stockUnitCost],
    [5, 2, 200000, 40000],
  );
  assert.deepEqual(fruit.barcodes, fixture.barcodes);
  assert.equal(
    state.fruitUnits.filter((record) => record.lotId === fruit.lotId).length,
    2,
  );
  assert(
    state.fruitUnits
      .filter((record) => record.lotId === fruit.lotId)
      .every((record) => record.status === "available"),
  );
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    assert(
      await detail().evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      `detail overflow in ${theme}`,
    );
    await page.screenshot({
      path: `${screenshots}/saved-mobile-${theme}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.screenshot({ path: `${screenshots}/fruit-desktop.png`, fullPage: true });
  await detail().locator("[data-opening-history-open]").click();
  await page.locator(`[data-opening-detail="${unit.id}"]`).click();
  await detail().locator("[data-opening-void]").click();
  await page
    .locator("dialog.brand-confirmation[open] textarea")
    .fill("Jumlah awal salah dicatat");
  await page.locator("dialog.brand-confirmation[open] [data-accept]").click();
  await detail().getByText("Dibatalkan", { exact: true }).waitFor();
  state = await ownerRead();
  assert.equal(state.openingStocks.find((row) => row.id === unit.id).status, "voided");
  assert.equal(state.unitLots.find((lot) => lot.id === unit.lotId).qty, 0);
  assert.equal(state.openingStocks.length, 2, "void retains both history records");
  assert.equal(calls.filter((call) => call.action === "opening_stock_void").length, 1);
  await detail().locator('.modal-actions [type="submit"]').click();

  await page.locator("[data-opening-create]").click();
  await entry().locator('[name="storeId"]').selectOption(fixture.store);
  const rows = entry().locator(".opening-stock-product");
  const first = rows.nth(0),
    second = rows.nth(1);
  await first.locator('[name="productId"]').selectOption(fixture.fruit);
  const newCode = "92010312260000030013002400";
  await first.locator("[data-opening-code]").fill(newCode);
  await first.locator("[data-opening-code]").press("Enter");
  await first.locator('[name="unitCost"]').fill("50000");
  await entry().getByRole("button", { name: "Tambah", exact: true }).click();
  await second.locator('[name="productId"]').selectOption(fixture.fruit);
  await second.locator("[data-opening-code]").fill(newCode);
  await second.locator("[data-opening-code]").press("Enter");
  await second
    .locator("[data-opening-scan-status]")
    .filter({ hasText: "baris produk lain" })
    .waitFor();
  await second.locator('[name="productId"]').selectOption(fixture.unit);
  await second.locator('[name="qty"]').fill("4");
  await second.locator('[name="unitCost"]').fill("3000");
  await second.locator('[name="supplierId"]').selectOption(fixture.supplier);
  await entry().getByRole("button", { name: "Tambah", exact: true }).click();
  await rows.nth(2).getByRole("button", { name: "Hapus", exact: true }).click();
  await first.locator("summary").click();
  await first.locator('[name="unitCost"]').fill("55000");
  await entry()
    .locator("[data-opening-total]")
    .filter({ hasText: /^Rp\. 144\.000,00$/ })
    .waitFor();
  assert(
    await entry().evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "mobile multi-product layout fits",
  );
  await entry().locator('.modal-actions [type="submit"]').click();
  await page.locator("dialog[open] [data-opening-history]").waitFor();
  const multiCall = calls.filter((call) => call.action === "opening_stock_create_many");
  assert.equal(multiCall.length, 1);
  const savedBatch = await ownerRead();
  const group = savedBatch.openingStocks.find((r) => r.id === multiCall[0].payload.id);
  const savedRows = group.batchIds.map((id) =>
    savedBatch.openingStocks.find((r) => r.id === id),
  );
  assert.deepEqual(
    savedRows.map((r) => [r.productId, r.qty, r.totalCost, r.supplierId]),
    [
      [fixture.fruit, 2.4, 132000, null],
      [fixture.unit, 4, 12000, fixture.supplier],
    ],
  );
  await page.locator("dialog[open] .modal-actions [type=submit]").click();

  await openSidebar(page);
  await page.locator("#logout").click();
  await login("worker");
  await navigate("stockOpname");
  await page.locator("[data-stock-opname]").waitFor();
  assert.equal(await page.locator("[data-opening-create]").count(), 0);
  assert.equal(
    await page.locator('#pos-navigation [data-view="officeInventory"]').count(),
    0,
  );
  assert.match(
    await page.locator("[data-stock-opname]").innerText(),
    /dicatat oleh Back Office/,
  );
  const workerState = await queue(async () => {
    await fixture.as(fixture.worker);
    return fixture.read();
  });
  assert.equal((workerState.openingStocks || []).length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS opening stock browser: real SQL create, quantities/costs, barcode identities, reload, unused void audit, role restrictions and mobile light/dark",
  );
} catch (error) {
  if (page)
    await page
      .screenshot({ path: `${screenshots}/failure.png`, fullPage: true })
      .catch(() => {});
  throw error;
} finally {
  await browser?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await serial;
  await fixture.db.close();
}
