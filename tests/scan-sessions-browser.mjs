import { assertScanColor } from "./helpers/browser-scan-feedback.mjs";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { scanSessionsDatabase } from "./helpers/scan-sessions-db.mjs";
import { deferred } from "./helpers/scan-queue-fixture.mjs";
const f = await scanSessionsDatabase();
const epoch = id(),
  planId = id(),
  target = id(),
  orderId = id(),
  noteId = id();
const saved = deferred(),
  resume = deferred(),
  committed = deferred(),
  finishResponse = deferred();
let browser,
  serial = Promise.resolve(),
  dropOpen = false,
  lost = false;
const calls = [],
  errors = [],
  rejections = [];
const action = (name, payload) =>
  f.mutate(name, { id: id(), dataEpoch: epoch, ...payload });
const label = (i) => "9201031226" + String(200 + i).padStart(6, "0") + "0013002000";
async function client(actor, store = f.store) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  await acceptConfirmations(page);
  page.on("pageerror", (e) => errors.push(e.message));
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      json = (value) => route.fulfill({ json: value });
    if (url.pathname === "/api/pos-config")
      return json({ configured: true, url: "https://test.invalid", key: "fixture" });
    if (url.pathname === "/api/pos-login")
      return json({
        access_token: actor,
        refresh_token: actor,
        expires_in: 3600,
        user: { id: actor },
      });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const rpc = url.pathname.split("/").at(-1),
        args = req.postDataJSON();
      const run = serial.then(async () => {
        await f.as(actor);
        if (rpc === "pos_read") return f.read();
        if (rpc === "pos_store_logo") return { logo: null };
        if (rpc === "pos_product_photos") return [];
        assert.equal(rpc, "pos_warehouse_mutate");
        const result = await f.mutate(args.action, args.payload);
        calls.push(args);
        return result;
      });
      serial = run.catch(() => {});
      try {
        const result = await run;
        if (args.action === "outbound_scan" && args.payload.barcode === f.barcodes[0]) {
          saved.resolve();
          await resume.promise;
        }
        if (
          dropOpen &&
          args.action === "scan_session" &&
          args.payload.command === "open"
        ) {
          dropOpen = false;
          return route.abort("failed");
        }
        if (args.action === "receipt_scan" && args.payload.barcode === label(2)) {
          committed.resolve();
          await finishResponse.promise;
        }
        if (args.action === "receipt_scan" && !lost) {
          lost = true;
          return route.abort("failed");
        }
        return json(result);
      } catch (e) {
        if (
          args.action === "receipt_scan" &&
          e.message === "Barcode atau nomor label sudah digunakan pada penerimaan lain"
        )
          rejections.push(args.payload.barcode);
        else errors.push(e.message);
        return route.fulfill({
          status: 400,
          json: { message: e.message, code: e.code || "P0001" },
        });
      }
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
  });
  await page.goto("https://test.invalid/pos/");
  await page.locator("[name=identifier]").fill("test");
  await page.locator("[name=password]").fill("test");
  await page.locator("#login-form [type=submit]").click();
  await openSidebar(page);
  if (actor === f.owner) {
    await page.locator("[data-workspace=store]").click();
    await openSidebar(page);
    await page.locator("#active-store").selectOption(store);
  }
  return page;
}
async function open(page, view, attr, key) {
  await openSidebar(page);
  const btn = page.locator(`#pos-navigation [data-view="${view}"]`);
  const group = btn.locator("xpath=ancestor::details");
  if ((await group.count()) && !(await group.evaluate((el) => el.open)))
    await group.locator("summary").click();
  await btn.click();
  await page.locator(`[data-${attr}="${key}"]:visible`).click();
}
const close = (p) => p.locator("dialog[open] .modal-head .close").click();
const type = async (input, code) => {
  await input.fill(code);
  await input.press("Enter");
};
try {
  await f.db.query(
    "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
    [epoch],
  );
  await action("receipt_plan_save", {
    id: planId,
    storeId: f.store,
    supplierId: f.supplier,
    date: "2026-12-03",
    shippingCost: 0,
    lines: [
      { productId: f.fruit, purchaseCost: 2000000, expectedKg: 104, expectedPieces: 52 },
    ],
  });
  await action("outbound_save", {
    orderId,
    storeId: f.store,
    kind: "wholesale",
    buyer: { name: "Uji antrean" },
    carrier: "Mobil",
    paymentMode: "pending",
    rates: [{ productId: f.fruit, unit: "kg", price: 70000, estimateQty: 5 }],
  });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const worker = await client(f.worker),
    owner = await client(f.owner);
  const wholesale = (page) => open(page, "wholesale", "outbound-open", orderId);
  await wholesale(worker);
  const input = worker.locator("[data-wholesale-scan]");
  await input.waitFor();
  await wholesale(owner);
  const locked = owner.locator("[data-scan-session]").filter({ hasText: "diproses" });
  await locked.waitFor();
  await assertScanColor(locked, "danger");
  assert(await owner.locator("[data-wholesale-scan]").isHidden());
  const field = await input.elementHandle();
  await type(input, f.barcodes[0]);
  await Promise.race([
    saved.promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("Missing first scan")), 6000),
    ),
  ]);
  assert(await input.isEnabled());
  assert(await input.evaluate((el) => el === document.activeElement));
  assert(await worker.locator("#connection-status").isHidden());
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.outbound_items where order_id=$1",
        [orderId],
      )
    ).n,
    1,
  );
  await type(input, f.barcodes[1]);
  await worker
    .locator("[data-scan-queue]")
    .filter({ hasText: "2 scan menunggu" })
    .waitFor();
  await assertScanColor(worker.locator("[data-scan-result]"), "muted");
  await type(input, f.barcodes[1]);
  await worker.locator("[data-scan-result]").filter({ hasText: "sudah ada" }).waitFor();
  await assertScanColor(worker.locator("[data-scan-result]"), "danger");
  assert(await worker.locator("[data-outbound-ready]").isDisabled());
  await input.fill("9201");
  resume.resolve();
  await worker
    .locator("[data-outbound-total]")
    .filter({ hasText: "2 butir / 5 kg" })
    .waitFor();
  await assertScanColor(worker.locator("[data-scan-result]"), "success");
  assert(
    await field.evaluate((el) => el === document.activeElement && el.value === "9201"),
  );
  assert.equal(calls.filter((x) => x.action === "outbound_scan").length, 2);
  await input.fill("");
  await worker.reload();
  await input.waitFor();
  assert.match(await worker.locator("[data-outbound-total]").innerText(), /2 butir/);
  assert.equal(calls.filter((x) => x.action === "outbound_scan").length, 2);
  const released = worker.waitForResponse((r) =>
    r.request().postData()?.includes('"command":"close"'),
  );
  await close(worker);
  await released;
  await worker.reload();
  await worker.locator(".home-page").waitFor();
  assert(await input.isHidden());
  await owner.locator("[data-scan-session] button").click();
  await owner.locator("[data-wholesale-scan]").waitFor();
  assert.match(await owner.locator("[data-outbound-total]").innerText(), /2 butir/);
  await close(owner);
  console.log("PASS two users, wholesale scan queue, late ACK and handover");
  await open(worker, "supplierNotes", "session-open", planId);
  const scan = worker.locator("[data-session-code]");
  await scan.waitFor();
  await type(scan, label(1));
  await worker.locator("[data-scan-queue-retry]").waitFor();
  await assertScanColor(worker.locator("[data-scan-queue] .error"), "danger");
  assert(await worker.locator("[data-scan-queue-discard]").isHidden());
  assert.equal(
    await worker.getByRole("button", { name: "Jeda", exact: true }).count(),
    1,
  );
  assert(await worker.locator("[data-session-finish]").isDisabled());
  await worker.reload();
  await scan.waitFor();
  await worker.locator("[data-scan-queue-retry]").waitFor();
  assert.equal(calls.filter((x) => x.action === "receipt_scan").length, 1);
  assert(await worker.locator("[data-session-finish]").isDisabled());
  await worker.locator("[data-scan-queue-retry]").click();
  await worker.locator("[data-session-count]").filter({ hasText: "1 butir" }).waitFor();
  const supplierStatus = worker.locator("dialog[open] #form-error");
  await supplierStatus.filter({ hasText: "sudah tersimpan" }).waitFor();
  await assertScanColor(supplierStatus, "success");
  await type(scan, label(1));
  await supplierStatus.filter({ hasText: "sudah tersimpan" }).waitFor();
  await assertScanColor(supplierStatus, "danger");
  const attempts = calls.filter((row) => row.action === "receipt_scan");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  await worker.reload();
  await scan.waitFor();
  assert(await scan.evaluate((el) => el === document.activeElement));
  assert.equal(
    await worker.locator("dialog[open]").getAttribute("data-receiving-plan"),
    planId,
  );
  await worker.locator("[data-session-count]").filter({ hasText: "1 butir" }).waitFor();
  // A different weight with the same label number is still a duplicate.
  const reused = label(1).slice(0, 16) + "0013002100";
  const queueBox = worker.locator("[data-scan-queue]");
  const skip = queueBox.locator("[data-scan-queue-discard]");
  await type(scan, reused);
  await skip.waitFor();
  await type(scan, reused);
  await worker.locator("[data-session-pause]:enabled").waitFor();
  assert(
    await worker.locator("#toast").isHidden(),
    "The inline error must not also appear as a toast",
  );
  assert.deepEqual(rejections, [reused]);
  assert(
    await supplierStatus.isHidden(),
    "A rejected label must not also appear as queued",
  );
  assert.equal(await queueBox.locator(".error").count(), 1);
  await assertScanColor(queueBox.locator(".error"), "danger");
  assert.match(await queueBox.innerText(), /Nomor label sudah dipakai/);
  assert((await queueBox.innerText()).includes(reused));
  assert.doesNotMatch(await queueBox.innerText(), /menunggu|konfirmasi|antrean/i);
  assert(await worker.locator("[data-scan-queue-retry]").isHidden());
  assert.equal(
    await worker.getByRole("button", { name: "Jeda", exact: true }).count(),
    1,
  );
  assert(await worker.locator("[data-session-finish]").isDisabled());
  assert(await worker.locator("[data-session-pause]").isEnabled());
  const releasedQueue = worker.waitForResponse((r) =>
    r.request().postData()?.includes('"command":"close"'),
  );
  await worker.locator("[data-session-pause]").click();
  await releasedQueue;
  await worker.locator(`[data-session-open="${planId}"]:visible`).click();
  await skip.waitFor();
  await worker.reload();
  await skip.waitFor();
  for (const width of [390, 1440]) {
    await worker.setViewportSize({ width, height: 1000 });
    assert(await queueBox.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    assert(await skip.isVisible());
  }
  assert(await worker.locator("[data-scan-queue-retry]").isHidden());
  await skip.click();
  await queueBox.waitFor({ state: "hidden" });
  assert(await scan.evaluate((el) => el === document.activeElement));
  assert(await worker.locator("[data-session-finish]").isEnabled());
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.receipt_scans where plan_id=$1",
        [planId],
      )
    ).n,
    1,
  );
  console.log(
    "PASS one label conflict, repeat scan, reload and skip without changing saved stock",
  );
  await open(owner, "supplierNotes", "session-open", planId);
  await locked.waitFor();
  assert(await owner.locator("[data-session-code]").isHidden());
  await close(owner);
  const otherDevice = await client(f.worker);
  await open(otherDevice, "supplierNotes", "session-open", planId);
  await otherDevice
    .locator("[data-scan-session]")
    .filter({ hasText: "perangkat lain" })
    .waitFor();
  assert(await otherDevice.locator("[data-session-code]").isHidden());
  await otherDevice.context().close();
  // A popup inherits the login and a copy of the opener's tab storage.
  const [twin] = await Promise.all([
    worker.waitForEvent("popup"),
    worker.evaluate(() => {
      window.open(location.href);
    }),
  ]);
  await twin.locator("#pos-main").waitFor();
  await twin.reload();
  await twin
    .locator("[data-scan-session]")
    .filter({ hasText: "tab lain" })
    .waitFor({ timeout: 7000 });
  assert(await twin.locator("[data-session-code]").isHidden());
  await twin.close();
  console.log("PASS supplier reload after lost ACK and duplicate tab exclusion");
  // Reload after commit but before acknowledgment. Neither opening the
  // document nor retrying its lost open response should resubmit the scan.
  await type(scan, label(2));
  await Promise.race([
    committed.promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("Missing second label")), 7000),
    ),
  ]);
  dropOpen = true;
  await worker.reload();
  finishResponse.resolve();
  await worker.locator("[data-scan-session] button").click();
  await scan.waitFor();
  const pending = worker
    .locator("[data-scan-queue]")
    .getByRole("button", { name: "Lanjutkan" });
  await pending.waitFor();
  assert(await worker.locator("[data-session-finish]").isDisabled());
  const secondLabel = () =>
    calls.filter(
      (row) => row.action === "receipt_scan" && row.payload.barcode === label(2),
    );
  assert.equal(secondLabel().length, 1);
  await pending.click();
  await supplierStatus.filter({ hasText: "sudah tersimpan" }).waitFor();
  assert.equal(secondLabel().length, 2);
  assert.deepEqual(secondLabel()[0], secondLabel()[1]);
  await worker.locator("[data-session-count]").filter({ hasText: "2 butir" }).waitFor();
  console.log("PASS in-flight reload, lost session confirmation and manual queue resume");
  await type(scan, reused);
  await skip.waitFor();
  await type(scan, label(3));
  await queueBox.filter({ hasText: "1 scan berikutnya tertahan" }).waitFor();
  assert(await worker.locator("[data-session-finish]").isDisabled());
  await skip.click();
  await worker.locator("[data-session-count]").filter({ hasText: "3 butir" }).waitFor();
  assert.equal(
    calls.filter((x) => x.action === "receipt_scan" && x.payload.barcode === label(3))
      .length,
    1,
  );
  for (let i = 4; i <= 52; i++) await type(scan, label(i));
  await worker
    .locator("[data-session-count]")
    .filter({ hasText: "52 butir" })
    .waitFor({ timeout: 25000 });
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.receipt_scans where plan_id=$1",
        [planId],
      )
    ).n,
    52,
  );
  await worker.locator(".shipment-barcodes summary").click();
  assert.equal(await worker.locator("[data-receiving-barcodes] code").count(), 50);
  await worker.locator("[data-next-labels]").click();
  assert.equal(await worker.locator("[data-receiving-barcodes] code").count(), 2);
  await worker.locator("[data-session-pause]").click();
  await worker.locator("[data-session-resume]").click();
  await scan.waitFor();
  await close(worker);
  await worker.close();
  await owner.close();
  await serial;
  console.log(
    "PASS supplier reply loss, retry identity, 52 labels, pagination, pause and resume",
  );
  await f.as(f.owner);
  await action("outbound_cancel", {
    orderId,
    expectedRevision: 3,
    reason: "Uji selesai",
  });
  await f.db.query("insert into md_pos_stores(id,name) values($1,'Cabang tujuan uji')", [
    target,
  ]);
  await action("branch_note_create", {
    id: noteId,
    storeId: f.store,
    toStoreId: target,
    senderEmployeeId: f.worker,
    lines: [{ productId: f.fruit, qty: 3 }],
  });
  await f.as(f.worker);
  await action("branch_note_pack", {
    noteId,
    revision: 0,
    barcodes: [f.barcodes[1]],
    quantities: [],
  });
  await f.as(f.owner);
  await action("branch_note_approve", { noteId, revision: 1 });
  await f.as(f.worker);
  await action("branch_note_ship", { noteId, revision: 2 });
  const { transferId } = (await f.read()).branchNotes.find((n) => n.id === noteId);
  const receiver = await client(f.owner, target);
  await open(receiver, "receiving", "transfer", transferId);
  await type(receiver.locator("[data-receive-code]"), f.barcodes[0]);
  await assertScanColor(receiver.locator("[data-receive-message]"), "danger");
  await type(receiver.locator("[data-receive-code]"), f.barcodes[1]);
  await receiver.locator("[data-receive-message]").filter({ hasText: "cocok" }).waitFor();
  await assertScanColor(receiver.locator("[data-receive-message]"), "success");
  assert.equal(
    (
      await f.one(
        "select count(*)::int n from md_supply.items where transfer_id=$1 and scanned_at is not null",
        [transferId],
      )
    ).n,
    1,
  );
  await receiver.setViewportSize({ width: 390, height: 840 });
  await receiver.reload();
  await receiver.locator("[data-receive-code]").waitFor();
  assert.equal(await receiver.locator("[data-receive-meter]").getAttribute("value"), "1");
  await close(receiver);
  assert.deepEqual(errors, []);
  console.log("PASS transfer destination confirmation");
} finally {
  finishResponse.resolve();
  resume.resolve();
  await browser?.close();
  await serial;
  await f.db.close();
}
