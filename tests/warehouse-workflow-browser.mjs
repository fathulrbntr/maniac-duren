import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { chromium } from "playwright";
import { pickSku } from "./helpers/browser-sku-picker.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { warehouseDatabase } from "./helpers/warehouse-db.mjs";
import { deferred } from "./helpers/scan-queue-fixture.mjs";
const db = await warehouseDatabase(),
  root = process.cwd();
await db.exec(fs.readFileSync("database/supplier-notes-112.sql", "utf8"));
await db.exec(fs.readFileSync("database/warehouse-workflow-114.sql", "utf8"));
for (const patch of [
  "transfer-receive-119",
  "supplier-stock-122",
  "branch-sale-prices-123",
  "outbound-batches-126",
])
  await db.exec(fs.readFileSync("database/" + patch + ".sql", "utf8"));
const otherStore = id();
await db.query("insert into public.md_pos_stores(id,name) values($1,'Jababeka uji')", [
  otherStore,
]);
const owner = id(),
  warehouseUser = id(),
  cashier = id(),
  waitress = id(),
  cutter = id(),
  store = id(),
  supplier = id();
const wh = (
  await db.query("select id from public.md_pos_stores where location_type='warehouse'")
).rows[0].id;
const product = (
  await db.query("select id from public.md_pos_products where sku='MD-MONTHONG-BUAH'")
).rows[0].id;
await db.query(
  "insert into public.md_pos_stores(id,name) values($1,'Maniac Duren Depok')",
  [store],
);
for (const [user, role, st] of [
  [owner, "owner", store],
  [warehouseUser, "warehouse", wh],
  [cashier, "cashier", store],
  [waitress, "waitress", store],
  [cutter, "cutter", store],
]) {
  await db.query("insert into auth.users values($1,$2)", [user, user + "@fixture.local"]);
  await db.query("insert into public.md_pos_staff values($1)", [user]);
  await db.query(
    "insert into public.md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,$2,$2,$3)",
    [user, role, [st]],
  );
}
await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
await db.query("insert into public.md_pos_suppliers(id,name) values($1,'Supplier Uji')", [
  supplier,
]);
await db.query("update public.md_pos_products set barcode='0001' where id=$1", [product]);
const invoke = async (action, payload) =>
  (
    await db.query("select public.pos_warehouse_mutate($1,$2::jsonb) s", [
      action,
      JSON.stringify(payload),
    ])
  ).rows[0].s;
