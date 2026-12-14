import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { chromium } from "playwright";
const db = new PGlite("test-results/database-071"),
  root = process.cwd(),
  output = "test-results/reports-admin";
fs.mkdirSync(output, { recursive: true });
const owner = (
  await db.query("select user_id from md_pos_employees where role='owner' limit 1")
).rows[0].user_id;
await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
await db.exec("set role authenticated");
const args = process.env.CHROMIUM_ARGS
  ? JSON.parse(process.env.CHROMIUM_ARGS)
  : ["--no-sandbox", "--disable-dev-shm-usage"];
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  headless: true,
  args,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await acceptConfirmations(page);
  await page.exposeFunction("dbRPC", async (name, p) => {
    if (name === "pos_read") return (await db.query("select pos_read() s")).rows[0].s;
    if (name === "pos_mutate_027")
      return (
        await db.query("select pos_mutate_027($1,$2::jsonb) s", [
          p.action,
          JSON.stringify(p.payload),
        ])
      ).rows[0].s;
    if (name === "pos_document_get")
      return (await db.query("select pos_document_get($1) s", [p.document_id])).rows[0].s;
    if (name === "pos_letterhead_get")
      return (await db.query("select pos_letterhead_get($1) s", [p.store_id])).rows[0].s;
    throw Error("Unknown RPC");
  });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/fixture")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="id" data-theme="light"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/pos/pos.css"><link rel="stylesheet" href="/pos/ui-tokens.css"><link rel="stylesheet" href="/pos/reports-admin.css"><link rel="stylesheet" href="/pos/ui-system.css"><main id="test" style="padding:24px;min-width:0"></main></html>',
      });
    const file = path.join(root, "dist", u.pathname);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({
      body: fs.readFileSync(file),
      contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
    });
  });
  await page.goto("https://test.invalid/fixture");
  await page.evaluate(async () => {
    const reports = await import("/pos/reports-ui.mjs"),
      docs = await import("/pos/documents-ui.mjs"),
      money = await import("/pos/money-input.mjs");
    money.installMoneyInputs();
    window.s = await dbRPC("pos_read", {});
    window.view = "reports";
    window.toasts = [];
    window.saved = [];
    window.ctx = {
      getState: () => s,
      rpc: dbRPC,
      toast: (x) => toasts.push(x),
      refresh: async () => {
        s = await dbRPC("pos_read", {});
      },
      render: () => draw(),
      mutate: async (action, payload) => {
        try {
          s = await dbRPC("pos_mutate_027", { action, payload });
          saved.push({ action, payload });
          return true;
        } catch (e) {
          toasts.push(e.message);
          const error = document.querySelector("#form-error");
          if (error) error.textContent = e.message;
          return false;
        }
      },
      modal: (title, body, submit = "Simpan") => {
        const d = document.createElement("dialog");
        d.className = "modal";
        d.innerHTML = `<div class="modal-head"><h2>${title}</h2><button type="button" class="close">×</button></div><form>${body}<p id="form-error" class="error"></p><div class="modal-actions"><button type="submit">${submit}</button></div></form>`;
        document.body.append(d);
        d.querySelector(".close").onclick = () => d.close();
        d.addEventListener("close", () => d.remove());
        d.showModal();
        return d;
      },
    };
    window.draw = () => {
      const store = s.stores.find((x) => x.name === "Depok").id;
      document.querySelector("#test").innerHTML =
        view === "reports" ? reports.reportsPage(s) : docs.documentsPage(s);
      if (view === "reports") reports.bindReports(s, store, ctx);
      else docs.bindDocuments(s, store, ctx);
    };
    draw();
  });
  if (
    (await page.locator("#report-filter-toggle").getAttribute("aria-expanded")) ===
    "false"
  )
    await page.locator("#report-filter-toggle").click();
  await page.locator("#report-period").selectOption("custom");
  await page.locator("#report-from").fill("2026-10-01");
  await page.locator("#report-from").dispatchEvent("change");
  await page.locator("#report-to").fill("2026-10-31");
  await page.locator("#report-to").dispatchEvent("change");
  await page.locator("#report-filter-apply").click();
  for (const t of [
    "summary",
    "products",
    "stores",
    "suppliers",
    "stock",
    "expenses",
    "margin",
    "batches",
  ]) {
    await page.locator(`[data-report-tab="${t}"]`).click();
    assert(await page.locator("#report-result").innerText());
  }
  await page.locator('[data-report-tab="summary"]').click();
  const salesDay = page.locator("[data-sales-day]").first();
  const date = await salesDay.getAttribute("data-sales-day");
  const expected = await page.evaluate(
    async (day) =>
      (await import("/pos/reports.mjs"))
        .transactions(s)
        .filter((t) => t.date === day)
        .map((t) => t.invoiceNo || "#" + t.id.slice(0, 8)),
    date,
  );
  await salesDay.click();
  const list = page.locator("dialog[open]").last();
  for (const reference of expected) assert((await list.innerText()).includes(reference));
  await list.locator("[data-line]").first().click();
  assert.equal(await page.locator("dialog[open]").count(), 2);
  await page.locator("dialog[open]").last().locator(".modal-head .close").click();
  assert((await list.innerText()).includes(expected[0]));
  await list.locator(".modal-head .close").click();
  await page.locator('[data-report-tab="stock"]').click();
  await page.screenshot({ path: output + "/reports-desktop.png", fullPage: true });
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("#report-excel").click(),
  ]);
  await dl.saveAs(output + "/reports.xlsx");
  const [popup] = await Promise.all([
    page.waitForEvent("popup"),
    page.locator("#report-pdf").click(),
  ]);
  await popup.waitForLoadState();
  assert((await popup.locator("body").innerText()).includes("Laporan operasional"));
  await popup.pdf({
    path: output + "/reports.pdf",
    preferCSSPageSize: true,
    printBackground: true,
  });
  await popup.close();
  await page.locator('[data-report-tab="expenses"]').click();
  await page.locator("#add-expense").click();
  await page.locator("[name=amount]").fill("12500");
  await page.locator("[name=description]").fill("Sabun kebersihan");
  await page.locator("dialog[open] [type=submit]").click();
  await page.waitForFunction(() => saved.some((x) => x.action === "expense_save"));
  await page.evaluate(() => {
    view = "documents";
    draw();
  });
  await page.locator("[data-new-document=PO]").click();
  const product = await page.evaluate(() => s.products.find((x) => x.sku === "DR071").id);
  const supplier = await page.evaluate(
    () => s.suppliers.find((x) => x.name === "Supplier A").id,
  );
  await page.locator("[name=supplierId]").selectOption(supplier);
  await page.locator("[data-col=productId]").selectOption(product);
  await page.locator("[data-col=qty]").fill("3");
  await page.locator("[data-col=price]").fill("2000");
  await page.locator("[name=shipping]").fill("5000");
  await page.locator("dialog[open] [type=submit]").click();
  await page.waitForSelector("#doc-issue");
  assert((await page.locator(".doc-preview").innerText()).includes("Air Test"));
  assert((await page.locator(".doc-preview").innerText()).includes("11.000"));
  await page.locator("#doc-issue").click();
  await page.waitForSelector("#doc-print");
  assert((await page.locator(".doc-number").first().innerText()).startsWith("MD/PO/"));
  const [print] = await Promise.all([
    page.waitForEvent("popup"),
    page.locator("#doc-print").click(),
  ]);
  await print.waitForLoadState();
  assert((await print.locator("body").innerText()).includes("11.000"));
  await print.pdf({
    path: output + "/po-a4.pdf",
    preferCSSPageSize: true,
    printBackground: true,
  });
  await print.screenshot({ path: output + "/po-preview.png", fullPage: true });
  await print.close();
  await page.locator("#doc-purchase").click();
  assert.equal(await page.locator("[name=sourceType]").inputValue(), "po");
  assert.equal(await page.locator("[data-col=qty]").inputValue(), "3");
  await page.locator("dialog[open] [type=submit]").click();
  await page.waitForSelector("#doc-issue");
  await page.locator("#doc-issue").click();
  await page.waitForSelector("#doc-print");
  await page.locator("dialog[open] .close").click();
  await page.locator("[data-new-document=INV]").click();
  await page.locator("[name=sourceId]").selectOption({ index: 1 });
  await page.locator("[name=party]").fill("Pelanggan Uji Browser");
  await page.locator("dialog[open] [type=submit]").click();
  await page.waitForSelector("#doc-issue");
  assert((await page.locator(".doc-preview").innerText()).includes("Air Test"));
  await page.locator("dialog[open] .close").click();
  await page.locator("#letterhead").click();
  await page.locator("[name=name]").fill("MANIAC DUREN OWNER");
  await page.locator("[name=address]").fill("Jl. Uji No. 1");
  await page.locator("dialog[open] [type=submit]").click();
  await page.waitForFunction(() => saved.some((x) => x.action === "letterhead_save"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: output + "/documents-mobile.png", fullPage: true });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  await page.locator("[data-new-document=DO]").click();
  await page.screenshot({ path: output + "/document-form-mobile.png", fullPage: true });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  await page.locator("dialog[open] .close").click();
  await page.evaluate(() => {
    view = "reports";
    draw();
  });
  const picker = page
    .locator(".report-menu")
    .getByRole("button", { name: "Laporan", exact: true });
  await picker.click();
  await page.locator('[data-report-tab="summary"]').click();
  assert.equal(await picker.getAttribute("aria-expanded"), "false");
  await page.locator('[data-report-pane="sources"]').click();
  assert(await page.locator(".report-source-list").isVisible());
  await page.locator('[data-report-pane="results"]').click();
  assert(await page.locator(".report-sales-summary").isVisible());
  await page.screenshot({ path: output + "/reports-mobile.png", fullPage: true });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS actual SQL + browser UI: every report tab, Excel download, PDF A4, expenses, PO draft preview and issue, linked purchase, invoice source selection, owner letterhead, 390px layout.",
  );
} catch (error) {
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  await browser.close();
  await db.close();
}
