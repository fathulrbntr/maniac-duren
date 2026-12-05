import assert from "node:assert/strict";
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openCheckoutOptions } from "./helpers/browser-checkout.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";

const fixture = await connectionRecoveryFixture({ checkoutOutbox: true });
const terminalClaimGate = Promise.withResolvers();
let browser, page;
const errors = [];
const times = [];
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const terminalClaimUrl = "**/rest/v1/rpc/pos_checkout_terminal_mutate";
  await context.route(terminalClaimUrl, async (route) => {
    if (route.request().postDataJSON()?.action === "checkout_terminal_claim")
      await terminalClaimGate.promise;
    await route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem(
      "maniac-pos-devices-v1",
      JSON.stringify({ printer: { autoPrint: true } }),
    );
    window.checkoutTestPrints = [];
    window.checkoutTestPrinterFailure = false;
    new MutationObserver(() => {
      for (const frame of document.querySelectorAll('iframe[title="Cetak struk"]')) {
        if (frame.dataset.checkoutTestWatched) continue;
        frame.dataset.checkoutTestWatched = "true";
        frame.contentWindow.print = () => {
          if (window.checkoutTestPrinterFailure) throw Error("Printer uji tidak siap");
          window.checkoutTestPrints.push(frame.contentDocument.body.textContent);
        };
      }
    }).observe(document, { subtree: true, childList: true });
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);

  const records = async () =>
    page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("maniac-pos-checkout-v1");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction("operations");
          const request = tx.objectStore("operations").getAll();
          request.onsuccess = () =>
            resolve(request.result.sort((a, b) => a.sequence - b.sequence));
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    });
  const waitRecords = async (count, status) => {
    const deadline = performance.now() + 15000;
    for (;;) {
      const rows = await records();
      if (
        rows.length === count &&
        (!status || rows.every((row) => row.status === status))
      )
        return rows;
      if (performance.now() > deadline)
        throw Error(
          `Outbox did not reach ${count}/${status || "any"}: ${JSON.stringify(rows.map(({ id, status, lastError }) => ({ id, status, lastError })))}`,
        );
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
  };
  const closeDialogs = async () => {
    for (
      let count = 0;
      count < 6 && (await page.locator("dialog[open]").count());
      count++
    ) {
      const dialog = page.locator("dialog[open]").last();
      const element = await dialog.elementHandle();
      await dialog.locator(".modal-head .close").click();
      await page.waitForFunction((dialog) => !dialog.isConnected, element);
      await element.dispose();
    }
  };
  const openPos = async (target = page) => {
    await target.locator("#pos-main").waitFor({ state: "visible" });
    await openSidebar(target);
    const button = target.locator('#pos-navigation [data-view="orders"]');
    const group = button.locator("xpath=ancestor::details");
    if ((await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
    await target.locator("#order-scan").waitFor({ state: "visible" });
  };
  const login = async (target = page) => {
    await target.goto(fixture.origin + "/pos/");
    await target.locator("#login-form").waitFor({ state: "visible" });
    await target.locator("[name=identifier]").fill("cashier");
    await target.locator("[name=password]").fill("fixture");
    await target.locator("#login-form [type=submit]").click();
    await openPos(target);
  };
  const checkout = async (number, { print = true } = {}) => {
    await closeDialogs();
    await page.locator("#order-tab-cashier").click();
    await page.locator("#order-scan").fill(fixture.barcode);
    await page.locator("#order-scan").press("Enter");
    await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
    await openCheckoutOptions(page);
    await page.locator("#order-note").fill(`Antrean lokal ${number}`);
    await page.locator("#save-order").click();
    await page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
    await page.locator('dialog[open] [name="paid"]').fill("20000");
    await page.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();
    await page
      .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
      .waitFor();
    const beforePrints = await page.evaluate(() => window.checkoutTestPrints.length);
    const started = performance.now();
    await page.locator('dialog[open] button[type="submit"]').click();
    await page.locator("dialog[open] .receipt-print").waitFor({ timeout: 3000 });
    if (print)
      await page.waitForFunction(
        (before) => window.checkoutTestPrints.length > before,
        beforePrints,
        { timeout: 3000 },
      );
    const elapsed = performance.now() - started;
    times.push(Math.round(elapsed));
    assert(elapsed < 3000, `Local checkout must not wait on server: ${elapsed} ms`);
    const rows = await waitRecords(number);
    const last = rows.at(-1);
    assert.equal(last.order.note, `Antrean lokal ${number}`);
    assert.equal(last.payload.id, last.id);
    assert.equal(last.order.total, 10000);
    assert.equal(Number(last.order.paid), 20000);
    assert.match(
      await page.locator("dialog[open] .receipt-print").innerText(),
      new RegExp(last.order.id.slice(0, 8)),
    );
    return last;
  };
  const balances = async (count) => {
    assert.deepEqual(await fixture.snapshot(), {
      orders: count,
      events: count,
      payments: count,
      entries: count,
      revenue: count * 10000,
      quantity: 100 - count,
    });
  };

  // The shell and service worker can finish before device registration. Hold
  // its request so this startup order is exercised even on a fast test runner.
  await login();
  await page.locator("#checkout-sync-status").waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal(
    await page.locator("#checkout-sync-status").getAttribute("data-checkout-status"),
    "setup",
  );
  assert.equal(
    fixture.calls.some((call) => call.action === "checkout_terminal_claim"),
    false,
  );
  terminalClaimGate.resolve();
  await page.locator('#checkout-sync-status[data-checkout-status="ready"]').waitFor();
  assert(fixture.calls.some((call) => call.action === "checkout_terminal_claim"));
  await context.unroute(terminalClaimUrl);

  // Hold the server indefinitely: completion and two printed receipts must occur
  // before any response/SQL commit, not merely after a shortened timeout.
  fixture.control.holdCheckouts = true;
  const first = await checkout(1);
  assert.equal(first.status, "pending");
  await balances(0);
  const second = await checkout(2);
  assert.notEqual(first.id, second.id);
  await balances(0);
  assert.match(await page.locator("#checkout-sync-status").innerText(), /2|menunggu/i);
  await closeDialogs();
  fs.mkdirSync("test-results/checkout-outbox", { recursive: true });
  await page.locator("#checkout-sync-details").click();
  await page.screenshot({
    path: "test-results/checkout-outbox/pending-two.png",
    fullPage: true,
  });
  await closeDialogs();
  fixture.releaseCheckouts();
  await waitRecords(2, "synced");
  await balances(2);

  // Fully disconnected sales persist, including a fresh page loaded from the
  // installed static shell and cached, authenticated checkout snapshot.
  await context.setOffline(true);
  const third = await checkout(3);
  await checkout(4);
  await balances(2);
  await page.reload();
  await openPos();
  const restored = await waitRecords(4);
  assert.deepEqual(restored.find((row) => row.id === third.id).payload, third.payload);
  assert.equal(restored.filter((row) => row.status === "pending").length, 2);
  await checkout(5);

  // Printer cancellation/failure keeps exactly one saved sale, then reprints it.
  await page.evaluate(() => (window.checkoutTestPrinterFailure = true));
  const sixth = await checkout(6, { print: false });
  await page
    .locator("#toast")
    .filter({ hasText: /Printer uji tidak siap/ })
    .waitFor();
  await page.evaluate(() => (window.checkoutTestPrinterFailure = false));
  const prints = await page.evaluate(() => window.checkoutTestPrints.length);
  await page.locator("#print-order").click();
  await page.waitForFunction(
    (before) => window.checkoutTestPrints.length > before,
    prints,
  );
  assert.equal((await records()).length, 6);
  assert((await records()).some((row) => row.id === sixth.id));
  await context.setOffline(false);
  await waitRecords(6, "synced");
  await balances(6);

  // The database commits but its response vanishes. The original ID/payload is
  // retried, while cash/stock/order counts prove at-most-once effects.
  fixture.control.drop = "after";
  fixture.control.failReads = true;
  const seventh = await checkout(7);
  const deadline = performance.now() + 10000;
  while ((await fixture.snapshot()).orders !== 7) {
    if (performance.now() > deadline)
      throw Error("The response-lost checkout never reached SQL");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await balances(7);
  fixture.control.drop = "";
  fixture.control.failReads = false;
  await context.setOffline(true);
  await context.setOffline(false);
  await waitRecords(7, "synced");
  await balances(7);
  const replayed = fixture.calls.filter(
    (call) => call.action === "order_create" && call.payload.id === seventh.id,
  );
  assert(replayed.length >= 2, "response loss must replay the original operation");
  for (const call of replayed) assert.deepEqual(call.payload, replayed[0].payload);

  // A definitive server rejection remains reviewable, with its original payload.
  fixture.control.rejectCheckout = "Konflik stok uji: perlu diperiksa";
  const eighth = await checkout(8);
  await page
    .locator("#checkout-sync-status")
    .filter({ hasText: /perlu diperiksa/i })
    .waitFor();
  await closeDialogs();
  await page.locator("#checkout-sync-details").click();
  const review = page.locator(`[data-checkout-id="${eighth.id}"]`);
  await review.filter({ hasText: /Konflik stok uji/ }).waitFor();
  const rejected = (await records()).find((row) => row.id === eighth.id);
  assert.equal(rejected.status, "review");
  assert.deepEqual(rejected.payload, eighth.payload);
  await balances(7);
  fixture.control.rejectCheckout = "";
  await review.locator("[data-checkout-retry]").click();
  await waitRecords(8, "synced");
  await balances(8);

  // Another browser/device has a different terminal ID and cannot acquire the
  // same outlet while the first terminal still owns its checkout queue.
  const otherContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const other = await otherContext.newPage();
  await acceptConfirmations(other);
  await login(other);
  await other
    .locator("#checkout-sync-status")
    .filter({ hasText: /perangkat|terminal|kasir lain/i })
    .waitFor();
  assert.equal(await other.locator(".checkout-result.is-success").count(), 0);
  await balances(8);
  await otherContext.close();

  // Both tabs prepare the same single tracked fruit before either saves. The
  // enqueue lock must re-read the shared journal and reject the stale second cart.
  await closeDialogs();
  await context.setOffline(true);
  const mirror = await context.newPage();
  await acceptConfirmations(mirror);
  await mirror.goto(fixture.origin + "/pos/");
  await openPos(mirror);
  const prepareFruit = async (target) => {
    await target.locator("#order-tab-cashier").click();
    await target.locator("#order-scan").fill(fixture.weightBarcode);
    await target.locator("#order-scan").press("Enter");
    await target
      .locator(".order-cart-copy")
      .filter({ hasText: /3,412 kg/ })
      .waitFor();
    await target.locator("#save-order").click();
    await target.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
    await target.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();
    await target
      .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
      .waitFor();
  };
  await prepareFruit(page);
  await prepareFruit(mirror);
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.locator("dialog[open] .receipt-print").waitFor();
  const fruitRecord = (await waitRecords(9)).at(-1);
  await mirror.locator('dialog[open] button[type="submit"]').click();
  await mirror
    .locator("dialog[open] #form-error")
    .filter({ hasText: /terjual|stok|barcode|label/i })
    .waitFor();
  assert.equal(
    (await records()).length,
    9,
    "the same fruit cannot be committed twice across tabs",
  );
  assert.equal(await mirror.locator(".receipt-print").count(), 0);
  await mirror.close();
  await context.setOffline(false);
  await waitRecords(9, "synced");
  assert.deepEqual(await fixture.snapshot(), {
    orders: 9,
    events: 9,
    payments: 9,
    entries: 9,
    revenue: 80000 + fruitRecord.order.total,
    quantity: 92,
  });
  assert.deepEqual(errors, []);
  console.log(
    `PASS local checkout browser: delayed terminal registration, stalled server, next customer, offline reload, print retry, same-ID replay, conflict review, terminal ownership and stale two-tab fruit; confirmation-to-receipt ${times.join(", ")} ms`,
  );
} catch (error) {
  fs.mkdirSync("test-results/checkout-outbox", { recursive: true });
  if (page && !page.isClosed()) {
    await page
      .screenshot({ path: "test-results/checkout-outbox/failure.png", fullPage: true })
      .catch(() => {});
    fs.writeFileSync(
      "test-results/checkout-outbox/failure.txt",
      await page
        .locator("body")
        .innerText()
        .catch(() => ""),
    );
  }
  throw error;
} finally {
  terminalClaimGate.resolve();
  await browser?.close();
  await fixture.close();
}
