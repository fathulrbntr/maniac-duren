import { assertScanColor } from "./helpers/browser-scan-feedback.mjs";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openCheckoutOptions } from "./helpers/browser-checkout.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";

const fixture = await connectionRecoveryFixture({ lineDiscounts: true });
let browser, page;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  await context.addInitScript(() => {
    localStorage.setItem(
      "maniac-pos-devices-v1",
      JSON.stringify({ printer: { autoPrint: false } }),
    );
  });
  const newPage = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    await acceptConfirmations(page);
    return page;
  };
  page = await newPage();
  const orders = async () => {
    await openSidebar(page);
    const button = page.locator('#pos-navigation [data-view="orders"]');
    const group = button.locator("xpath=ancestor::details");
    if ((await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
    await page.locator("#order-scan").waitFor({ state: "visible" });
  };
  const scan = async () => {
    await page.locator("#order-scan").fill(fixture.barcode);
    await page.locator("#order-scan").press("Enter");
    await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
  };
  const payment = async () => {
    await page.locator("#save-order").click();
    await page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
    await page.locator('dialog[open] [name="paid"]').fill("20000");
    await page.getByRole("button", { name: "Lanjut", exact: true }).click();
    await page
      .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
      .waitFor();
  };
  const confirm = () => page.locator('dialog[open] button[type="submit"]').click();
  const pending = () =>
    page.evaluate(async () => (await import("/pos/retry.mjs")).pendingRetry());
  const waitJournal = async (expectedPending) => {
    const retry = await page.evaluateHandle(() => import("/pos/retry.mjs"));
    try {
      // Import before polling: a Promise is truthy before its result is known.
      await page.waitForFunction(
        ({ retry, expectedPending }) => Boolean(retry.pendingRetry()) === expectedPending,
        { retry, expectedPending },
      );
    } finally {
      await retry.dispose();
    }
  };
  const waitPending = async () => {
    await waitJournal(true);
    return pending();
  };
  const watchDisplay = () =>
    page.evaluate(async () => {
      window.connectionTestPhases = [];
      const { observeCustomerDisplay } =
        await import("/pos/customer-display-channel.mjs");
      observeCustomerDisplay((snapshot) => {
        if (snapshot) window.connectionTestPhases.push(snapshot.phase);
      });
    });
  const noSuccess = async () => {
    assert.equal(await page.locator(".checkout-result.is-success").count(), 0);
    assert.equal(
      await page.evaluate(() => window.connectionTestPhases?.includes("paid") || false),
      false,
      "The customer display must not claim paid before server confirmation",
    );
  };
  const closeDialogs = async () => {
    for (
      let count = 0;
      count < 4 && (await page.locator("dialog[open]").count());
      count++
    ) {
      const dialog = page.locator("dialog[open]").last();
      const element = await dialog.elementHandle();
      await dialog.locator(".modal-head .close").click();
      // Native close clears [open] before the close handler opens its status popup.
      await page.waitForFunction((dialog) => !dialog.isConnected, element);
      await element.dispose();
    }
  };
  const assertBalances = async (count) => {
    assert.deepEqual(await fixture.snapshot(), {
      orders: count,
      events: count,
      payments: count,
      entries: count,
      revenue: count * 10000,
      quantity: 100 - count,
    });
  };

  await page.goto(fixture.origin + "/pos/");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.locator("[name=identifier]").fill("cashier");
  await page.locator("[name=password]").fill("fixture");
  await page.locator("#login-form [type=submit]").click();
  await orders();
  const originalSession = await page.evaluate((origin) => {
    return JSON.parse(localStorage.getItem("maniac-pos-session-v1:" + origin));
  }, fixture.origin);
  assert(originalSession?.sessionId);

  // Known Wi-Fi loss must preserve the open checkout and must never claim payment.
  await scan();
  await openCheckoutOptions(page);
  await page.locator("#order-table").selectOption("7");
  await page.locator("#order-note").fill("Draf tetap utuh ketika Wi-Fi putus");
  await payment();
  await watchDisplay();
  const beforeOfflineCalls = fixture.calls.filter((call) => call.action).length;
  await context.setOffline(true);
  await page.locator('#connection-status[data-connection-status="offline"]').waitFor();
  await assertScanColor(page.locator("#connection-status strong"), "danger");
  if (await page.locator('dialog[open] button[type="submit"]').isEnabled()) {
    await confirm();
    await page
      .locator("dialog[open] #form-error")
      .filter({ hasText: /koneksi|internet|offline/i })
      .waitFor();
  }
  assert.match(
    await page.locator("#connection-status").innerText(),
    /koneksi|internet|offline/i,
  );
  assert.equal(fixture.calls.filter((call) => call.action).length, beforeOfflineCalls);
  assert.equal(
    await pending(),
    null,
    "Known offline must not start a new financial operation",
  );
  await noSuccess();
  await assertBalances(0);
  assert.equal(
    await page.locator("#order-note").inputValue(),
    "Draf tetap utuh ketika Wi-Fi putus",
  );
  assert.equal(await page.locator("#order-table").inputValue(), "7");
  await context.setOffline(false);
  await page.waitForFunction(
    () =>
      document.querySelector("#connection-status")?.dataset.connectionStatus === "online",
  );
  assert.equal(
    await page.locator("#order-note").inputValue(),
    "Draf tetap utuh ketika Wi-Fi putus",
  );
  await noSuccess();

  // The socket closes before SQL sees the mutation. Retain the full original ID/payload.
  fixture.control.drop = "before";
  fixture.control.failReads = true;
  await confirm();
  await page
    .locator("#confirmation-status")
    .filter({ hasText: /belum pasti|belum terkonfirmasi/i })
    .waitFor();
  const firstPending = await waitPending();
  assert.equal(firstPending.action, "order_create");
  assert.equal(firstPending.payload.note, "Draf tetap utuh ketika Wi-Fi putus");
  assert.equal(firstPending.payload.tableNo, 7);
  assert.equal(firstPending.payload.paid, "20000");
  await noSuccess();
  await assertBalances(0);

  // A read error during reload preserves login and the pending operation.
  await page.reload();
  await page.locator("#auth-retry").waitFor({ state: "visible" });
  assert.equal(await page.locator("#login-form").count(), 0);
  assert.equal((await pending()).id, firstPending.id);
  const restoredSession = await page.evaluate((origin) => {
    return JSON.parse(localStorage.getItem("maniac-pos-session-v1:" + origin));
  }, fixture.origin);
  assert.equal(restoredSession.sessionId, originalSession.sessionId);

  // Closing the tab discards sessionStorage. Durable recovery must still work.
  await page.close();
  fixture.control.drop = "";
  fixture.control.failReads = false;
  page = await newPage();
  await page.goto(fixture.origin + "/pos/");
  await page.locator("#pos-main").waitFor({ state: "visible" });
  assert.equal(await page.locator("#login-form").count(), 0);
  assert.equal((await pending()).id, firstPending.id);
  const recoveredPayload = (await pending()).payload;
  assert.deepEqual(recoveredPayload, firstPending.payload);
  const beforeReplay = fixture.calls.filter(
    (call) => call.action === "order_create",
  ).length;
  const [replayResponse] = await Promise.all([
    page.waitForResponse((response) => {
      const request = response.request();
      if (
        !response.url().endsWith("/rest/v1/rpc/pos_mutate_027") ||
        request.method() !== "POST"
      )
        return false;
      const body = request.postDataJSON();
      return body.action === "order_create" && body.payload?.id === firstPending.id;
    }),
    page.locator("#pos-refresh").click(),
  ]);
  assert.equal(replayResponse.status(), 200);
  const replayState = await replayResponse.json();
  assert(replayState.orders.some((order) => order.id === firstPending.id));
  await waitJournal(false);
  await assertBalances(1);
  const firstCalls = fixture.calls.filter((call) => call.action === "order_create");
  assert(beforeReplay >= 1);
  assert.equal(firstCalls.length, beforeReplay + 1);
  for (const call of firstCalls) {
    assert.equal(call.payload.id, firstPending.id);
    assert.deepEqual(call.payload, firstCalls[0].payload);
  }

  // SQL commits but the reply is lost. Reconciliation must not create another sale.
  await orders();
  await scan();
  await payment();
  await watchDisplay();
  fixture.control.drop = "after";
  fixture.control.failReads = true;
  await confirm();
  await page
    .locator("#confirmation-status")
    .filter({ hasText: /belum pasti|belum terkonfirmasi/i })
    .waitFor();
  const secondPending = await waitPending();
  assert.notEqual(secondPending.id, firstPending.id);
  await noSuccess();
  await assertBalances(2);
  await closeDialogs();
  const beforeReconcile = fixture.calls.filter(
    (call) => call.action === "order_create",
  ).length;
  fixture.control.drop = "";
  fixture.control.failReads = false;
  await page.locator("#pos-refresh").click();
  await waitJournal(false);
  await page.locator('#toast[data-feedback="success"]').waitFor();
  await assertScanColor(page.locator("#toast"), "success");
  await assertBalances(2);
  assert.equal(
    fixture.calls.filter((call) => call.action === "order_create").length,
    beforeReconcile,
  );

  // Reconnect notifications are read-only, preserve draft fields, and never replay money.
  await orders();
  await scan();
  await openCheckoutOptions(page);
  await page.locator("#order-note").fill("Jangan hapus draf saat tersambung kembali");
  await context.setOffline(true);
  await page.locator('#connection-status[data-connection-status="offline"]').waitFor();
  await context.setOffline(false);
  await page.waitForFunction(
    () =>
      document.querySelector("#connection-status")?.dataset.connectionStatus === "online",
  );
  assert.equal(
    await page.locator("#order-note").inputValue(),
    "Jangan hapus draf saat tersambung kembali",
  );
  assert.equal(await page.locator("#order-item-count").innerText(), "1 item");
  assert.equal(
    fixture.calls.filter((call) => call.action === "order_create").length,
    beforeReconcile,
  );
  await assertBalances(2);
  const picker = page.locator('[data-line-discount="0"]');
  assert.equal(await picker.locator("option").count(), 2);
  await picker.selectOption({ label: "Promo kasir · Rp. 2.500,00" });
  assert.match(await page.locator("#order-total").innerText(), /7\.500/);
  assert.equal(
    await page.locator("#order-draft").evaluate((n) => getComputedStyle(n).overflowY),
    "visible",
  );
  // Scanning the same SKU again starts a separately priced row.
  await scan();
  assert.equal(await page.locator(".order-cart-line").count(), 2);
  assert.match(await page.locator("#order-total").innerText(), /17\.500/);
  await page.locator('[data-remove-line="1"]').click();
  await payment();
  await confirm();
  await page.waitForFunction(
    () => document.querySelector("#order-item-count")?.textContent === "0 item",
  );
  assert.deepEqual(await fixture.snapshot(), {
    orders: 3,
    events: 3,
    payments: 3,
    entries: 3,
    revenue: 27500,
    quantity: 97,
  });
  await closeDialogs();
  await page.locator("#order-scan").fill(fixture.weightBarcode);
  await page.locator("#order-scan").press("Enter");
  await picker.selectOption({ label: "Wrap timbang · Rp. 10.000,00/kg" });
  await page
    .locator(".order-cart-copy")
    .filter({ hasText: /3,412 kg × Rp\.\s*125\.000,00\/kg/ })
    .waitFor();
  assert.match(await page.locator("#order-total").innerText(), /426\.500/);
  assert.match(await page.locator("#order-discount-amount").innerText(), /34\.120/);
  for (const selector of ["#order-table", "#order-discount", "[data-member-search]"]) {
    assert.equal(await page.locator(selector).isVisible(), true, selector);
  }
  await scan();
  const drink = page.locator(".order-cart-line").filter({ hasText: "Air Uji Koneksi" });
  const fruit = page.locator(".order-cart-line").filter({ hasText: "Durian Bawor" });
  const drinkPromo = drink.getByRole("combobox", {
    name: /Diskon untuk Air Uji Koneksi/,
  });
  await drinkPromo.click();
  await page.getByRole("option", { name: "Promo kasir · Rp. 2.500,00" }).click();
  assert.match(await drink.locator(".order-line-amount b").innerText(), /7\.500/);
  assert.match(await fruit.locator(".order-line-amount b").innerText(), /426\.500/);
  assert.match(await page.locator("#order-total").innerText(), /434\.000/);
  assert.match(await page.locator("#order-discount-amount").innerText(), /36\.620/);
  await drinkPromo.click();
  await page.getByRole("option", { name: "Tanpa diskon", exact: true }).click();
  assert.match(await page.locator("#order-total").innerText(), /436\.500/);
  await drink.locator("[data-remove-line]").click();
  assert.match(await page.locator("#order-total").innerText(), /426\.500/);
  assert.equal(
    await page
      .locator("#order-discount option")
      .filter({ hasText: "Wrap timbang" })
      .count(),
    0,
  );
  await page.locator("#save-order").click();
  await page.locator('dialog[open] [name="payment"]').selectOption("Tunai");
  await page.locator('dialog[open] [name="paid"]').fill("426500");
  await page.getByRole("button", { name: "Lanjut", exact: true }).click();
  await page
    .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
    .waitFor();
  await confirm();
  await page.waitForFunction(
    () => document.querySelector("#order-item-count")?.textContent === "0 item",
  );
  assert.equal((await fixture.snapshot()).revenue, 454000);
  await closeDialogs();
  const feedback = page.locator("#order-scan-status");
  await page.locator("#order-scan").fill(fixture.weightBarcode);
  await page.locator("#order-scan").press("Enter");
  await feedback.filter({ hasText: "Buah sudah berstatus Terjual." }).waitFor();
  await assertScanColor(feedback, "danger");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await assertScanColor(feedback, "danger");
  assert.equal(await page.locator("#order-item-count").textContent(), "0 item");
  await scan();
  await assertScanColor(feedback, "success");
  assert.deepEqual(fixture.errors, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS active POS connection recovery: real HTTP + current PGlite chain, actual browser offline, barcode/draft preserved, offline writes blocked, no premature paid display, lost-before-commit durable reload/new-tab recovery with unchanged ID, lost-after-commit reconciliation, exactly-once order/stock/money/shift, saved login and read-only reconnect.",
  );
} catch (error) {
  console.error("Connection recovery failure", {
    calls: fixture.calls.filter((call) => call.action),
    backendErrors: fixture.errors,
    page: await page
      ?.evaluate(() => ({
        error: document.querySelector("dialog[open] #form-error")?.textContent,
        confirmation: document.querySelector("#confirmation-status")?.textContent,
        connection: document.querySelector("#connection-status")?.textContent,
      }))
      .catch(() => null),
  });
  throw error;
} finally {
  await browser?.close();
  await fixture.close();
}
