import assert from "node:assert/strict";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { openCheckoutOptions } from "./helpers/browser-checkout.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";

const fixture = await connectionRecoveryFixture({ checkoutOnline: true });
const errors = [];
let browser, first, second;
const poll = async (read, check, label, timeout = 15000) => {
  const deadline = performance.now() + timeout;
  for (;;) {
    const value = await read();
    if (check(value)) return value;
    if (performance.now() >= deadline) throw Error(label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const records = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("maniac-pos-checkout-v1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction("operations").objectStore("operations").getAll();
        request.onsuccess = () =>
          resolve(request.result.sort((a, b) => a.sequence - b.sequence));
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
const waitRecords = (page, count, status) =>
  poll(
    () => records(page),
    (rows) =>
      rows.length === count && (!status || rows.every((r) => r.status === status)),
    "Checkout journal did not reach the expected state",
  );
const snapshot = async (count) =>
  assert.deepEqual(await fixture.snapshot(), {
    orders: count,
    events: count,
    payments: count,
    entries: count,
    revenue: count * 10000,
    quantity: 100 - count,
  });
const closeDialogs = async (page) => {
  for (let n = 0; n < 6 && (await page.locator("dialog[open]").count()); n++) {
    const dialog = page.locator("dialog[open]").last();
    const handle = await dialog.elementHandle();
    await dialog.locator(".modal-head .close").click();
    await page.waitForFunction((node) => !node.isConnected, handle);
    await handle.dispose();
  }
};
const openPos = async (page) => {
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await openSidebar(page);
  const button = page.locator('#pos-navigation [data-view="orders"]');
  const group = button.locator("xpath=ancestor::details");
  if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  await button.click();
  await page.locator("#order-scan").waitFor({ state: "visible" });
};
const assertCentered = async (dialog) => {
  const offsets = await dialog.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return [
      box.x + box.width / 2 - innerWidth / 2,
      box.y + box.height / 2 - innerHeight / 2,
    ];
  });
  assert(
    offsets.every((offset) => Math.abs(offset) <= 2),
    `Dialog pembayaran bergeser ${offsets}`,
  );
};
const prepare = async (page, note) => {
  await closeDialogs(page);
  await page.locator("#order-tab-cashier").click();
  await page.locator("#order-scan").fill(fixture.barcode);
  await page.locator("#order-scan").press("Enter");
  await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
  await openCheckoutOptions(page);
  await page.locator("#order-note").fill(note);
  await page.locator("#save-order").click();
  await assertCentered(
    page.getByRole("dialog", { name: "Pembayaran pesanan", exact: true }),
  );
  await page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
  await page.locator('dialog[open] [name="paid"]').fill("20000");
  await page.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();
  await page
    .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
    .waitFor();
  await assertCentered(
    page.getByRole("dialog", { name: "Konfirmasi pembayaran", exact: true }),
  );
};
const compactCheckout = (page) =>
  page.locator(
    '.shift-banner-actions #checkout-sync-status[data-checkout-status="ready"]:not(.checkout-sync-warning)',
  );
const checkoutWarning = (page) =>
  page.locator("#checkout-sync-status.checkout-sync-warning");
const submit = (page) => page.locator('dialog[open] button[type="submit"]').click();
const receipt = async (page, printCount) => {
  await page.locator("dialog[open] .receipt-print").waitFor();
  await page.waitForFunction((count) => window.onlinePrints.length === count, printCount);
};
const noReceipt = async (page, printCount) => {
  assert.equal(await page.locator("dialog[open] .receipt-print").count(), 0);
  assert.equal(await page.evaluate(() => window.onlinePrints.length), printCount);
};

try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const newCashier = async (identifier, width) => {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    await context.addInitScript(() => {
      localStorage.setItem(
        "maniac-pos-devices-v1",
        JSON.stringify({ printer: { autoPrint: true } }),
      );
      window.onlinePrints = [];
      new MutationObserver(() => {
        for (const frame of document.querySelectorAll('iframe[title="Cetak struk"]')) {
          if (frame.dataset.onlineWatched) continue;
          frame.dataset.onlineWatched = "true";
          frame.contentWindow.print = () =>
            window.onlinePrints.push(frame.contentDocument.body.textContent);
        }
      }).observe(document, { subtree: true, childList: true });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await acceptConfirmations(page);
    await page.goto(fixture.origin + "/pos/");
    await page.locator("#login-form").waitFor({ state: "visible" });
    await page.locator("[name=identifier]").fill(identifier);
    await page.locator("[name=password]").fill("fixture");
    await page.locator("#login-form [type=submit]").click();
    await page.locator("#pos-main").waitFor();
    assert.equal(await page.locator("#checkout-sync-status").count(), 0);
    await openPos(page);
    const compact = compactCheckout(page);
    await compact.waitFor();
    assert.equal(await compact.locator("[data-checkout-title]").isVisible(), false);
    assert.equal(await compact.locator("[data-checkout-message]").isVisible(), false);
    const device = compact.getByRole("button", { name: "Perangkat kasir", exact: true });
    await device.waitFor();
    const bounds = await device.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    return { context, page };
  };
  first = await newCashier("cashier", 1440);
  second = await newCashier("cashier2", 390);
  // The phone keeps one working payment action above the dock while browsing products.
  const phone = second.page;
  const cart = phone.locator(".order-summary");
  const scan = await phone.locator("#order-scan").boundingBox();
  const summary = await cart.boundingBox();
  const products = await phone.locator("#order-products").boundingBox();
  assert(
    summary.y >= scan.y + scan.height && summary.y + summary.height <= products.y + 1,
  );
  await phone.locator("#order-products").scrollIntoViewIfNeeded();
  const pay = await phone.locator("#save-order").boundingBox();
  const dock = await phone.locator(".system-dock").boundingBox();
  assert(pay.y >= 0 && pay.y + pay.height <= dock.y);
  await phone.getByRole("button", { name: "Lihat pesanan" }).click();
  assert(
    await phone
      .locator("#order-summary-title")
      .evaluate((el) => el === document.activeElement),
  );

  const claims = fixture.calls.filter((c) => c.action === "checkout_terminal_claim");
  assert.equal(claims.length, 2);
  assert.equal(new Set(claims.map((c) => c.payload.checkoutDeviceId)).size, 2);

  // Both accounts can submit on independent devices. Holding both server
  // responses must leave the cart, receipt, and physical print unconfirmed.
  fixture.control.holdCheckouts = true;
  await prepare(first.page, "Kasir pertama online");
  await submit(first.page);
  await waitRecords(first.page, 1, "pending");
  await prepare(second.page, "Kasir kedua online");
  await submit(second.page);
  await waitRecords(second.page, 1, "pending");
  for (const { page } of [first, second]) {
    await checkoutWarning(page)
      .filter({ hasText: /Menunggu konfirmasi server/ })
      .waitFor();
    assert.equal(
      await checkoutWarning(page).getAttribute("data-checkout-status"),
      "pending",
    );
  }
  await noReceipt(first.page, 0);
  await noReceipt(second.page, 0);
  await snapshot(0);
  assert.match(await first.page.locator("#order-draft").innerText(), /Air Uji Koneksi/);
  assert.match(await second.page.locator("#order-draft").innerText(), /Air Uji Koneksi/);
  fixture.releaseCheckouts();
  await receipt(first.page, 1);
  await receipt(second.page, 1);
  const firstSaved = (await waitRecords(first.page, 1, "synced"))[0];
  const secondSaved = (await waitRecords(second.page, 1, "synced"))[0];
  assert.notEqual(
    firstSaved.payload.checkoutShiftId,
    secondSaved.payload.checkoutShiftId,
  );
  assert.equal(firstSaved.order.cashierId, fixture.cashier);
  assert.equal(secondSaved.order.cashierId, fixture.secondCashier);
  assert.notEqual(firstSaved.scope, secondSaved.scope);
  assert.ok(!JSON.stringify(firstSaved).includes("checkoutDeviceProof"));
  await snapshot(2);

  // Lose the connection after the confirmation screen is open: no intent,
  // sale or receipt may be created, and the existing cart remains retryable.
  await prepare(first.page, "Jangan terima pembayaran offline");
  const countBeforeOffline = fixture.calls.filter(
    (c) => c.action === "order_create",
  ).length;
  await first.context.setOffline(true);
  await checkoutWarning(first.page)
    .filter({ hasText: /Pembayaran berhenti/ })
    .waitFor();
  await submit(first.page);
  await first.page
    .locator("dialog[open] .error")
    .filter({ hasText: /koneksi|internet|terputus/i })
    .waitFor();
  await noReceipt(first.page, 1);
  await waitRecords(first.page, 1, "synced");
  assert.equal(
    fixture.calls.filter((c) => c.action === "order_create").length,
    countBeforeOffline,
  );
  assert.match(await first.page.locator("#order-draft").innerText(), /Air Uji Koneksi/);
  await snapshot(2);
  await first.context.setOffline(false);
  await compactCheckout(first.page).waitFor();
  await submit(first.page);
  await receipt(first.page, 2);
  await waitRecords(first.page, 2, "synced");
  await snapshot(3);

  // The server commits but its acknowledgement is lost. Keep one durable
  // intent, refuse a success receipt, and reconcile the original ID on reconnect.
  await prepare(first.page, "Balasan server hilang");
  fixture.control.drop = "after";
  fixture.control.failReads = true;
  await submit(first.page);
  await poll(
    () => fixture.snapshot(),
    (value) => value.orders === 4,
    "Commit did not reach SQL",
  );
  const pending = (await waitRecords(first.page, 3)).at(-1);
  assert.equal(pending.status, "pending");
  await first.page
    .locator("#confirmation-status")
    .filter({ hasText: /belum pasti|belum terkonfirmasi/i })
    .waitFor();
  await noReceipt(first.page, 2);
  await snapshot(4);
  fixture.control.drop = "";
  fixture.control.failReads = false;
  await first.context.setOffline(true);
  await first.context.setOffline(false);
  await waitRecords(first.page, 3, "synced");
  await receipt(first.page, 3);
  await snapshot(4);
  const retries = fixture.calls.filter(
    (c) => c.action === "order_create" && c.payload.id === pending.id,
  );
  assert.ok(retries.length >= 1);
  for (const retry of retries) {
    const { checkoutDeviceId, checkoutDeviceProof, ...payload } = retry.payload;
    assert.ok(checkoutDeviceId && checkoutDeviceProof);
    assert.deepEqual(payload, pending.payload);
  }

  // Stock can change after confirmation is opened. A definitive server
  // rejection is preserved as a terminal outcome but does not lock this cashier
  // permanently or print an accepted receipt.
  fixture.control.holdCheckouts = true;
  await prepare(first.page, "Stok habis di perangkat lain");
  await submit(first.page);
  await waitRecords(first.page, 4);
  await fixture.setUnitQuantity(0);
  fixture.releaseCheckouts();
  const declined = await poll(
    () => records(first.page),
    (rows) => rows.length === 4 && rows.at(-1).status === "rejected",
    "The authoritative stock rejection was not retained",
  );
  assert.match(declined.at(-1).lastError, /stok|persediaan|bahan/i);
  await first.page
    .locator("dialog[open] .error")
    .filter({ hasText: /stok|persediaan|bahan/i })
    .waitFor();
  await first.page.locator("dialog[open] .modal-head .close:enabled").waitFor();
  assert.match(
    await first.page.locator("#confirmation-status").innerText(),
    /Ditolak server/,
  );
  assert.ok(await first.page.locator('dialog[open] button[type="submit"]').isDisabled());
  await noReceipt(first.page, 3);
  assert.equal((await fixture.snapshot()).orders, 4);
  assert.match(await first.page.locator("#order-draft").innerText(), /Air Uji Koneksi/);
  await fixture.setUnitQuantity(96);
  const rejectionDialog = await first.page.locator("dialog[open]").elementHandle();
  await first.page.locator("dialog[open] .modal-head .close").click();
  await first.page.waitForFunction((node) => !node.isConnected, rejectionDialog);
  await rejectionDialog.dispose();
  assert.equal(await first.page.locator("dialog[open]").count(), 0);

  await compactCheckout(first.page)
    .getByRole("button", { name: "Perangkat kasir", exact: true })
    .click();
  const queue = first.page.locator("dialog[open]").filter({
    has: first.page.getByRole("heading", {
      name: "Transaksi tersimpan di kasir",
      exact: true,
    }),
  });
  const rejectedRow = queue.locator(`[data-checkout-id="${declined.at(-1).id}"]`);
  await rejectedRow.filter({ hasText: /Ditolak server/ }).waitFor();
  assert.equal(await rejectedRow.locator("[data-checkout-retry]").count(), 0);
  assert.equal(await rejectedRow.locator("[data-checkout-receipt]").count(), 0);
  await queue.getByRole("button", { name: "Unduh catatan", exact: true }).waitFor();
  await queue.getByRole("button", { name: "Lepas perangkat ini", exact: true }).waitFor();
  await closeDialogs(first.page);
  await queue.waitFor({ state: "detached" });
  await first.page.locator("#save-order").click();
  await first.page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
  await first.page.locator('dialog[open] [name="paid"]').fill("20000");
  await first.page
    .getByRole("button", { name: "Lanjut konfirmasi", exact: true })
    .click();
  await submit(first.page);
  await receipt(first.page, 4);
  const resumed = await waitRecords(first.page, 5);
  assert.equal(resumed.at(-1).status, "synced");
  assert.notEqual(resumed.at(-1).id, declined.at(-1).id);
  await snapshot(5);

  // A refreshed installed shell remains usable to view data while disconnected,
  // and cannot convert a new cart into an accepted payment.
  await closeDialogs(first.page);
  await first.context.setOffline(true);
  await first.page.reload();
  await openPos(first.page);
  await checkoutWarning(first.page)
    .filter({ hasText: /Pembayaran berhenti/ })
    .waitFor();
  await first.page.locator("#order-scan").fill(fixture.barcode);
  await first.page.locator("#order-scan").press("Enter");
  await first.page
    .locator("#order-draft")
    .filter({ hasText: "Air Uji Koneksi" })
    .waitFor();
  await first.page.locator("#save-order").click();
  await first.page
    .locator("#toast")
    .filter({ hasText: /koneksi|internet|terputus/i })
    .waitFor();
  assert.equal(await first.page.locator("dialog[open]").count(), 0);
  const restored = await waitRecords(first.page, 5);
  assert.equal(restored.filter((row) => row.status === "synced").length, 4);
  assert.equal(restored.filter((row) => row.status === "rejected").length, 1);
  await snapshot(5);
  assert.deepEqual(errors, []);
  fs.mkdirSync("test-results/checkout-online", { recursive: true });
  await first.page.screenshot({
    path: "test-results/checkout-online/offline-blocked.png",
    fullPage: true,
  });
  console.log(
    "PASS online checkout browser: compact device controls, pending and offline warnings, two independent cashiers, no receipt before server ack, exact lost-reply recovery, reviewable final rejection, and one stock/money/shift posting per sale.",
  );
} catch (error) {
  fs.mkdirSync("test-results/checkout-online", { recursive: true });
  await first?.page
    ?.screenshot({
      path: "test-results/checkout-online/failure.png",
      fullPage: true,
    })
    .catch(() => {});
  throw error;
} finally {
  fixture.releaseCheckouts();
  await browser?.close();
  await fixture.close();
}
