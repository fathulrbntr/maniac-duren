import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { money } from "../pos/sistem/core.mjs";
import { chromium } from "playwright";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { warehouseDatabase } from "./helpers/warehouse-db.mjs";
const db = await warehouseDatabase(),
  root = process.cwd();
await db.exec(fs.readFileSync("database/supplier-notes-112.sql", "utf8"));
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
  lines: [{ productId: product, purchaseCost: 200000 }],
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await acceptConfirmations(page);
  const users = { owner, warehouse: warehouseUser, cashier, waitress, cutter };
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
        else if (rpc === "pos_warehouse_mutate")
          result = await invoke(p.action, p.payload);
        else if (rpc === "pos_receive_shipment")
          result = (
            await db.query("select public.pos_receive_shipment($1::jsonb) s", [
              JSON.stringify(p.payload),
            ])
          ).rows[0].s;
        else if (rpc === "pos_mutate_027" && p.action === "reject_mark")
          result = (
            await db.query("select public.pos_mutate_027($1,$2::jsonb) s", [
              p.action,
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
    if ((await group.count()) && (await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await b.click();
  };
  await login("warehouse");
  await nav("supplierNotes");
  await page.locator("[data-note-open]").click();
  assert.equal(await page.locator("[data-note-correct]").count(), 0);
  assert.equal(await page.locator("[data-note-pay]").count(), 0);
  await page.locator("dialog[open] .modal-head .close").click();
  await page.locator("[data-note-receive]").click();
  assert.equal(await page.locator("[data-purchase]").getAttribute("readonly"), "");
  assert.equal(await page.locator("[name=invoiceNo]").inputValue(), "SUP-BROWSER");
  await page.locator("[data-weigh-open]").click();
  assert(await page.locator(".weigh-manual").isHidden());
  for (const n of [1, 2, 3]) {
    await page.locator("#receipt-weigh-scan").fill(code(n));
    await page.locator("#receipt-weigh-scan").press("Enter");
  }
  assert.match(await page.locator("[data-total]").innerText(), /6 kg/);
  await page.locator(".weighing-dialog [data-close]").last().click();
  await page.locator(".receipt-shipment-dialog [type=submit]").click();
  await page.locator("dialog.receipt-shipment-dialog[open]").waitFor({ state: "hidden" });
  await nav("transfers");
  await page.locator("[data-transfer-new]").click();
  await page.locator("[name=toStoreId]").selectOption(store);
  await page.locator("[name=carrier]").fill("Budi / B 1234");
  for (const n of [1, 2]) {
    await page.locator("[data-dispatch-scan]").fill(code(n));
    await page.locator("[data-dispatch-scan]").press("Enter");
  }
  assert.match(await page.locator("[data-dispatch-summary]").innerText(), /260\.000/);
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert(
      await page
        .locator("dialog[open]")
        .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
      "dispatch dialog fits " + width,
    );
  }
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  await page.locator("[data-transfer]").click();
  assert.match(await page.locator("dialog[open]").innerText(), /Dalam perjalanan/);
  const dispatchNumber = await page.locator("dialog[open] .modal-head h2").textContent();
  const popupWait = page.waitForEvent("popup");
  await page.locator("[data-print-delivery]").click();
  const popup = await popupWait;
  await popup.waitForLoadState("domcontentloaded");
  assert.match(await popup.locator("body").innerText(), new RegExp(code(1)));
  assert.match(await popup.locator("body").innerText(), /SURAT JALAN/);
  await popup.pdf({ path: "test-results/warehouse-delivery-qa.pdf", format: "A4" });
  await popup.close();
  await page.locator("dialog[open] .modal-head .close").click();
  await login("cashier");
  assert.equal(await page.locator(".nav-item[data-view=pricing]").count(), 0);
  assert.equal(await page.locator(".nav-item[data-view=products]").count(), 0);
  assert.equal(await page.locator('[data-view="salesreport"]').count(), 0);
  await nav("orders");
  await page.getByRole("tab", { name: /^Transaksi/ }).click();
  await page.locator("#order-panel-transactions").waitFor();
  await page.reload();
  await page.locator('.shell[data-page="home"] .home-page').waitFor();
  await nav("home");
  assert.equal(await page.locator('#pos-navigation [data-view="storehome"]').count(), 0);
  await nav("receiving");
  await page.locator('summary[aria-label="Filter kiriman"]').click();
  const filters = page.locator("[data-transfer-controls][data-filter-popup]");
  await filters.waitFor();
  await page.locator("[data-transfer-search]").fill(dispatchNumber.trim());
  await filters.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.locator("[data-transfer]").click();
  await page.locator("[data-receive-code]").fill(code(3));
  await page.locator("[data-receive-code]").press("Enter");
  await page.waitForFunction(() =>
    document
      .querySelector("[data-receive-message]")
      .textContent.includes("tidak tercantum"),
  );
  await page.locator("[data-receive-code]").fill(code(1));
  await page.locator("[data-receive-code]").press("Enter");
  await page.waitForFunction(() =>
    document.querySelector("[data-receive-message]").textContent.includes("1 / 2"),
  );
  await page.locator("[name=confirmed]").check();
  assert(await page.locator("dialog[open] [type=submit]").isDisabled());
  await page.reload();
  await page.locator("#pos-main").waitFor();
  await nav("receiving");
  await page.locator("[data-transfer]").click();
  const barcodeList = page.locator("[data-receive-list] details");
  assert.equal(await barcodeList.getAttribute("open"), null);
  assert.equal(await page.locator("[data-receive-meter]").getAttribute("value"), "1");
  await barcodeList.locator("summary").click();
  assert.match(await barcodeList.innerText(), /Cocok/);
  await page.locator("[data-receive-code]").fill(code(2));
  await page.locator("[data-receive-code]").press("Enter");
  await page.waitForFunction(() =>
    document.querySelector("[data-receive-message]").textContent.includes("2 / 2"),
  );
  await page.locator("[name=confirmed]").check();
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  assert.equal(
    await page.locator("[data-transfer]").count(),
    0,
    "received shipment leaves pending list",
  );
  const nextSteps = page.locator(".workspace-content .supply-task-grid");
  assert.equal(await nextSteps.locator('[data-view="waste"]').count(), 0);
  await nextSteps.getByRole("button", { name: /Penjualan toko/ }).click();
  await page.locator('.shell[data-page="orders"] #order-products').waitFor();
  await login("owner");
  await page.locator('.shell[data-page="home"] .home-hero .account-profile').waitFor();
  assert.equal(await page.locator("#dash-store").inputValue(), "");
  assert.equal(await page.locator("[data-dash-tab]").count(), 0);
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.locator(".home-hero").isVisible());
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    );
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator('.home-shortcuts [data-view="officeInventory"]').click();
  await page.locator("[data-office-inventory]").waitFor();
  await nav("supplierNotes");
  await page.locator("[data-note-open]").click();
  assert.match(await page.locator("dialog[open]").innerText(), /Sudah diterima/);
  assert.equal(await page.locator("[data-note-cost-kg]").innerText(), money(220000 / 6));
  assert.equal(
    await page.locator("[data-note-cost-piece]").innerText(),
    money(220000 / 3),
  );
  await page.locator('[data-note-pay="shipping"]').click();
  await page.locator('dialog[open] [name="reference"]').fill("ONGKIR-0001");
  await page.locator('dialog[open] [type="submit"]').click();
  await page.locator(".note-detail").waitFor();
  assert.match(await page.locator(".note-payment-card").nth(1).innerText(), /Lunas/);
  await page.locator('[data-note-pay="invoice"]').click();
  await page.locator('dialog[open] [name="amount"]').fill("100000");
  await page.locator('dialog[open] [type="submit"]').click();
  await page.locator(".note-detail").waitFor();
  assert.match(await page.locator(".note-payment-card").nth(0).innerText(), /Sebagian/);
  await page.locator("[data-note-correct]").click();
  await page.locator('dialog[open] [name="cost0"]').fill("240000");
  await page.locator('dialog[open] [name="shippingCost"]').fill("30000");
  await page
    .locator('dialog[open] [name="reason"]')
    .fill("Koreksi total sesuai nota asli");
  await page.locator('dialog[open] [name="confirmed"]').check();
  await page.locator('dialog[open] [type="submit"]').click();
  await page.locator(".note-detail").waitFor();
  assert.match(
    await page.locator("dialog[open]").innerText(),
    /Koreksi total sesuai nota asli/,
  );
  assert.match(await page.locator(".note-payment-card").nth(1).innerText(), /Sebagian/);
  assert.equal(await page.locator("[data-note-cost-kg]").innerText(), money(45000));
  assert.equal(await page.locator("[data-note-cost-piece]").innerText(), money(90000));
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(
        await page
          .locator("dialog[open]")
          .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
        "supplier note fits " + width,
      );
    }
  }
  await page.screenshot({
    path: "test-results/supplier-note-detail-112.png",
    fullPage: true,
  });
  await page.locator('dialog[open] [type="submit"]').click();
  await page.reload();
  await nav("supplierNotes");
  await page.locator("[data-note-open]").click();
  assert.match(await page.locator("dialog[open]").innerText(), /ONGKIR-0001/);
  assert.equal(await page.locator(".note-history-item").count(), 3);
  assert.equal(await page.locator("[data-note-cost-kg]").innerText(), money(45000));
  assert.equal(await page.locator("[data-note-cost-piece]").innerText(), money(90000));
  await page.locator("dialog[open] .modal-head .close").click();
  await openSidebar(page);
  await page.locator("[data-workspace=backoffice]").click();
  await page.screenshot({
    path: "test-results/warehouse-backoffice-desktop.png",
    fullPage: true,
  });
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "home fits " + width,
    );
  }
  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({
    path: "test-results/warehouse-backoffice-mobile.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav("pricing");
  await page.locator('[data-transfer-price="' + product + '"]').click();
  await page.locator("[name=price]").fill("70000");
  await page.locator("dialog[open] .modal-head .close").click();
  await page.locator("dialog[open]").waitFor({ state: "hidden" });
  await login("waitress");
  await page.locator('.shell[data-page="home"] .home-page').waitFor();
  assert.equal(
    await page
      .locator(
        '[data-home-eye], .home-page [data-view="retailFunds"], .home-page [data-view="orders"]',
      )
      .count(),
    0,
  );
  assert.equal(await page.locator(".nav-item[data-view=orders]").count(), 0);
  await nav("service");
  assert.match(await page.locator("main").innerText(), /Pelayanan Meja/);
  await login("cutter");
  await nav("cutting");
  await page.locator('[data-open-page-editor="Periksa buah"]').click();
  await page.locator("[name=barcode]").fill(code(1));
  await page.locator("[name=tableNo]").fill("7");
  await page.locator("[data-cut-form] [type=submit]").click();
  await page.waitForFunction(() =>
    document
      .querySelector(".supply-workspace")
      .textContent.includes("Pemeriksaan 7 hari"),
  );
  await nav("home");
  await page.locator('.home-shortcuts [data-view="waste"]').click();
  await page.locator("#reject-start-scan").fill(code(2));
  await page.locator("[data-fruit-scan-add]").click();
  const reject = page.locator(".reject-desk");
  await reject.locator(".reject-scan-summary > summary").click();
  await reject
    .locator("[data-fruit-scan-list]")
    .getByText(code(2), { exact: true })
    .waitFor();
  await reject.locator('[name="reason"]').fill("Kulit pecah saat diperiksa di toko");
  await reject.locator('[name="durpas500_qty"]').fill("1");
  await reject.locator('[name="coral_qty"]').fill("0,5");
  for (const key of ["reject", "durpas500", "coral"]) {
    await reject
      .locator(`[data-proof-file="${key}"]`)
      .setInputFiles("shared/assets/logo.png");
    await reject.locator(`[data-proof-preview="${key}"]`).waitFor({ state: "visible" });
  }
  await reject.locator('[data-reject-form] [type="submit"]').click();
  await reject.locator("[data-fruit-scan-total]").waitFor({ state: "hidden" });
  await reject.locator("[data-reject-detail]").waitFor();
  const statuses = (
    await db.query(
      "select barcode, status from public.md_pos_fruit_units where store_id=$1 order by barcode",
      [store],
    )
  ).rows;
  assert.deepEqual(statuses, [
    { barcode: code(1), status: "available" },
    { barcode: code(2), status: "processed" },
  ]);
  const processed = (
    await db.query(
      "select kind,doc->>'kg' kg,doc->>'outputKg' output_kg,doc->'outputs' outputs from public.md_pos_reject_records where store_id=$1",
      [store],
    )
  ).rows;
  assert.equal(processed.length, 1);
  assert.equal(processed[0].kind, "direct");
  assert.equal(Number(processed[0].kg), 2);
  assert.equal(Number(processed[0].output_kg), 1);
  assert.equal(processed[0].outputs.length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "PASS browser + real SQL: admin note → warehouse scan → dispatch → documents → partial scan/reload → full receive → role workspaces, split supplier payments, owner correction, persisted history, price form and responsive widths.",
  );
} finally {
  await browser.close();
  await db.close();
}