const plan = {
  id: id(),
  storeId: wh,
  supplierId: supplier,
  date: new Date().toISOString().slice(0, 10),
  invoiceNo: "SUP-BROWSER",
  shippingCost: 20000,
  lines: [
    { productId: product, purchaseCost: 200000, expectedKg: 10, expectedPieces: 5 },
  ],
};
await invoke("receipt_plan_save", plan);
await invoke("transfer_price_save", {
  id: id(),
  productId: product,
  unit: "kg",
  price: 65000,
});
const code = (n) => "9201131126" + String(n).padStart(6, "0") + "0001002000";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
      hasTouch: true,
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const users = { owner, warehouse: warehouseUser, cashier, waitress, cutter };
  const firstScanSent = deferred(),
    releaseFirstScan = deferred();
  let holdFirstScan = true;
  const receiptScanRequests = [];
  await page.route("**/*", async (r) => {
    const u = new URL(r.request().url()),
      json = (x) => r.fulfill({ json: x });
    if (u.pathname === "/api/pos-config")
      return json({ configured: true, url: "https://test.invalid", key: "fixture" });
    if (u.pathname === "/api/pos-login") {
      const actor = users[r.request().postDataJSON().identifier];
      return json({
        access_token: actor,
        refresh_token: actor,
        expires_in: 3600,
        user: { id: actor },
      });
    }
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const actor = r.request().headers().authorization?.replace("Bearer ", "");
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
      const p = r.request().postDataJSON(),
        rpc = u.pathname.split("/").at(-1);
      try {
        let result;
        if (rpc === "pos_read")
          result = (await db.query("select public.pos_read() s")).rows[0].s;
        else if (rpc === "pos_warehouse_mutate") {
          result = await invoke(p.action, p.payload);
          if (p.action === "receipt_scan" && p.payload.planId === plan.id) {
            receiptScanRequests.push(p.payload);
            if (holdFirstScan) {
              holdFirstScan = false;
              firstScanSent.resolve();
              await releaseFirstScan.promise;
            }
          }
        } else if (rpc === "pos_receive_shipment")
          result = (
            await db.query("select public.pos_receive_shipment($1::jsonb) s", [
              JSON.stringify(p.payload),
            ])
          ).rows[0].s;
        else if (rpc === "pos_fruit_history")
          result = (await db.query("select public.pos_fruit_history($1) s", [p.code]))
            .rows[0].s;
        else if (rpc === "pos_product_photos") result = [];
        else if (rpc === "pos_store_logo") result = { logo: null };
        else throw Error("Unexpected RPC " + rpc);
        return json(result);
      } catch (e) {
        return r.fulfill({
          status: 400,
          json: { message: e.message, code: e.code || "P0001" },
        });
      }
    }
    const file = path.join(
      root,
      "dist",
      u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname,
    );
    if (!fs.existsSync(file)) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({
      body: fs.readFileSync(file),
      contentType: /\.m?js$/.test(file)
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : file.endsWith(".html")
            ? "text/html"
            : "image/png",
    });
  });
  const login = async (role) => {
    await page.goto("https://test.invalid/pos/");
    // Navigation can finish while the saved session is still being restored.
    await page.locator("#login-form, #pos-main").waitFor({ state: "visible" });
    if (await page.locator("#pos-main").count()) {
      await openSidebar(page);
      await page.locator("#logout").click();
    }
    await page.locator("[name=identifier]").fill(role);
    await page.locator("[name=password]").fill("fixture");
    await page.locator("#login-form [type=submit]").click();
    await openSidebar(page);
  };
  const nav = async (name) => {
    await openSidebar(page);
    const b = page.locator(`#pos-navigation [data-view="${name}"]`);
    const group = b.locator("xpath=ancestor::details");
    if ((await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await b.click();
  };

  await login("warehouse");
  assert.equal(
    await page
      .locator(
        '#pos-navigation [data-view="pricing"], #pos-navigation [data-view="costPrices"]',
      )
      .count(),
    0,
    "Warehouse roles cannot access combined cost and sale pricing",
  );
  await nav("supplierNotes");
  const summary = page.getByRole("region", { name: "Ringkasan nota" });
  assert.equal(await summary.count(), 0);
  const receiptCard = page
    .locator("tr")
    .filter({ has: page.locator("[data-session-open]") });
  const openReceipt = receiptCard.locator("[data-session-open]");
  assert.equal(await openReceipt.innerText(), "Buka");
  assert.equal(await receiptCard.getAttribute("data-progress"), "pending");
  await openReceipt.click();
  assert(!/Rp|Modal|Pembayaran/.test(await page.locator("dialog[open]").innerText()));
  const scanner = page.locator("[data-session-code]");
  const feedback = page.locator("dialog[open] #form-error");
  const savedCodes = page.locator("[data-receiving-barcodes] code");
  await scanner.press("Tab");
  const scanButton = page.locator("[data-session-scan]");
  assert.equal(
    await scanButton.evaluate((button) => button === document.activeElement),
    true,
    "An empty scanner must allow keyboard focus to move to the Scan button",
  );
  const inspection = page.locator("[data-session-header]");
  const quantities = page.getByRole("region", { name: "Jumlah barang", exact: true });
  assert((await inspection.boundingBox()).y < (await quantities.boundingBox()).y);
  assert.equal(
    await page.locator("[data-receiving-barcodes] details").getAttribute("open"),
    null,
  );
  await scanner.fill("8991102026352");
  await scanner.press("Enter");
  await feedback.filter({ hasText: "Gunakan barcode tracking 26 digit" }).waitFor();
  const scanBox = await scanner.boundingBox();
  const messageBox = await feedback.boundingBox();
  const helpBox = await page.locator("[data-session-detail] .muted").boundingBox();
  assert(messageBox.y >= scanBox.y + scanBox.height);
  assert(messageBox.y + messageBox.height <= helpBox.y + 1);
  assert.equal(await savedCodes.count(), 0);
  // The server has committed the first scan, but its acknowledgement is held.
  // Capture another label and a duplicate without disabling or replacing input.
  await scanner.fill(code(2));
  await scanner.press("Enter");
  await firstScanSent.promise;
  assert.equal(await scanner.isEnabled(), true);
  await scanner.fill(code(3));
  await scanner.press("Tab");
  await page
    .locator("[data-scan-queue]")
    .filter({ hasText: "2 scan menunggu" })
    .waitFor();
  await scanner.fill(code(3));
  await scanner.press("Enter");
  await feedback.filter({ hasText: "sudah ada dalam antrean" }).waitFor();
  assert.equal(await page.locator("[data-session-finish]").isDisabled(), true);
  await scanner.fill("9201");
  releaseFirstScan.resolve();
  await feedback.filter({ hasText: `Barcode ${code(3)} sudah tersimpan.` }).waitFor();
  assert.equal(await scanner.inputValue(), "9201");
  assert.equal(await scanner.evaluate((el) => document.activeElement === el), true);
  assert.equal(
    receiptScanRequests.length,
    2,
    "duplicate capture never creates another server operation",
  );
  const newestFirst = [code(3), code(2)];
  assert.deepEqual(await savedCodes.allTextContents(), newestFirst);
  for (const n of [1]) {
    await scanner.fill(code(n));
    if (n === 3) await page.locator("[data-session-scan]").click();
    else await scanner.press("Enter");
    await feedback.filter({ hasText: `Barcode ${code(n)} sudah tersimpan.` }).waitFor();
    newestFirst.unshift(code(n));
    assert(
      (await page.locator("[data-session-count]").innerText()).includes(
        `${newestFirst.length} butir`,
      ),
    );
    assert.deepEqual(await savedCodes.allTextContents(), newestFirst);
    assert.equal(await scanner.evaluate((el) => document.activeElement === el), true);
  }
  const receiptDialog = page
    .locator("dialog[open]")
    .filter({ has: page.locator("[data-receiving-session]") });
  const receiptActions = receiptDialog.locator(".modal-actions");
  assert.deepEqual(await receiptActions.getByRole("button").allTextContents(), [
    "Jeda",
    "Selesaikan penerimaan",
  ]);
  const receiptScreenshotOutput =
    process.env.SCREENSHOT_DIR || "test-results/warehouse-workflow";
  fs.mkdirSync(receiptScreenshotOutput, { recursive: true });
  const previousViewport = page.viewportSize(),
    previousTheme = await page.locator("html").getAttribute("data-theme");
  for (const theme of ["light", "dark"])
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(
        (value) => (document.documentElement.dataset.theme = value),
        theme,
      );
      assert(
        await receiptDialog.evaluate(
          (dialog) => dialog.scrollWidth <= dialog.clientWidth + 1,
        ),
        `Receiving modal overflow ${theme} ${width}px`,
      );
      await page.screenshot({
        path: path.join(
          receiptScreenshotOutput,
          `receiving-session-${theme}-${width}.png`,
        ),
        fullPage: true,
      });
    }
  await page.setViewportSize(previousViewport);
  await page.evaluate(
    (value) => (document.documentElement.dataset.theme = value),
    previousTheme,
  );
  await receiptActions.getByRole("button", { name: "Jeda", exact: true }).click();
  await receiptActions.getByRole("button", { name: "Lanjutkan", exact: true }).waitFor();
  await page.reload();
  await page.locator("#pos-main").waitFor();
  await nav("supplierNotes");
  assert.equal(await openReceipt.innerText(), "Diproses");
  assert.equal(await receiptCard.getAttribute("data-progress"), "active");
  await openReceipt.click();
  await page.locator("dialog[open] [data-receiving-barcodes] summary").click();
  await page
    .locator("[data-receiving-barcodes] code")
    .filter({ hasText: code(3) })
    .waitFor({ state: "visible" });
  assert.deepEqual(await savedCodes.allTextContents(), newestFirst);
  await receiptActions.getByRole("button", { name: "Lanjutkan", exact: true }).click();
  await receiptActions
    .getByRole("button", { name: "Selesaikan penerimaan", exact: true })
    .click();
  const decision = page.getByRole("alertdialog", { name: "Konfirmasi tindakan" });
  const logo = decision.getByRole("img", { name: "Maniac Duren" });
  await logo.waitFor();
  assert.equal(
    await logo.evaluate((img) => getComputedStyle(img).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  const bounds = await decision.boundingBox();
  const screen = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    height: document.documentElement.clientHeight,
  }));
  assert(Math.abs(bounds.x + bounds.width / 2 - screen.width / 2) < 2);
  assert(Math.abs(bounds.y + bounds.height / 2 - screen.height / 2) < 2);
  await page.keyboard.press("Escape");
  await decision.waitFor({ state: "detached" });
  await receiptActions
    .getByRole("button", { name: "Selesaikan penerimaan", exact: true })
    .click();
  await decision.getByRole("button", { name: "Batal" }).click();
  await receiptActions
    .getByRole("button", { name: "Selesaikan penerimaan", exact: true })
    .click();
  await decision.getByRole("button", { name: "Konfirmasi", exact: true }).click();
  await receiptActions.waitFor({ state: "detached" });
  await receiptDialog.locator(".modal-head .close").click();
  await receiptCard.locator(".progress-badge").filter({ hasText: "Selesai" }).waitFor();
  assert.equal(await openReceipt.innerText(), "Selesai");
  assert.equal(await receiptCard.getAttribute("data-progress"), "done");
  await openReceipt.click();
  assert.equal(await receiptDialog.locator("[data-session-code]").count(), 0);
  await receiptDialog.locator(".modal-head .close").click();
  await login("owner");
  await openSidebar(page);
  await page.locator("[data-workspace=backoffice]").click();
  await nav("pricing");
  await page
    .locator(".topbar h1")
    .filter({ hasText: /^Harga$/ })
    .waitFor();
  assert.equal(await page.locator('#pos-navigation [data-view="pricing"]').count(), 1);
  assert.equal(await page.locator('#pos-navigation [data-view="costPrices"]').count(), 0);
  const pricing = page.locator("[data-branch-pricing]");
  const priceRow = pricing.locator(`[data-price-product="${product}"]`);
  assert.equal(await priceRow.count(), 1, "All branches share one card per SKU");
  assert.equal(await priceRow.locator(".sku-card-top .inv-photo").count(), 1);
  assert.equal(await priceRow.locator("[data-price-sale]").count(), 1);
  assert.equal(await priceRow.locator("[data-price-cost]").count(), 1);
  await priceRow.focus();
  await priceRow.press("Enter");
  const priceDetail = page.locator("dialog[open]");
  await priceDetail.getByRole("heading", { name: /^Harga · / }).waitFor();
  const branchEditors = await priceDetail
    .locator(`[data-edit-retail="${product}"]`)
    .evaluateAll((buttons) => buttons.map((button) => button.dataset.priceBranch));
  assert(branchEditors.includes(store) && branchEditors.includes(otherStore));
  assert(!branchEditors.includes(wh), "Warehouses do not receive branch retail editors");
  assert.equal(
    new Set(branchEditors).size,
    branchEditors.length,
    "All-branch details expose each shop once without duplicating the SKU card",
  );
  const costButton = priceDetail.locator(`[data-cost-detail="${product}"]`);
  assert(await costButton.isEnabled());
  await costButton.click();
  const costDetail = page.locator("dialog[open]");
  await costDetail.getByRole("heading", { name: /^Modal per batch · / }).waitFor();
  assert.equal(
    await costDetail.locator("input, select, textarea").count(),
    0,
    "Batch cost details are read-only",
  );
  assert.match(await costDetail.innerText(), /SUP-BROWSER/);
  await costDetail.locator(".modal-head .close").click();
  await pricing.locator("[data-price-filter]").click();
  const outlet = pricing.locator("[data-retail-store]");
  await outlet.selectOption(store);
  await priceRow.click();
  const priceButton = page.locator(
    `dialog[open] [data-edit-retail="${product}"][data-price-branch="${store}"]`,
  );
  await priceButton.click();
  const editor = page.locator("dialog[open]");
  await editor.getByRole("heading", { name: /^Harga jual · / }).waitFor();
  await editor.locator('[name="priceKg"]').fill("107000");
  await editor.locator('[name="pricePiece"]').fill("163000");
  await editor.getByRole("button", { name: "Simpan", exact: true }).click();
  await priceRow.filter({ hasText: "Khusus cabang" }).waitFor();
  assert.match(await priceRow.locator("[data-price-sale]").innerText(), /107\.000/);
  await pricing.locator(".inv-filter-toggle").click();
  const branchLabel = await outlet.locator(`option[value="${otherStore}"]`).textContent();
  const branchPicker = page.locator(
    "#" + (await outlet.getAttribute("data-search-input")),
  );
  await branchPicker.fill(branchLabel.trim());
  await branchPicker.press("Enter");
  assert.equal(await outlet.inputValue(), otherStore);
  await priceRow.filter({ hasText: "Master Barang" }).waitFor();
  assert.doesNotMatch(
    await priceRow.locator("[data-price-sale]").innerText(),
    /107\.000/,
  );
  await outlet.selectOption(store);
  await priceRow.filter({ hasText: "Khusus cabang" }).waitFor();
  assert.notEqual(
    await pricing.locator("#pricing-filter").getAttribute("data-dirty"),
    "true",
    "Changing price filters must not create unsaved product edits",
  );
  await nav("supplierNotes");
  assert.equal(
    await page.locator("dialog.brand-confirmation[open]").count(),
    0,
    "Leaving price filters must not ask to discard unsaved changes",
  );
  await page.locator('.shell[data-page="supplierNotes"]').waitFor();
  await summary.waitFor();
  const debt = summary.locator('[data-balance="payable"]');
  const settled = summary.locator('[data-balance="settled"]');
  const filter = page.locator("[data-note-filter]");
  const filterButton = summary.locator(".note-filter summary");
  const payment = filter.locator("[name=payment]");
  const selectPayment = async (value) => {
    await filterButton.click();
    await payment.selectOption(value);
    await filter.getByRole("button", { name: "Terapkan" }).click();
  };
  assert.equal(await payment.inputValue(), "all");
  await selectPayment("payable");
  assert.match(await debt.innerText(), /200\.000/);
  assert.equal(await settled.isVisible(), false);
  const archiveTab = summary.getByRole("button", { name: "Dibatalkan" });
  for (const control of [
    archiveTab,
    page.locator("[data-note-new]"),
    page.locator(".dock-lens"),
  ])
    assert.equal(
      await control.evaluate((el) => getComputedStyle(el).webkitTapHighlightColor),
      "rgba(0, 0, 0, 0)",
    );
  await archiveTab.tap();
  assert(await page.locator("[data-note-cancelled]").isVisible());
  assert(await filterButton.isHidden());
  await summary.getByRole("button", { name: "Daftar nota" }).click();
  await selectPayment("settled");
  assert.match(await settled.innerText(), /Nilai lunas · 0 nota/);
  assert.equal(
    await page
      .locator('.note-list-panel[data-supplier-section="notes"] [data-note-open]')
      .count(),
    0,
  );
  await selectPayment("payable");
  await filterButton.click();
  await filter.locator("[name=branch]").selectOption(otherStore);
  assert.equal(
    await page
      .locator('.note-list-panel[data-supplier-section="notes"] [data-note-open]')
      .count(),
    1,
  );
  await filter.getByRole("button", { name: "Terapkan" }).click();
  await summary.locator(".note-figures > summary").click();
  assert.match(await summary.locator(".note-totals > div").first().innerText(), /0 nota/);
  await filterButton.click();
  await filter.getByRole("button", { name: "Reset filter" }).click();
  assert.equal(await payment.inputValue(), "all");
  await selectPayment("settled");
  await page.getByRole("button", { name: "Perbarui data POS" }).click();
  await page.locator("#pos-refresh:not([disabled])").waitFor();
  assert(await settled.isVisible());
  await selectPayment("payable");
  assert(await debt.isVisible());
  await summary.locator(".note-figures > summary").click();
  const totals = summary.locator(".note-totals > div");
  assert.match(await totals.filter({ hasText: "Total nota" }).innerText(), /1 nota/);
  assert.match(
    await totals.filter({ hasText: "Dalam perjalanan" }).innerText(),
    /0 nota/,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  const mobileTotals = await totals.evaluateAll((nodes) =>
    nodes.map((el) => el.getBoundingClientRect().top),
  );
  assert.equal(mobileTotals[0], mobileTotals[1]);
  const noteRow = page.locator(".note-list-panel tbody tr");
  await noteRow.locator(".note-invoice").click();
  await page.locator("dialog[open] [data-receiving-view]").waitFor();
  await page.locator("dialog[open] .modal-head .close").click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator("[data-note-open]").click();
  assert.match(await page.locator(".receipt-comparison").innerText(), /40%/);
  assert.equal(await page.locator("[data-receipt-reopen]").count(), 1);
  await page.locator("dialog[open] .modal-head .close").click();
  const secondPlan = {
    ...plan,
    id: id(),
    invoiceNo: "SUP-KEDUA",
    shippingCost: 0,
    lines: [
      { productId: product, purchaseCost: 120000, expectedKg: 2, expectedPieces: 1 },
    ],
  };
  await invoke("receipt_plan_save", secondPlan);
  await invoke("receipt_scan", {
    id: id(),
    planId: secondPlan.id,
    expectedSessionRevision: 0,
    barcode: code(4),
  });
  const latest = await invoke("receipt_finish", {
    id: id(),
    planId: secondPlan.id,
    expectedSessionRevision: 1,
    confirmed: true,
  });
  const lotFor = (barcode) => latest.fruitUnits.find((u) => u.barcode === barcode).lotId;
  await page.reload();
  await page.locator("#pos-main").waitFor();
  await nav("transfers");
  await page.locator("[data-outbound-new]").click();
  await page.locator("[name=kind]").selectOption("wholesale");
  await page.locator("[name=buyerName]").fill("Pembeli Uji");
  await page.locator("[name=carrier]").fill("Kurir");
  const productInfo = latest.products.find((p) => p.id === product);
  const primaryRow = page.locator('[data-rate-row="0"]');
  await pickSku(primaryRow, "[data-rate-product]", productInfo);
  const batch = primaryRow.getByLabel("Batch asal gudang");
  async function pickBatch(row, invoiceNo, lotId) {
    const input = row.getByLabel("Batch asal gudang");
    await input.click();
    const labels = await page
      .getByRole("listbox", { name: "Hasil pencarian" })
      .getByRole("option")
      .allTextContents();
    const matches = labels.filter(
      (label) => label.includes(invoiceNo) && label.includes(lotId.slice(0, 8)),
    );
    assert.equal(matches.length, 1);
    await input.fill(matches[0]);
    assert.equal(await row.locator("[data-rate-batch]").inputValue(), lotId);
  }
  assert.equal(await batch.evaluate((el) => el.validity.valueMissing), true);
  await pickBatch(primaryRow, secondPlan.invoiceNo, lotFor(code(4)));
  assert.match(await page.locator("[data-batch-cost]").innerText(), /60\.000/);
  await pickBatch(primaryRow, plan.invoiceNo, lotFor(code(1)));
  assert.match(await page.locator("[data-batch-cost]").innerText(), /36\.666,67/);
  assert.match(await page.locator("[data-batch-cost]").innerText(), /73\.333,33/);
  await page.locator("[data-rate-price]").fill("90000");
  await page.locator("[data-rate-add]").click();
  const extraRow = page.locator('[data-rate-row="1"]');
  await pickSku(extraRow, "[data-rate-product]", productInfo);
  assert.equal(await extraRow.locator(`option[value="${lotFor(code(1))}"]`).count(), 0);
  await pickBatch(extraRow, secondPlan.invoiceNo, lotFor(code(4)));
  await extraRow.locator("[data-rate-remove]").click();
  assert.equal(
    await primaryRow.locator("[data-rate-batch]").inputValue(),
    lotFor(code(1)),
  );
  await page.locator("[name=paymentMode]").selectOption("pending");
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("[data-outbound-detail]").waitFor();
  await page.locator("dialog[open] .modal-head .close").click();
  await login("warehouse");
  await nav("transfers");
  await page.locator('[data-invoice-tab="drafts"]').click();
  await page.locator("[data-outbound-open]:visible").click();
  const packingText = await page.locator("dialog[open]").innerText();
  assert.match(packingText, /SUP-BROWSER/);
  assert(!/Rp|Harga khusus|Modal/.test(packingText));
  await page.locator("[data-outbound-code]").fill(code(4));
  await page.locator("[data-outbound-code]").press("Enter");
  await feedback.filter({ hasText: "batch barcode tidak sesuai" }).waitFor();
  await page.locator("[data-outbound-code]").fill(code(1));
  await page.locator("[data-outbound-code]").press("Enter");
  await page.waitForFunction(() =>
    document.querySelector("[data-outbound-detail]")?.textContent.includes("1 butir"),
  );
  await page.locator("[data-outbound-ready]").click();
  await decision.getByRole("button", { name: "Konfirmasi", exact: true }).click();
  await page.locator("[data-outbound-code]").waitFor({ state: "detached" });
  await page.locator("dialog[open] .modal-head .close").click();
  await login("owner");
  await openSidebar(page);
  await page.locator("[data-workspace=backoffice]").click();
  await nav("transfers");
  await page.locator('[data-invoice-tab="drafts"]').click();
  await page.locator("[data-outbound-open]:visible").click();
  await page.locator("[data-outbound-issue]").click();
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("[data-outbound-pay]").waitFor();
  for (const theme of ["light", "dark"])
    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      assert(
        await page
          .locator("dialog[open]")
          .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
      );
    }
  await page.locator("dialog[open] .modal-head .close").click();
  await login("warehouse");
  await nav("transfers");
  await page.locator('[data-invoice-tab="issued"]').click();
  await page.locator("[data-outbound-open]:visible").click();
  await page.locator("[data-outbound-dispatch]").click();
  await decision.getByRole("button", { name: "Konfirmasi", exact: true }).click();
  await page.locator("[data-outbound-dispatch]").waitFor({ state: "detached" });
  assert.equal(
    (
      await db.query(
        "select count(*)::int n from public.md_pos_sales where wholesale_order_id is not null and paid=0",
      )
    ).rows[0].n,
    1,
  );
  const item = (
    await db.query(
      "select id, name from public.md_pos_products where stock_unit='pcs' and item_type<>'recipe' limit 1",
    )
  ).rows[0];
  const unitPlan = id();
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await invoke("receipt_plan_save", {
    ...plan,
    id: unitPlan,
    invoiceNo: "SUP-PCS",
    lines: [{ productId: item.id, purchaseCost: 5000, expectedQty: 125 }],
  });
  await login("warehouse");
  assert.equal(
    await page
      .locator(
        '#pos-navigation [data-view="pricing"], #pos-navigation [data-view="costPrices"]',
      )
      .count(),
    0,
    "Warehouse roles cannot access combined cost and sale pricing",
  );
  await nav("supplierNotes");
  await page.locator(`[data-session-open="${unitPlan}"]`).click();
  const unitRow = receiptDialog.getByRole("row").filter({ hasText: item.name });
  const enter = unitRow.getByRole("button", {
    name: `Isi jumlah diterima untuk ${item.name}`,
  });
  for (const [width, theme] of [
    [320, "light"],
    [390, "dark"],
    [1280, "light"],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
    assert(await enter.isVisible());
    assert((await enter.boundingBox()).height >= 44);
    assert(await receiptDialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1));
  }
  assert(
    await receiptDialog
      .getByRole("button", { name: "Selesaikan penerimaan" })
      .isDisabled(),
  );
  await enter.click();
  const qty = page.getByLabel("Jumlah diterima (pcs)", { exact: true });
  assert(
    await qty.evaluate(
      (el) => el === document.activeElement && el.inputMode === "numeric",
    ),
  );
  assert.equal(await qty.inputValue(), "");
  await qty.fill("120");
  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  const editQty = unitRow.getByRole("button", { name: `Ubah jumlah untuk ${item.name}` });
  await editQty.waitFor();
  assert.match(await unitRow.innerText(), /120 pcs/);
  assert(
    await receiptDialog
      .getByRole("button", { name: "Selesaikan penerimaan" })
      .isEnabled(),
  );
  await editQty.click();
  assert.equal(await qty.inputValue(), "120");
  assert.deepEqual(errors, []);
  console.log(
    "PASS workflow browser + real SQL: persistent receiving after reload, privacy, variance, unified SKU pricing with read-only batch cost and branch edits, wholesale invoice and barcode dispatch, 360/390/1440 and dark/light.",
  );
} finally {
  await browser.close();
  await db.close();
}
