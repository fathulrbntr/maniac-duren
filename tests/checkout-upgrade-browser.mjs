import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { openCheckoutOptions } from "./helpers/browser-checkout.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";

let fixture, browser, page;
const errors = [];
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const newPage = async (context) => {
    const target = await context.newPage();
    target.setDefaultTimeout(15000);
    target.on("pageerror", (error) => errors.push(error.message));
    await acceptConfirmations(target);
    return target;
  };
  const navigate = async (view) => {
    await openSidebar(page);
    const button = page.locator(`#pos-navigation [data-view="${view}"]`);
    const group = button.locator("xpath=ancestor::details");
    if ((await group.count()) && (await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
  };
  const login = async (role) => {
    await page.goto(fixture.origin + "/pos/");
    await page.locator("#login-form").waitFor({ state: "visible" });
    await page.locator("[name=identifier]").fill(role);
    await page.locator("[name=password]").fill("fixture");
    await page.locator("#login-form [type=submit]").click();
    await page.locator("#pos-main").waitFor({ state: "visible" });
  };
  const journal = () =>
    page.evaluate(async () => (await import("/pos/retry.mjs")).pendingRetry());
  const waitJournal = async (pending) => {
    const retry = await page.evaluateHandle(() => import("/pos/retry.mjs"));
    try {
      await page.waitForFunction(
        ({ retry, pending }) => !!retry.pendingRetry() === pending,
        { retry, pending },
      );
    } finally {
      await retry.dispose();
    }
  };

  fixture = await connectionRecoveryFixture({
    checkoutOutbox: true,
    deferCheckoutUpgrade: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    localStorage.setItem(
      "maniac-pos-devices-v1",
      JSON.stringify({ printer: { autoPrint: false } }),
    );
  });
  page = await newPage(context);
  await login("cashier");
  await navigate("orders");
  await page.locator("#order-scan").fill(fixture.barcode);
  await page.locator("#order-scan").press("Enter");
  await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
  await openCheckoutOptions(page);
  await page.locator("#order-note").fill("Pembayaran sebelum pembaruan kasir");
  await page.locator("#save-order").click();
  await page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
  await page.locator('dialog[open] [name="paid"]').fill("20000");
  await page.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();

  // Start on patch 148. The original online request has an unknown result and
  // must retain its existing dispatcher and exact body through the upgrade.
  fixture.control.drop = "before";
  fixture.control.failReads = true;
  await page.locator('dialog[open] button[type="submit"]').click();
  await page
    .locator("#confirmation-status")
    .filter({ hasText: /belum pasti|belum terkonfirmasi/i })
    .waitFor();
  await waitJournal(true);
  const pending = await journal();
  assert.equal(pending.action, "order_create");
  assert.equal(pending.payload.dataEpoch, fixture.epoch);
  assert.equal(pending.payload.checkoutTerminalId, undefined);
  assert.equal((await fixture.snapshot()).orders, 0);
  await page.close();

  await fixture.applyCheckoutUpgrade();
  fixture.control.drop = "";
  fixture.control.failReads = false;
  page = await newPage(context);
  const [upgradedRead] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/rest/v1/rpc/pos_read")),
    page.goto(fixture.origin + "/pos/"),
  ]);
  assert.equal((await upgradedRead.json()).checkoutVersion, 149);
  await page.locator("#pos-main").waitFor({ state: "visible" });
  assert.deepEqual((await journal()).payload, pending.payload);
  assert.equal(
    fixture.calls.filter((call) => call.action === "checkout_terminal_claim").length,
    0,
    "A legacy payment must be resolved before a device claims the outlet",
  );
  const [replayed] = await Promise.all([
    page.waitForResponse((response) => {
      if (!response.url().endsWith("/rest/v1/rpc/pos_mutate_027")) return false;
      const body = response.request().postDataJSON();
      return body.action === pending.action && body.payload.id === pending.id;
    }),
    page.locator("#recover-pending").click(),
  ]);
  assert.equal(replayed.status(), 200);
  await waitJournal(false);
  assert.deepEqual(await fixture.snapshot(), {
    orders: 1,
    events: 1,
    payments: 1,
    entries: 1,
    revenue: 10000,
    quantity: 99,
  });
  const retries = fixture.calls.filter((call) => call.action === pending.action);
  assert(retries.length >= 2);
  for (const call of retries) {
    assert.equal(call.rpc, "pos_mutate_027");
    assert.deepEqual(call.payload, pending.payload);
  }
  assert.equal(
    fixture.calls.filter((call) => call.rpc === "pos_checkout_commit").length,
    0,
  );
  await context.close();
  await fixture.close();
  fixture = null;

  // Durable local storage is required for a new checkout, but its absence must
  // not disable unrelated online administration on a supported server.
  fixture = await connectionRecoveryFixture({ checkoutOutbox: true, loginRole: "owner" });
  const admin = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await admin.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined });
  });
  page = await newPage(admin);
  await login("owner");
  assert.equal(await page.evaluate(() => typeof indexedDB), "undefined");
  await openSidebar(page);
  const backoffice = page.locator('[data-workspace="backoffice"]');
  if ((await backoffice.getAttribute("aria-pressed")) !== "true")
    await backoffice.click();
  const openPayments = async () => {
    await navigate("payments");
    await page.locator("#office-branch").selectOption(fixture.store);
    await page.locator("[data-open-page-editor=payment-settings-form]").click();
    await page.locator("#payment-settings-form").waitFor({ state: "visible" });
  };
  await openPayments();
  await page.locator('[data-group="card"]').check();
  await page.locator('[data-method="debit_bca"]').check();
  await page.locator('[data-payment-edit="debit_bca"]').click();
  await page.locator('dialog[open] [name="accountName"]').fill("Pemilik Uji Penyimpanan");
  await page.locator('dialog[open] [name="accountNumber"]').fill("0012345678");
  await page.locator('.payment-detail-dialog button[type="submit"]').click();
  const [saved] = await Promise.all([
    page.waitForResponse((response) =>
      response.url().endsWith("/rest/v1/rpc/pos_payment_settings_save"),
    ),
    page.locator('#payment-settings-form button[type="submit"]').click(),
  ]);
  assert.equal(saved.status(), 200);
  const savedState = await saved.json();
  const method = savedState.paymentSettings.find(
    (entry) => entry.storeId === fixture.store,
  ).config.methods.debit_bca;
  assert.equal(method.enabled, true);
  assert.equal(method.accountNumber, "0012345678");
  await page
    .locator("#toast")
    .filter({ hasText: "Metode pembayaran outlet disimpan." })
    .waitFor();
  await page.reload();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await openPayments();
  assert.equal(await page.locator('[data-method="debit_bca"]').isChecked(), true);
  assert.match(
    await page.locator('[data-method-info="debit_bca"]').innerText(),
    /0012345678/,
  );
  assert.equal((await fixture.snapshot()).orders, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS checkout upgrade: pre-149 ambiguous payment survives closed-tab upgrade, replays original online body/ID exactly once without terminal preemption; online owner settings persist and reload with IndexedDB unavailable.",
  );
} catch (error) {
  fs.mkdirSync("test-results/checkout-upgrade", { recursive: true });
  if (page && !page.isClosed()) {
    await page.screenshot({ path: "test-results/checkout-upgrade/failure.png" });
    fs.writeFileSync(
      "test-results/checkout-upgrade/failure.txt",
      await page.locator("body").innerText(),
    );
  }
  throw error;
} finally {
  await browser?.close();
  await fixture?.close();
}
