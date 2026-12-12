import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { selectOrderTab } from "./helpers/browser-order-tabs.mjs";
import { fixture } from "./stock-demo-fixture.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
const root = process.cwd(),
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }),
    errors = [];
  page.on("pageerror", (x) => errors.push(x.message));
  await acceptConfirmations(page);
  const styles = [
    ...fs
      .readFileSync("dist/pos/index.html", "utf8")
      .matchAll(/<link rel="stylesheet" href="([^"]+)"[^>]*>/g),
  ]
    .map((x) => `<link rel="stylesheet" href="/pos/${x[1]}">`)
    .join("");
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (u.pathname === "/fixture")
      return r.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html data-theme="dark"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}<style>body{padding:20px}main{margin:0!important;padding:0!important;width:100%;min-width:0}</style><body><main></main><p id="toast"></p></body></html>`,
      });
    const file = path.join(root, "dist", u.pathname);
    if (!fs.existsSync(file)) return r.fulfill({ status: 404, body: "" });
    return r.fulfill({
      body: fs.readFileSync(file),
      contentType: file.endsWith(".css")
        ? "text/css"
        : file.endsWith(".png")
          ? "image/png"
          : "text/javascript",
    });
  });
  await page.goto("https://test.invalid/fixture");
  await page.evaluate(async (initialFixture) => {
    const { createStockDemo, applyStockDemoAction: apply } =
        await import("/pos/stock-demo.mjs?v=83"),
      { readShiftsDemo } = await import("/pos/cashier-shifts.mjs?v=83"),
      ui = await import("/pos/cashier-shifts-ui.mjs?v=83"),
      ops = await import("/pos/operations-ui.mjs?v=83"),
      { installMoneyInputs } = await import("/pos/money-input.mjs?v=83"),
      { saveDeviceSettings, defaultDeviceSettings } =
        await import("/pos/device-settings.mjs?v=58");
    installMoneyInputs();
    const settings = defaultDeviceSettings();
    settings.printer.autoPrint = false;
    saveDeviceSettings(settings);
    window.f = initialFixture;
    f.state.me.name = "Siti <Kasir>";
    window.state = createStockDemo(f.state);
    window.view = "shifts";
    window.posted = [];
    window.apply = apply;
    window.ctx = {
      getState: () => state,
      readShifts: async (filters) => {
        if (!filters.shiftId) window.shiftListPeriod = [filters.from, filters.to];
        return readShiftsDemo(state, filters);
      },
      refresh: async () => {},
      render: () => window.render(),
      toast: (x) => (document.querySelector("#toast").textContent = x),
      mutate: async (action, payload) => {
        state = apply(state, action, payload);
        posted.push({ action, payload });
        return true;
      },
      modal: (title, body, label = "Simpan") => {
        const d = document.createElement("dialog");
        d.className = "modal";
        d.innerHTML = `<div class="modal-head"><h2>${title}</h2><button type="button" class="close">×</button></div><form>${body}<p id="form-error" class="error"></p><div class="modal-actions"><button type="button" class="close">Batal</button><button type="submit" class="primary">${label}</button></div></form>`;
        document.body.append(d);
        d.querySelectorAll(".close").forEach((b) => (b.onclick = () => d.close()));
        d.onclose = () => d.remove();
        d.showModal();
        return d;
      },
    };
    window.render = () => {
      document.querySelector("main").innerHTML =
        view === "shifts"
          ? ui.shiftsPage(state, f.store)
          : ui.shiftBanner(state, f.store) + ops.opsPage("orders", state, f.store);
      if (view === "shifts") ui.bindShiftsPage(ctx, f.store);
      else {
        ui.bindShiftBanner(ctx, f.store);
        ops.bindOps("orders", state, f.store, ctx);
      }
    };
    render();
  }, fixture());
  await page.locator("[data-shift-open]").click();
  await page.locator("[name=openingCash]").fill("100000");
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator(".shift-card").waitFor();
  assert.match(await page.locator(".shift-card").innerText(), /Siti <Kasir>/);
  assert.equal(await page.locator(".shift-card kasir").count(), 0);
  await page.evaluate(() => {
    view = "orders";
    render();
  });
  const product = await page.evaluate(() => f.water.id);
  await page.locator(`[data-menu-key="product:${product}"]`).click();
  assert.equal(await page.locator("#save-order").isDisabled(), false);
  await page.locator("#save-order").click();
  await page.locator("[name=paid]").fill("200000");
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("#result-receipt").click();
  assert.match(await page.locator(".receipt-print").innerText(), /Kasir: Siti <Kasir>/);
  assert.equal(await page.locator(".receipt-print kasir").count(), 0);
  const receipt = page.locator("dialog.receipt-dialog[open]");
  assert.deepEqual(await receipt.locator(".modal-actions button").allTextContents(), [
    "Cetak struk",
  ]);
  assert.equal(await receipt.locator("button.close").count(), 1);
  await receipt.locator(".modal-actions #print-order").click();
  const printedReceipts = page
    .frameLocator('iframe[title="Cetak struk"]')
    .locator(".receipt-print");
  await printedReceipts.first().waitFor();
  const printedText = await printedReceipts.allTextContents();
  assert.equal(printedText.length, 2);
  for (const text of printedText) assert.match(text, /Kasir: Siti <Kasir>/);
  assert.match(printedText[0], /SALINAN PELANGGAN/);
  assert.match(printedText[1], /ARSIP KASIR/);
  await receipt.locator(".modal-head .close").click();
  await selectOrderTab(page, "transactions");
  assert.match(
    await page.locator("#order-panel-transactions .order-queue").innerText(),
    /Kasir: Siti <Kasir>/,
  );
  await page.evaluate(() => {
    view = "shifts";
    render();
  });
  assert.match(await page.locator(".shift-card").innerText(), /250.000/);
  assert.deepEqual(await page.locator(".shifts-page [role=tab]").allTextContents(), [
    "Aktif",
    "Riwayat",
  ]);
  const day = await page.evaluate(() =>
    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }),
  );
  // Layout and theme checks use real existing CSS and responsive dialog controls.
  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `page overflow at ${width}`,
    );
  }
  await page.setViewportSize({ width: 390, height: 1000 });
  await page.screenshot({ path: "../cashier-shifts-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: "../cashier-shifts-desktop.png", fullPage: true });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.screenshot({ path: "../cashier-shifts-light.png", fullPage: true });
  await page.locator("[data-shift-banner] [data-shift-close]").click();
  await page.locator("[name=closingCash]").fill("249000");
  await page.locator("dialog[open] [type=submit]").click();
  assert.equal(
    await page.evaluate(
      () => posted.filter((x) => x.action === "cashier_shift_close").length,
    ),
    0,
    "difference requires note",
  );
  await page.locator("dialog[open] [name=note]").fill("Selisih seribu saat hitung laci");
  // Another checkout while counting invalidates the revision and requires recount.
  await page.evaluate(() => {
    state = apply(state, "order_create", {
      id: crypto.randomUUID(),
      storeId: f.store,
      date: new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }),
      payment: "Tunai",
      paid: 150000,
      lines: [{ productId: f.water.id, qty: 1, price: 150000 }],
    });
  });
  await page.locator("dialog[open] [type=submit]").click();
  assert.match(await page.locator("#form-error").innerText(), /Transaksi berubah/);
  await page.locator("[data-recount]").click();
  assert.equal(
    await page.locator("[name=closingCash]").inputValue(),
    "249.000,00",
    "recount keeps entered cash",
  );
  await page.locator("[name=closingCash]").fill("400000");
  await page.locator("dialog[open] [name=note]").fill("");
  await page.setViewportSize({ width: 390, height: 1000 });
  assert(
    await page
      .locator(".shift-dialog")
      .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
  );
  await page.screenshot({ path: "../cashier-shifts-close-mobile.png", fullPage: true });
  await page.locator("dialog[open] [type=submit]").click();
  await page.locator("[data-shift-open]").waitFor();
  await page.getByRole("tab", { name: "Riwayat", exact: true }).click();
  const monthStart = day.slice(0, 8) + "01";
  assert.deepEqual(await page.evaluate(() => window.shiftListPeriod), [monthStart, day]);
  assert.equal(
    await page.locator("[data-shift-filters] [name=from]").inputValue(),
    monthStart,
  );
  assert.equal(await page.locator("[data-shift-filters] [name=to]").inputValue(), day);
  await page.locator("#shift-panel-history [data-shift-detail]").click();
  assert.match(await page.locator(".shift-detail-dialog").innerText(), /Kas aktual/);
  const shift = page.locator("dialog.shift-detail-dialog[open]");
  const transactions = shift.getByRole("tab", { name: "Transaksi" });
  await transactions.click();
  await page.locator("dialog[open] [data-shift-receipt]").first().click();
  assert.match(await page.locator(".receipt-print").innerText(), /Kasir: Siti <Kasir>/);
  await receipt.locator(".modal-head .close").click();
  assert.equal(await transactions.getAttribute("aria-selected"), "true");
  assert.equal(await shift.locator("[data-shift-receipt]:focus").count(), 1);
  await shift.locator(".modal-head .close").click();
  await page.evaluate(() => {
    state.me.name = "Nama diubah";
    view = "orders";
    render();
  });
  await selectOrderTab(page, "cashier");
  await page.locator(`[data-menu-key="product:${product}"]`).click();
  assert.equal(
    await page.locator("#save-order").isDisabled(),
    true,
    "payment disabled after close",
  );
  assert.deepEqual(errors, []);
  assert.equal(
    await page.evaluate(
      () => posted.filter((x) => x.action === "cashier_shift_open").length,
    ),
    1,
  );
  assert.equal(
    await page.evaluate(
      () => posted.filter((x) => x.action === "cashier_shift_close").length,
    ),
    1,
  );
  console.log(
    "PASS browser: open shift, checkout, escaped cashier on queue/receipt/reprint, logs, cash difference, stale closure/recount, closed payment gate, dark/light and 360/390/1440 layouts",
  );
} finally {
  await browser.close();
}
