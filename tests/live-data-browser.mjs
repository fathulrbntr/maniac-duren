import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { connectionRecoveryFixture } from "./helpers/connection-recovery-fixture.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";

const fixture = await connectionRecoveryFixture({
  operationEpoch: true,
  loginRole: "owner",
});
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await acceptConfirmations(page);
  let nextQuantity = null,
    homePhase = 0,
    otherBranch;
  const homeNames = {};
  await page.route("**/rest/v1/rpc/pos_read_revision", (route) =>
    route.fulfill({
      json: createHash("sha256")
        .update(JSON.stringify([homePhase, nextQuantity]))
        .digest("hex"),
    }),
  );
  await page.route("**/rest/v1/rpc/{pos_read,pos_read_snapshot}", async (route) => {
    const url = route
      .request()
      .url()
      .replace(/pos_read_snapshot$/, "pos_read");
    const response = await route.fetch({ url });
    const fresh = await response.json();
    fresh.readRevisionVersion = 166;
    otherBranch ||= fresh.stores.find(
      (store) => store.id !== fixture.store && store.locationType !== "warehouse",
    ) || { id: "live-home-second", name: "Cabang Live Kedua", locationType: "store" };
    if (!fresh.stores.some((store) => store.id === otherBranch.id))
      fresh.stores.push(otherBranch);
    homeNames.first = fresh.stores.find((store) => store.id === fixture.store).name;
    homeNames.second = otherBranch.name;
    fresh.retailBalance = 1000 + homePhase;
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const sale = {
      id: "home-paid",
      store_id: fixture.store,
      paid_date: today,
      created_at: today + "T06:15:00Z",
      status: "paid",
      payment_status: "paid",
      total: 5000 + homePhase * 1000,
      lines: [],
    };
    fresh.orders = [sale, { ...sale, id: "home-cancelled", status: "cancelled" }];
    fresh.cashDepositSummary = fresh.stores.map((store) => {
      const pending =
        store.id === fixture.store
          ? [0, 10000, 0, 17000][homePhase]
          : store.id === otherBranch.id
            ? [0, 23000, 41000, 0][homePhase]
            : 0;
      return {
        storeId: store.id,
        netCash: pending,
        netSales: pending,
        pending,
        deposited: 0,
        salesToday: 0,
      };
    });
    fresh.receiptPlans = [];
    fresh.pettyRequests = [];
    fresh.transfers = [];
    fresh.cashierApprovals =
      homePhase === 1 || homePhase === 3
        ? [
            {
              id: "live-void-request",
              kind: "void",
              status: "pending",
              store_id: fixture.store,
              requested_name: "Kasir Uji",
              expires_at: new Date(Date.now() + 600000).toISOString(),
              details: {
                orderId: "live-order",
                reason: "Uji permintaan baru",
                total: 10000,
                returnStock: true,
              },
            },
          ]
        : [];
    fresh.branchNotes = homePhase
      ? Array.from({ length: homePhase === 1 ? 2 : 3 }, (_, index) => ({
          id: `live-note-${index}`,
          number: `LIVE-${index}`,
          status: "ready",
          sourceId: otherBranch.id,
          targetId: fixture.store,
          origin: { name: otherBranch.name },
          destination: { name: homeNames.first },
          requested: [],
          lines: [],
          totals: { value: 0 },
        }))
      : [];
    if (nextQuantity !== null)
      for (const lot of fresh.unitLots || [])
        if (lot.storeId === fixture.store && lot.productId === fixture.product)
          lot.qty = nextQuantity;
    await route.fulfill({ response, json: fresh });
  });
  await page.route("**/rest/v1/rpc/pos_cash_deposits_read", (route) =>
    route.fulfill({ json: { rows: [], periodDeposited: 0 } }),
  );
  await page.goto(fixture.origin + "/pos/");
  await page.locator("#login-form").waitFor({ state: "visible" });
  await page.locator('[name="identifier"]').fill("owner");
  await page.locator('[name="password"]').fill("fixture");
  await page.locator('#login-form [type="submit"]').click();
  await page.locator("#pos-main").waitFor({ state: "visible" });
  assert.equal(await page.locator(".home-work").isVisible(), false);
  const chart = page.locator(".home-trend");
  await chart.locator('[data-home-period="day"]').click();
  const bar = chart.locator('[data-dash-bar="3"]');
  await bar.click();
  const detail = chart.locator(".dash-chart-detail");
  assert.match(await detail.textContent(), /12:00.*5\.000.*1 transaksi/);
  await page.locator("[data-home-more]").click();
  const outletSearch = page.locator(".home-scope .dash-store input[data-select-search]");
  await outletSearch.fill("Cabang Uji");
  await page.evaluate(() => {
    window.homePicker = document.querySelector(
      ".home-scope .dash-store input[data-select-search]",
    );
    window.homeMenu = document.querySelector("#home-extra");
  });
  homePhase = 1;
  const newVoid = page.locator('.home-work [data-home-task-group="discounts"]');
  await newVoid.waitFor({ state: "visible" });
  assert.equal(await bar.getAttribute("aria-pressed"), "true");
  assert.match(await detail.textContent(), /12:00.*6\.000.*1 transaksi/);
  assert.deepEqual(
    await page.evaluate(() => ({
      picker:
        window.homePicker ===
        document.querySelector(".home-scope .dash-store input[data-select-search]"),
      focus: document.activeElement === window.homePicker,
      menu:
        window.homeMenu === document.querySelector("#home-extra") &&
        !window.homeMenu.hidden,
    })),
    { picker: true, focus: true, menu: true },
  );
  assert.equal(await outletSearch.inputValue(), "Cabang Uji");
  await outletSearch.press("Escape");
  assert.match(
    await page.locator(".home-deposits").textContent(),
    /10\.000.*23\.000|23\.000.*10\.000/s,
  );
  const transferTasks = page.locator('details[data-home-task-group="transfers"]');
  await transferTasks.locator("summary").click();
  assert.equal(
    await page
      .locator('[data-branch-note="live-note-0"]')
      .evaluate((node) => typeof node.onclick),
    "function",
  );
  await page.locator("[data-deposit-history]").click();
  const history = page.locator("dialog.cash-deposit-history[open]");
  await history.locator(".filter-trigger").click();
  await history.locator("[data-range-preset]").selectOption("custom");
  await history.locator("[data-deposit-from]").fill("2026-01-02");
  await page.evaluate(() => {
    window.homeDialog = document.querySelector("dialog.cash-deposit-history[open]");
    window.homeInput = window.homeDialog.querySelector("[data-deposit-from]");
  });
  homePhase = 2;
  await page.waitForFunction(() =>
    document.querySelector(".home-deposits")?.textContent.includes("41.000"),
  );
  const balances = await page
    .locator(".home-deposits dl > div")
    .evaluateAll((rows) =>
      rows.map((row) => [
        row.querySelector("dt").textContent,
        row.querySelector("dd").textContent,
      ]),
    );
  assert.equal(balances.length, 1);
  assert.equal(balances[0][0], homeNames.second);
  assert.match(balances[0][1], /41\.000/);
  assert.equal(await newVoid.count(), 0, "Resolved task disappears on the next read");
  assert.notEqual(await transferTasks.getAttribute("open"), null);
  assert.deepEqual(
    await page.evaluate(() => ({
      dialog:
        window.homeDialog === document.querySelector("dialog.cash-deposit-history[open]"),
      input: window.homeInput === document.querySelector("[data-deposit-from]"),
      focus: document.activeElement === window.homeInput,
      picker:
        window.homePicker ===
        document.querySelector(".home-scope .dash-store input[data-select-search]"),
      menu:
        window.homeMenu === document.querySelector("#home-extra") &&
        !window.homeMenu.hidden,
    })),
    { dialog: true, input: true, focus: true, picker: true, menu: true },
  );
  assert.equal(await history.locator("[data-deposit-from]").inputValue(), "2026-01-02");
  await history.locator(".modal-head .close").click();
  // Editing the date requests confirmation. The background stays inert until both dialogs close.
  await history.waitFor({ state: "detached" });
  const transferSummary = transferTasks.locator("summary");
  await transferSummary.focus();
  assert(
    await transferSummary.evaluate((summary) => {
      window.homeTaskFocus = summary;
      return document.activeElement === summary;
    }),
    "Transfer summary receives focus before the next live read",
  );
  homePhase = 3;
  await page.waitForFunction(() =>
    document.querySelector(".home-value").textContent.includes("1.003"),
  );
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement === window.homeTaskFocus &&
        window.homeTaskFocus.isConnected,
    ),
    true,
  );
  // A queued task refresh must not consume a click moving focus within the
  // expanded group. The actual bound supplier action still opens its review.
  await transferTasks.locator('[data-branch-note="live-note-0"]').click();
  const noteReview = page.locator("dialog[open]:has([data-note-action])");
  await noteReview.waitFor({ state: "visible" });
  await newVoid.waitFor({ state: "visible" });
  assert.notEqual(await transferTasks.getAttribute("open"), null);
  assert.deepEqual(await page.locator(".home-deposits dt").allTextContents(), [
    homeNames.first,
  ]);
  assert.match(await page.locator(".home-deposits dd").textContent(), /17\.000/);
  await noteReview.locator(".modal-head .close").click();
  await newVoid.click();
  await page.locator('[data-page="discounts"]').waitFor({ state: "visible" });
  assert.match(await page.locator(".approval-list").textContent(), /Uji permintaan baru/);
  await openSidebar(page);
  const menu = page.locator('#pos-navigation [data-view="products"]');
  const group = menu.locator("xpath=ancestor::details");
  if ((await group.count()) && (await group.getAttribute("open")) === null)
    await group.locator("summary").click();
  await menu.click();
  const search = page.locator(".inv-search input");
  await search.fill("Air Uji Koneksi");
  const card = page.locator(`[data-catalog-product="${fixture.product}"]`);
  await card.locator("summary").click();
  await page.evaluate(() => {
    window.liveCardFocus = document.activeElement;
    document.querySelector(".inventory-workspace").addEventListener(
      "pos-data-refresh",
      () => {
        window.inventoryRefreshed = true;
      },
      { once: true },
    );
  });
  nextQuantity = 55;
  await page.waitForFunction(() => window.inventoryRefreshed);
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement === window.liveCardFocus &&
        window.liveCardFocus.isConnected,
    ),
    true,
  );
  // Moving from the focused summary to its edit button must not flush a pending
  // live redraw between pointer-down and click and silently discard the click.
  await card.locator("[data-catalog-detail]").click();
  await page.locator(`dialog[open] [data-edit-product="${fixture.product}"]`).click();
  const name = page.locator('dialog[open] input[name="name"]');
  await name.waitFor({ state: "visible" });
  await page.waitForFunction(
    (productId) =>
      document
        .querySelector(`[data-catalog-product="${productId}"] [data-card-stock]`)
        ?.textContent.includes("55"),
    fixture.product,
  );
  assert(
    await name.isVisible(),
    "The selected product editor stays open after the live redraw",
  );
  await name.fill("Draf produk jangan hilang");
  await page.evaluate(() => {
    window.liveForm = document.querySelector('dialog[open] input[name="name"]');
    window.liveDialog = document.querySelector("dialog[open]");
    window.liveSearch = document.querySelector(".inv-search input");
  });
  const beforeMutations = fixture.calls.filter((call) => call.action).length;
  nextQuantity = 77;
  await page.waitForFunction((productId) => {
    const card = document.querySelector(`[data-catalog-product="${productId}"]`);
    return card?.querySelector("[data-card-stock]")?.textContent.includes("77");
  }, fixture.product);
  assert.deepEqual(
    await page.evaluate(() => ({
      sameInput:
        window.liveForm === document.querySelector('dialog[open] input[name="name"]'),
      sameDialog: window.liveDialog === document.querySelector("dialog[open]"),
      sameSearch: window.liveSearch === document.querySelector(".inv-search input"),
      focused: document.activeElement === window.liveForm,
    })),
    { sameInput: true, sameDialog: true, sameSearch: true, focused: true },
  );
  const refresh = page.getByRole("button", { name: "Perbarui data POS" });
  assert.equal(await refresh.count(), 1);
  assert(
    await refresh.evaluate((button) =>
      button.nextElementSibling.matches("[data-theme-toggle]"),
    ),
  );
  nextQuantity = 83;
  await refresh.click();
  await page.waitForFunction(
    (id) =>
      document
        .querySelector(`[data-catalog-product="${id}"] [data-card-stock]`)
        ?.textContent.includes("83"),
    fixture.product,
  );
  assert.equal(await name.inputValue(), "Draf produk jangan hilang");
  assert.equal(await search.inputValue(), "Air Uji Koneksi");
  assert(
    await name.isVisible(),
    "The selected product editor stays open after the live redraw",
  );
  assert.equal(
    fixture.calls.filter((call) => call.action).length,
    beforeMutations,
    "Automatic data refresh must never repeat a mutation",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Live home tasks, branch balances and inventory updated without replacing pickers, expanded menus, dialogs or focused controls.",
  );
} finally {
  await browser?.close();
  await fixture.close();
}
