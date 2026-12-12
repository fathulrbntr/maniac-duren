import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { fixture } from "./stock-demo-fixture.mjs";
import { createStockDemo } from "../pos/demo/stock-demo.mjs";
import { rejectReportFixture } from "./reject-report-fixture.mjs";
const state = { ...createStockDemo(fixture().state), ...rejectReportFixture() };
delete state.stockDemo;
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } }),
    errors = [],
    mutations = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const u = new URL(route.request().url()),
      reply = (json) => route.fulfill({ json });
    if (u.pathname === "/api/pos-config")
      return reply({
        configured: true,
        url: "https://test.invalid/backend",
        key: "fixture",
      });
    if (u.pathname === "/api/pos-login")
      return reply({
        access_token: "fixture",
        refresh_token: "fixture",
        expires_in: 3600,
        user: { id: state.me.id },
      });
    if (u.pathname.endsWith("/pos_read")) return reply(state);
    if (u.pathname.includes("/rpc/")) {
      mutations.push(u.pathname);
      return route.fulfill({ status: 400, json: { message: "Unexpected write" } });
    }
    const file = path.join(
      process.cwd(),
      "dist",
      u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname,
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
  await page.locator("[name=identifier]").fill("owner");
  await page.locator("[name=password]").fill("fixture");
  await page.locator("#login-form [type=submit]").click();
  await page.locator("#pos-navigation [data-view=reports]").click();
  await page.locator('[data-report-tab="stock"]').click();
  if (
    (await page.locator("#report-filter-toggle").getAttribute("aria-expanded")) ===
    "false"
  )
    await page.locator("#report-filter-toggle").click();
  await page.locator("#report-period").selectOption("custom");
  await page.locator("#report-from").fill("2026-10-01");
  await page.locator("#report-to").fill("2026-10-31");
  await page.locator("#report-to").press("Tab");
  await page.locator("#report-filter-apply").click();
  const row = page
    .locator("#report-result > section table tbody tr")
    .filter({ hasText: "Durian Monthong" });
  assert.equal(await row.locator("td").nth(3).innerText(), "500");
  assert.equal(await row.locator("td").nth(4).innerText(), "30,24");
  assert.equal(await row.locator("td").nth(5).innerText(), "400");
  assert.equal(await row.locator("td").nth(10).innerText(), "69,76");
  const groups = page.locator("#report-result [data-source-group]");
  const events = [];
  for (const group of await groups.all()) {
    await group.click();
    const source = page.locator("dialog.report-document[open]");
    events.push(...(await source.locator("tbody tr td:nth-child(2)").allTextContents()));
    await source.locator(".modal-head .close").click();
  }
  assert.equal(events.length, 11);
  for (const [name, count] of [
    ["Ditandai reject (stok asal)", 1],
    ["Reject dipakai untuk olahan", 1],
    ["Hasil olahan reject", 3],
  ])
    assert.equal(events.filter((value) => value === name).length, count);
  await page.screenshot({ path: "../reject-report-086-desktop.png", fullPage: true });
  const downloaded = page.waitForEvent("download");
  await page.locator("#report-excel").click();
  const download = await downloaded;
  const bytes = fs.readFileSync(await download.path());
  assert(bytes.includes(Buffer.from("<v>400</v>")));
  assert(!bytes.includes(Buffer.from("<v>800</v>")));
  const popupWait = page.waitForEvent("popup");
  await page.locator("#report-pdf").click();
  const print = await popupWait;
  await print.waitForLoadState("domcontentloaded");
  assert.match(await print.locator("body").innerText(), /Reject dipakai untuk olahan/);
  assert.equal(await print.locator("td").filter({ hasText: /^800$/ }).count(), 0);
  await print.close();
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await page.keyboard.press("Escape");
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `overflow ${width}`,
    );
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(mutations, []);
  console.log(
    "PASS reject report browser: shipped app, 400 kg single count, 69.76 kg balance, 11 journal rows with stages, Excel/PDF corrected, desktop/mobile, no mutation RPCs",
  );
} finally {
  await browser.close();
}
