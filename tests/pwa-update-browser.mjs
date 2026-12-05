import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { offlineShell } from "../scripts/lib/public-build.mjs";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

const files = new Map(
  fs
    .readdirSync("dist", { recursive: true })
    .filter((name) => fs.statSync(path.join("dist", name)).isFile())
    .map((name) => [
      name.replaceAll("\\", "/"),
      fs.readFileSync(path.join("dist", name)),
    ]),
);
const html = files.get("pos/index.html").toString();
const marker = "pos/product-search-select.css";
const requests = new Map();
function publish(version) {
  files.set(
    "pos/index.html",
    Buffer.from(html.replace("<html lang=", `<html data-release="${version}" lang=`)),
  );
  files.set(marker, Buffer.from(`/* release ${version} */`));
  files.set("pos/shell-assets.js", Buffer.from(offlineShell(files).source));
  requests.clear();
}
publish(1);
const fixture = await connectionRecoveryFixture({
  checkoutOnline: true,
  staticAsset(name) {
    requests.set(name, (requests.get(name) || 0) + 1);
    return files.get(name);
  },
});
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const busy = await context.newPage();
  await busy.goto(fixture.origin + "/pos/");
  await busy.locator("#login-form").waitFor();
  await busy.waitForFunction(() => !!navigator.serviceWorker.controller);
  await busy.locator("[name=identifier]").fill("cashier");
  await busy.locator("[name=password]").fill("fixture");
  await busy.locator("#login-form [type=submit]").click();
  await busy.locator("#pos-main").waitFor();
  await openSidebar(busy);
  await busy.locator('#pos-navigation [data-view="orders"]').click();
  await busy.locator("#order-scan").fill(fixture.barcode);
  await busy.locator("#order-scan").press("Enter");
  await busy.locator("#order-draft [data-remove-line]").waitFor();
  const idle = await context.newPage();
  await idle.goto(fixture.origin + "/pos/");
  await idle.locator("#pos-main").waitFor();
  const release = (page, version) =>
    page.waitForFunction(
      (v) => document.documentElement.dataset.release === String(v),
      version,
      { timeout: 30000 },
    );
  const cachedMarker = (page) =>
    page.evaluate(async () => (await fetch("/pos/product-search-select.css")).text());
  const reconnect = (page) =>
    page.evaluate(() => window.dispatchEvent(new Event("online")));
  publish(2);
  await reconnect(idle);
  await release(idle, 2);
  assert.equal(await cachedMarker(idle), "/* release 2 */");
  assert.equal(await cachedMarker(busy), "/* release 1 */");
  assert.equal(requests.get("pos/app.js") || 0, 0, "unchanged app uses installed cache");
  assert.equal(requests.get(marker), 1, "only one transfer of the updated stylesheet");
  await busy.locator("#order-draft [data-remove-line]").waitFor();
  publish(3);
  await idle.locator("#pos-main").waitFor();
  await reconnect(idle);
  await release(idle, 3);
  assert.equal(
    await cachedMarker(busy),
    "/* release 1 */",
    "original tab survives two releases",
  );
  await busy.bringToFront();
  await busy.locator("#order-draft [data-remove-line]").click();
  await release(busy, 3);
  await busy.locator("#order-scan").waitFor();
  assert.equal(await busy.locator("#order-draft [data-remove-line]").count(), 0);
  console.log(
    "PASS two automatic updates, unchanged assets reused, old cashier stays pinned with draft, then resumes cashier automatically",
  );
} finally {
  await browser?.close();
  await fixture.close();
}
