import { assertScanColor } from "./helpers/browser-scan-feedback.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { chromium } from "playwright";
import { openingStockDatabase } from "./helpers/opening-stock-db.mjs";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

const fixture = await openingStockDatabase(),
  root = process.cwd(),
  screenshots = "test-results/reject-processing",
  errors = [],
  calls = [],
  control = { loseReply: false, failReads: false };
fs.mkdirSync(screenshots, { recursive: true });
let origin = "",
  server,
  browser,
  page,
  serial = Promise.resolve();
const queue = (work) => {
  const operation = serial.then(work);
  serial = operation.catch(() => {});
  return operation;
};
const ownerRead = () =>
  queue(async () => {
    await fixture.as(fixture.owner);
    return fixture.read();
  });
try {
  for (const name of [
    "line-discounts-146",
    "per-kg-discounts-148",
    "checkout-outbox-149",
    "reject-cost-ratio-170",
  ])
    await fixture.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
  const date = (
      await fixture.one("select (now() at time zone 'Asia/Jakarta')::date::text d")
    ).d,
    sourceId = id(),
    otherId = id(),
    otherBarcode = "92010312260000030013001000";
  for (const [recordId, barcodes] of [
    [sourceId, fixture.barcodes],
    [otherId, [otherBarcode]],
  ])
    await fixture.opening("opening_stock_create", {
      id: recordId,
      storeId: fixture.store,
      date,
      productId: fixture.fruit,
      supplierId: null,
      costUnit: "kg",
      unitCost: 60000,
      barcodes,
      note: "Buah stok awal untuk pengujian reject",
    });

  server = http.createServer(async (req, res) => {
    const json = (value, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url, origin);
      if (url.pathname === "/api/pos-config")
        return json({ configured: true, url: origin, key: "reject-fixture" });
      if (["/api/pos-login", "/auth/v1/token"].includes(url.pathname))
        return json({
          access_token: fixture.owner,
          refresh_token: fixture.owner,
          expires_in: 3600,
          user: { id: fixture.owner },
        });
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
          rpc = url.pathname.split("/").at(-1);
        if (rpc === "pos_product_photos") return json([]);
        if (rpc === "pos_store_logo") return json({ logo: null });
        if (rpc === "pos_read" && control.failReads)
          return json({ message: "Read temporarily unavailable" }, 503);
        const result = await queue(async () => {
          await fixture.as(fixture.owner);
          if (rpc === "pos_read") return fixture.read();
          if (rpc === "pos_mutate_027" && body.action === "reject_mark") {
            calls.push(structuredClone(body));
            return (
              await fixture.one("select public.pos_mutate_027($1,$2::jsonb) s", [
                body.action,
                JSON.stringify(body.payload),
              ])
            ).s;
          }
          if (rpc === "pos_reject_evidence")
            return (
              await fixture.one("select public.pos_reject_evidence($1) s", [
                body.record_id,
              ])
            ).s;
          throw Error("Unexpected reject fixture RPC " + rpc);
        });
        if (body.action === "reject_mark" && control.loseReply)
          return json({ message: "Reply unavailable after commit" }, 503);
        return json(result);
      }
      const file = path.resolve(
        root,
        "dist",
        "." + (url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname),
      );
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
        res.writeHead(404);
        return res.end();
      }
      const type = /\.m?js$/.test(file)
        ? "text/javascript"
        : file.endsWith(".html")
          ? "text/html"
          : file.endsWith(".css")
            ? "text/css"
            : file.endsWith(".woff2")
              ? "font/woff2"
              : file.endsWith(".webmanifest")
                ? "application/manifest+json"
                : "image/png";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(fs.readFileSync(file));
    } catch (error) {
      errors.push(error.message);
      if (!res.destroyed && !res.headersSent)
        json({ message: error.message, code: error.code || "P0001" }, 400);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);
  await page.goto(origin + "/pos/");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.locator('[name="identifier"]').fill("owner");
  await page.locator('[name="password"]').fill("fixture");
  await page.locator('#login-form [type="submit"]').click();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  await openSidebar(page);
  await page.locator("[data-workspace=store]").click();
  await openSidebar(page);
  await page.locator("#active-store").selectOption(fixture.store);
  await openSidebar(page);
  const button = page.locator('#pos-navigation [data-view="waste"]'),
    group = button.locator("xpath=ancestor::details");
  if ((await group.count()) && (await group.getAttribute("open")) === null)
    await group.locator("summary").click();
  await button.click();
  const desk = page.locator(".reject-desk"),
    scan = desk.locator("[data-fruit-scan]"),
    finish = desk.locator('[data-reject-form] [type="submit"]');
  await scan.waitFor();
  assert.equal(await scan.count(), 1);
  assert(await scan.evaluate((input) => input === document.activeElement));
  assert(await finish.isDisabled());
  assert(await desk.locator('[name="durpas500_qty"]').isDisabled());
  assert(await desk.locator('[data-proof-file="reject"]').isDisabled());
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator(".shell").evaluate(async (shell) => {
      await Promise.allSettled(
        shell
          .getAnimations({ subtree: true })
          .filter((animation) => animation instanceof CSSTransition)
          .map((animation) => animation.finished),
      );
    });
    const scanner = await scan.boundingBox(),
      panel = await desk.locator(".reject-processing").boundingBox(),
      history = await desk.locator(".reject-register").boundingBox();
    assert(scanner && panel && history);
    if (width >= 900) {
      assert(scanner.x + scanner.width <= panel.x, "Scanner is left of processing");
      assert(history.x < panel.x && history.y > scanner.y, "History stays below scan");
      const save = await finish.boundingBox(),
        dock = await page.locator(".dock-inner").boundingBox();
      assert(
        save.y + save.height <= dock.y || save.x >= dock.x + dock.width,
        "Save stays clear of the dock",
      );
    } else {
      assert(scanner.y < panel.y && panel.y < history.y, "Scan first on mobile");
    }
    await page.screenshot({ path: `${screenshots}/entry-${width}.png` });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
  }
  assert.equal(await page.locator("#reject-history-search").isVisible(), false);
  await scan.fill("123");
  await scan.press("Enter");
  await page
    .locator("[data-fruit-scan-status]")
    .filter({ hasText: /barcode|label/i })
    .waitFor();
  await assertScanColor(desk.locator("[data-fruit-scan-status]"), "danger");
  assert.equal(await page.locator("dialog.reject-modal[open]").count(), 0);
  await scan.fill(fixture.barcodes[0]);
  await scan.press("Enter");
  await desk.locator("[data-fruit-scan-total]").waitFor();
  assert.equal(await page.locator("dialog.reject-modal[open]").count(), 0);
  assert.equal(await scan.count(), 1);
  assert(await finish.isEnabled());
  assert(await desk.locator('[name="durpas500_qty"]').isEnabled());
  assert(await desk.locator('[data-proof-file="reject"]').isEnabled());
  const reason = desk.getByLabel("Keterangan buah reject");
  assert(await reason.isVisible());
  assert.equal(await reason.evaluate((field) => field.required), true);
  assert.equal(await desk.locator('[name="cause"],[name="expiry"]').count(), 0);
  for (const key of ["durpas500", "durpas1000", "coral"]) {
    const row = desk
      .locator(".reject-output-card")
      .filter({ has: page.locator(`[name="${key}_qty"]`) });
    assert(await row.locator(".reject-photo").isVisible());
    assert(await row.locator(`[data-proof-file="${key}"]`).isDisabled());
  }
  await page.screenshot({ path: `${screenshots}/first-scan.png` });
  assert.equal(await finish.innerText(), "Simpan");
  assert.equal(await desk.locator('select[name="sourceLotId"]').count(), 0);
  assert.equal(await desk.locator('input[name="kg"]:visible').count(), 0);
  assert.equal(await desk.locator('input[name="pieces"]:visible').count(), 0);
  assert.equal(await desk.locator('input[name="processNow"]').count(), 0);
  const scanBarcode = async (barcode) => {
    await scan.fill(barcode);
    await scan.press("Enter");
  };

  await desk
    .locator("[data-fruit-scan-total]")
    .filter({ hasText: /1 butir.*2 kg/ })
    .waitFor();
  assert.equal(await scan.isVisible(), true, "scanner remains open after a scan");
  assert.equal(await scan.evaluate((node) => node === document.activeElement), true);
  await scanBarcode(fixture.barcodes[0]);
  await desk.locator("[data-fruit-scan-status]").filter({ hasText: /sudah/ }).waitFor();
  await assertScanColor(desk.locator("[data-fruit-scan-status]"), "danger");
  assert.match(
    await desk.locator("[data-fruit-scan-total]").innerText(),
    /1 butir.*2 kg/,
  );
  await scanBarcode(otherBarcode);
  await desk.locator("[data-fruit-scan-status]").filter({ hasText: /batch/i }).waitFor();
  assert.match(
    await desk.locator("[data-fruit-scan-total]").innerText(),
    /1 butir.*2 kg/,
  );
  await scanBarcode(fixture.barcodes[1]);
  await desk
    .locator("[data-fruit-scan-total]")
    .filter({ hasText: /2 butir.*5 kg/ })
    .waitFor();
  await assertScanColor(desk.locator("[data-fruit-scan-status]"), "success");
  assert.equal(await desk.locator("[data-fruit-scan-list]").isVisible(), false);
  await desk.locator(".reject-scan-summary > summary").click();
  const list = await desk.locator("[data-fruit-scan-list]").innerText();
  assert(list.indexOf(fixture.barcodes[1]) < list.indexOf(fixture.barcodes[0]));
  assert.equal(calls.length, 0, "scans only build a draft");
  assert.equal((await ownerRead()).lots.find((row) => row.id === sourceId).kg, 5);
  await desk.locator('[name="durpas500_qty"]').fill("2");
  await desk.locator('[name="durpas1000_qty"]').fill("1");
  await desk.locator('[name="coral_qty"]').fill("12");
  assert.match(
    await desk.locator("[data-reject-preview]").innerText(),
    /melebihi berat buah/,
  );
  await desk.locator('[name="coral_qty"]').fill("0,5");
  assert.match(await desk.locator("[data-reject-preview]").innerText(), /sisa 2,5 kg/);
  assert.equal(await desk.locator("[data-reject-cost]").isVisible(), true);
  assert.match(
    await desk.locator("[data-reject-cost]").innerText(),
    /Modal buah Rp\.\s*300\.000(?:,00)?/,
  );
  for (const [key, amount, unit] of [
    ["durpas500", "71\\.428,57", "pcs"],
    ["durpas1000", "142\\.857,14", "pcs"],
    ["coral", "28\\.571,43", "kg"],
  ]) {
    const photo = desk.locator(`[data-proof-file="${key}"]`);
    assert(await photo.isEnabled());
    assert.equal(await photo.getAttribute("aria-required"), "true");
    const preview = desk.locator(`[data-output-cost="${key}"]`);
    assert.equal(await preview.isVisible(), true);
    assert.match(
      await preview.innerText(),
      new RegExp(`Modal Rp\\.\\s*${amount}(?:,00)? / ${unit}`),
    );
  }
  await finish.click();
  assert(await reason.evaluate((field) => field.validity.valueMissing));
  assert.equal(calls.length, 0);
  await reason.fill("Kulit pecah saat dibuka");
  await finish.click();
  await desk.locator("[data-reject-error]").filter({ hasText: /foto/i }).waitFor();
  assert.equal(calls.length, 0, "missing proof cannot create any inventory movement");
  for (const key of ["reject", "durpas500", "durpas1000", "coral"]) {
    if (key === "coral") {
      await finish.click();
      await desk
        .locator("[data-reject-error]")
        .filter({ hasText: /foto hasil Coral/ })
        .waitFor();
      assert.equal(calls.length, 0);
    }
    const chooser = page.waitForEvent("filechooser");
    await desk.locator(`.reject-photo:has([data-proof-file="${key}"])`).click();
    await (await chooser).setFiles("shared/assets/logo.png");
    await desk.locator(`[data-proof-preview="${key}"]`).waitFor({ state: "visible" });
    assert(await desk.locator(`[data-proof-status="${key}"]`).isHidden());
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => (document.documentElement.dataset.theme = value),
        theme,
      );
      assert(
        await desk.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
        `reject desk fits ${width} ${theme}`,
      );
      await scan.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${screenshots}/scan-${width}-${theme}.png`,
        fullPage: true,
      });
      await desk.locator('[name="coral_qty"]').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${screenshots}/results-${width}-${theme}.png`,
        fullPage: true,
      });
    }
  }

  // SQL commits successfully, but its response is lost. The open form must keep
  // the exact operation and its proof until retry confirms the original result.
  control.loseReply = true;
  control.failReads = true;
  await finish.click();
  await desk
    .locator("[data-reject-error]")
    .filter({ hasText: /belum terkonfirmasi|belum pasti/ })
    .waitFor();
  assert.equal(await desk.isVisible(), true);
  const pending = await page.evaluate(async () =>
    (await import("/pos/retry.mjs")).pendingRetry(),
  );
  assert.equal(pending.action, "reject_mark");
  assert.equal(pending.payload.processNow, true);
  assert.deepEqual(pending.payload.barcodes, fixture.barcodes);
  assert.equal(pending.payload.kg, 5);
  assert.equal(pending.payload.pieces, 2);
  const committed = await ownerRead(),
    record = committed.rejectRecords.find((row) => row.id === pending.id);
  assert.equal(record.kind, "direct");
  assert.equal(record.reason, "Kulit pecah saat dibuka");
  assert.equal(record.inputCost, 300000);
  assert.equal(record.outputKg, 2.5);
  assert.equal(committed.lots.find((row) => row.id === sourceId).kg, 0);
  assert.equal(committed.lots.find((row) => row.id === otherId).kg, 1);
  for (const code of fixture.barcodes)
    assert.equal(
      committed.fruitUnits.find((row) => row.barcode === code).status,
      "processed",
    );
  const expected = {
    durpas500: [2, 300000 / 4.2],
    durpas1000: [1, 300000 / 2.1],
    coral: [0.5, 300000 / 10.5],
  };
  let outputCost = 0;
  for (const line of pending.payload.outputs) {
    const lot = committed.unitLots.find((row) => row.id === line.lotId);
    assert.equal(lot.qty, expected[line.key][0]);
    assert(Math.abs(lot.unitCost - expected[line.key][1]) < 1e-6);
    assert.equal(lot.storeId, fixture.store);
    assert.equal(lot.supplierId, null);
    outputCost += lot.qty * lot.unitCost;
  }
  assert(Math.abs(outputCost - 300000) < 1e-6);
  assert.equal(committed.money.filter((row) => row.event_id === pending.id).length, 0);
  control.loseReply = false;
  // Keep background reads unavailable until the explicit same-form retry returns.
  const response = page.waitForResponse(
    (response) =>
      response.url().endsWith("/rest/v1/rpc/pos_mutate_027") && response.status() === 200,
  );
  await finish.click();
  await response;
  control.failReads = false;
  await desk.locator("[data-fruit-scan-total]").waitFor({ state: "hidden" });
  assert(await finish.isDisabled());
  assert(await scan.evaluate((input) => input === document.activeElement));
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls[0],
    calls[1],
    "retry preserves the ID, scans, evidence and outputs",
  );
  const after = await ownerRead();
  assert.equal(after.rejectRecords.filter((row) => row.id === pending.id).length, 1);
  assert.equal(
    after.unitLots.filter((row) =>
      pending.payload.outputs.some((out) => out.lotId === row.id),
    ).length,
    3,
  );
  assert.equal(
    await page.evaluate(async () => (await import("/pos/retry.mjs")).pendingRetry()),
    null,
  );
  const savedRecord = page.locator(`[data-reject-detail="${pending.id}"]`);
  await savedRecord.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await savedRecord.click();
  const recordDetail = page
    .locator("dialog[open]")
    .filter({ has: page.locator("[data-reject-proof]") });
  await recordDetail.waitFor();
  const processing = desk.locator(".reject-processing");
  assert.equal(
    await processing.isVisible(),
    false,
    "History must not move the processing form into the list",
  );
  assert(await scan.isVisible());
  assert(await savedRecord.isVisible());
  await page.screenshot({ path: `${screenshots}/history-desktop.png` });
  assert.match(await recordDetail.innerText(), /Pengolah/);
  assert((await recordDetail.innerText()).includes(record.processedBy));
  await recordDetail.locator("button.close[aria-label]").click();
  await recordDetail.waitFor({ state: "hidden" });
  await processing.waitFor();
  // Viewing a record must preserve unsaved scans, quantities and notes.
  await scanBarcode(otherBarcode);
  await desk.locator('[name="durpas500_qty"]').fill("1");
  await reason.fill("Draf buah berikutnya");
  await savedRecord.click();
  await recordDetail.waitFor();
  assert.equal(await processing.isVisible(), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("dialog.reject-modal[open]:modal").waitFor();
  assert.equal(await processing.isVisible(), false);
  await recordDetail.locator("button.close[aria-label]").click();
  await processing.waitFor();
  assert.equal(await reason.inputValue(), "Draf buah berikutnya");
  assert.equal(await desk.locator('[name="durpas500_qty"]').inputValue(), "1");
  assert.match(await desk.locator("[data-fruit-scan-total]").innerText(), /1 butir/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await desk.locator("[data-clear-reject]").click();
  await savedRecord.waitFor();
  const search = page.locator("#reject-history-search");
  await search.fill("bukan nama pengolah");
  await savedRecord.waitFor({ state: "hidden" });
  await search.fill(record.processedBy);
  await savedRecord.waitFor();
  assert((await savedRecord.innerText()).includes(record.processedBy));
  await page.locator('[data-open-report="batches"]').click();
  await page.locator(`[data-batch-detail="${sourceId}"]`).click();
  const report = page.locator("dialog[open] .batch-detail");
  await report.waitFor();
  const processRow = report
    .locator("tr")
    .filter({ hasText: "Proses reject" })
    .filter({ hasText: record.processedBy });
  await processRow.waitFor();
  assert((await processRow.innerText()).includes("2,5 kg"));
  assert((await processRow.innerText()).includes("2 butir"));
  assert.deepEqual(errors, []);
  console.log(
    "PASS unified reject browser: current SQL chain, automatic single-batch scans, duplicate/wrong-batch rejection, required photo previews, mobile/desktop themes, inherited inventory cost, lost-reply retry with unchanged ID and exactly-once results.",
  );
} catch (error) {
  if (page) {
    await page
      .screenshot({ path: `${screenshots}/failure.png`, fullPage: true })
      .catch(() => {});
    console.error("Reject browser failure", {
      backendErrors: errors,
      calls: calls.map(({ action, payload }) => ({ action, id: payload.id })),
      form: await page
        .locator("[data-reject-error]")
        .allTextContents()
        .catch(() => []),
    });
  }
  throw error;
} finally {
  await browser?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await serial;
  await fixture.db.close();
}
