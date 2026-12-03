import assert from "node:assert/strict";
import { chromium } from "playwright";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";

const fixture = await connectionRecoveryFixture({ operationEpoch: true });
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      "maniac-pos-devices-v1",
      JSON.stringify({ printer: { autoPrint: false } }),
    ),
  );
  await page.goto(fixture.origin + "/pos/");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.locator("[name=identifier]").fill("cashier");
  await page.locator("[name=password]").fill("fixture");
  await page.locator('#login-form [type="submit"]').click();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  const original = await page.evaluate(async (epoch) => {
    const retry = await import("/pos/retry.mjs");
    return retry.withRetryLock(() =>
      retry.prepareRetry(
        "order_create",
        {
          id: crypto.randomUUID(),
          storeId: "old-branch",
          paid: 50000,
          lines: [{ barcode: "000013007", productId: "preserved-sku", qty: 1 }],
        },
        { dataEpoch: epoch },
      ),
    );
  }, fixture.epoch);
  const epoch = await fixture.rotateEpoch();
  await page.reload();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await page
    .locator('#connection-status[data-connection-status="reset-archive"]')
    .waitFor();
  const archived = await page.evaluate(async () => {
    const retry = await import("/pos/retry.mjs");
    return { pending: retry.pendingRetry(), archive: retry.resetRetryArchive() };
  });
  assert.equal(archived.pending, null);
  assert.equal(archived.archive.length, 1);
  assert.deepEqual(archived.archive[0].payload, original);
  assert.equal(archived.archive[0].resetEpoch, epoch);
  assert.equal(
    fixture.calls.filter((call) => call.action === "order_create").length,
    0,
    "Recovery must never dispatch the old payment",
  );
  await page.locator("#review-reset-archive").click();
  await page
    .getByRole("heading", { name: "Catatan sebelum reset", exact: true })
    .waitFor();
  assert.match(await page.locator("dialog[open]").innerText(), /tidak dikirim kembali/);
  await page.locator("dialog[open] .modal-head .close").click();
  await openSidebar(page);
  const orders = page.locator('#pos-navigation [data-view="orders"]');
  const group = orders.locator("xpath=ancestor::details");
  if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  await orders.click();
  await page.locator("#order-scan").waitFor({ state: "visible" });
  assert(
    await page.locator("#order-scan").isEnabled(),
    "Archived old data must not block new work",
  );
  await page.locator("#order-scan").fill(fixture.barcode);
  await page.locator("#order-scan").press("Enter");
  await page.locator("#order-draft").filter({ hasText: "Air Uji Koneksi" }).waitFor();
  await page.locator("#save-order").click();
  await page.locator('dialog[open] select[name="payment"]').selectOption("Tunai");
  await page.locator('dialog[open] [name="paid"]').fill("10000");
  await page.getByRole("button", { name: "Lanjut konfirmasi", exact: true }).click();
  await page
    .getByRole("heading", { name: "Konfirmasi pembayaran", exact: true })
    .waitFor();
  await page.locator('dialog[open] button[type="submit"]').click();
  await page.locator(".checkout-result.is-success").waitFor();
  const writes = fixture.calls.filter((call) => call.action === "order_create");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].payload.dataEpoch, epoch);
  assert.notEqual(writes[0].payload.id, original.id);
  assert.equal((await fixture.snapshot()).orders, 1);
  assert.deepEqual(errors, []);
  assert.deepEqual(fixture.errors, []);
  console.log(
    "PASS reset epoch: old payment retained and visible, never replayed, new sale uses current dataset.",
  );
} finally {
  await browser?.close();
  await fixture.close();
}
