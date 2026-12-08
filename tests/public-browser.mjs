import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox"],
});
try {
  const context = await browser.newContext(),
    page = await context.newPage(),
    errors = [],
    missing = [];
  context.on("weberror", (e) => errors.push(e.error().message));
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "test.invalid") return route.abort();
    const file = path.join(
      process.cwd(),
      "dist",
      url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname,
    );
    if (!fs.existsSync(file)) {
      missing.push(url.pathname);
      return route.fulfill({ status: 404, body: "" });
    }
    return route.fulfill({
      body: fs.readFileSync(file),
      contentType:
        {
          ".js": "text/javascript",
          ".mjs": "text/javascript",
          ".html": "text/html",
          ".css": "text/css",
          ".json": "application/json",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".webp": "image/webp",
        }[path.extname(file)] || "application/octet-stream",
    });
  });
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: 900 });
    for (const url of ["/", "/menu/", "/menu/kelola.html"]) {
      await page.goto("https://test.invalid" + url);
      await page.waitForLoadState("load");
      assert((await page.locator("body").innerText()).length > 20);
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        url + " overflows " + width,
      );
      if (url === "/") {
        if (width <= 600) {
          const clipped = await page
            .locator(".hero-copy, .hero-visual, .hero-durian, .hero-price, .hero-sticker")
            .evaluateAll((nodes) =>
              nodes
                .filter((node) => {
                  const r = node.getBoundingClientRect();
                  return r.left < -1 || r.right > innerWidth + 1;
                })
                .map((node) => node.className),
            );
          assert.deepEqual(clipped, [], "Mobile hero content must remain fully visible");
          assert(
            await page
              .locator(".hero-actions .button")
              .first()
              .evaluate((node) => node.getBoundingClientRect().height >= 44),
          );
        }
        const gallery = page.locator(".gallery-swiper");
        await gallery.scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
          const image = document.querySelector(".gallery-swiper img");
          return image.complete && image.naturalWidth > 0;
        });
        assert.equal(await gallery.locator("img").count(), 1);
        assert.equal(await gallery.locator(".swiper-pagination").isVisible(), false);
        await gallery.screenshot({ path: `test-results/public-gallery-${width}.png` });
        assert.equal(
          await gallery
            .locator(".swiper-slide")
            .evaluate((el) => getComputedStyle(el).opacity),
          "1",
        );
        await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({ path: `test-results/public-home-${width}.png` });
      }
    }
  }
  await checkMenuTabs(page, context);
  assert.deepEqual(errors, []);
  assert.deepEqual(missing, []);
  console.log(
    "PASS public website, menu and editor: 3 widths, concurrent carts and drafts, no missing local assets or runtime errors, external widgets unavailable.",
  );
} finally {
  await browser.close();
}

