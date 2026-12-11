import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";

const fixture = await connectionRecoveryFixture({
  cashRounding: true,
  deferCashRoundingUpgrade: true,
  salePrice: 512321,
});
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    localStorage.setItem(
      "maniac-pos-devices-v1",
      JSON.stringify({ printer: { autoPrint: false, copies: 2 } }),
    );
    window.roundingPrints = [];
    new MutationObserver(() => {
      for (const frame of document.querySelectorAll('iframe[title="Cetak struk"]')) {
        if (frame.dataset.roundingWatched) continue;
        frame.dataset.roundingWatched = "true";
        frame.contentWindow.print = () =>
          window.roundingPrints.push(frame.contentDocument.body.textContent);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);
  const records = () =>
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
  const until = async (predicate, message) => {
    const deadline = performance.now() + 15000;
    while (!(await predicate())) {
      if (performance.now() > deadline) throw Error(message);
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
  };
  const synced = (count) =>
    until(async () => {
      const rows = await records();
      return rows.length === count && rows.every((row) => row.status === "synced");
    }, `Expected ${count} confirmed payments`);
  const closeDialogs = async () => {
    for (
      let count = 0;
      count < 4 && (await page.locator("dialog[open]").count());
      count++
    ) {
      const dialog = page.locator("dialog[open]").last();
      const handle = await dialog.elementHandle();
      await dialog.locator(".modal-head .close").click();
      await page.waitForFunction((node) => !node.isConnected, handle);
      await handle.dispose();
    }
  };
  const openPos = async () => {
    await page.locator("#pos-main").waitFor();
    await openSidebar(page);
    const button = page.locator('#pos-navigation [data-view="orders"]');
    const group = button.locator("xpath=ancestor::details");
    if ((await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
    await page.locator("#order-scan").waitFor();
  };
  const paymentForm = async () => {
    await closeDialogs();
    await page.locator("#order-tab-cashier").click();
    await page.locator("#order-scan").fill(fixture.barcode);
    await page.locator("#order-scan").press("Enter");
    await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
    await page.locator("#save-order").click();
    await page.locator('dialog[open] [name="payment"]').waitFor();
    return page.locator("dialog[open]");
  };
  const confirm = async (count) => {
    await page.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();
    await page
      .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
      .waitFor();
    await page.locator('dialog[open] button[type="submit"]').click();
    await page.locator("#result-receipt").click();
    await page.locator("dialog[open] .receipt-print").waitFor();
    await until(
      async () => (await records()).length === count,
      "Payment was not saved locally",
    );
    return (await records()).at(-1);
  };

  await page.goto(fixture.origin + "/pos/");
  await page.locator("#login-form").waitFor();
  await page.locator("[name=identifier]").fill("cashier");
  await page.locator("[name=password]").fill("fixture");
  await page.locator("#login-form [type=submit]").click();
  await openPos();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  // A payment accepted before the database upgrade keeps its exact original total.
  fixture.control.holdCheckouts = true;
  let form = await paymentForm();
  await form.locator('[name="payment"]').selectOption("Tunai");
  assert.match(await form.locator("[data-payment-total]").innerText(), /512\.321/);
  assert.equal(await form.locator("[data-cash-rounding]").isVisible(), false);
  await form.locator('[name="paid"]').fill("600000");
  assert.match(await form.locator("#payment-change").innerText(), /87\.679/);
  const legacy = await confirm(1);
  assert.equal(legacy.order.total, 512321);
  assert.equal(Object.hasOwn(legacy.payload, "cashDown500"), false);
  assert.equal((await fixture.snapshot()).orders, 0);
  await fixture.applyCashRoundingUpgrade();
  const upgraded = await page.waitForResponse(async (response) => {
    if (!response.url().endsWith("/pos_read") || !response.ok()) return false;
    return (await response.json()).cashRoundingVersion === 153;
  });
  await upgraded.finished();
  fixture.releaseCheckouts();
  await synced(1);
  assert.deepEqual((await records())[0].payload, legacy.payload);
  assert.equal((await fixture.cashSnapshot()).orders[0].total, 512321);

  // Switching payment methods changes only the final cash amount after promos.
  form = await paymentForm();
  await form.locator('[name="payment"]').selectOption("Tunai");
  assert.match(await form.locator("[data-payment-total]").innerText(), /512\.000/);
  assert.match(await form.locator("[data-cash-rounding]").innerText(), /321/);
  await form.locator('[name="payment"]').selectOption("QRIS");
  assert.match(await form.locator("[data-payment-total]").innerText(), /512\.321/);
  assert.equal(await form.locator("[data-cash-rounding]").isVisible(), false);
  assert.equal(
    await form.locator('[name="paid"]').evaluate((input) => input.value),
    "512321",
    "The submitted noncash amount must retain the exact total",
  );
  await form.locator('[name="payment"]').selectOption("Tunai");
  await form.locator('[name="paid"]').fill("600000");
  assert.match(await form.locator("#payment-change").innerText(), /88\.000/);
  fixture.control.holdCheckouts = true;
  const cash = await confirm(2);
  assert.equal(cash.payload.cashDown500, true);
  assert.equal(cash.order.total, 512000);
  assert.equal(cash.order.cash_rounding, -321);
  assert.equal(cash.order.cash_rounding_rule, "down500");
  assert.match(
    await page.locator("dialog[open] .receipt-print").innerText(),
    /Pembulatan/,
  );
  await page.locator("#print-order").click();
  await page.waitForFunction(() => window.roundingPrints.length === 1);
  const printed = await page.evaluate(() => window.roundingPrints[0]);
  assert.match(printed, /SALINAN PELANGGAN/);
  assert.match(printed, /ARSIP KASIR/);
  assert.equal((printed.match(/Pembulatan/g) || []).length, 2);
  assert.equal((await records()).length, 2, "Reprinting must not save another payment");

  // A committed payment loses its response, then survives reload with the same ID.
  fixture.control.drop = "after";
  fixture.control.failReads = true;
  fixture.releaseCheckouts();
  await until(
    async () => (await fixture.snapshot()).orders === 2,
    "Cash payment did not reach SQL",
  );
  await page.reload();
  await openPos();
  assert.deepEqual(
    (await records()).find((row) => row.id === cash.id).payload,
    cash.payload,
  );
  fixture.control.drop = "";
  fixture.control.failReads = false;
  await context.setOffline(true);
  await context.setOffline(false);
  await synced(2);
  const attempts = fixture.calls.filter(
    (call) => call.action === "order_create" && call.payload.id === cash.id,
  );
  assert(attempts.length >= 2);
  for (const attempt of attempts) assert.deepEqual(attempt.payload, cash.payload);

  // A new noncash payment still charges the exact unrounded amount.
  form = await paymentForm();
  await form.locator('[name="payment"]').selectOption("QRIS");
  await form.locator('[name="paymentConfirmed"]').check();
  const noncash = await confirm(3);
  assert.equal(noncash.order.total, 512321);
  assert.equal(Object.hasOwn(noncash.payload, "cashDown500"), false);
  await synced(3);
  assert.deepEqual(await fixture.snapshot(), {
    orders: 3,
    events: 3,
    payments: 3,
    entries: 3,
    revenue: 1536642,
    quantity: 97,
  });
  const saved = await fixture.cashSnapshot();
  assert.equal(saved.orders.find((row) => row.id === cash.id).cash_rounding, -321);
  assert.equal(saved.shift.summary.expectedCash, 1024321);
  assert.equal(saved.shift.summary.qrisSales, 512321);
  await closeDialogs();
  await page.locator(".shift-more summary").click();
  await page.locator("[data-settlement-store]").click();
  const recap = page.locator("dialog[open] .receipt-print");
  await recap.waitFor();
  await until(
    async () => !(await recap.innerText()).includes("SEMENTARA"),
    "Recap did not confirm current data",
  );
  const text = await recap.innerText();
  assert.match(text, /Pembulatan/);
  assert.match(text, /321/);
  assert.match(text, /1\.536\.642/);
  assert.deepEqual(errors, []);
  assert.deepEqual(fixture.errors, []);
  console.log(
    "PASS cash rounding browser: live 152→153 upgrade preserves old pending total; cash 512321→512000/change88000, noncash exact, two-copy receipt and recap, lost-response/reload exact replay, one stock/cash booking per payment and correct drawer.",
  );
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  if (page)
    console.error("Cash rounding browser failure", {
      dialogs: await page.locator("dialog[open]").allTextContents(),
      toast: await page.locator("#toast").textContent(),
      calls: fixture.calls.slice(-5).map(({ rpc, action }) => ({ rpc, action })),
    });
  throw error;
} finally {
  await browser?.close();
  await fixture.close();
}
