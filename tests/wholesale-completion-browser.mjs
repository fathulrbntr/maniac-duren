import { pickSku } from "./helpers/browser-sku-picker.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { chromium } from "playwright";
import { scanSessionsDatabase } from "./helpers/scan-sessions-db.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

// Exercise the shipped UI against the real branch/wholesale RPCs. Keep the
// legacy outbound browser fixture intact so both server contracts stay covered.
const f = await scanSessionsDatabase();
let browser;
try {
  const coral = id();
  await f.db.query(
    "insert into md_pos_products(id,sku,name,item_type,stock_unit,price_kg,price_piece,category) select $1,'CORAL-EST','Coral Bawor Uji','finished','kg',price_kg,price_piece,category from md_pos_products where id=$2",
    [coral, f.unit],
  );
  const epoch = id();
  await f.db.query(
    "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
    [epoch],
  );
  const day = (
    await f.one("select (now() at time zone 'Asia/Jakarta')::date::text today")
  ).today;
  const users = {
    admin: f.admin,
    owner: f.owner,
    worker: f.worker,
    cashier: f.cashier,
    other: f.other,
  };
  const mutations = [],
    errors = [],
    rpcErrors = [];
  let queue = Promise.resolve();
  const draftAttempts = [];
  let losePackReply = true;
  // Auth claims are connection-scoped in PGlite; serialize complete RPCs so
  // concurrent UI reads cannot change the actor of a mutation.
  const serial = (run) => {
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  };
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (error) => errors.push(error.message));
  const handleRequest = async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      json = (value) => route.fulfill({ json: value });
    if (url.pathname === "/api/pos-config")
      return json({ configured: true, url: "https://test.invalid", key: "fixture" });
    if (url.pathname === "/api/pos-login") {
      const actor = users[request.postDataJSON().identifier];
      assert(actor, "Only fixture accounts can sign in");
      return json({
        access_token: actor,
        refresh_token: actor,
        expires_in: 3600,
        user: { id: actor },
      });
    }
    if (url.pathname === "/auth/v1/logout") return json({});
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      return serial(async () => {
        const actor = request.headers().authorization?.replace("Bearer ", ""),
          rpc = url.pathname.split("/").at(-1),
          params = request.postDataJSON();
        try {
          await f.as(actor);
          if (params.action === "branch_note_draft") {
            draftAttempts.push(params.payload);
            if (draftAttempts.length === 1) return route.abort("failed");
          }
          let result;
          if (rpc === "pos_read") result = await f.read();
          else if (rpc === "pos_warehouse_mutate")
            result = await f.mutate(params.action, params.payload);
          else if (rpc === "pos_cash_deposit_mutate")
            result = (
              await f.one("select public.pos_cash_deposit_mutate($1,$2::jsonb) s", [
                params.action,
                JSON.stringify(params.payload),
              ])
            ).s;
          else if (rpc === "pos_cash_deposits_read")
            result = (
              await f.one("select public.pos_cash_deposits_read($1::jsonb) s", [
                JSON.stringify(params.filters),
              ])
            ).s;
          else if (rpc === "pos_product_photos") result = [];
          else if (rpc === "pos_store_logo") result = { logo: null };
          else throw Error("Unexpected RPC " + rpc);
          if (params.action)
            mutations.push({
              actor,
              action: params.action,
              payload: params.payload,
              result,
            });
          if (params.action === "branch_note_pack" && losePackReply) {
            losePackReply = false;
            return route.abort("failed");
          }
          return json(result);
        } catch (error) {
          rpcErrors.push(`${rpc}: ${error.message}`);
          return route.fulfill({
            status: 400,
            json: { message: error.message, code: error.code || "P0001" },
          });
        }
      });
    }
    const file = path.join(
      process.cwd(),
      "dist",
      url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname,
    );
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({
      body: fs.readFileSync(file),
      contentType: /\.m?js$/.test(file)
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : file.endsWith(".html")
            ? "text/html"
            : "image/png",
    });
  };
  await page.route("**/*", handleRequest);
  const signIn = async (targetPage, role) => {
    await targetPage.goto("https://test.invalid/pos/");
    await targetPage.locator("#login-form, #pos-main").waitFor({ state: "visible" });
    if (await targetPage.locator("#pos-main").count()) {
      await openSidebar(targetPage);
      await targetPage.locator("#logout").click();
    }
    await targetPage.locator("[name=identifier]").fill(role);
    await targetPage.locator("[name=password]").fill("fixture");
    await targetPage.locator("#login-form [type=submit]").click();
    await openSidebar(targetPage);
  };
  const login = (role) => signIn(page, role);
  const nav = async (name) => {
    await openSidebar(page);
    const button = page.locator(`#pos-navigation [data-view="${name}"]`),
      group = button.locator("xpath=ancestor::details");
    if (await group.count()) {
      if ((await group.getAttribute("open")) === null)
        await group.locator("summary").click();
    }
    await button.click();
  };
  const submit = () => page.locator("dialog[open] [type=submit]").click();
  const detail = page.locator("dialog[open] [data-outbound-detail]");
  const completed = (action) => mutations.findLast((row) => row.action === action);
  const summary = () =>
    serial(
      async () => (await f.one("select public.pos_deposit_summary($1) s", [f.store])).s,
    );

  // A branch draft fails before reaching the server. Keep later scans visible
  // while checking and replaying the earlier immutable request from the dialog.
  const target = id(),
    noteId = id();
  await f.as(f.owner);
  await f.db.query("insert into md_pos_stores(id,name) values($1,'Cabang tujuan uji')", [
    target,
  ]);
  await f.mutate("branch_note_create", {
    id: noteId,
    dataEpoch: epoch,
    storeId: f.store,
    toStoreId: target,
    senderEmployeeId: f.worker,
    lines: [{ productId: f.fruit, qty: 5 }],
  });
  await login("worker");
  await nav("transferPrep");
  await page
    .locator('.document-toolbar [data-document-for="notes"] .filter-trigger')
    .click();
  const branchFilter = page.locator("[data-branch-filter]");
  await branchFilter.locator('[name="branch-stage"][value="active"] + span').click();
  await branchFilter.getByRole("button", { name: "Terapkan" }).click();
  assert(
    await page.locator(`[data-branch-note="${noteId}"]`).isVisible(),
    "New transfers are active even before the first scan",
  );
  const refresh = page.getByRole("button", { name: "Perbarui data POS" });
  assert.equal(await page.locator("[data-transfer-check], [data-pack-check]").count(), 0);
  await refresh.click();
  await page.locator("#pos-refresh:not([disabled])").waitFor();
  const openTransfer = async () => {
    await page.locator(`[data-branch-note="${noteId}"]`).click();
    await page
      .locator("dialog[open] [data-pack-status]")
      .waitFor({ state: "attached", timeout: 5000 });
  };
  const label = async (code) => {
    const input = page.locator("dialog[open] [data-scan]");
    await input.fill(code);
    await input.press("Enter");
    await page
      .locator(`[data-remove-code="${code}"]`)
      .waitFor({ state: "attached", timeout: 5000 });
  };
  await openTransfer();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("dialog:modal #pos-refresh").waitFor();
  assert.equal(await page.locator("#pos-refresh").count(), 1);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator(".workspace-tools #pos-refresh").waitFor();
  await label(f.barcodes[0]);
  await page.locator("[data-draft]").click();
  await page
    .locator("dialog[open] #form-error")
    .filter({ hasText: /belum terkonfirmasi/ })
    .waitFor({ timeout: 5000 });
  await page.reload();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await nav("transferPrep");
  await openTransfer();
  assert.equal(await page.locator("[data-remove-code]").count(), 1);
  await label(f.barcodes[1]);
  await page.locator("dialog[open] .primary[type=submit]").click();
  await page
    .locator("dialog[open] #form-error")
    .filter({ hasText: "Tekan Perbarui" })
    .waitFor({ timeout: 3000 });
  await refresh.click();
  await page
    .locator("#confirmation-message")
    .filter({ hasText: "1 barcode" })
    .waitFor({ timeout: 4000 });
  await page.locator(".brand-confirmation [data-cancel]").click();
  await page
    .locator("[data-pack-status]")
    .filter({ hasText: "Belum dikirim ulang" })
    .waitFor({ timeout: 5000 });
  assert.equal(draftAttempts.length, 1);
  await refresh.click();
  await page.getByRole("button", { name: "Ulangi", exact: true }).click();
  await page
    .locator("[data-pack-status]")
    .filter({ hasText: "sudah terkonfirmasi" })
    .waitFor({ timeout: 8000 });
  assert.equal(draftAttempts.length, 2);
  assert.deepEqual(draftAttempts[0], draftAttempts[1]);
  assert.equal(await page.locator("[data-remove-code]").count(), 2);
  await page.locator("dialog[open] .primary[type=submit]").click();
  await page.locator(".brand-confirmation [data-accept]").click();
  await page
    .locator("dialog[open] #form-error")
    .filter({ hasText: /belum terkonfirmasi/ })
    .waitFor({ timeout: 8000 });
  await refresh.click();
  await page
    .locator("[data-pack-status]")
    .filter({ hasText: "2 barcode" })
    .waitFor({ timeout: 8000 });
  assert.equal(
    await page.locator("dialog[open] .primary[type=submit]").isDisabled(),
    true,
  );
  assert.equal(mutations.filter((m) => m.action === "branch_note_pack").length, 1);
  assert.equal(completed("branch_note_pack").payload.revision, 1);
  assert.deepEqual(
    completed("branch_note_pack").payload.barcodes,
    f.barcodes.slice(0, 2),
  );
  assert.equal(
    await page.evaluate(async () => (await import("/pos/retry.mjs")).pendingRetry()),
    null,
  );
  await serial(async () => {
    await f.as(f.owner);
    await f.mutate("branch_note_cancel", {
      id: id(),
      dataEpoch: epoch,
      noteId,
      revision: 2,
    });
  });
  console.log(
    "PASS transfer recovery: lost request, reload, exact replay, preserved edits, lost acknowledgement",
  );

  await login("owner");
  await page.locator("[data-workspace=backoffice]").click();
  await nav("transfers");
  const pageTitle = page.locator("#pos-main .workspace-title h1");
  assert.equal(await pageTitle.innerText(), "Transfer stok");
  assert.equal(
    await page.getByRole("heading", { name: "Transfer stok", exact: true }).count(),
    1,
  );
  assert(await page.locator("[data-transfer-new]").isVisible());
  assert(await page.locator("[data-invoice-summary]").isHidden());
  await nav("wholesale");
  assert(await page.locator("[data-transfer-new]").isHidden());
  assert(await page.locator("[data-invoice-summary]").isVisible());
  assert.equal(await pageTitle.innerText(), "Wholesale");
  assert.equal(
    await page.getByRole("heading", { name: "Wholesale", exact: true }).count(),
    1,
  );
  const create = page.locator('[data-outbound-new="wholesale"]');
  assert.equal(await create.count(), 1, "Transfer exposes one wholesale creation action");
  assert.equal(await create.isVisible(), true);
  await create.click();
  await page.locator("[name=sourceId]").selectOption(f.store);
  await page.locator("[name=buyerName]").fill("Pembeli campuran browser");
  await page.locator("[name=carrier]").fill("Kurir cabang");
  const fruitRow = page.locator('[data-rate-row="0"]');
  const product = (id) =>
    f.one("select id, sku, name from public.md_pos_products where id=$1", [id]);
  await page.setViewportSize({ width: 390, height: 844 });
  await pickSku(fruitRow, "[data-rate-product]", await product(coral));
  assert.match(await fruitRow.innerText(), /Tersedia 0 kg/);
  const estimate = fruitRow.locator("[data-rate-estimate]");
  await estimate.fill("25,8");
  await fruitRow.locator("[data-rate-price]").fill("75000");
  assert.equal(await estimate.getAttribute("max"), null);
  assert.equal(
    await estimate.evaluate((el) => el.checkValidity() && el.valueAsNumber),
    25.8,
  );
  await page.locator("[data-rate-add]").click();
  const additional = page.locator('[data-rate-row="1"]');
  await pickSku(additional, "[data-rate-product]", await product(f.fruit));
  assert.match(await additional.innerText(), /Estimasi \(kg\)/);
  await additional.locator("[data-rate-estimate]").fill("25,8");
  await additional.locator("[data-rate-price]").fill("70000");
  assert.equal(await estimate.evaluate((el) => el.valueAsNumber), 25.8);
  await fruitRow.locator("[data-rate-remove]").click();
  assert.equal(await estimate.evaluate((el) => el.valueAsNumber), 25.8);
  await page.setViewportSize({ width: 1440, height: 1000 });
  assert.equal(
    await page
      .locator("[data-wholesale-scan], [data-rate-batch], [data-rate-unit]")
      .count(),
    0,
  );
  assert.match(await fruitRow.innerText(), /Harga jual per kg/);
  assert.match(await fruitRow.locator("[data-batch-cost]").innerText(), /50\.000/);
  await fruitRow.locator("[data-rate-price]").fill("70000");
  assert.equal(mutations.filter((x) => x.action === "outbound_save").length, 0);
  await page.locator("[data-rate-add]").click();
  const unitRow = page.locator('[data-rate-row="1"]');
  await pickSku(unitRow, "[data-rate-product]", await product(f.unit), "name");
  assert.equal(await unitRow.locator("[data-rate-batch]").count(), 0);
  const quantity = unitRow.locator("[data-rate-qty]");
  assert.equal(
    await quantity.isVisible(),
    true,
    "Nonfruit wholesale exposes quantity input",
  );
  assert.equal(await quantity.getAttribute("step"), "1");
  assert.equal(await quantity.getAttribute("max"), null);
  assert.match(await unitRow.locator("[data-batch-cost]").innerText(), /1\.000/);
  await quantity.fill("20");
  await unitRow.locator("[data-rate-price]").fill("1500");
  await submit();
  await detail.waitFor();
  const orderId = completed("outbound_save").payload.orderId;
  assert.equal(completed("outbound_save").payload.storeId, f.store);
  assert.equal(completed("outbound_save").payload.rates[1].estimateQty, 20);
  assert.equal(completed("outbound_save").payload.rates[1].qty, undefined);
  assert.equal(completed("outbound_save").payload.fruitScans, undefined);
  assert.deepEqual(completed("outbound_save").payload.rates[0], {
    productId: f.fruit,
    unit: "kg",
    estimateQty: 25.8,
    price: 70000,
  });
  assert.equal(completed("outbound_save").payload.rates[1].sourceLotId, undefined);
  assert.deepEqual(completed("outbound_save").result.outbound.items, []);
  assert.equal(
    await page
      .locator("[data-wholesale-scan],[data-outbound-code],[data-outbound-ready]")
      .count(),
    0,
  );
  await page.locator("dialog[open] .modal-head .close").click();

  assert.equal(
    await page.locator('#pos-navigation [data-view="legacyTransfers"]').count(),
    0,
  );
  assert(await page.locator(`[data-outbound-open="${orderId}"]:visible`).isVisible());
  // The owner opens the same unprepared note in the source store.
  const selectSourceStore = async () => {
    await openSidebar(page);
    await page.locator("[data-workspace=store]").click();
    await openSidebar(page);
    await page.locator("#active-store").selectOption(f.store);
  };
  await selectSourceStore();
  await nav("wholesale");
  // A desktop panel opens the first note automatically. Selecting it again
  // must leave the keyboard scanner ready without a click inside the field.
  await detail.waitFor({ timeout: 4000 });
  await page.locator(`[data-outbound-open="${orderId}"]:visible`).click();
  const ownerInput = page.locator("[data-wholesale-scan]");
  await ownerInput.waitFor({ timeout: 4000 });
  assert(await page.locator("[data-outbound-ready]").isVisible());
  assert.equal(
    await page
      .locator(
        "[data-outbound-issue],[data-outbound-edit],[data-outbound-pay],[data-outbound-cancel]",
      )
      .count(),
    0,
  );
  assert(await ownerInput.evaluate((el) => el === document.activeElement));
  await page.keyboard.type(f.barcodes[0]);
  await page.keyboard.press("Enter");
  await detail.locator(".shipment-barcodes > summary").click();
  const ownerLabel = detail.getByText(f.barcodes[0], { exact: true });
  await ownerLabel.waitFor({ timeout: 5000 });
  assert.equal(completed("outbound_scan").actor, f.owner);
  assert.equal(completed("outbound_scan").payload.packingStoreId, f.store);
  await page.locator("[data-outbound-ready]").click();
  await page.locator(`[data-actual-product="${f.unit}"]`).fill("4");
  await submit();
  await detail.waitFor();
  assert.equal(completed("outbound_ready").payload.packingStoreId, f.store);
  assert.equal(completed("outbound_ready").result.outbound.status, "ready");
  assert.equal(
    await page
      .locator("[data-outbound-issue], [data-outbound-ready], [data-wholesale-scan]")
      .count(),
    0,
  );
  await page.locator("dialog[open] .modal-head .close").click();

  const wholesaleBadge = (targetPage) =>
    targetPage.locator('#pos-navigation [data-approval-count="wholesale"]');
  // Reopen for correction in Back Office, then resume from the store dashboard.
  await openSidebar(page);
  await page.locator("[data-workspace=backoffice]").click();
  await nav("wholesale");
  await page.locator(`[data-outbound-open="${orderId}"]:visible`).click();
  assert.equal(await wholesaleBadge(page).textContent(), "1");
  await page.locator("[data-outbound-repack]").click();
  await page.locator("[data-outbound-edit]").waitFor({ timeout: 5000 });
  assert.equal(completed("outbound_repack").payload.packingStoreId, undefined);
  await wholesaleBadge(page).waitFor({ state: "hidden", timeout: 3000 });
  await page.locator("dialog[open] .modal-head .close").click();
  await selectSourceStore();
  await nav("home");
  await page
    .locator(`.home-work [data-outbound-open="${orderId}"]`)
    .click({ timeout: 4000 });
  await ownerInput.waitFor({ timeout: 4000 });
  await detail.locator(".shipment-barcodes > summary").click();
  await page.getByRole("button", { name: "Hapus barcode " + f.barcodes[0] }).click();
  await ownerLabel.waitFor({ state: "detached" });
  assert.equal(completed("outbound_scan_remove").payload.packingStoreId, f.store);
  assert(await ownerInput.evaluate((el) => el === document.activeElement));
  await page.locator("dialog[open] .modal-head .close").click();

  await login("other");
  assert.equal(
    await page
      .locator(
        '#pos-navigation [data-view="transfers"], #pos-navigation [data-view="legacyTransfers"]',
      )
      .count(),
    0,
    "A warehouse-only user has no distribution menu for a branch wholesale note",
  );
  assert.equal(await page.locator('[data-view="transferPrep"]').count(), 0);
  assert.equal(
    await page.locator(`[data-outbound-open="${orderId}"]`).count(),
    0,
    "A worker assigned to another location cannot see the branch order",
  );

  await login("worker");
  await nav("home");
  const task = page.locator(`.home-work [data-outbound-open="${orderId}"]`);
  await task.click({ timeout: 4000 });
  await page.locator("[data-wholesale-scan]").waitFor({ timeout: 4000 });
  await page.locator("dialog[open] .modal-head .close").click();
  await nav("transferPrep");
  await nav("wholesale");
  assert.equal(
    await page.locator("[data-invoice-summary],[data-invoice-payment]").count(),
    0,
  );
  assert.equal(await page.locator("[data-outbound-new]").count(), 0);
  await page.locator(`[data-outbound-open="${orderId}"]:visible`).click();
  assert(!/Rp|Modal|Harga khusus|NaN/.test(await detail.innerText()));
  assert.match(await detail.innerText(), /Estimasi 25,8 kg/);
  assert.match(await detail.innerText(), /Estimasi 20 pcs/);
  assert.equal(
    await page
      .locator("[data-outbound-edit], [data-outbound-issue], [data-outbound-pay]")
      .count(),
    0,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const scanner = page.locator("[data-wholesale-scan]");
  const addCode = async (code) => {
    await scanner.fill(code);
    await scanner.press("Enter");
  };
  await addCode("0013");
  const scanResult = page.locator(".wholesale-scan [data-scan-result]");
  await scanResult.filter({ hasText: "26 digit" }).waitFor({ timeout: 3000 });
  await addCode(f.barcodes[0]);
  await detail.locator(".shipment-barcodes > summary").click();
  await detail.getByText(f.barcodes[0], { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(completed("outbound_scan").actor, f.worker);
  await addCode(f.barcodes[0]);
  await scanResult.filter({ hasText: "sudah ada" }).waitFor({ timeout: 3000 });
  await scanner.fill("");
  // Code 128 C encoding of the second tracking label, decoded by the shipped reader.
  await page.evaluate((bits) => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 800;
        canvas.height = 320;
        const ctx = canvas.getContext("2d");
        const stream = canvas.captureStream(12);
        const [track] = stream.getVideoTracks();
        window.wholesaleTrack = track;
        const timer = setInterval(() => {
          if (track.readyState === "ended") return clearInterval(timer);
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, 800, 320);
          ctx.fillStyle = "black";
          [...bits].forEach((bit, i) => {
            if (bit === "1") ctx.fillRect(100 + i * 3, 18, 3, 284);
          });
        }, 80);
        return stream;
      },
    });
  }, "1101001110010101111000110011011001001001100010110011100111001001101101100110011011001100110011001101101100110010011011100110110011001101101100011011001100100001001101100011101011");
  await page.locator("[data-wholesale-camera]").click();
  await detail.getByText(f.barcodes[1], { exact: true }).waitFor({ timeout: 10000 });
  assert.match(await detail.innerText(), /2 butir · 5 kg/);
  assert.equal(await page.evaluate(() => window.wholesaleTrack.readyState), "ended");
  assert(
    await page
      .locator("dialog[open]")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await page.getByRole("button", { name: "Hapus barcode " + f.barcodes[1] }).click();
  await detail.getByText(f.barcodes[1], { exact: true }).waitFor({ state: "detached" });
  assert.match(await detail.innerText(), /1 butir · 2 kg/);
  assert.equal(
    mutations.filter((x) => x.action === "outbound_scan" && x.actor === f.worker).length,
    2,
  );
  assert.equal(completed("outbound_scan_remove").actor, f.worker);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator("[data-outbound-ready]").click();
  // Keep the admin session open while the worker submits and the owner approves.
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  admin.on("pageerror", (error) => errors.push(error.message));
  await admin.route("**/*", handleRequest);
  await signIn(admin, "admin");
  await admin.locator("[data-workspace=backoffice]").click();
  await openSidebar(admin);
  const pending = wholesaleBadge(admin);
  await pending.waitFor({ state: "attached", timeout: 5000 });
  assert(await pending.isHidden());
  const adminNav = await admin.locator("#pos-navigation").elementHandle();
  const actual = page.locator(`[data-actual-product="${f.unit}"]`);
  assert.equal(await actual.inputValue(), "");
  await actual.fill("4");
  await submit();
  await detail.waitFor();
  assert.equal(
    await page.locator("[data-outbound-ready], [data-outbound-issue]").count(),
    0,
  );
  assert.equal(completed("outbound_ready").actor, f.worker);
  await pending.waitFor({ state: "visible", timeout: 15000 });
  assert.equal(await pending.innerText(), "1");
  assert(await adminNav.evaluate((el) => el.isConnected));
  await page.locator("dialog[open] .modal-head .close").click();

  await login("owner");
  await page.locator("[data-workspace=backoffice]").click();
  await nav("home");
  await task.click({ timeout: 4000 });
  await detail.waitFor({ timeout: 4000 });
  assert.match(
    await page.locator("dialog[open]").innerText(),
    /Menunggu persetujuan admin/,
  );
  assert.match(await detail.innerText(), /146\.000/);
  assert.equal(await page.locator("[data-outbound-edit]").count(), 0);
  const actions = page.locator("dialog[open] .modal-actions button");
  assert.deepEqual(await actions.allTextContents(), ["Batalkan", "Edit", "Setujui"]);
  assert(
    await actions.evaluateAll((buttons) =>
      buttons.every((el) => el.scrollWidth <= el.clientWidth + 1),
    ),
  );
  await page.locator("[data-outbound-issue]").click();
  assert.equal(
    await page.locator('dialog[open] button[type="submit"]').innerText(),
    "Setujui",
  );
  await page.locator("[data-wholesale-payment-mode]").selectOption("pending");
  assert.equal(
    await page.locator("[data-wholesale-recipient] b").innerText(),
    "Toko opname",
  );
  await submit();
  await page.locator("[data-outbound-pay]").waitFor();
  await pending.waitFor({ state: "hidden", timeout: 15000 });
  assert.equal(await pending.textContent(), "0");
  assert(await adminNav.evaluate((el) => el.isConnected));
  await admin.close();
  console.log("PASS admin badge: worker submitted, owner approved, no page reload");
  assert.match(await detail.innerText(), /146\.000/);
  assert.equal(
    (await summary()).pending,
    0,
    "Unpaid invoice does not create deposit obligations",
  );
  await page.locator("dialog[open] .modal-head .close").click();

  await login("worker");
  await nav("transferPrep");
  await nav("wholesale");
  await page.locator(`[data-outbound-open="${orderId}"]:visible`).click();
  await detail.waitFor();
  assert.equal(
    await page.locator("[data-outbound-dispatch], [data-wholesale-scan]").count(),
    0,
  );
  assert.match(await page.locator("dialog[open]").innerText(), /Barang keluar/);
  assert.equal(completed("outbound_dispatch"), undefined);
  assert.equal(completed("outbound_issue").actor, f.owner);
  assert.equal(completed("outbound_issue").payload.approveDispatch, true);
  await page.locator("dialog[open] .modal-head .close").click();

  await login("owner");
  await page.locator("[data-workspace=backoffice]").click();
  await nav("transfers");
  await nav("wholesale");
  const filterPayment = async (value) => {
    await page.locator("[data-invoice-filters] summary").click();
    await page.locator("[data-invoice-payment]").selectOption(value);
    await page.locator("[data-invoice-apply]").click();
  };
  await filterPayment("paid");
  assert.equal(
    await page.locator(`[data-outbound-open="${orderId}"]:visible`).count(),
    0,
  );
  await filterPayment("unpaid");
  assert.match(
    await page.locator("[data-invoice-summary] .note-balances").innerText(),
    /146\.000/,
  );
  await nav("transfers");
  assert(await page.locator("[data-invoice-summary]").isHidden());
  await nav("wholesale");
  await page.locator(`[data-outbound-open="${orderId}"]:visible`).click();
  await page.locator("[data-outbound-pay]").click();
  assert.match(
    await page.locator("[data-wholesale-recipient]").innerText(),
    /diterima cabang.*Toko opname.*ikut setoran ke PT/s,
  );
  await page.locator('dialog[open] [name="date"]').fill(day);
  await page.locator('dialog[open] [name="method"]').selectOption("cash");
  await page.locator('dialog[open] [name="reference"]').fill("Diterima kasir cabang");
  await page.locator('dialog[open] [name="amount"]').fill("15000");
  await page.locator('dialog[open] [name="paymentConfirmed"]').check();
  await submit();
  await detail.waitFor();
  assert.match(await detail.innerText(), /131\.000/);
  const collected = await summary();
  assert.equal(collected.wholesaleCollected, 15000);
  assert.equal(collected.netSales, 0);
  assert.equal(collected.pending, 15000);
  assert.equal(
    completed("outbound_payment").result.cashDepositSummary.find(
      (row) => row.storeId === f.store,
    ).pending,
    15000,
  );
  await page.locator("dialog[open] .modal-head .close").click();

  await login("cashier");
  await nav("home");
  await page.locator(`[data-cash-deposit="${f.store}"]`).click();
  const deposit = page.locator("dialog[open].cash-deposit-dialog");
  assert.match(await deposit.locator(".deposit-balance").innerText(), /15\.000/);
  assert.equal(await deposit.locator('[name="amount"]').getAttribute("max"), "15000");
  await deposit.locator('[name="amount"]').fill("15000");
  await deposit.locator('[name="bank"]').fill("Bank Mandiri");
  await deposit.locator('[name="proof"]').setInputFiles({
    name: "bukti-setoran.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1UAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  await deposit
    .locator("[data-proof-status]")
    .filter({ hasText: "Bukti siap" })
    .waitFor();
  await submit();
  await deposit.waitFor({ state: "detached" });
  assert.equal(completed("cash_deposit_save").actor, f.cashier);
  assert.equal(completed("cash_deposit_save").payload.dataEpoch, epoch);
  await page.close();
  await queue;

  await f.as(f.owner);
  const sums = await summary();
  assert.equal(sums.pending, 0);
  assert.equal(sums.deposited, 15000);
  assert.equal(sums.receiptsTotal, 15000);
  assert.equal(sums.netSales, 0);
  const state = await f.read();
  const order = state.outboundOrders.find((row) => row.id === orderId);
  assert.equal(order.total, 146000);
  assert.equal(order.paid, 15000);
  assert.equal(state.unitLots.find((row) => row.id === f.unitLot).qty, 6);
  assert.equal(state.lots.find((row) => row.id === f.fruitLot).kg, 3);
  const unitSale = state.sales
    .find((row) => row.id === orderId)
    .lines.find((row) => row.kind === "unit");
  assert.equal(unitSale.qty, 4);
  assert.equal(unitSale.unitCost, 1000);
  assert.deepEqual(
    await f.one(
      "select sum(revenue)::float8 revenue,sum(cost)::float8 cost from md_pos_money_journal where category='sale'",
    ),
    { revenue: 146000, cost: 104000 },
    "Collection and deposit never duplicate sale income or HPP",
  );
  const flow = (
    await f.one("select public.pos_cash_flow_read($1::jsonb) s", [
      JSON.stringify({ store: f.store, from: day, to: day }),
    ])
  ).s;
  assert.equal(flow.receivables.branch_wholesale, 131000);
  for (const kind of ["branch_wholesale_collection", "deposit"])
    assert.equal(
      flow.rows
        .filter((row) => row.kind === kind)
        .reduce((sum, row) => sum + row.amount, 0),
      15000,
    );
  assert.deepEqual(errors, []);
  assert.deepEqual(rpcErrors, []);
  console.log(
    "Wholesale mixed UI → branch packing → invoice → collection → PT deposit: passed",
  );
} finally {
  await browser?.close();
  await f.db.close();
}