async function checkMenuTabs(a, context) {
  const b = await context.newPage();
  const start = async (page, route, selector) => {
    await page.goto("https://test.invalid" + route);
    await page.locator(selector).waitFor();
  };
  const tabs = [a, b];
  const ready = '#catalog[aria-busy="false"]';
  const count = (page, n) =>
    page.waitForFunction(
      (n) => document.querySelector("#dock-count").textContent === n + " item",
      n,
    );
  await start(a, "/", ".footer-links");
  const packageLink = await a
    .locator(".product-info a[href^='https://wa.me/']")
    .getAttribute("href");
  const url = new URL(packageLink);
  assert.equal(url.pathname, "/628133331105");
  assert.match(url.searchParams.get("text"), /Paket Durian/);
  await start(a, "/menu/#paket-durian", ready);
  assert.equal(await a.locator("#paket-durian a").getAttribute("href"), packageLink);
  await Promise.all(tabs.map((page) => start(page, "/menu/", ready)));
  // Submit both changes from the same initial state, including the same SKU.
  const add = (page, selector) => page.locator(selector).evaluate((el) => el.click());
  await Promise.all([
    add(a, "#monthong .add-button"),
    add(b, "#durian-kupas .add-button"),
  ]);
  await Promise.all(tabs.map((page) => count(page, 2)));
  await Promise.all(tabs.map((page) => add(page, '[data-focus="card-monthong-1"]')));
  await Promise.all(tabs.map((page) => count(page, 4)));
  await a.click("#open-cart");
  await a.fill("#note-monthong", "Pilih yang manis");
  await a.waitForSelector("#checkout:enabled");
  await b.click('[data-focus="card-monthong--1"]');
  await count(a, 3);
  assert.equal(await a.inputValue("#note-monthong"), "Pilih yang manis");
  assert.equal(await a.evaluate(() => document.activeElement.id), "note-monthong");
  await b.reload();
  await count(b, 3);
  assert.equal((await b.innerText("#dock-total")).replace(/\D/g, ""), "215000");
  await b.evaluate(() => {
    window.open = (url) => {
      window.testOrder = url;
    };
  });
  await b.click("#open-cart");
  await b.click("#checkout");
  const order = new URL(await b.evaluate(() => window.testOrder));
  assert.equal(order.hostname, "wa.me");
  assert.match(order.searchParams.get("text"), /Pilih yang manis[\s\S]+215\.000/);

  await Promise.all(
    tabs.map((page) =>
      start(page, "/menu/kelola.html", "#items [aria-label='Edit Durian Monthong']"),
    ),
  );
  const edit = (page, name) =>
    page.getByRole("button", { name: "Edit " + name, exact: true }).click();
  const submit = async (page) => {
    await page.click("#submit");
    await page.waitForFunction(
      () => document.querySelector("#form-title").textContent === "Tambah produk",
    );
  };
  const stored = (page) =>
    page.evaluate(() => JSON.parse(localStorage.getItem("maniac-duren-menu-draft-v1")));
  await Promise.all([edit(a, "Durian Monthong"), edit(b, "Durian Kupas Monthong")]);
  await a.fill('[name="name"]', "Monthong A");
  await b.fill('[name="name"]', "Kupas B");
  await Promise.all(tabs.map(submit));
  const find = (draft, id) => draft.products.find((item) => item.id === id);
  const both = await stored(a);
  assert.equal(find(both, "monthong").name, "Monthong A");
  assert.equal(find(both, "durian-kupas").name, "Kupas B");
  await Promise.all(tabs.map((page) => edit(page, "Monthong A")));
  await a.fill('[name="description"]', "Deskripsi A");
  await b.fill('[name="category"]', "Label B");
  await submit(a);
  assert.equal(await b.inputValue('[name="category"]'), "Label B");
  await submit(b);
  const combined = find(await stored(a), "monthong");
  assert.equal(combined.description, "Deskripsi A");
  assert.equal(combined.category, "Label B");
  await Promise.all(tabs.map((page) => edit(page, "Monthong A")));
  await a.fill('[name="name"]', "Buah A");
  await b.fill('[name="name"]', "Buah B");
  await submit(a);
  await b.click("#submit");
  await b.click(".brand-confirmation [data-cancel]");
  assert.equal(find(await stored(a), "monthong").name, "Buah A");
  assert.equal(await b.inputValue('[name="name"]'), "Buah B");
  await b.click("#submit");
  await b.click(".brand-confirmation [data-accept]");
  await a.getByRole("button", { name: "Edit Buah B", exact: true }).waitFor();
  const download = a.waitForEvent("download");
  await a.click("#download");
  const exported = JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
  assert.deepEqual(exported, await stored(b));
  assert.equal(find(exported, "monthong").name, "Buah B");
  // A reset confirmed after an intervening edit must not erase it.
  await a.click("#reset");
  await a.locator(".brand-confirmation").waitFor();
  await edit(b, "Buah B");
  await b.fill('[name="name"]', "Versi terakhir");
  await submit(b);
  await a.click(".brand-confirmation [data-accept]");
  await a.locator("#status").filter({ hasText: "Draf berubah" }).waitFor();
  assert.equal(find(await stored(a), "monthong").name, "Versi terakhir");
  await start(a, "/menu/", ready);
  assert.equal(await a.innerText("#monthong h3"), "Durian Monthong");
}
