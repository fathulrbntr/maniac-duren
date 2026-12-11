const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { chromium } = require("playwright");
(async () => {
  const root = path.resolve(__dirname, ".."),
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.BROWSER_EXECUTABLE || undefined,
      args: ["--no-sandbox"],
    });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === "/fixture")
        return r.fulfill({
          contentType: "text/html",
          body: '<link rel="stylesheet" href="/pos/pos.css"><link rel="stylesheet" href="/pos/employees.css"><main id="test"></main>',
        });
      const file = path.join(root, "dist", u.pathname);
      return r.fulfill({
        body: fs.readFileSync(file),
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
      });
    });
    await page.goto("https://test.invalid/fixture");
    await page.evaluate(async () => {
      const ui = await import("/pos/employees-ui.mjs");
      window.ui = ui;
      window.s = {
        employeeVersion: 16,
        me: { id: "1", name: "Owner", role: "owner" },
        stores: [{ id: "s", name: "Depok" }],
        employees: Array.from({ length: 12 }, (_, i) => ({
          id: String(i),
          name: "Karyawan " + i,
          role: "staff",
          active: true,
          email: "karyawan" + i + "@example.com",
          phone: "081234567890",
          store_ids: ["s"],
          permissions: [],
        })),
        attendance: [],
      };
      window.ctx = {
        modal: (title, html) => {
          const d = document.createElement("dialog");
          d.innerHTML =
            "<h2>" +
            title +
            "</h2><form>" +
            html +
            '<button type="submit">Simpan</button></form>';
          document.body.append(d);
          d.showModal();
          return d;
        },
        toast: () => {},
        mutate: async () => true,
        refresh: async () => {},
        render: () => {},
      };
      document.querySelector("#test").innerHTML = ui.employeesPage("employees", s, "s");
      ui.bindEmployees("employees", s, "s", ctx);
    });
    assert.equal(await page.locator("[data-employee-card]:visible").count(), 9);
    await page.locator("[data-next]").click();
    assert.equal(await page.locator("[data-employee-card]:visible").count(), 3);
    await page.locator("[data-team-search]").fill("Karyawan 2");
    assert.equal(await page.locator("[data-employee-card]:visible").count(), 1);
    await page.locator('[data-employee-card="2"] .employee-more > summary').click();
    await page.locator('[data-detail="2"]').click();
    assert(
      await page
        .locator("dialog")
        .innerText()
        .then((t) => t.includes("Tanggal lahir")),
    );
    await page.locator("dialog .filter-trigger").click();
    await page.locator("dialog [data-range-preset]").selectOption("week");
    await page.evaluate(() => document.querySelector("dialog").remove());
    await page.locator("[data-employee-new]").click();
    assert.equal(await page.locator("[name=role]").inputValue(), "staff");
    await page.evaluate(() => document.querySelector("dialog").remove());
    await page.locator("[data-team-search]").fill("");
    await page.screenshot({ path: "test-results/employees-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: "test-results/employees-mobile.png" });
    await page.evaluate(() => {
      document.querySelector("#test").innerHTML = ui.employeesPage("attendance", s, "s");
      ui.bindEmployees("attendance", s, "s", ctx);
    });
    assert(await page.locator("#work-hours").isVisible());
    assert(await page.locator("[data-attend=attendance_out]").isDisabled());
    assert.deepEqual(errors, []);
    console.log(
      "PASS employee desktop/mobile, search, pagination, detail/period, staff form default, attendance/schedule layout",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
