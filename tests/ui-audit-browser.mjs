import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
// Real entry point, isolated data, every navigation item and both themes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { fixture } from "./stock-demo-fixture.mjs";
import { inventorySnapshot } from "../pos/inventory/office-inventory.mjs";
import { availableStock, menuStatus } from "../pos/cashier/order-stock.mjs";
import { id, today } from "../pos/sistem/core.mjs";
import { pickSku } from "./helpers/browser-sku-picker.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { openCheckoutOptions } from "./helpers/browser-checkout.mjs";
import { selectOrderTab } from "./helpers/browser-order-tabs.mjs";
import {
  createStockDemo,
  applyStockDemoAction,
  readStockDemo,
} from "../pos/demo/stock-demo.mjs";
async function assertGlass(locator, description) {
  let surfaces = await locator.evaluateAll((nodes) =>
    nodes
      .filter((node) => node.getClientRects().length)
      .map((node) => getComputedStyle(node).backgroundImage),
  );
  if (!surfaces.length) {
    const controls = locator
      .page()
      .locator(
        ".workspace-content :is(button,summary,.panel):visible, dialog[open] :is(.panel,button):visible",
      );
    surfaces = await controls.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).backgroundImage),
    );
  }
  assert(
    surfaces.some((image) => image.includes("linear-gradient")),
    `Missing Liquid Glass on ${description}`,
  );
}
async function readTransactionsLayout(page) {
  // Polling replaces the queue node. Read both rectangles in one browser turn
  // after the selected panel is visible, without waiting for the layout to pass.
  const measurement = await page.waitForFunction(
    () => {
      const tabs = document.querySelector(".order-page-tabs"),
        panel = document.querySelector("#order-panel-transactions"),
        queue = panel?.querySelector(".order-queue");
      if (
        !tabs ||
        !queue ||
        panel.hidden ||
        tabs
          .querySelector('[data-order-tab="transactions"]')
          ?.getAttribute("aria-selected") !== "true"
      )
        return null;
      const tabBox = tabs.getBoundingClientRect(),
        queueBox = queue.getBoundingClientRect();
      if (
        !tabBox.width ||
        !tabBox.height ||
        !queueBox.width ||
        !queueBox.height ||
        getComputedStyle(tabs).visibility !== "visible" ||
        getComputedStyle(queue).visibility !== "visible"
      )
        return null;
      return {
        tabs: { y: tabBox.y, height: tabBox.height },
        queue: { y: queueBox.y },
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
      };
    },
    undefined,
    { timeout: 15000 },
  );
  try {
    return await measurement.jsonValue();
  } finally {
    await measurement.dispose();
  }
}
async function assertFilterGeometry(scope, description) {
  const failures = await scope.evaluate((root) => {
    const failures = [],
      seen = new Set();
    for (const node of root.querySelectorAll(
      '.filter-fields input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="hidden"]), .filter-fields select, .inv-search, .order-search, .inv-filter-toggle, .inv-barcode-filter > button, #history-query, .history-filter > summary, .home-scope #dash-store',
    )) {
      const control = document.getElementById(node.dataset.searchInput) || node;
      if (!control.getClientRects().length) continue;
      const surface =
        control.closest(".inv-price, .inv-search, .order-search") || control;
      if (seen.has(surface)) continue;
      seen.add(surface);
      const box = surface.getBoundingClientRect(),
        label = control.id || control.name || control.className || control.tagName;
      if (Math.abs(box.height - 44) > 1)
        failures.push(`${label}: filter control height ${box.height}px`);
      if (box.width <= 0 || box.left < -1 || box.right > innerWidth + 1)
        failures.push(`${label}: filter control outside viewport`);
      const field = control.matches("input, select")
        ? control
        : control.querySelector("input, select");
      if (innerWidth <= 600 && field && parseFloat(getComputedStyle(field).fontSize) < 16)
        failures.push(`${label}: mobile filter text must be at least 16px`);
    }
    for (const actions of root.querySelectorAll(".filter-actions")) {
      if (!actions.getClientRects().length) continue;
      const box = actions.getBoundingClientRect();
      if (actions.parentElement.matches(".filter-fields")) {
        const parent = actions.parentElement,
          style = getComputedStyle(parent),
          available =
            parent.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);
        if (Math.abs(box.width - available) > 1)
          failures.push("Filter actions must span the field grid");
      }
      for (const button of actions.querySelectorAll("button")) {
        if (!button.getClientRects().length) continue;
        const target = button.getBoundingClientRect();
        if (
          target.height < 44 ||
          target.left < box.left - 1 ||
          target.right > box.right + 1
        )
          failures.push(
            `${button.textContent.trim()}: clipped or undersized filter action`,
          );
      }
    }
    return failures;
  });
  assert.deepEqual(failures, [], `${description}: aligned filter controls`);
}
async function inspectPageFilters(page, description, screenshotPath) {
  const opened = [],
    scroll = await page.evaluate(() => ({ x: scrollX, y: scrollY }));
  for (const toggle of await page
    .locator(".inv-filter-toggle, #report-filter-toggle")
    .all()) {
    if (
      (await toggle.isVisible()) &&
      (await toggle.getAttribute("aria-expanded")) === "false"
    ) {
      await toggle.click();
      opened.push(toggle);
    }
  }
  for (const summary of await page
    .locator(
      ".page-filter > summary, .history-filter > summary, .flat-batch-filter > summary",
    )
    .all()) {
    if (
      (await summary.isVisible()) &&
      !(await summary.evaluate((node) => node.parentElement.open))
    ) {
      await summary.click();
      opened.push(summary);
    }
  }
  const filterControls = page.locator(
    ".inv-filter-toggle, #report-filter-toggle, .page-filter > summary, .history-filter > summary, .flat-batch-filter > summary",
  );
  for (const control of await filterControls.all()) {
    if (!(await control.isVisible())) continue;
    assert.deepEqual(
      await control.evaluate((node) => ({
        label: node.querySelector("span:not(.sr-only)")?.textContent,
        icon: node.querySelector("svg.ui-icon")?.getBoundingClientRect().width,
        height: node.getBoundingClientRect().height,
        chevron: getComputedStyle(node, "::after").content,
      })),
      { label: "Filter", icon: 18, height: 44, chevron: "none" },
      `${description}: consistent filter trigger`,
    );
  }
  await assertFilterGeometry(page.locator(".workspace-content"), description);
  if (screenshotPath && (await page.locator(".filter-fields:visible").count())) {
    await page.screenshot({ path: screenshotPath, fullPage: true });
  }
  for (const toggle of opened.reverse()) {
    if (
      await toggle.evaluate((el) =>
        el.matches("summary")
          ? el.parentElement.open
          : el.getAttribute("aria-expanded") === "true",
      )
    )
      await toggle.click();
  }
  await page.evaluate((position) => window.scrollTo(position.x, position.y), scroll);
}
async function assertSelectedControl(button) {
  await button.hover();
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  const colors = await button.evaluate(async (el) => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
    const style = getComputedStyle(el);
    const canvas = document.createElement("canvas").getContext("2d");
    const normalize = (color) => {
      canvas.fillStyle = color.trim();
      return canvas.fillStyle;
    };
    return {
      actual: [normalize(style.color), normalize(style.backgroundColor)],
      expected: [
        normalize(
          style.getPropertyValue(
            el.closest(".segmented-control") ? "--action-bg" : "--action-ink",
          ),
        ),
        normalize(
          style.getPropertyValue(
            el.closest(".segmented-control") ? "--surface" : "--action-bg",
          ),
        ),
      ],
      gradient: style.backgroundImage.includes("linear-gradient"),
    };
  });
  assert(colors.gradient, "Selected control lost its glass treatment on hover");
  assert.deepEqual(
    colors.actual,
    colors.expected,
    "Selected label and surface must change together",
  );
}
async function inventoryAppearance(workspace) {
  const toggle = workspace.locator(".inv-filter-toggle");
  const expand =
    (await toggle.isVisible()) &&
    (await toggle.getAttribute("aria-expanded")) === "false";
  if (expand) await toggle.click();
  const appearance = await workspace.evaluate((root) => {
    const styles = (node, properties) => {
      const style = getComputedStyle(node);
      return Object.fromEntries(properties.map((key) => [key, style[key]]));
    };
    const surface = (selector) =>
      styles(root.querySelector(selector), [
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
        "borderRadius",
        "borderColor",
        "backgroundImage",
        "backgroundColor",
        "boxShadow",
      ]);
    const search = root.querySelector(".inv-search input");
    const filters = root.querySelector(".inv-filters");
    const content = root.querySelector(".inv-content");
    const results = root.querySelector(".inv-results");
    return {
      search: surface(".inv-search"),
      searchControl: {
        height: search.getBoundingClientRect().height,
        ...styles(search, ["fontFamily", "fontSize", "lineHeight"]),
      },
      filters: surface(".inv-filters"),
      results: surface(".inv-results"),
      status: styles(root.querySelector('[data-inv-status=""]'), [
        "fontFamily",
        "fontSize",
        "lineHeight",
        "borderRadius",
        "minHeight",
      ]),
      layoutColumns: getComputedStyle(
        root.querySelector(".inv-layout"),
      ).gridTemplateColumns.split(" ").length,
      filtersBesideResults:
        filters.getBoundingClientRect().right <= content.getBoundingClientRect().left + 1,
      searchFillsWidth:
        Math.abs(
          root.querySelector(".inv-search-row").getBoundingClientRect().width -
            root.clientWidth,
        ) < 1,
      resultsFit: results.scrollWidth <= results.clientWidth + 1,
    };
  });
  if (expand) await toggle.click();
  return appearance;
}
async function setInventoryFilter(workspace, open) {
  const trigger = workspace.locator(".inv-filter-toggle");
  if ((await trigger.getAttribute("aria-expanded")) !== String(open))
    await trigger.click();
}
async function assertInventoryFilterLayout(workspace, width) {
  const filters = workspace.locator(".inv-filters"),
    toggle = workspace.locator(".inv-filter-toggle"),
    forms = filters.locator("form");
  const controls = (await toggle.getAttribute("aria-controls")).split(/\s+/);
  const controlledForms = await forms.evaluateAll(
    (nodes, ids) =>
      nodes.every((form) =>
        ids.some((id) => {
          const controlled = document.getElementById(id);
          return controlled === form || controlled?.contains(form);
        }),
      ),
    controls,
  );
  assert(controlledForms, "The filter toggle must name every form it controls");
  assert(await toggle.isVisible(), `Filter must remain beside search at ${width}px`);
  if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
  assert.equal(await filters.locator("form:visible").count(), 0);
  const layout = await workspace.evaluate((root) => {
    const box = (selector) => root.querySelector(selector).getBoundingClientRect(),
      statuses = root.querySelector(".inv-status-filters")?.getBoundingClientRect(),
      search = box(".inv-search"),
      button = box(".inv-filter-toggle"),
      row = box(".inv-search-row"),
      panel = box(".inv-filters");
    return {
      statusesBeforeSearch: !statuses || statuses.bottom <= row.top + 1,
      searchAndFilterAligned:
        Math.abs(search.top - button.top) < 1 &&
        Math.abs(search.height - button.height) < 1 &&
        search.right <= button.left - 3 &&
        Math.abs(button.right - row.right) <= 1,
      collapsedPanelHeight: panel.height,
      rowFits: row.width <= root.clientWidth + 1,
    };
  });
  assert(layout.statusesBeforeSearch, "Status pills must appear before the search row");
  assert(
    layout.searchAndFilterAligned,
    "Filter must sit immediately to the right of search at the edge of its row",
  );
  assert(
    layout.rowFits && layout.collapsedPanelHeight <= 1,
    "Collapsed filters must not reserve a sidebar or an empty panel",
  );
  await toggle.focus();
  await toggle.press("Enter");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.equal(
    await filters.locator("form:visible").count(),
    await forms.count(),
    "Expanded filters must expose every filter form",
  );
  const panelAnchored = await workspace.evaluate((root) => {
    const panel = root.querySelector("[data-filter-popup]");
    if (!panel || panel.querySelector(".filter-trigger")) return false;
    const box = panel.getBoundingClientRect();
    const anchor = root.querySelector(".inv-filter-toggle").getBoundingClientRect();
    const gap = Math.min(
      Math.abs(anchor.bottom - box.top),
      Math.abs(anchor.top - box.bottom),
    );
    return (
      getComputedStyle(panel).position === "fixed" &&
      gap <= 8 &&
      box.width <= 449 &&
      box.left >= 0 &&
      box.right <= innerWidth
    );
  });
  assert(panelAnchored, "Filter opens in one compact panel anchored to its button");
  await assertFilterGeometry(workspace, `Inventory filter ${width}px`);
}
async function assertSkuCardTemplate(workspace, description) {
  const failures = await workspace.evaluate((root) => {
    const failures = [];
    for (const header of root.querySelectorAll(".sku-card-top")) {
      if (!header.getClientRects().length) continue;
      const photo = header.querySelector(".inv-photo"),
        identity = header.querySelector(".inv-copy"),
        value = header.querySelector(".sku-card-value"),
        name = header.querySelector("[data-sku-name]")?.textContent || "Unknown SKU";
      if (!photo || !identity || !value) {
        failures.push(`Incomplete shared SKU header: ${name}`);
        continue;
      }
      const frame = header.getBoundingClientRect(),
        picture = photo.getBoundingClientRect(),
        copy = identity.getBoundingClientRect(),
        amount = value.getBoundingClientRect();
      const minimumPhoto = frame.width <= 320 ? 64 : 80;
      if (
        picture.width < minimumPhoto ||
        Math.abs(picture.height - picture.width) > 1 ||
        picture.right > copy.left - 3 ||
        copy.right > amount.left + 1 ||
        amount.right > frame.right + 1 ||
        header.scrollWidth > header.clientWidth + 1
      )
        failures.push(`Photo / identity / right value layout is unstable: ${name}`);
      if (/Semua lokasi/.test(identity.textContent))
        failures.push(`Redundant location text remains in the card: ${name}`);
      const details = header.parentElement.querySelector(".sku-card-details");
      if (!details || !details.getClientRects().length) {
        failures.push(`Missing shared SKU details below the header: ${name}`);
        continue;
      }
      const footer = details.getBoundingClientRect();
      if (
        footer.top < frame.bottom - 1 ||
        Math.abs(footer.left - frame.left) > 1 ||
        Math.abs(footer.right - frame.right) > 1
      )
        failures.push(`SKU detail rows must span the card below the photo: ${name}`);
      for (const row of details.querySelectorAll(".inv-stock-detail-row")) {
        const label = row.querySelector(":scope > span").getBoundingClientRect(),
          value = row.querySelector(":scope > b"),
          amount = value.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(value);
        if (
          amount.left < label.right - 1 ||
          amount.right > footer.right + 1 ||
          getComputedStyle(value).textOverflow === "ellipsis" ||
          ![...range.getClientRects()].every(
            (box) => box.left >= amount.left - 1 && box.right <= amount.right + 1,
          )
        )
          failures.push(`SKU detail value is clipped or overlaps its label: ${name}`);
      }
    }
    return failures;
  });
  assert.deepEqual(failures, [], `${description}: ${JSON.stringify(failures)}`);
}
async function assertInventoryNumbers(workspace, description) {
  await assertSkuCardTemplate(workspace, description);
  await assertSelectedControl(
    workspace.locator('[data-inv-status][aria-pressed="true"]'),
  );
  assert.deepEqual(
    await workspace.locator("[data-inv-status] > span").allTextContents(),
    ["Semua", "Tersedia", "Dikirim"],
    "Every Inventory surface uses the approved one-word status labels",
  );
  const failures = await workspace.evaluate((root) => {
    const failures = [],
      visible = (node) => node.getClientRects().length > 0,
      inside = (box, parent) =>
        box.left >= parent.left - 1 && box.right <= parent.right + 1,
      statuses = [...root.querySelectorAll("[data-inv-status]")];
    const heights = statuses.map((button) => button.getBoundingClientRect().height);
    if (Math.max(...heights) - Math.min(...heights) > 1 || Math.min(...heights) < 44)
      failures.push("Status pills must have equal touch-target heights");
    for (const button of statuses) {
      const label = button.querySelector("span"),
        count = button.querySelector("b"),
        frame = button.getBoundingClientRect(),
        text = label.getBoundingClientRect(),
        number = count.getBoundingClientRect(),
        overlaps =
          number.left < text.right - 1 &&
          number.right > text.left + 1 &&
          number.top < text.bottom - 1 &&
          number.bottom > text.top + 1;
      if (
        overlaps ||
        number.top + number.height / 2 > frame.top + 6 ||
        number.bottom < frame.top ||
        number.right > frame.right + 1 ||
        number.right < frame.right - number.width - 16 ||
        number.height > frame.height * 0.65 ||
        count.scrollWidth > count.clientWidth + 1 ||
        button.scrollWidth > button.clientWidth + 1
      )
        failures.push(
          `Status count must remain a readable top-right badge: ${button.textContent.trim()}`,
        );
    }
    for (const header of [...root.querySelectorAll(".inv-card-top")].filter(visible)) {
      const identity = header.querySelector(".inv-copy, .inv-summary-copy"),
        stock = header.querySelector(".inv-stock-summary[data-card-stock]"),
        label = identity?.querySelector("h3, b")?.textContent || "Unknown item";
      if (!identity || !stock) {
        failures.push(`Missing stock header: ${label}`);
        continue;
      }
      const info = identity.getBoundingClientRect(),
        amount = stock.getBoundingClientRect(),
        frame = header.getBoundingClientRect();
      if (
        amount.left < info.right - 1 ||
        !inside(amount, frame) ||
        amount.top < frame.top - 1 ||
        amount.bottom > frame.bottom + 1 ||
        amount.top > info.bottom + 1 ||
        amount.bottom < info.top - 1 ||
        header.scrollWidth > header.clientWidth + 1
      )
        failures.push(`Stock must remain right of the item identity: ${label}`);
      for (const value of stock.querySelectorAll(".inv-stock-quantity strong")) {
        const range = document.createRange();
        range.selectNodeContents(value);
        if (
          !value.textContent.trim() ||
          ![...range.getClientRects()].every((box) => inside(box, amount)) ||
          getComputedStyle(value).textOverflow === "ellipsis"
        )
          failures.push(`Stock quantity is clipped: ${label} ${value.textContent}`);
      }
    }
    for (const row of [...root.querySelectorAll(".inv-stock-detail-row")].filter(
      visible,
    )) {
      const label = row.querySelector("span").getBoundingClientRect(),
        value = row.querySelector("b").getBoundingClientRect(),
        frame = row.getBoundingClientRect();
      if (value.left < label.right - 1 || !inside(value, frame))
        failures.push(
          `Stock breakdown must keep its value on the right: ${row.textContent}`,
        );
    }
    return failures;
  });
  assert.deepEqual(failures, [], `${description}: ${JSON.stringify(failures)}`);
}
async function assertLastInventoryCardAboveDock(page, workspace, description) {
  await workspace
    .locator(".inv-results")
    .evaluate((list) => list.scrollTo({ top: list.scrollHeight, behavior: "instant" }));
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
  );
  const bounds = await workspace
    .locator(".inv-results > .inv-card-container")
    .last()
    .evaluate((card) => {
      const action = card
          .querySelector("[data-inv-trace], [data-stock-detail]")
          .getBoundingClientRect(),
        dock = document.querySelector(".dock-inner").getBoundingClientRect(),
        header = document.querySelector(".topbar").getBoundingClientRect();
      return {
        top: action.top,
        bottom: action.bottom,
        header: header.bottom,
        dock: dock.top,
      };
    });
  assert(
    bounds.top >= bounds.header && bounds.bottom <= bounds.dock - 4,
    `${description}: final card is hidden behind fixed navigation: ${JSON.stringify(bounds)}`,
  );
}
async function assertReportChart(page, description) {
  const chart = await page.locator(".report-sales-chart").evaluate((wrapper) => {
    const bounds = (node) => {
      const { left, right, width, height } = node.getBoundingClientRect();
      return { left, right, width, height };
    };
    return {
      wrapper: bounds(wrapper),
      panel: bounds(wrapper.querySelector(".dash-traffic")),
      points: [...wrapper.querySelectorAll(".dash-bar")].map((button) => {
        const label = button.querySelector(".dash-bar-label");
        const style = getComputedStyle(label);
        return {
          ...bounds(button),
          index: Number(button.dataset.dashBar),
          total: Number(button.dataset.total),
          keyboardAccessible: !button.disabled && button.tabIndex === 0,
          accessibleName: button.getAttribute("aria-label"),
          label: {
            ...bounds(label),
            visible: style.visibility === "visible" && style.display !== "none",
          },
        };
      }),
    };
  });
  assert(
    Math.abs(chart.panel.width - chart.wrapper.width) < 1 &&
      Math.abs(chart.panel.left - chart.wrapper.left) < 1,
    `Sales chart must fill the report width on ${description}`,
  );
  assert(chart.points.length > 0, `Missing sales points on ${description}`);
  for (const [index, point] of chart.points.entries()) {
    assert.equal(point.index, index, `Missing sales point on ${description}`);
    assert(Number.isFinite(point.total));
    assert(point.keyboardAccessible && point.accessibleName?.includes("transaksi"));
    assert(point.width > 0 && point.height > 0);
    if (index > 0)
      assert(
        chart.points[index - 1].right <= point.left + 0.5,
        `Sales point hit areas overlap on ${description}`,
      );
  }
  assert(chart.points[0].label.visible && chart.points.at(-1).label.visible);
  const labels = chart.points
    .map((point) => point.label)
    .filter((label) => label.visible);
  for (let index = 1; index < labels.length; index++)
    assert(
      labels[index - 1].right <= labels[index].left + 0.5,
      `Sales date labels overlap on ${description}`,
    );
}
async function assertAlignedActions(group, { shift = false, minimum = 2 } = {}) {
  const buttons = await group.locator("button:visible").evaluateAll((nodes) =>
    nodes.map((button) => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        top: box.top,
        height: box.height,
        width: box.width,
        radius: style.borderRadius,
        fits:
          button.scrollWidth <= button.clientWidth + 1 &&
          button.scrollHeight <= button.clientHeight + 1,
      };
    }),
  );
  assert(buttons.length >= minimum, `Missing actions in ${group}`);
  const [first] = buttons;
  for (const item of buttons) {
    assert(item.height >= 44 && item.fits, `Small or clipped action in ${group}`);
    assert.equal(item.radius, first.radius);
    assert(
      Math.abs(item.height - first.height) < 1,
      `Unequal action heights in ${group}`,
    );
    if (shift) {
      assert.equal(item.top, first.top);
      assert(Math.abs(item.width - first.width) < 1, "Unequal shift button widths");
    }
  }
  if (shift) {
    assert.equal(buttons.length, 4);
    const recap = group.locator("[data-settlement-store]");
    assert(await recap.isVisible(), "Missing daily cashier recap action");
    assert.equal(await recap.textContent(), "Rekap");
    assert(first.height <= 48, "Oversized shift actions");
  }
}
async function assertSaveFooter(dialog) {
  const footer = dialog.locator(".modal-actions");
  assert.deepEqual(await footer.locator("button:visible").allTextContents(), [
    "Batal",
    "Simpan",
  ]);
  await assertAlignedActions(footer);
  const cancel = await footer
    .getByRole("button", { name: "Batal", exact: true })
    .boundingBox();
  const save = await footer
    .getByRole("button", { name: "Simpan", exact: true })
    .boundingBox();
  assert.equal(cancel.y, save.y);
  assert(Math.abs(cancel.width - save.width) < 1, "Unequal save and cancel widths");
}
const f = fixture();
Object.assign(
  f.state.access,
  Object.fromEntries(
    [
      "stock",
      "produce",
      "waste",
      "reports",
      "finance",
      "trace",
      "employees",
      "attendance",
      "master",
      "cancel",
    ].map((k) => [k, true]),
  ),
);
let state = createStockDemo(f.state);
state.employees = [
  {
    id: state.me.id,
    user_id: state.me.id,
    name: "Owner Test",
    role: "owner",
    active: true,
    store_ids: [],
    permissions: [],
  },
];
const live = () => {
  const value = structuredClone(state);
  delete value.stockDemo;
  return value;
};
const root = process.cwd(),
  output = process.env.SCREENSHOT_DIR || "test-results/ui-audit";
fs.mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  args: ["--no-sandbox"],
});
let page,
  step = { phase: "startup", theme: "light", width: 1600, view: "dashboard" };
try {
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [],
    missing = [],
    layouts = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await acceptConfirmations(page);
  const proofByPlan = new Map();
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
    if (u.pathname.endsWith("/pos_read")) return reply(live());
    if (u.pathname.startsWith("/backend/rest/v1/rpc/")) {
      const name = u.pathname.split("/").at(-1),
        p = route.request().postDataJSON();
      if (name === "pos_cash_deposits_read" && state.branchStockVersion >= 132)
        return reply({
          rows: [],
          periodDeposited: 0,
          summary: state.cashDepositSummary.filter(
            (row) => row.storeId === p.filters.storeId,
          ),
          serverDate: "2026-11-28",
        });
      if (name === "pos_supplier_note_proof")
        return reply(proofByPlan.get(p.plan_id) || null);
      if (name === "pos_warehouse_mutate" && p.action === "receipt_plan_save") {
        const { id, storeId, supplierId, date, lines, shippingCost, noteProof } =
          p.payload;
        assert(!("invoiceNo" in p.payload));
        proofByPlan.set(id, noteProof);
        state.receiptPlans.push({
          id,
          storeId,
          supplierId,
          date,
          lines,
          shippingCost,
          hasProof: !!noteProof,
          invoiceNo: "NS-202611-000042",
          receiving: { status: "open", revision: 0, quantities: {}, scans: [] },
        });
        return reply(live());
      }
      if (name === "pos_store_logo") return reply({ logo: "" });
      if (name === "pos_cashier_shift_mutate") {
        state = applyStockDemoAction(state, p.action, p.payload);
        return reply(live());
      }
      try {
        return reply(readStockDemo(state, name, p));
      } catch (error) {
        return route.fulfill({ status: 400, json: { message: error.message } });
      }
    }
    const file = path.join(
      root,
      "dist",
      u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname,
    );
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      missing.push(u.pathname);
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
          ".webmanifest": "application/manifest+json",
          ".webp": "image/webp",
          ".png": "image/png",
          ".jpg": "image/jpeg",
        }[path.extname(file)] || "application/octet-stream",
    });
  });
  await page.goto("https://test.invalid/pos/");
  await page.locator("#login-form").waitFor();
  const loginCard = page.locator(".auth-form");
  await assertGlass(loginCard, "login");
  await page.emulateMedia({ contrast: "more" });
  assert.equal(
    await loginCard.evaluate((el) => getComputedStyle(el).backgroundImage),
    "none",
  );
  await page.emulateMedia({ contrast: null });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
  const logoPixels = await page.locator(".auth-logo").evaluate(async (logo) => {
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const { icons } = await (await fetch(manifestUrl)).json();
    const sources = [
      logo.currentSrc,
      ...icons
        .filter((icon) => icon.purpose === "any")
        .map((icon) => new URL(icon.src, manifestUrl).href),
    ];
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    return Promise.all(
      sources.map(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        ctx.clearRect(0, 0, 32, 32);
        ctx.drawImage(img, 0, 0, 32, 32);
        const alpha = ctx.getImageData(0, 0, 32, 32).data.filter((_, i) => i % 4 === 3);
        return { src, transparent: alpha.includes(0), artwork: alpha.includes(255) };
      }),
    );
  });
  for (const { src, transparent, artwork } of logoPixels) {
    assert(
      transparent && artwork,
      `Expected visible artwork on a transparent canvas: ${src}`,
    );
  }
  const splash = await page.evaluate(async () => {
    const manifestUrl = document.querySelector('link[rel="manifest"]').href;
    const manifest = await (await fetch(manifestUrl)).json();
    const icon = new Image();
    icon.src = new URL(
      manifest.icons.find((entry) => entry.purpose === "maskable").src,
      manifestUrl,
    ).href;
    await icon.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = icon.naturalWidth;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = manifest.background_color;
    ctx.fillRect(0, 0, 1, 1);
    const background = ctx.getImageData(0, 0, 1, 1).data;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(icon, 0, 0);
    const size = canvas.width;
    const pixels = ctx.getImageData(0, 0, size, size).data;
    let artwork = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = 4 * (y * size + x);
        if (background.every((value, c) => value === pixels[i + c])) continue;
        if (
          pixels[i + 3] !== 255 ||
          Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) > size * 0.4
        )
          return false;
        artwork++;
      }
    }
    return artwork > 0;
  });
  assert(
    splash,
    "Android launch artwork must stay inside the safe zone and blend into the splash screen",
  );
  const menuBrand = await page.evaluate(async () => {
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((face) => face.status === "loaded");
    return {
      background: getComputedStyle(document.body).backgroundColor,
      logoBackground: getComputedStyle(document.querySelector(".auth-logo"))
        .backgroundColor,
      action: getComputedStyle(document.querySelector("#login-form .primary"))
        .backgroundColor,
      fonts: loaded.map((face) => face.family.replaceAll('"', "")).sort(),
    };
  });
  assert.deepEqual(menuBrand, {
    background: "rgb(237, 244, 241)",
    logoBackground: "rgba(0, 0, 0, 0)",
    action: "rgb(21, 92, 70)",
    fonts: ["DM Sans", "Manrope"],
  });
  await page.locator("[name=identifier]").fill("owner");
  await page.locator("[name=password]").fill("fixture");
  await page.locator("#login-form [type=submit]").click();
  await page.locator("#pos-main").waitFor();
  await page.locator('.shell[data-page="home"] .home-page').waitFor();
  const views = await page
    .locator("#pos-navigation [data-view]")
    .evaluateAll((nodes) => nodes.map((n) => n.dataset.view));
  const nav = async (view) => {
    step = { ...step, phase: "navigation", view };
    await openSidebar(page);
    const button = page.locator(`#pos-navigation [data-view="${view}"]`);
    await page.locator("#pos-sidebar").waitFor({ state: "visible" });
    if (await button.evaluate((el) => el.closest("details")?.open === false))
      await button.locator("xpath=ancestor::details/summary").click();
    await button.click();
    await page.locator(`.shell[data-page="${view}"] #pos-main`).waitFor();
  };
  for (const theme of ["light", "dark"]) {
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== theme)
      await page.locator("[data-theme-toggle]").click();
    for (const width of [1600, 1024, 900, 901, 390, 360, 320, 1600]) {
      step = { phase: "resize", theme, width, view: "dashboard" };
      console.log(`UI audit 117C: theme=${theme} width=${width}`);
      await page.setViewportSize({ width, height: 1000 });
      const inventoryStyles = new Map();
      for (const view of views) {
        await nav(view);
        if (view === "supplierNotes") {
          assert.equal(await page.locator("[data-legacy-labels]").count(), 0);
          const create = page.locator("[data-note-new]");
          if (await create.count()) {
            assert(
              await create.evaluate((button) => {
                const footer = button.closest("footer.page-action-row");
                const list = footer?.parentElement.querySelector(".note-list-panel");
                return (
                  !!list &&
                  list.getBoundingClientRect().bottom <=
                    button.getBoundingClientRect().top + 1
                );
              }),
              "Buat nota belongs below the supplier note list",
            );
          }
        }
        const duplicateHeading = await page.locator("#pos-main").evaluate((main) => {
          const normalize = (value) =>
            value
              .trim()
              .toLowerCase()
              .replace(/^master\s+/, "");
          const title = normalize(main.querySelector(".topbar h1").textContent);
          return [...main.querySelectorAll(".workspace-content h2")].find(
            (heading) =>
              !heading.closest("dialog, .sr-only, [hidden]") &&
              heading.getBoundingClientRect().width > 1 &&
              normalize(heading.textContent) === title,
          )?.textContent;
        });
        assert.equal(
          duplicateHeading,
          undefined,
          `Repeated page heading in ${view}: ${duplicateHeading}`,
        );
        await inspectPageFilters(
          page,
          `${view} ${theme} ${width}px`,
          [390, 1600].includes(width)
            ? path.join(output, `filters-${view}-${theme}-${width}.png`)
            : null,
        );
        if (view === "orders") {
          await selectOrderTab(page, "transactions");
          const { tabs, queue, scrollWidth, viewportWidth } =
            await readTransactionsLayout(page);
          assert(
            queue.y >= tabs.y + tabs.height && queue.y - tabs.y < 160,
            `Transactions must appear directly below POS tabs at ${width}px`,
          );
          assert(
            scrollWidth <= viewportWidth + 1,
            `Transactions tab overflow ${theme} ${width}px`,
          );
          await selectOrderTab(page, "cashier");
        }
        if (width === 390 || width === 1600) {
          const surface =
            {
              home: ".home-hero",
              orders: ".order-product",
              products: ".inv-catalog-card > .inv-variant-group",
              stock: ".inv-card",
              reports: ".report-menu, .report-detail",
              kitchen: ".kitchen-lane",
              payments: ".payment-group, .panel",
              devices: ".device-card",
              stores: ".location-section",
            }[view] ||
            ".panel, .stats, .supply-stats, .summary-grid, .shift-banner, .team-panel, .inv-card, .team-stats";
          if (view === "payments") {
            await page.locator('[data-open-page-editor="payment-settings-form"]').click();
            await assertGlass(
              page.locator("dialog[open] .payment-group"),
              `${view} ${theme} ${width}px`,
            );
            await page.locator("dialog[open] .modal-head .close").click();
          } else {
            await assertGlass(
              page.locator(".workspace-content").locator(surface),
              `${view} ${theme} ${width}px`,
            );
          }
        }
        const result = await page.evaluate(() => ({
          width: innerWidth,
          pageWidth: document.documentElement.scrollWidth,
          mainWidth: document.querySelector("main").clientWidth,
          mainScroll: document.querySelector("main").scrollWidth,
        }));
        if (["products", "stock"].includes(view)) {
          const appearance = await inventoryAppearance(
            page.locator(".inventory-workspace"),
          );
          assert(appearance.searchFillsWidth && appearance.resultsFit);
          inventoryStyles.set(view, appearance);
          await assertInventoryNumbers(
            page.locator(".inventory-workspace"),
            `${view} ${theme} ${width}px list`,
          );
        }
        if (view === "home" && width === 390) {
          const home = page.locator(".home-page");
          const card = home.locator(".home-shortcuts");
          const more = card.getByRole("button", { name: "Menu", exact: true });
          const tiles = card.locator(".home-tile:visible");
          assert.equal(await tiles.count(), 8);
          await more.focus();
          await more.press("Enter");
          assert(await card.locator("#home-extra").isVisible());
          const collapse = card.getByRole("button", { name: "Ringkas" });
          assert.equal(await collapse.getAttribute("aria-expanded"), "true");
          const shortcuts = await tiles.evaluateAll((nodes) =>
            nodes.map((button) => ({
              view: button.dataset.view,
              paints: Array.from(button.querySelectorAll("svg *")).flatMap((shape) => {
                if (!(shape instanceof SVGGeometryElement)) return [];
                const { fill, stroke } = getComputedStyle(shape);
                return [fill, stroke].filter((paint) => paint !== "none");
              }),
              height: button.getBoundingClientRect().height,
            })),
          );
          assert(shortcuts.length > 8);
          assert.equal(
            new Set(shortcuts.map((item) => item.view)).size,
            shortcuts.length,
          );
          const green = await collapse.evaluate((el) => getComputedStyle(el).color);
          for (const { view, paints, height } of shortcuts) {
            assert(paints.length > 0, `Missing icon artwork for ${view}`);
            assert(
              paints.every((paint) => paint === green),
              `Icon color for ${view}`,
            );
            assert(height >= 44, `Shortcut touch target for ${view}`);
          }
          await card.screenshot({
            path: path.join(output, `akses-cepat-${theme}-390.png`),
          });
          await collapse.click();
          assert.equal(await more.getAttribute("aria-expanded"), "false");
          assert.equal(await tiles.count(), 8);
          const eye = home.getByRole("button", { name: "Sembunyikan saldo" });
          await eye.click();
          assert(await home.locator(".home-mask").isVisible());
          assert(!(await home.locator(".home-trend").isVisible()));
          assert(!(await home.locator(".home-value").isVisible()));
          await home.getByRole("button", { name: "Tampilkan saldo" }).click();
          assert.equal(
            await home
              .locator(".home-grid")
              .first()
              .evaluate(
                (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
              ),
            4,
          );
        }
        if (view === "crm" && (width === 390 || width === 1024)) {
          const rules = page.locator("[data-crm-tab=rules]");
          await rules.click();
          await assertSelectedControl(rules);
          assert(await page.locator("[data-crm-panel=rules]").isVisible());
          await page.locator("[data-crm-tab=members]").click();
        }
        if (view === "home" && width === 390) {
          assert.equal(await page.locator("[data-dash-tab]").count(), 0);
          const trend = page.locator(".home-trend");
          assert(await trend.locator(".dash-chart").isVisible());
          for (const [period, points] of [
            ["day", 6],
            ["last30", 10],
            ["last7", 7],
          ]) {
            const filter = trend.locator(`[data-home-period="${period}"]`);
            await filter.click();
            assert.equal(await filter.getAttribute("aria-pressed"), "true");
            assert.equal(await trend.locator("[data-dash-bar]").count(), points);
          }
          assert(await page.locator("[data-home-sales]").isVisible());
        }
        if (view === "shifts") {
          assert(
            await page.getByRole("tab", { name: "Riwayat", exact: true }).isVisible(),
          );
          assert(await page.getByRole("tab", { name: "Aktif", exact: true }).isVisible());
        }
        if (view === "orders") {
          const actions = page.locator(".shift-banner-actions");
          const options = actions.locator(".shift-more summary");
          assert(await options.isVisible());
          assert(
            await actions.locator("[data-shift-open], [data-shift-close]").isVisible(),
          );
          await options.click();
          for (const selector of [
            "[data-settlement-store]",
            "[data-cash-deposit]",
            "[data-deposit-history]",
          ])
            assert(await actions.locator(selector).isVisible());
          await options.click();
          const grid = page.locator("#order-products");
          const area = await grid.boundingBox();
          const card = await grid.locator(".order-product:visible").first().boundingBox();
          assert(area.height >= card.height - 1, "Catalogue clipped the first product");
          if (width >= 761) {
            const cart = await page.locator(".order-summary").boundingBox();
            assert(
              Math.abs(area.y + area.height - cart.y - cart.height) < 2,
              "Unused space below catalogue",
            );
          }
        }
        if (view === "reports") {
          const statement = page.locator(".report-statement, .statement-hero").first();
          assert(await statement.isVisible(), "Ringkasan laba rugi is visible");
          assert(
            await page
              .getByRole("heading", { name: "Rincian pengeluaran", exact: true })
              .isVisible(),
          );
          if (await page.locator(".report-sales-chart").isVisible())
            await assertReportChart(page, `${theme} ${width}px`);
        }
        if (width <= 390) {
          if (view === "reports")
            await assertAlignedActions(page.locator(".flat-report-export"));
          if (view === "documents")
            for (const group of await page.locator(".doc-toolbar").all())
              await assertAlignedActions(group, { minimum: 1 });
          if (view === "employees") {
            const menu = page.locator(".employee-more").first();
            await menu.locator("summary").click();
            await assertAlignedActions(menu);
            await menu.locator("summary").click();
          }
        }
        if (["devices", "payments", "production"].includes(view)) {
          await page.locator("[data-open-page-editor]").click();
          const save = page
            .locator("#device-settings, #payment-settings-form, #production-form")
            .getByRole("button", { name: "Simpan", exact: true });
          assert(await save.isVisible(), `Missing save action on ${view}`);
          await assertSaveFooter(page.locator("dialog[data-page-form][open]"));
          await page.locator("dialog[data-page-form] .modal-head .close").click();
        }
        if (view === "orders") {
          const cards = await page
            .locator("#order-products .order-product:visible")
            .evaluateAll((nodes) =>
              nodes.map((card) => {
                const rect = (selector) =>
                  card.querySelector(selector).getBoundingClientRect();
                const box = card.getBoundingClientRect();
                const info = rect(".order-product-info");
                const photo = rect(".order-product-photo");
                const footer = rect(".order-product-footer");
                const action = rect(".order-product-add");
                return {
                  name: card.querySelector("strong").textContent,
                  top: box.top,
                  actionBottom: action.bottom,
                  width: action.width,
                  height: action.height,
                  fits:
                    photo.left >= info.right - 1 &&
                    footer.top >= Math.max(info.bottom, photo.bottom) - 1 &&
                    action.bottom <=
                      box.bottom - parseFloat(getComputedStyle(card).paddingBottom) + 1 &&
                    action.right <=
                      box.right - parseFloat(getComputedStyle(card).paddingRight) + 1 &&
                    rect(".order-stock-status").right <= action.left + 1 &&
                    card.scrollWidth <= card.clientWidth + 1,
                };
              }),
            );
          assert(cards.length > 0, "Missing catalogue cards");
          const rowBottoms = new Map();
          for (const card of cards) {
            assert(card.fits, `Catalogue content overlaps on ${card.name} at ${width}px`);
            assert(card.height >= 44);
            assert.equal(card.width, cards[0].width);
            assert.equal(card.height, cards[0].height);
            if (rowBottoms.has(card.top))
              assert(
                Math.abs(rowBottoms.get(card.top) - card.actionBottom) <= 1,
                `Misaligned catalogue action on ${card.name}`,
              );
            rowBottoms.set(card.top, card.actionBottom);
          }
        }
        layouts.push({ theme, width, view, ...result });
        assert(
          result.pageWidth <= width + 1,
          `${view} ${theme} page overflow ${width}: ${result.pageWidth}`,
        );
        if (
          [1600, 390].includes(width) &&
          ["home", "products", "orders", "reports", "documents"].includes(view)
        )
          await page.screenshot({
            path: path.join(output, `${view}-${theme}-${width}.png`),
            fullPage: true,
          });
      }
      assert.deepEqual(
        inventoryStyles.get("stock"),
        inventoryStyles.get("products"),
        `Store Inventory must use the Master Barang layout at ${theme} ${width}px`,
      );
      await nav("products");
      step.phase = "product dialog";
      await page.locator("#add-catalog-product").click();
      const productDialog = page.locator("dialog.product-entry-modal[open]");
      await productDialog.waitFor({ state: "visible" });
      await assertSaveFooter(productDialog);
      assert(
        await productDialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        `product dialog overflow ${width}`,
      );
      const fields = await productDialog.evaluate((el) =>
        ["itemType", "stockUnit", "sku", "barcode", "priceKg", "pricePiece"].map(
          (name) => {
            const source = el.querySelector(`[name="${name}"]`);
            const control = document.getElementById(source.dataset.searchInput) || source;
            const { left, top, width } = control.getBoundingClientRect();
            return { left, top, width };
          },
        ),
      );
      const [type, unit, sku, barcode, kg, piece] = fields;
      const columns = await productDialog
        .locator(".product-entry-top")
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      if (columns === 2) {
        assert.deepEqual([sku.left, kg.left], [type.left, type.left]);
        assert.deepEqual([barcode.left, piece.left], [unit.left, unit.left]);
        assert.equal(sku.top, barcode.top);
        assert.equal(kg.top, piece.top);
        assert(fields.every((field) => Math.abs(field.width - type.width) < 1));
      } else {
        assert(
          fields.every((field) => field.left === type.left && field.width === type.width),
        );
        assert(fields.every((field, i) => i === 0 || field.top > fields[i - 1].top));
      }
      await productDialog.getByRole("button", { name: "Tutup", exact: true }).click();
      await productDialog.waitFor({ state: "hidden" });
      await nav("stock");
      step.phase = "receipt dialog";
      await page
        .locator('.inventory-workspace summary[aria-label="Tindakan barang"]')
        .click();
      await page.locator("#add-receipt").click();
      await page.locator("dialog[open] #receive-durian").click();
      // close() clears [open] before the queued close event removes the chooser.
      // Inspect the new receipt, even while that closed dialog is still in the DOM.
      const receiptDialog = page.locator("dialog.receipt-shipment-dialog[open]");
      await receiptDialog.waitFor({ state: "visible" });
      assert(
        await receiptDialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        `receipt dialog overflow ${width}`,
      );
      await receiptDialog.getByRole("button", { name: "Tutup", exact: true }).click();
      await receiptDialog.waitFor({ state: "hidden" });
    }
  }
  // Refresh retains login; all module URLs must resolve to one identity per path.
  step.phase = "reload and resources";
  await page.reload();
  await page.locator("#pos-main").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  const duplicates = await page.evaluate(() => {
    const urls = new Map();
    for (const entry of performance.getEntriesByType("resource")) {
      const u = new URL(entry.name);
      if (!/\.(mjs|js)$/.test(u.pathname)) continue;
      if (!urls.has(u.pathname)) urls.set(u.pathname, new Set());
      urls.get(u.pathname).add(u.search);
    }
    return [...urls]
      .filter(([, values]) => values.size > 1)
      .map(([pathname]) => pathname);
  });
  assert.deepEqual(duplicates, []);
  // Populated POS/kitchen fixtures exercise the same actions as the isolated demo.
  // These records stay inside the intercepted test backend and never reach production.
  {
    const previousState = state;
    state = createStockDemo(f.state);
    state.employees = previousState.employees;
    const drinks = state.posCategories.find((category) => category.name === "Minuman");
    state.products.find((product) => product.id === f.water.id).posCategoryIds = [
      drinks.id,
    ];
    const mutateFixture = (action, payload) => {
      state = applyStockDemoAction(state, action, {
        id: id(),
        storeId: f.store,
        date: today(),
        ...payload,
      });
    };
    mutateFixture("cashier_shift_open", { openingCash: 0 });
    const queued = id(),
      preparing = id(),
      ready = id(),
      direct = id();
    for (const [orderId, productId, tableNo, note] of [
      [queued, f.menu.id, "2", "Es durian, belum mulai dibuat"],
      [preparing, f.menu.id, "5", "Es durian tanpa tambahan gula"],
      [ready, f.menu.id, "7", "Es durian siap diserahkan"],
      [direct, f.water.id, "", "Air mineral takeaway"],
    ]) {
      const product = state.products.find((item) => item.id === productId);
      mutateFixture("order_create", {
        id: orderId,
        payment: "Tunai",
        paid: product.salePrice,
        tableNo,
        note,
        lines: [{ productId, qty: 1, price: product.salePrice }],
      });
    }
    for (const orderId of [preparing, ready]) mutateFixture("order_start", { orderId });
    mutateFixture("order_ready", { orderId: ready });
    step = { phase: "POS tabs and preserved draft", view: "orders", width: 1600 };
    await page.reload();
    await page.locator("#pos-main").waitFor();
    await page.setViewportSize({ width: 1600, height: 1000 });
    await nav("orders");
    assert.deepEqual(
      await page
        .locator('.order-page-tabs [role="tab"]')
        .evaluateAll((tabs) => tabs.map((tab) => tab.dataset.orderTab)),
      ["cashier", "transactions", "void"],
    );
    assert(await page.locator("#order-panel-cashier").isVisible());
    assert(await page.locator("#order-panel-transactions").isHidden());
    step = { ...step, phase: "Sticky POS tabs and cart", width: 950 };
    await page.setViewportSize({ width: 950, height: 720 });
    await openSidebar(page);
    assert.equal(
      await page.locator(".shell").getAttribute("data-sidebar-collapsed"),
      "false",
    );
    await page.locator(".shell").evaluate(async (shell) => {
      await Promise.all(shell.getAnimations().map((animation) => animation.finished));
    });
    const catalog = page.locator("#order-products");
    const tabsBefore = await page.locator(".order-page-tabs").boundingBox();
    await catalog.evaluate((el) => el.scrollTo({ top: 320, behavior: "instant" }));
    assert(
      await catalog.evaluate((el) => el.scrollTop >= 200),
      "The narrow POS catalog must scroll",
    );
    const stickyTabs = await page.locator(".order-page-tabs").boundingBox(),
      cartHeading = await page.locator(".order-summary-head").boundingBox();
    assert.equal(stickyTabs.y, tabsBefore.y);
    assert(stickyTabs.y >= 0 && stickyTabs.y + stickyTabs.height < 720);
    assert(
      cartHeading.y >= stickyTabs.y + stickyTabs.height && cartHeading.y < 720,
      "Sticky POS tabs must remain above the cart heading with the desktop sidebar open",
    );
    await catalog.evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
    await page.setViewportSize({ width: 1600, height: 1000 });
    step = { ...step, phase: "POS tabs and preserved draft", width: 1600 };
    await page.locator(`[data-menu-key="product:${f.water.id}"]`).click();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await openCheckoutOptions(page);
    await page.locator("#order-table").selectOption("11");
    await page.locator("#order-note").fill("Pesanan berikutnya tetap tersimpan");
    await page.locator("#order-search").fill("Air");
    await page.locator(`[data-order-category="${drinks.id}"]`).click();
    const beforeSwitch = {
      cart: await page.locator("#order-draft").innerText(),
      total: await page.locator("#order-total").innerText(),
    };
    await selectOrderTab(page, "transactions");
    assert.equal(await page.locator("[data-order-count]").innerText(), "4");
    assert.equal(await page.locator(".order-transaction").count(), 4);
    assert.deepEqual(
      await page
        .locator('.order-transaction [data-op="order_receipt"]')
        .evaluateAll((buttons) => buttons.map((button) => button.dataset.id)),
      [ready, preparing, queued, direct],
      "Ready orders must be above preparing, queued and completed transactions",
    );
    for (const orderId of [queued, preparing, ready, direct]) {
      const row = page.locator(`.order-transaction:has([data-id="${orderId}"])`);
      assert.match(await row.innerText(), /Lunas/);
      assert.equal(await row.locator('[data-op="pay"]').count(), 0);
    }
    assert.equal(await page.locator('[data-op="order_complete"]').count(), 1);
    const cashierTab = page.locator('[data-order-tab="cashier"]'),
      transactionsTab = page.locator('[data-order-tab="transactions"]');
    await transactionsTab.press("Home");
    assert.equal(await cashierTab.getAttribute("aria-selected"), "true");
    assert(await cashierTab.evaluate((node) => node === document.activeElement));
    assert.equal(await page.locator("#order-search").inputValue(), "Air");
    assert.equal(await page.locator("#order-table").inputValue(), "11");
    assert.equal(
      await page.locator("#order-note").inputValue(),
      "Pesanan berikutnya tetap tersimpan",
    );
    assert(await page.locator(".order-options #order-table").isVisible());
    assert.equal(
      await page
        .locator(`[data-order-category="${drinks.id}"]`)
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(await page.locator("#order-draft").innerText(), beforeSwitch.cart);
    assert.equal(await page.locator("#order-total").innerText(), beforeSwitch.total);
    const voidTab = page.locator('[data-order-tab="void"]');
    await cashierTab.press("ArrowLeft");
    assert.equal(await voidTab.getAttribute("aria-selected"), "true");
    await voidTab.press("ArrowRight");
    assert.equal(await cashierTab.getAttribute("aria-selected"), "true");
    await cashierTab.press("End");
    assert.equal(await voidTab.getAttribute("aria-selected"), "true");
    await voidTab.press("ArrowLeft");
    assert.equal(await transactionsTab.getAttribute("aria-selected"), "true");

    // The normal polling path must refresh a hidden cashier's queue without changing tabs.
    const screenshotState = state;
    mutateFixture("order_ready", { orderId: preparing });
    await page.locator(`[data-op="order_complete"][data-id="${preparing}"]`).waitFor({
      state: "visible",
      timeout: 12000,
    });
    assert.equal(await transactionsTab.getAttribute("aria-selected"), "true");
    assert(await page.locator("#order-panel-cashier").isHidden());
    await page.locator(`[data-op="order_receipt"][data-id="${ready}"]`).click();
    await page.locator(".receipt-print").waitFor();
    assert.match(await page.locator(".receipt-print").innerText(), /Es durian/);
    assert.equal(await page.locator("dialog[open] #print-order").innerText(), "Cetak");
    await selectOrderTab(page, "cashier");
    assert.equal(await page.locator("#order-search").inputValue(), "Air");
    assert.equal(await page.locator("#order-table").inputValue(), "11");
    assert.equal(
      await page.locator("#order-note").inputValue(),
      "Pesanan berikutnya tetap tersimpan",
    );
    assert.equal(await page.locator("#order-draft").innerText(), beforeSwitch.cart);
    assert.equal(await page.locator("#order-total").innerText(), beforeSwitch.total);
    await page.locator("[data-remove-line]").click();
    // Reload the saved fixture to capture one paid order in each kitchen lane.
    state = screenshotState;
    await page.reload();
    await page.locator("#pos-main").waitFor();
    for (const theme of ["light", "dark"]) {
      if ((await page.locator("html").getAttribute("data-theme")) !== theme)
        await page.locator("[data-theme-toggle]").click();
      for (const width of [1600, 390]) {
        step = { phase: "POS transaction screenshots", theme, width, view: "orders" };
        await page.setViewportSize({ width, height: 1000 });
        await nav("orders");
        await selectOrderTab(page, "transactions");
        await assertGlass(page.locator(".order-queue"), "POS transactions");
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `Populated POS transactions overflow ${theme} ${width}px`,
        );
        assert.equal(await page.locator(".order-transaction").count(), 4);
        await page.screenshot({
          path: path.join(output, `orders-transactions-${theme}-${width}.png`),
          fullPage: true,
        });
        await nav("kitchen");
        step.phase = "Populated kitchen screenshots";
        assert.equal(await page.locator(".kitchen-ticket").count(), 3);
        for (const status of ["queued", "preparing", "ready"])
          assert.equal(
            await page
              .locator(`.kitchen-lane[data-status="${status}"] .kitchen-ticket`)
              .count(),
            1,
          );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `Populated kitchen overflow ${theme} ${width}px`,
        );
        await assertGlass(page.locator(".kitchen-lane"), "populated kitchen");
        await page.screenshot({
          path: path.join(output, `kitchen-populated-${theme}-${width}.png`),
          fullPage: true,
        });
        // Close the auto-selected desktop ticket before it becomes a mobile dialog.
        const ticket = page.locator("dialog[open][data-record-detail]");
        if (await ticket.isVisible()) {
          await ticket.locator(".modal-head .close").click();
          await ticket.waitFor({ state: "hidden" });
        }
      }
    }
    state = previousState;
    await page.reload();
    await page.locator("#pos-main").waitFor();
  }
  // Operational back-office pages use different navigation and tables than the legacy fixture.
  const [origin, destination] = state.stores;
  origin.locationType = destination.locationType = "store";
  const item = state.products.find((product) => product.stockUnit === "pcs");
  const fruit = state.products.find((product) => product.stockUnit === "kg_butir");
  const fruitLabel = "92022311260000010002000160";
  state.fruitUnits = [
    ...(state.fruitUnits || []),
    {
      barcode: fruitLabel,
      productId: fruit.id,
      storeId: origin.id,
      grams: 160,
      status: "available",
    },
  ];
  state.branchPrices = [
    ...(state.branchPrices || []),
    {
      productId: fruit.id,
      storeId: origin.id,
      stockUnit: "kg_butir",
      priceKg: 150000,
      pricePiece: 300000,
    },
  ];
  item.barcode = "4006381333931";
  item.name = "Crystalyn kemasan " + "A".repeat(50);
  state.products.push({
    id: "catalog-without-stock",
    name: "Kemasan belum tersedia",
    sku: "AUDIT-NO-STOCK",
    barcode: "0012345678901",
    itemType: "direct",
    stockUnit: "pcs",
    salePrice: 3000,
    category: null,
    posCategoryIds: [],
  });
  Object.assign(state, {
    supplierNotesVersion: 112,
    supplierNoteCancelVersion: 134,
    supplierNoteProofVersion: 137,
    warehouseVersion: 107,
    warehouseWorkflowVersion: 114,
    branchStockVersion: 132,
    branchPricingVersion: 123,
    branchNoteVersion: 135,
    pettyCashVersion: 130,
    retailBalance: 775000,
    // The sales-day action is rendered only for days with transactions.
    sales: [
      {
        id: id(),
        storeId: origin.id,
        date: today(),
        payment: "Tunai",
        total: 250000,
        lines: [
          {
            kind: "unit",
            productId: item.id,
            unit: "pcs",
            qty: 1,
            price: 250000,
            total: 250000,
          },
        ],
      },
    ],
    cashDepositVersion: 92,
    cashDepositSummary: state.stores.map((st) => ({
      storeId: st.id,
      netCash: st.id === origin.id ? 200000 : 100000,
      netSales: st.id === origin.id ? 1450000 : 500000,
      salesToday: st.id === origin.id ? 250000 : 120000,
      deposited: st.id === origin.id ? 1000000 : 500000,
      pending: st.id === origin.id ? 450000 : 0,
      count: 1,
    })),
    pettyBalances: { [origin.id]: 2500000 },
    pettyRequests: [
      {
        id: "funds",
        store_id: origin.id,
        requested_at: "2026-11-27T00:00:00Z",
        status: "pending",
        amount: 150000,
        reason: "Penggantian perlengkapan toko",
      },
    ],
    locations: state.stores,
    branchNotes: [
      {
        id: "note",
        sourceId: origin.id,
        targetId: destination.id,
        number: "NT-4",
        origin,
        destination,
        status: "ready",
        requested: [{ productId: item.id, name: item.name, qty: 100, unit: "pcs" }],
        lines: [],
      },
    ],
    receiptPlans: [
      {
        id: "receipt",
        invoiceNo: "546-" + "8".repeat(48),
        date: "2026-11-27",
        supplierId: state.suppliers[0].id,
        storeId: origin.id,
        lines: [
          { productId: item.id, purchaseCost: 300000 },
          { productId: fruit.id, purchaseCost: 11234567890 },
        ],
        expected: {
          [item.id]: { qty: 150, unit: "pcs" },
          [fruit.id]: { kg: 2, pieces: 1 },
        },
        receiving: {
          status: "completed",
          revision: 1,
          quantities: { [item.id]: { qty: 150 } },
          scans: [
            { barcode: "92021511260003210000000162", grams: 2000, productId: fruit.id },
          ],
        },
        receivedId: "shipment",
        invoiceTracked: true,
        shippingTracked: true,
        payments: [],
        shippingCost: 10000,
      },
    ],
    transfers: [
      {
        id: "transfer",
        sourceId: origin.id,
        targetId: destination.id,
        createdAt: "2026-11-27T23:00:00Z",
        receivedAt: "2026-11-28T01:00:00Z",
        deliveryNo: "SJ-CBG-202611-000005",
        invoiceNo: null,
        origin,
        destination,
        status: "received",
        items: [],
        lines: [
          {
            kind: "unit",
            productName: item.name,
            sourceLotId: "batch-crystalyn",
            qty: 100,
            unit: "pcs",
          },
        ],
      },
    ],
  });
  state.access.backoffice = true;
  state.access.cut = true;
  state.employees.find((p) => p.id === state.me.id).profile_photo =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
  await page.reload();
  await page
    .locator('#pos-navigation [data-view="retailFunds"]')
    .waitFor({ state: "attached" });
  step.phase = "operational report handoffs";
  await page.locator('.shell[data-page="home"] .home-page').waitFor();
  assert.match(await page.locator(".home-value").innerText(), /775\.000/);
  const shortcuts = page.locator(".home-body > .home-shortcuts:first-child");
  const depositCard = page.locator(".home-body");
  await shortcuts.waitFor();
  const queue = page.locator(".home-work-grid");
  await assertGlass(queue, "Perlu ditindaklanjuti");
  const rows = await queue
    .locator(".home-work-card")
    .evaluateAll((nodes) => nodes.map((row) => row.getBoundingClientRect().left));
  assert(
    rows.length > 1 && new Set(rows).size === 1,
    "Work items must align in one list",
  );
  assert((await queue.locator("strong").allTextContents()).every((x) => Number(x) > 0));
  await queue.locator('[data-branch-note="note"]').click();
  await page.locator('dialog[open] [data-note-action="approve"]').waitFor();
  await page.locator("dialog[open] .modal-head .close").click();
  await depositCard.getByRole("button", { name: "Riwayat", exact: true }).click();
  const history = page.locator("dialog.cash-deposit-history[open]");
  await history.getByText("Belum ada setoran pada periode ini.").waitFor();
  await assertFilterGeometry(history, "Deposit history dialog");
  await history.getByRole("button", { name: "Selesai" }).click();
  const hero = page.locator(".home-hero");
  assert.equal(
    await hero.locator(".account-profile img").getAttribute("alt"),
    "Foto Owner Test",
  );
  assert.deepEqual(await hero.locator(".home-financials dt").allTextContents(), [
    "Belum disetor",
    "Tagihan supplier",
    "Omzet hari ini",
  ]);
  assert.match(
    await hero.locator(".home-financials").innerText(),
    /450\.000[\s\S]+11\.234\.867\.890/,
  );
  await hero.getByRole("button", { name: "Sembunyikan saldo" }).click();
  assert.equal(await hero.locator("[data-home-amount]:visible").count(), 0);
  await hero.getByRole("button", { name: "Tampilkan saldo" }).click();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    );
    assert(
      await page
        .locator(".home-value")
        .evaluate(
          (el) => el.offsetHeight < parseFloat(getComputedStyle(el).lineHeight) * 1.2,
        ),
    );
    assert(
      await hero
        .locator(".home-financials dd")
        .evaluateAll((cells) =>
          cells.every((cell) => cell.scrollWidth <= cell.clientWidth + 1),
        ),
    );
    assert(await hero.locator(".account-profile strong").isVisible());
    if (width === 390 || width === 1280) {
      if (width === 390) {
        await openSidebar(page);
        await page.locator("#pos-sidebar [data-sidebar-toggle]").click();
        await page.locator("#pos-sidebar").waitFor({ state: "hidden" });
      }
      await page.screenshot({
        path: path.join(output, `beranda-pusat-${width}.png`),
        animations: "disabled",
      });
    }
  }
  assert.equal(await page.locator("[data-dash-tab]").count(), 0);
  await page.locator("#dash-store").selectOption(origin.id);
  const displayed = await page
    .locator(".home-financials > div")
    .last()
    .locator("dd")
    .innerText();
  const amountCell = hero.locator(".home-financials dd").last();
  await amountCell.scrollIntoViewIfNeeded();
  const amountBox = await amountCell.boundingBox();
  await page.mouse.click(
    amountBox.x + amountBox.width / 2,
    amountBox.y + amountBox.height / 2,
  );
  assert.equal(
    await page.locator('[data-report-tab="summary"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await page
      .locator(".operating-statement tr")
      .filter({ has: page.getByRole("cell", { name: "Penjualan bersih", exact: true }) })
      .getByRole("cell")
      .last()
      .innerText(),
    displayed,
  );
  await page.locator(`[data-sales-day="${today()}"]`).click();
  const salesDetail = page.locator("dialog[open]").filter({ hasText: "Transaksi" });
  await salesDetail.waitFor();
  await salesDetail.locator(".modal-head .close").click();
  assert.equal(await page.locator("#report-store").inputValue(), origin.id);
  assert.equal(await page.locator("#report-period").inputValue(), "day");
  await page.setViewportSize({ width: 1280, height: 860 });
  for (const [kind, title] of [
    ["payments", "Pembayaran"],
    ["stores", "Per toko"],
  ]) {
    await page.locator(`[data-report-tab="${kind}"]`).click();
    await page.locator(`#report-result[data-report-kind="${kind}"]`).waitFor();
    const detail = page.locator("#report-detail");
    await detail.getByRole("heading", { name: title, exact: true }).waitFor();
    const menuBox = await page.locator(".report-menu").boundingBox();
    const detailBox = await detail.boundingBox();
    assert(
      menuBox && detailBox && menuBox.x + menuBox.width <= detailBox.x,
      "Report list and detail must be side by side",
    );
    assert.equal(await page.locator("dialog[open]").count(), 0);
  }
  await page.locator('[data-report-tab="deliveries"]').click();
  await page.setViewportSize({ width: 360, height: 800 });
  const recordList = page.locator("dialog[open] .record-list-picker");
  if (await recordList.isVisible()) await recordList.click();
  assert(!(await page.locator("#report-controls").isVisible()));
  await page.locator("#report-delivery-query").fill("000005");
  await page.locator("#report-filter-toggle").click();
  await page.locator("#report-period").selectOption("custom");
  await page.locator("#report-from").fill("2026-11-28");
  await page.locator("#report-to").fill("2026-11-28");
  await page.locator("#report-delivery-status").selectOption("received");
  await page.locator("#report-filter-apply").click();
  assert.match(
    await page.locator("#report-result tbody").innerText(),
    /SJ-CBG-202611-000005/,
  );
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
  );
  await page.locator("#report-filter-toggle").click();
  assert.match(await page.locator("#report-filter-caption").innerText(), /000005/);
  await page.keyboard.press("Escape");
  await page.screenshot({
    path: "test-results/reports-admin/deliveries-mobile.png",
    fullPage: true,
  });
  const reportDownload = page.waitForEvent("download");
  await page.locator("#report-excel").click();
  assert(
    fs
      .readFileSync(await (await reportDownload).path())
      .includes(Buffer.from("SJ-CBG-202611-000005")),
  );
  await page.locator("#report-delivery-query").fill("SJ tidak ada");
  const emptyDeliveries = page.locator('#report-result .flat-empty[role="status"]');
  await emptyDeliveries.waitFor({ state: "visible" });
  assert.match(await emptyDeliveries.innerText(), /Belum ada data/);
  assert.equal(await page.locator("#report-result tbody tr").count(), 0);
  assert.doesNotMatch(await page.locator("#report-result").innerText(), /SJ-CBG/);
  await nav("home");
  await nav("reports");
  await page
    .locator(".report-menu")
    .getByRole("button", { name: "Laporan", exact: true })
    .click();
  await page.locator('[data-report-tab="batches"]').click();
  assert.equal(
    await page.locator('[data-report-tab="batches"]').getAttribute("aria-pressed"),
    "true",
  );
  await page.locator(".flat-batch-filter > summary").click();
  await assertFilterGeometry(page.locator(".flat-batch"), "Batch report filters");
  await page.locator(".flat-batch-filter [data-range-preset]").selectOption("custom");
  await page.locator("#batch-from").fill("2026-11-29");
  await page.locator("#batch-to").fill("2026-11-28");
  assert(await page.locator("#report-pdf").isDisabled());
  await page
    .locator(".report-menu")
    .getByRole("button", { name: "Laporan", exact: true })
    .click();
  await page.locator('[data-report-tab="expenses"]').click();
  await page.locator('#report-result [data-view="retailFunds"]').click();
  await page.locator('.shell[data-page="retailFunds"]').waitFor();
  step.phase = "fixed bottom dock and scanner";
  await page.setViewportSize({ width: 320, height: 844 });
  const dock = page.locator(".system-dock");
  const menu = dock.locator("[data-sidebar-toggle]");
  const assertFixedDock = async () => {
    assert.deepEqual(
      await dock
        .locator("[data-view]")
        .evaluateAll((buttons) => buttons.map((button) => button.dataset.view)),
      ["home", "reports", "history"],
    );
    assert.equal(await dock.locator("[data-dock-settings]").count(), 0);
    assert.equal(await dock.locator("button").count(), 5);
    assert.equal(await menu.innerText(), "Menu");
  };
  await assertFixedDock();
  assert.equal(await menu.getAttribute("aria-label"), "Buka sidebar");
  await menu.focus();
  await menu.press("Enter");
  await page.locator('.shell[data-mobile-open="true"]').waitFor();
  assert.equal(await menu.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  await page.locator("#pos-sidebar").waitFor({ state: "hidden" });
  assert.equal(await menu.getAttribute("aria-expanded"), "false");
  assert(await page.locator('.shell[data-page="retailFunds"]').isVisible());
  const switchSpace = async (space) => {
    await openSidebar(page);
    await page.locator(`[data-workspace="${space}"]`).click();
    if (await page.locator('.shell[data-mobile-open="true"]').count())
      await page.locator("#pos-sidebar [data-sidebar-toggle]").click();
  };
  const scan = dock.getByRole("button", { name: "Pindai barang" });
  const bounds = await scan.boundingBox();
  assert(Math.abs(bounds.x + bounds.width / 2 - 160) < 2);
  assert(bounds.y + bounds.height <= 844);
  const lookup = page.getByRole("dialog", { name: "Pindai barang" });
  await page.evaluate((bits) => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 500;
        canvas.height = 160;
        const ctx = canvas.getContext("2d");
        const media = canvas.captureStream(12);
        const [track] = media.getVideoTracks();
        window.lookupTestTrack = track;
        const paint = () => {
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, 500, 160);
          ctx.fillStyle = "black";
          [...bits].forEach((bit, i) => {
            if (bit === "1") ctx.fillRect(60 + i * 4, 18, 4, 124);
          });
        };
        paint();
        const timer = setInterval(() => {
          if (track.readyState === "ended") clearInterval(timer);
          else paint();
        }, 80);
        return media;
      },
    });
  }, "10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101");
  await scan.click();
  await lookup.getByRole("heading", { name: item.name }).waitFor({ timeout: 12000 });
  assert.equal(await lookup.getByLabel("Barcode atau SKU").inputValue(), item.barcode);
  assert.equal(await page.evaluate(() => window.lookupTestTrack.readyState), "ended");
  await page.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    }),
  );
  await lookup.getByRole("button", { name: "Pindai", exact: true }).click();
  await lookup.getByText(/Akses kamera belum diizinkan/).waitFor();
  const codeInput = lookup.getByLabel("Barcode atau SKU");
  await codeInput.fill("barang-tidak-dikenal");
  await codeInput.press("Enter");
  await lookup.getByText(/Barang tidak ditemukan/).waitFor();
  await codeInput.fill(fruit.sku);
  await lookup.getByRole("button", { name: "Cari", exact: true }).click();
  await lookup.getByRole("heading", { name: fruit.name }).waitFor();
  await codeInput.fill(fruitLabel);
  await codeInput.press("Enter");
  const summary = lookup.locator(".lookup-summary");
  assert.deepEqual(await summary.locator("dt").allTextContents(), [
    "Berat buah",
    "Harga sesuai berat",
  ]);
  assert.match(await summary.innerText(), /0,16 kg/);
  assert.match(await summary.innerText(), /24\.000/);
  assert.match(await summary.innerText(), /150\.000.*\/ kg/);
  assert.match(await summary.innerText(), /300\.000.*\/ butir/);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const panel = await summary.boundingBox();
    const controls = await lookup.locator("[data-lookup-camera]").boundingBox();
    assert(panel.y >= 0 && panel.y + panel.height <= controls.y);
    assert(await lookup.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    if (width === 390)
      await page.screenshot({ path: path.join(output, "pindai-berat-harga-390.png") });
  }
  await codeInput.fill("kosong");
  await codeInput.press("Enter");
  await lookup.getByText(/Barang tidak ditemukan/).waitFor();
  assert.equal(await summary.innerText(), "");
  await page.setViewportSize({ width: 320, height: 844 });
  await lookup.getByRole("button", { name: "Tutup", exact: true }).click();
  assert(await page.locator('.shell[data-page="retailFunds"]').isVisible());
  // Android can resolve camera permission after the dialog has already closed.
  await page.evaluate(() =>
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: () =>
        new Promise((resolve) => {
          window.resolveLookupCamera = () => {
            const media = document.createElement("canvas").captureStream();
            window.lookupTestTrack = media.getVideoTracks()[0];
            resolve(media);
          };
        }),
    }),
  );
  await scan.click();
  await lookup.getByText("Menyiapkan kamera…").waitFor();
  await lookup.getByRole("button", { name: "Tutup", exact: true }).click();
  await page.evaluate(() => window.resolveLookupCamera());
  await page.waitForFunction(() => window.lookupTestTrack.readyState === "ended");
  // Fixed shortcuts remain available without changing the scanner or sidebar.
  for (const view of ["home", "reports", "history"]) {
    const shortcut = dock.locator(`[data-view="${view}"]`);
    await shortcut.click();
    await page.locator(`.shell[data-page="${view}"]`).waitFor();
    assert.equal(await shortcut.getAttribute("aria-current"), "page");
    await assertFixedDock();
  }
  await menu.click();
  await nav("supplierNotes");
  assert(
    await menu.evaluate((button) => button.getBoundingClientRect().right <= innerWidth),
  );
  await switchSpace("store");
  await nav("home");
  await openSidebar(page);
  await page.locator("#active-store").selectOption(origin.id);
  if (await page.locator('.shell[data-mobile-open="true"]').count())
    await page.locator("#pos-sidebar [data-sidebar-toggle]").click();
  await shortcuts.waitFor();
  assert.match(
    await page.locator(".home-hero .home-financials").innerText(),
    /Omzet hari ini/,
  );
  await depositCard.getByRole("button", { name: "Setor", exact: true }).click();
  const depositDialog = page.locator("dialog.cash-deposit-dialog[open]");
  await depositDialog.waitFor();
  assert.match(await depositDialog.locator(".deposit-balance").innerText(), /250\.000/);
  assert.equal(
    await depositDialog.locator('[name="amount"]').getAttribute("max"),
    "450000",
  );
  assert(await depositDialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await depositDialog.getByRole("button", { name: "Batal", exact: true }).click();
  const receiptPreview = page.locator('dialog[open][data-receiving-plan="receipt"]');
  for (const width of [768, 1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await nav("supplierNotes");
    const row = page.locator('[data-supplier-receipts] [data-session-open="receipt"]');
    await row.waitFor();
    if (width === 390) {
      assert.equal(await receiptPreview.count(), 0);
      await row.click();
    }
    await receiptPreview.waitFor();
    if (width === 390) {
      await receiptPreview.getByRole("button", { name: "Lihat daftar" }).click();
      await receiptPreview.waitFor({ state: "detached" });
      await row.click();
      await receiptPreview.waitFor();
    }
    assert.equal(await row.getAttribute("aria-current"), "true");
    assert.equal(
      await receiptPreview.getAttribute("data-editor-layout"),
      width === 390 ? "center" : "panel",
    );
    await receiptPreview.getByRole("button", { name: "Tutup", exact: true }).click();
    await receiptPreview.waitFor({ state: "detached" });
    await page.locator('.shell[data-page="supplierNotes"]').waitFor();
    // A manually dismissed receipt stays closed until a new visit.
    await nav("home");
  }
  await nav("cutting");
  await page.locator('[data-open-page-editor="Periksa buah"]').click();
  const cuttingEditor = page.locator("dialog[data-page-form][open]");
  const tableInput = cuttingEditor.locator('[name="tableNo"]');
  await tableInput.fill("Meja 8");
  for (const [width, layout] of [
    [768, "panel"],
    [1280, "panel"],
    [390, "center"],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(
      (expected) =>
        document.querySelector("dialog[data-page-form][open]")?.dataset.editorLayout ===
        expected,
      layout,
    );
    assert.equal(await tableInput.inputValue(), "Meja 8");
    assert.equal(
      await cuttingEditor.evaluate((el) => el.matches(":modal")),
      layout === "center",
    );
    assert(
      await cuttingEditor.evaluate((el) => {
        const editor = el.getBoundingClientRect();
        const list = document.querySelector(".workspace-content").getBoundingClientRect();
        return el.matches(":modal")
          ? Math.abs(editor.left - (innerWidth - editor.width) / 2) <= 1
          : list.right <= editor.left + 1;
      }),
    );
  }
  await cuttingEditor.locator(".modal-head .close").click();
  await cuttingEditor.waitFor({ state: "hidden" });
  await menu.click();
  await page.locator('.shell[data-mobile-open="true"]').waitFor();
  assert.equal(
    await page.locator('#pos-navigation [data-view="retailFunds"]').count(),
    0,
  );
  await page.keyboard.press("Escape");
  await page.locator("#pos-sidebar").waitFor({ state: "hidden" });

  await assertFixedDock();
  assert.equal(await dock.locator('[aria-current="page"]').count(), 0);
  await page.evaluate(() =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }),
  );
  assert(
    await page.evaluate(
      () =>
        document.querySelector(".page-foot").getBoundingClientRect().bottom <=
        document.querySelector(".system-dock").getBoundingClientRect().top,
    ),
  );
  await page.reload();
  await page.locator('.shell[data-page="home"] .home-page').waitFor();
  await assertFixedDock();
  assert.equal(
    await dock.locator('[aria-current="page"]').getAttribute("data-view"),
    "home",
  );
  await switchSpace("backoffice");
  await assertFixedDock();
  const dialog = page.locator("dialog[open]");
  const assertDialogFits = async (view, width) => {
    await assertGlass(dialog, `${view} dialog at ${width}px`);
    const dimensions = await dialog.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const controls = el.querySelectorAll(
        "button, h2, h3, p, dd, input, select, fieldset, .table-wrap, .field",
      );
      return {
        width: el.clientWidth,
        content: el.scrollWidth,
        inside: [...controls]
          .filter((node) => node.getClientRects().length)
          .every((node) => {
            const box = node.getBoundingClientRect();
            return box.left >= rect.left - 1 && box.right <= rect.right + 1;
          }),
      };
    });
    assert(
      dimensions.content <= dimensions.width + 1 && dimensions.inside,
      `${view} dialog at ${width}px: ${JSON.stringify(dimensions)}`,
    );
  };
  const catalogStyles = new Map();
  for (const [width, theme] of ["light", "dark"].flatMap((theme) =>
    [320, 390, 720, 768, 1280].map((width) => [width, theme]),
  )) {
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page.locator("[data-theme-toggle]").click();
    await page.setViewportSize({ width, height: 844 });
    let catalogStyle;
    const exerciseInventory =
      (width === 390 && theme === "light") || (width === 1280 && theme === "dark");
    for (const view of [
      "products",
      "officeInventory",
      "pricing",
      ...([320, 390, 768, 1280].includes(width) &&
      theme === ([320, 768].includes(width) ? "light" : "dark")
        ? [
            "supplierNotes",
            "transfers",
            "retailFunds",
            "recipes",
            "payments",
            "attendance",
          ]
        : []),
    ]) {
      step = { ...step, phase: "back office", theme, width, view };
      if (view === "products" && width === 1280 && exerciseInventory) {
        // Navigate directly from an open pricing preview. A delayed close on the
        // prior page must not suppress the automatic catalog detail.
        await nav("pricing");
        await page.locator('dialog[open][data-editor-layout="panel"]').waitFor();
      }
      await nav(view);
      await page.evaluate(() => document.fonts.ready);
      const inspectFilters = () =>
        inspectPageFilters(
          page,
          `Back Office ${view} ${theme} ${width}px`,
          [390, 1280].includes(width)
            ? path.join(output, `filters-${view}-${theme}-${width}.png`)
            : null,
        );
      // Check automatic selection before interacting with the catalog controls.
      const previewFirst = view === "products" && exerciseInventory;
      if (!previewFirst) await inspectFilters();
      const geometry = await page.evaluate(() => {
        const fits = (el) => el.scrollWidth <= el.clientWidth + 1;
        const content = document.querySelector(".workspace-content");
        const toolbar = content.querySelector(".supply-hero .toolbar, .filter-toolbar");
        return {
          fits: fits(document.documentElement) && fits(content),
          actionHeights: [
            ...content.querySelectorAll(
              ".supply-hero button, .intro-actions button, [data-pt-expense]",
            ),
          ].map((el) => el.getBoundingClientRect().height),
          tablesFit: [...content.querySelectorAll(".table-wrap")].every(fits),
          toolsSpanPanel:
            !toolbar ||
            Math.abs(
              toolbar.getBoundingClientRect().width -
                (toolbar.parentElement.clientWidth -
                  parseFloat(getComputedStyle(toolbar.parentElement).paddingLeft) -
                  parseFloat(getComputedStyle(toolbar.parentElement).paddingRight)),
            ) < 2,
          floatingDock: (() => {
            const rect = document.querySelector(".dock-inner").getBoundingClientRect();
            return (
              rect.left >= 10 &&
              rect.right <= innerWidth - 10 &&
              rect.bottom <= innerHeight - 8
            );
          })(),
          dockAtBottom:
            Math.abs(
              document.querySelector("#pos-main > .system-dock").getBoundingClientRect()
                .bottom - innerHeight,
            ) < 2,
          dockClearance:
            parseFloat(getComputedStyle(content).paddingBottom) >=
            document.querySelector(".system-dock").offsetHeight,
        };
      });
      assert(geometry.fits, `${view} overflows at ${width}px`);
      assert(
        geometry.dockAtBottom && geometry.floatingDock && geometry.dockClearance,
        "Dock fits below content at " + width,
      );
      assert(geometry.actionHeights.every((h) => h >= 44));
      if (width <= 540 && geometry.actionHeights.length > 1)
        assert(
          Math.max(...geometry.actionHeights) - Math.min(...geometry.actionHeights) < 1,
        );
      if (width <= 540) {
        assert(geometry.toolsSpanPanel, `${view} controls shrink at ${width}px`);
        if (view !== "officeInventory")
          assert(
            geometry.tablesFit,
            `${view} table requires sideways scrolling at ${width}px`,
          );
      }
      if (view === "officeInventory") {
        const inventory = page.locator("[data-office-inventory]");
        const overview = page.locator("dialog.office-stock-details[open]");
        const openOverview = () =>
          inventory.locator("[data-office-stock-details]").click();
        const closeOverview = () => overview.locator(".modal-head .close").click();
        assert.equal(await overview.count(), 0);
        assert.equal(await inventory.locator(":scope > .panel").count(), 0);
        assert.deepEqual(
          await inventoryAppearance(inventory),
          catalogStyle,
          `Back Office Inventory must use the original Master Barang layout at ${theme} ${width}px`,
        );
        await assertGlass(
          inventory.locator(".inv-office-card"),
          `Inventory ${theme} ${width}px`,
        );
        await assertInventoryFilterLayout(inventory, width);
        await assertInventoryNumbers(inventory, `Back Office ${theme} ${width}px list`);
        const toggle = inventory.locator(".inv-filter-toggle");
        if (
          (await toggle.isVisible()) &&
          (await toggle.getAttribute("aria-expanded")) === "false"
        )
          await toggle.click();
        if (exerciseInventory) {
          await openOverview();
          const search = inventory.locator("[data-inv-search]");
          const totalText = await overview.locator("[data-inv-totals]").innerText();
          await closeOverview();
          await search.fill("tidak-ada-sku-audit");
          assert.equal(await inventory.locator("[data-inv-id]").count(), 0);
          await inventory.getByText("Barang tidak ditemukan.", { exact: true }).waitFor();
          await search.fill(item.sku);
          assert.equal(await inventory.locator("[data-inv-id]").count(), 1);
          assert.equal(
            await inventory.locator("[data-inv-id]").getAttribute("data-inv-id"),
            item.id,
          );
          await openOverview();
          assert.equal(
            await overview.locator("[data-inv-totals]").innerText(),
            totalText,
            "Searching must not change physical totals",
          );
          await closeOverview();
          await setInventoryFilter(inventory, true);
          await inventory.locator("[data-inv-place]").selectOption(origin.id);
          await setInventoryFilter(inventory, false);
          assert.equal(await inventory.locator("[data-inv-id]").count(), 1);
          const traceCard = inventory.locator(`[data-inv-trace="${item.id}"]`);
          assert.equal(await traceCard.getAttribute("role"), "button");
          assert.equal(await traceCard.getAttribute("tabindex"), "0");
          assert.equal(
            await traceCard.locator("button").count(),
            0,
            "The whole Inventory card replaces its separate trace button",
          );
          await traceCard.locator("[data-sku-name]").click();
          await dialog
            .getByRole("heading", { name: `Jejak stok · ${item.name}` })
            .waitFor();
          assert(await dialog.locator("[data-ledger-search]").isVisible());
          await assertDialogFits("Inventory trace", width);
          await dialog.locator(".modal-head .close").click();
          for (const key of ["Enter", "Space"]) {
            await traceCard.focus();
            await traceCard.press(key);
            await dialog
              .getByRole("heading", { name: `Jejak stok · ${item.name}` })
              .waitFor();
            await dialog.locator(".modal-head .close").click();
          }
          await inventory.locator('[data-inv-status="onhand"]').click();
          await page.locator("#pos-refresh").click();
          await page.locator("#pos-refresh:not([disabled])").waitFor();
          await openOverview();
          assert.equal(
            await inventory.locator("[data-inv-place]").inputValue(),
            origin.id,
          );
          assert.equal(await search.inputValue(), item.sku);
          assert.notEqual(
            await overview.getAttribute("open"),
            null,
            "Stock summary must remain available after refreshing",
          );
          assert.equal(
            await inventory
              .locator('[data-inv-status="onhand"]')
              .getAttribute("aria-pressed"),
            "true",
          );
          await closeOverview();
          await setInventoryFilter(inventory, true);
          await inventory.locator("[data-inv-reset]").click();
          await inventory.locator("[data-inv-place]").selectOption("");
          assert.equal(await search.inputValue(), "");
          await openOverview();
          assert.equal(
            await overview.locator("[data-inv-totals]").innerText(),
            totalText,
          );
          await overview.locator("[data-inv-barcode]").fill(fruitLabel);
          await overview.locator("[data-inv-trace-submit]").click();
          const fruitDialog = page.getByRole("dialog", {
            name: "Jejak buah",
            exact: true,
          });
          assert.equal(await fruitDialog.locator("code").innerText(), fruitLabel);
          await fruitDialog.locator(".modal-head .close").click();
          assert(await overview.isVisible());
          await closeOverview();
        }
        assert.equal(
          await inventory.getByRole("group", { name: "Tampilan produk" }).count(),
          0,
        );
        assert(
          await inventory
            .locator(".inv-results")
            .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        );
        assert(
          await inventory.locator(".inv-card-container").evaluateAll((nodes) =>
            nodes.every((node) => {
              const parent = node.parentElement,
                style = getComputedStyle(parent);
              const contentWidth =
                parent.clientWidth -
                parseFloat(style.paddingLeft) -
                parseFloat(style.paddingRight);
              return Math.abs(node.getBoundingClientRect().width - contentWidth) < 2;
            }),
          ),
          "Inventory list rows must fill the results panel",
        );
        if (await toggle.isVisible()) await toggle.click();
      }
      if (view === "supplierNotes") {
        await page.locator("[data-note-new]").click();
        await assertSaveFooter(dialog);
        assert(
          await dialog.getByLabel("Nomor nota supplier").evaluate((el) => el.readOnly),
        );
        assert.equal(
          await dialog.locator('[data-source="camera"]').getAttribute("capture"),
          "environment",
        );
        await assertDialogFits(view, width);
        if (width === 390) {
          const png = await page.evaluate(() =>
            document.createElement("canvas").toDataURL(),
          );
          const upload = dialog.locator('[data-source="gallery"]');
          await upload.setInputFiles({
            name: "bukan-foto.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("nota"),
          });
          await dialog.getByText("Pilih foto JPG, PNG, atau WebP").waitFor();
          await dialog.getByRole("button", { name: "Hapus", exact: true }).click();
          const receiver = dialog.getByRole("combobox", {
            name: "Cabang penerima",
            exact: true,
          });
          await receiver.fill(origin.name);
          await receiver.press("Tab");
          assert.equal(
            await dialog.locator('[name="receivingBranch"]').inputValue(),
            origin.id,
          );
          await pickSku(dialog, "[data-note-product]", fruit);
          await dialog.locator("[data-note-cost]").fill("300000");
          await dialog.locator("[data-note-kg]").fill("2");
          await dialog.locator("[data-note-pieces]").fill("1");
          const file = page.waitForEvent("filechooser");
          await dialog.getByRole("button", { name: "Galeri", exact: true }).click();
          await (
            await file
          ).setFiles({
            name: "nota.png",
            mimeType: "image/png",
            buffer: Buffer.from(png.split(",")[1], "base64"),
          });
          await dialog.getByAltText("Pratinjau bukti foto nota").waitFor();
          await dialog.getByRole("button", { name: "Simpan", exact: true }).click();
          const createdRow = page.locator("tr").filter({ hasText: "NS-202611-000042" });
          await createdRow.locator("[data-note-open]").click();
          await dialog.getByRole("button", { name: "Foto", exact: true }).click();
          const proof = dialog.getByAltText("Bukti foto nota supplier");
          await proof.waitFor();
          assert.equal(await proof.getAttribute("src"), png);
          await assertDialogFits(view, width);
          await dialog.locator(".modal-head .close").click();
        } else {
          await dialog.locator(".modal-actions .close").click();
        }
        await page.locator('[data-note-open="receipt"]').click();
        await assertDialogFits(view, width);
        const comparisons = dialog.locator(".receipt-comparison tbody tr");
        assert.match(await comparisons.first().innerText(), /150 pcs/);
        assert.match(await comparisons.last().innerText(), /2 kg/);
        assert(await dialog.locator("[data-note-pay=invoice]").isVisible());
        assert(await dialog.locator("[data-note-pay=shipping]").isVisible());
        if (width <= 768) {
          for (const wrapper of await dialog.locator(".table-wrap").all())
            assert(await wrapper.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        }
        for (const selector of ["[data-note-pay=invoice]", "[data-expected-edit]"]) {
          await dialog.locator(selector).click();
          await assertSaveFooter(dialog);
          await assertDialogFits(view, width);
          await dialog.locator(".modal-head .close").click();
          await page.locator('[data-note-open="receipt"]').click();
        }
        await dialog.locator("[data-receiving-view]").click();
        await dialog.locator("[data-receiving-session]").waitFor();
        await assertDialogFits(view, width);
        await dialog.locator(".modal-head .close").click();
      }
      if (view === "retailFunds" || view === "recipes") {
        await page
          .locator(view === "recipes" ? "#new-recipe" : "[data-pt-expense]")
          .click();
        await assertDialogFits(view, width);
        await dialog.locator(".modal-head .close").click();
      }
      const showList = async () => {
        const picker = page.locator(
          'dialog[data-editor-layout="center"][open] .record-list-picker',
        );
        if (await picker.isVisible()) await picker.click();
      };
      if (view === "wholesale") {
        await showList();
        await page.locator('[data-note-section-tab="cancelled"]').click();
        if (width < 600) {
          await page
            .getByText("Belum ada nota wholesale yang dibatalkan.", { exact: true })
            .filter({ visible: true })
            .waitFor();
          assert.equal(await page.locator("dialog[open]").count(), 0);
        } else {
          const placeholder = page.locator(".record-placeholder");
          await placeholder
            .getByText("Belum ada nota wholesale yang dibatalkan.")
            .waitFor();
          const list = await page.locator(".workspace-content").boundingBox();
          const panel = await placeholder.boundingBox();
          assert(list.x + list.width <= panel.x + 1);
          await page
            .locator('#pos-navigation [data-view="wholesale"]')
            .evaluate((button) => {
              button.click();
              button.click();
            });
          assert(await placeholder.isVisible());
          assert.equal(
            await page.locator(".shell").getAttribute("data-page"),
            "wholesale",
          );
        }
        await page.locator('[data-note-section-tab="notes"]').click();
        await showList();
        assert.equal(await page.locator(".shell").getAttribute("data-page"), "wholesale");
        assert(await page.locator("[data-transfer-new]").isHidden());
        assert(await page.locator("[data-outbound-new]").isVisible());
        assert(await page.locator("[data-invoice-summary]").isVisible());
        assert(await page.locator("[data-invoice-period]").isHidden());
        await page.locator("[data-invoice-filters] summary").click();
        assert(await page.locator("[data-invoice-from]").isVisible());
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
        );
        await page.locator("[data-invoice-reset]").click();
      }
      if (view === "transfers") {
        await showList();
        assert(await page.locator("[data-transfer-new]").isVisible());
        assert.equal(await page.locator("[data-outbound-page]").count(), 0);
        const branchFilter = page.locator("[data-branch-filter]");
        const chooseStatus = async (status) => {
          await page
            .locator(
              '[data-branch-workspace] [data-document-for="notes"] .filter-trigger',
            )
            .click();
          await branchFilter
            .locator('[name="branch-stage"][value="' + status + '"] + span')
            .click();
          await branchFilter.getByRole("button", { name: "Terapkan" }).click();
          assert(await branchFilter.isHidden());
        };
        assert(await branchFilter.isHidden());
        const toolbar = page.locator("[data-branch-workspace] .document-toolbar");
        // The selected section is retained when revisiting Transfer at another width.
        await toolbar.locator('[data-note-section-tab="notes"]').click();
        assert(
          await toolbar.locator('[data-document-for="notes"] .note-filter').isVisible(),
        );
        assert.deepEqual(
          await toolbar.locator("[data-note-section-tab]").allTextContents(),
          ["Nota", "Surat", "Dibatalkan"],
        );
        await chooseStatus("done");
        assert.equal(await page.locator('[data-branch-note="note"]').count(), 0);
        await showList();
        await chooseStatus("active");
        assert(await page.locator('[data-branch-note="note"]').isVisible());
        await showList();
        await chooseStatus("all");
        if (width <= 390) {
          const record = page
            .locator(".record-table tr[data-progress]")
            .filter({ has: page.locator('[data-branch-note="note"]') });
          assert(await record.locator(".progress-badge").isVisible());
          assert.deepEqual(
            await record.evaluate((el) => {
              const style = getComputedStyle(el);
              return [style.display, style.backgroundImage, style.backgroundColor];
            }),
            ["grid", "none", "rgba(0, 0, 0, 0)"],
            "Transfer status must use the badge on a shared surface",
          );
          await assertGlass(
            record.locator("xpath=ancestor::section[contains(@class, 'panel')][1]"),
            "Transfer stok",
          );
        }
        await showList();
        await page.locator('[data-branch-note="note"]').click();
        await assertDialogFits(view, width);
        assert(await dialog.locator(".modal-head .close").isVisible());
        assert(
          (await dialog.getByRole("button", { name: "Tutup", exact: true }).count()) ===
            1,
        );
        await showList();
        await page.locator('[data-note-section-tab="delivery"]').click();
        await showList();
        const transferFilter = page.locator('summary[aria-label="Filter kiriman"]');
        assert.equal(await page.locator("[data-transfer-search]").isVisible(), true);
        await transferFilter.focus();
        await transferFilter.press("Enter");
        const transferPopup = page.locator(
          '[data-document-for="delivery"] [data-filter-popup]',
        );
        await transferPopup.waitFor();
        await page.keyboard.press("Escape");
        await transferPopup.waitFor({ state: "hidden" });
        await page.locator("[data-transfer-search]").fill("tidak cocok");
        assert.equal(await page.locator("[data-transfer]").count(), 0);
        await page.locator("[data-transfer-search]").fill("SJ-CBG");
        await page.locator("[data-transfer]").click();
        await assertDialogFits(view, width);
        await showList();
      }
      if (view === "products") {
        const catalog = page.locator('[data-inventory-mode="products"]');
        if (exerciseInventory) {
          const details = page.locator("dialog[open] .catalog-detail");
          if (width === 1280) {
            await details.waitFor();
            assert.equal(
              await catalog
                .locator("[data-catalog-detail]")
                .first()
                .getAttribute("aria-current"),
              "true",
            );
            const next = catalog.locator("[data-catalog-detail]").nth(1);
            await next.click();
            await details.waitFor();
            assert.equal(await next.getAttribute("aria-current"), "true");
          } else {
            await catalog.locator("[data-catalog-detail]").first().waitFor();
            assert.equal(await details.count(), 0);
            await catalog.locator("[data-catalog-detail]").first().click();
            await page
              .locator('dialog:modal[data-editor-layout="center"] .catalog-detail')
              .waitFor();
          }
          await page.locator("dialog[open] .modal-head .close").click();
          await details.waitFor({ state: "detached" });
          await inspectFilters();
        }
        if (exerciseInventory) {
          const rows = catalog.locator(".inv-results[data-scroll-list]");
          await rows.waitFor();
          const movement = await rows.evaluate(async (list) => {
            const item = list.firstElementChild;
            const extra = Array.from({ length: 32 }, () => item.cloneNode(true));
            const nextFrame = () =>
              new Promise((resolve) => requestAnimationFrame(resolve));
            list.append(...extra);
            await nextFrame();
            await nextFrame();
            const top = window.scrollY;
            const search = document.querySelector(".inv-search");
            const searchTop = search.getBoundingClientRect().top;
            list.scrollTop = list.scrollHeight;
            await nextFrame();
            const result = [
              list.scrollTop > 0,
              window.scrollY === top,
              Math.abs(search.getBoundingClientRect().top - searchTop) < 1,
            ];
            list.scrollTop = 0;
            extra.forEach((node) => node.remove());
            return result;
          });
          assert.deepEqual(
            movement,
            [true, true, true],
            "Scrolling the SKU list keeps search and page in place",
          );
        }
        await assertInventoryFilterLayout(catalog, width);
        const toggle = page.locator(".inv-filter-toggle");
        if (
          (await toggle.isVisible()) &&
          (await toggle.getAttribute("aria-expanded")) === "false"
        )
          await toggle.click();
        catalogStyle = await inventoryAppearance(catalog);
        catalogStyles.set(`${theme}:${width}`, catalogStyle);
        assert.equal(await catalog.locator(":scope > .panel").count(), 0);
        assert.equal(
          await catalog.locator(".inv-status-filters [data-inv-status]").count(),
          3,
        );
        assert(catalogStyle.searchFillsWidth && catalogStyle.resultsFit);
        await assertGlass(
          catalog.locator(".inv-catalog-card > .inv-variant-group"),
          `Master Barang ${theme} ${width}px`,
        );
        await assertInventoryNumbers(catalog, `Master Barang ${theme} ${width}px list`);
        if (exerciseInventory) {
          const search = catalog.locator(".inv-search input");
          await search.fill("tidak-ada-sku-audit");
          assert.equal(await catalog.locator(".inv-catalog-card").count(), 0);
          assert(await catalog.locator(".inv-empty").isVisible());
          assert.match(await catalog.locator("[data-inv-count]").innerText(), /^0 dari /);
          await search.fill(item.barcode);
          assert.equal(await catalog.locator(".inv-catalog-card").count(), 1);
          const summary = catalog.locator(".inv-variant-group > summary");
          await assertInventoryNumbers(
            catalog,
            `Master Barang ${theme} ${width}px filtered list`,
          );
          await summary.focus();
          await summary.press("Enter");
          const skuDetail = page.locator("dialog[open] .catalog-detail");
          await skuDetail.waitFor();
          await assertDialogFits("Detail Master Barang", width);
          await skuDetail.locator(`[data-edit-product="${item.id}"]`).click();
          const edit = page.locator("dialog.product-entry-modal[open]");
          await edit.waitFor();
          assert.equal(await edit.locator('[name="name"]').inputValue(), item.name);
          assert.equal(await edit.locator('[name="sku"]').inputValue(), item.sku);
          assert.equal(await edit.locator('[name="barcode"]').inputValue(), item.barcode);
          await assertSaveFooter(edit);
          await assertDialogFits("Master Barang edit", width);
          await edit.locator(".modal-head .close").click();
          await search.fill("");
          await setInventoryFilter(catalog, true);
          await catalog
            .locator('#catalog-filter [name="itemType"]')
            .selectOption("recipe");
          assert.equal(
            await catalog.locator("[data-edit-product]").count(),
            state.products.filter((product) => product.itemType === "recipe").length,
          );
          await page.locator("[data-inv-reset]").click();
          assert.equal(await search.inputValue(), "");
          assert.equal(
            await catalog.locator('#catalog-filter [name="itemType"]').inputValue(),
            "",
          );
          assert.equal(
            await catalog.locator('#catalog-filter [name="category"]').inputValue(),
            "",
          );
          assert.equal(
            await catalog.locator('#catalog-filter [name="sort"]').inputValue(),
            "az",
          );
          assert.equal(
            await catalog.locator("[data-edit-product]").count(),
            state.products.length,
          );
          const physical = inventorySnapshot(live());
          for (const [key, fields] of [
            ["onhand", ["onHand", "pieces"]],
            ["transit", ["transit", "transitPieces"]],
          ]) {
            const expectedIds = [
              ...new Set(
                physical
                  .filter((row) => fields.some((field) => row.balance[field] > 0))
                  .map((row) => row.product.id),
              ),
            ].sort();
            await catalog.locator(`[data-inv-status="${key}"]`).click();
            assert.deepEqual(
              await catalog
                .locator("[data-edit-product]")
                .evaluateAll((buttons) =>
                  buttons.map((button) => button.dataset.editProduct).sort(),
                ),
              expectedIds,
              `${key} must filter actual stock, not ingredient readiness`,
            );
            await catalog.locator('[data-inv-status=""]').click();
          }
          const balances = state.stores.map((shop) => ({
            shop,
            balance: availableStock(live(), shop.id, today()),
          }));
          const baselineAvailability = state.products.map((product) => {
            const ready =
              product.itemType === "recipe"
                ? balances.some(
                    ({ shop }) => menuStatus(live(), shop.id, product, [], today()).ok,
                  )
                : product.stockUnit === "kg_butir"
                  ? ["qty", "pieces"].every(
                      (unit) =>
                        balances.reduce(
                          (sum, { shop, balance }) =>
                            sum +
                            state.lots
                              .filter(
                                (lot) =>
                                  lot.storeId === shop.id && lot.productId === product.id,
                              )
                              .reduce(
                                (amount, lot) =>
                                  amount +
                                  Math.max(0, balance.get("lot:" + lot.id)?.[unit] || 0),
                                0,
                              ),
                          0,
                        ) > 0,
                    )
                  : balances.reduce(
                      (sum, { balance }) =>
                        sum + Math.max(0, balance.get("product:" + product.id)?.qty || 0),
                      0,
                    ) > 0;
            return { id: product.id, ready };
          });
          for (const status of ["empty", "ready"]) {
            const availability = catalog.locator('#catalog-filter [name="availability"]');
            const expectedIds = baselineAvailability
              .filter((product) => product.ready === (status === "ready"))
              .map((product) => product.id)
              .sort();
            assert(expectedIds.length > 0, `Missing ${status} catalog fixture`);
            await setInventoryFilter(catalog, true);
            await availability.selectOption(status);
            assert.equal(await availability.inputValue(), status);
            assert.deepEqual(
              await catalog
                .locator("[data-edit-product]")
                .evaluateAll((buttons) =>
                  buttons.map((button) => button.dataset.editProduct).sort(),
                ),
              expectedIds,
            );
            assert.equal(
              await catalog.locator("[data-inv-count]").innerText(),
              `${expectedIds.length} dari ${state.products.length} item`,
            );
            assert.equal(
              await catalog.locator('[data-inv-status=""]').getAttribute("aria-pressed"),
              "true",
              "Readiness filtering must not relabel the physical stock tabs",
            );
            const product = state.products.find(
              (product) => product.id === expectedIds[0],
            );
            const query = product.barcode || product.sku;
            await search.fill(query);
            await setInventoryFilter(catalog, true);
            await catalog
              .locator('#catalog-filter [name="itemType"]')
              .selectOption(product.itemType);
            assert.equal(await availability.inputValue(), status);
            assert.equal(await search.inputValue(), query);
            assert.deepEqual(
              await catalog
                .locator("[data-edit-product]")
                .evaluateAll((buttons) =>
                  buttons.map((button) => button.dataset.editProduct),
                ),
              [product.id],
              "Applying form filters must retain the external search and selected availability",
            );
            await catalog.locator("[data-inv-reset]").click();
            assert.equal(await availability.inputValue(), "");
            assert.equal(
              await catalog.locator('[data-inv-status=""]').getAttribute("aria-pressed"),
              "true",
            );
            assert.equal(await search.inputValue(), "");
            assert.equal(
              await catalog.locator('#catalog-filter [name="itemType"]').inputValue(),
              "",
            );
            assert.equal(
              await catalog.locator("[data-edit-product]").count(),
              state.products.length,
            );
          }
          await setInventoryFilter(catalog, false);
          await page.locator("#add-catalog-product").click();
          const add = page.locator("dialog.product-entry-modal[open]");
          await add.waitFor();
          assert.equal(await add.locator('[name="name"]').inputValue(), "");
          assert(await add.locator("[data-toggle-product-variants]").isVisible());
          await assertSaveFooter(add);
          await assertDialogFits("Master Barang add", width);
          await add.locator(".modal-head .close").click();
        }
        assert.equal(
          await catalog.getByRole("group", { name: "Tampilan produk" }).count(),
          0,
        );
        assert(
          await catalog.locator(".inv-results").evaluate((list) => {
            const cards = [...list.children];
            return (
              cards.length > 1 &&
              cards.every(
                (card) =>
                  Math.abs(card.getBoundingClientRect().width - list.clientWidth) < 2,
              )
            );
          }),
          `Product rows must fill the list at ${width}px`,
        );
        if (exerciseInventory) {
          const grouped = catalog.locator(".has-variants > .inv-variant-group > summary");
          assert.equal(await grouped.count(), 1, "Expected one grouped product fixture");
          await assertInventoryNumbers(
            catalog,
            `Master Barang ${theme} ${width}px variants list`,
          );
          await grouped.focus();
          await grouped.press("Enter");
          const groupDetail = page.locator("dialog[open] .catalog-detail");
          await groupDetail.waitFor();
          await assertDialogFits("Detail Master Barang", width);
          const addVariant = groupDetail.locator(
            ".variant-group-actions [data-add-variant]",
          );
          assert(await addVariant.isVisible());
          await addVariant.click();
          const variantDialog = page.locator("dialog.variants-modal[open]");
          await variantDialog.waitFor();
          await assertSaveFooter(variantDialog);
          await variantDialog.locator(".modal-head .close").click();
        }
        await setInventoryFilter(catalog, true);
        await page.locator("[data-inv-reset]").click();
        if (await toggle.isVisible()) {
          await toggle.click();
          assert(!(await page.locator("#catalog-filter").isVisible()));
          assert(await page.locator(".inv-search input").isVisible());
        }
      }
      if (view === "pricing") {
        const pricing = page.locator("[data-branch-pricing]"),
          cards = pricing.locator("[data-price-product]"),
          search = pricing.locator("[data-retail-search]"),
          toggle = pricing.locator("[data-price-filter]");
        assert.equal(
          await page.locator('#pos-navigation [data-view="pricing"]').count(),
          1,
        );
        assert.equal(
          await page.locator('#pos-navigation [data-view="costPrices"]').count(),
          0,
        );
        assert.deepEqual(
          await cards.evaluateAll((nodes) =>
            nodes.map((node) => node.dataset.priceProduct).sort(),
          ),
          state.products.map((product) => product.id).sort(),
          "Combined prices must show each master SKU once, including materials, recipes and missing batches",
        );
        assert.equal(
          await cards.locator("[data-price-sale]").count(),
          state.products.length,
        );
        assert.equal(
          await cards.locator("[data-price-cost]").count(),
          state.products.length,
        );
        await assertGlass(cards, `Unified Harga ${theme} ${width}px`);
        await assertSkuCardTemplate(pricing, `Unified Harga ${theme} ${width}px`);
        await assertInventoryFilterLayout(pricing, width);
        if (exerciseInventory) {
          const branch = pricing.locator("[data-retail-store]");
          await search.fill("tidak-ada-harga-audit");
          assert.equal(await cards.count(), 0);
          assert(await pricing.locator(".inv-empty").isVisible());
          await search.fill(item.barcode);
          assert.equal(await cards.count(), 1);
          assert.equal(await cards.getAttribute("data-price-product"), item.id);
          await search.fill("");
          const raw = state.products.find((product) => product.itemType === "raw");
          await setInventoryFilter(pricing, true);
          await pricing.locator("[data-price-kind]").selectOption("raw");
          await setInventoryFilter(pricing, false);
          assert.deepEqual(
            await cards.evaluateAll((nodes) =>
              nodes.map((node) => node.dataset.priceProduct).sort(),
            ),
            state.products
              .filter((product) => product.itemType === "raw")
              .map((product) => product.id)
              .sort(),
          );
          const rawCard = pricing.locator(`[data-price-product="${raw.id}"]`);
          assert.match(
            await rawCard.locator("[data-price-sale]").innerText(),
            /Bahan internal/,
          );
          await rawCard.focus();
          await rawCard.press("Space");
          await dialog
            .getByRole("heading", { name: `Harga · ${raw.name}`, exact: true })
            .waitFor();
          assert.equal(
            await dialog.locator("[data-edit-retail]").count(),
            0,
            "Materials have cost information without a POS sale-price editor",
          );
          assert.equal(
            await dialog.locator("input, select, textarea").count(),
            0,
            "A combined price detail cannot edit batch costs",
          );
          await assertDialogFits("Material price detail", width);
          await dialog.locator(".modal-head .close").click();
          await setInventoryFilter(pricing, true);
          await pricing.locator("[data-price-reset]").click();
          await setInventoryFilter(pricing, false);
          const withoutStock = pricing.locator(
            '[data-price-product="catalog-without-stock"]',
          );
          assert.match(
            await withoutStock.locator("[data-price-cost]").innerText(),
            /Belum tersedia/,
          );
          await withoutStock.click();
          await dialog
            .getByRole("heading", { name: "Harga · Kemasan belum tersedia", exact: true })
            .waitFor();
          assert.equal(await dialog.locator("[data-cost-detail]").isEnabled(), false);
          await dialog.locator(".modal-head .close").click();
          const fruitCard = pricing.locator(`[data-price-product="${fruit.id}"]`);
          await fruitCard.focus();
          await fruitCard.press("Enter");
          await dialog
            .getByRole("heading", { name: `Harga · ${fruit.name}`, exact: true })
            .waitFor();
          assert.deepEqual(
            await dialog
              .locator("[data-edit-retail]")
              .evaluateAll((buttons) =>
                buttons.map((button) => button.dataset.priceBranch).sort(),
              ),
            state.stores
              .filter((shop) => shop.locationType === "store")
              .map((shop) => shop.id)
              .sort(),
          );
          await assertDialogFits("Combined branch price detail", width);
          await dialog
            .locator(`[data-edit-retail="${fruit.id}"][data-price-branch="${origin.id}"]`)
            .click();
          await dialog
            .getByRole("heading", { name: `Harga jual · ${fruit.name}`, exact: true })
            .waitFor();
          assert.equal(
            await dialog.locator('[name="priceKg"]').inputValue(),
            "150.000,00",
          );
          assert.equal(
            await dialog.locator('[name="pricePiece"]').inputValue(),
            "300.000,00",
          );
          await assertSaveFooter(dialog);
          await assertDialogFits("Branch sale-price editor", width);
          await dialog.locator(".modal-head .close").click();
          await setInventoryFilter(pricing, true);
          await branch.selectOption(origin.id);
          assert.equal(await fruitCard.count(), 1);
          assert.match(
            await fruitCard.locator("[data-price-sale]").innerText(),
            /Khusus cabang/,
          );
          await branch.selectOption(destination.id);
          assert.match(
            await fruitCard.locator("[data-price-sale]").innerText(),
            /Master Barang/,
          );
          await setInventoryFilter(pricing, true);
          await pricing.locator("[data-price-reset]").click();
          await setInventoryFilter(pricing, false);
        }
        if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
        assert.equal(await pricing.locator("#pricing-filter").isVisible(), false);
        assert.equal(await search.isVisible(), true);
      }
      if (
        ["officeInventory", "products", "pricing"].includes(view) &&
        [390, 1280].includes(width)
      ) {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({
          path: path.join(output, `${view}-backoffice-${theme}-${width}.png`),
          fullPage: true,
        });
      }
    }
  }
  const inventoryReference = structuredClone(state);
  // A warehouse account keeps the same Inventory presentation without receiving master-data controls.
  const warehouseId = "audit-warehouse";
  state.stores.push({ id: warehouseId, name: "Gudang audit", locationType: "warehouse" });
  state.unitLots.push({
    id: "audit-warehouse-stock",
    productId: item.id,
    storeId: warehouseId,
    unit: "pcs",
    qty: 3,
    receivedQty: 3,
    date: "2026-11-28",
  });
  state.access = { viewStock: true };
  state.me.role = "warehouse";
  await page.reload();
  await page.locator('.shell[data-page="home"]').waitFor();
  await switchSpace("warehouse");
  for (const [width, theme] of [
    [390, "light"],
    [1280, "dark"],
  ]) {
    step = { ...step, phase: "warehouse inventory", theme, width, view: "stock" };
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page.locator("[data-theme-toggle]").click();
    await page.setViewportSize({ width, height: 844 });
    await nav("stock");
    const inventory = page.locator('[data-inventory-mode="stock"]');
    assert.equal(
      await page
        .locator(
          '#pos-navigation [data-view="products"], #pos-navigation [data-view="officeInventory"], #pos-navigation [data-view="pricing"], #pos-navigation [data-view="costPrices"]',
        )
        .count(),
      0,
    );
    assert.equal(
      await inventory
        .locator(
          "[data-edit-product], [data-card-buy], [data-inventory-category-manage], #add-receipt",
        )
        .count(),
      0,
    );
    assert.deepEqual(
      await inventoryAppearance(inventory),
      catalogStyles.get(`${theme}:${width}`),
      `Warehouse Inventory must use the original Master Barang layout at ${theme} ${width}px`,
    );
    await assertInventoryNumbers(inventory, `Warehouse ${theme} ${width}px list`);
    const warehouseCard = inventory.locator(`[data-stock-detail="${item.id}"]`);
    assert.equal(await warehouseCard.getAttribute("role"), "button");
    await warehouseCard.focus();
    await warehouseCard.press("Enter");
    await dialog
      .getByRole("heading", { name: `Stok ${item.name}`, exact: true })
      .waitFor();
    assert.match(await dialog.innerText(), /audit-warehouse-stock/);
    assert.match(await dialog.innerText(), /3 pcs/);
    await assertDialogFits("Warehouse stock detail", width);
    await dialog.locator(".modal-head .close").click();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: path.join(output, `stock-warehouse-${theme}-${width}.png`),
      fullPage: true,
    });
  }
  // Reproduce the reported phone screen with 107 SKUs and no physical stock.
  state = {
    ...inventoryReference,
    products: Array.from({ length: 107 }, (_, index) => ({
      id: `inventory-zero-${index}`,
      name:
        index === 0 ? "air galon" : `Barang persediaan ${String(index).padStart(3, "0")}`,
      sku: index === 0 ? "BB-AIR-GALON" : `STOK-${index}`,
      itemType: "raw",
      stockUnit: "pcs",
      posCategoryIds: [],
    })),
    lots: [],
    unitLots: [],
    transfers: [],
    receiptPlans: [],
    outboundOrders: [],
    branchNotes: [],
    orders: [],
    recipes: [],
    journal: [],
  };
  await page.reload();
  await page.locator('.shell[data-page="home"]').waitFor();
  await switchSpace("backoffice");
  for (const theme of ["light", "dark"]) {
    step = {
      phase: "107 zero-stock inventory",
      theme,
      width: 390,
      view: "officeInventory",
    };
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page.locator("[data-theme-toggle]").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await nav("officeInventory");
    const inventory = page.locator("[data-office-inventory]");
    assert.equal(await inventory.locator("[data-inv-id]").count(), 107);
    assert.deepEqual(await inventory.locator("[data-inv-status] b").allTextContents(), [
      "107",
      "0",
      "0",
    ]);
    assert.equal(await page.locator("dialog.office-stock-details[open]").count(), 0);
    assert(
      (await inventory.locator(".inv-stock-quantity strong").allTextContents()).every(
        (value) => value === "0",
      ),
    );
    await assertInventoryNumbers(inventory, `107 empty SKUs ${theme} 390px`);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const firstStock = await inventory
      .locator('[data-inv-id="inventory-zero-0"] [data-card-stock]')
      .boundingBox();
    const dockTop = await page
      .locator(".dock-inner")
      .evaluate((node) => node.getBoundingClientRect().top);
    assert(
      firstStock && firstStock.y + firstStock.height <= dockTop,
      "The first stock figure must be visible above the phone dock on initial load",
    );
    await page.screenshot({
      path: path.join(output, `inventory-zero-107-${theme}-390.png`),
    });
    await assertLastInventoryCardAboveDock(page, inventory, `${theme} 107-item list`);
    await nav("home");
  }

  const longFruit = {
    ...fruit,
    id: "inventory-long-fruit",
    name: "Musang King Fresh pilihan premium dengan nama barang panjang",
    sku: "BUAH-MUSANG-KING-PREMIUM-1234567890",
    barcode: "000123456789",
    priceKg: 123456789.12,
    pricePiece: 1234567890.12,
  };
  state.products = [
    longFruit,
    {
      ...state.products[0],
      id: "inventory-large-unit",
      name: "Air galon kemasan persediaan dengan nama panjang",
      stockUnit: "ml",
    },
    { ...state.products[1], id: "inventory-short", name: "Kemasan", sku: "KMS-001" },
  ];
  state.lots = [
    {
      id: "inventory-long-fruit-lot",
      productId: longFruit.id,
      storeId: origin.id,
      kg: 12345.678,
      pieces: 9876,
      receivedKg: 12345.678,
      receivedPieces: 9876,
      unitCost: 12345678.9,
      quality: "ready",
      date: "2026-11-28",
    },
  ];
  state.unitLots = [
    {
      id: "inventory-large-unit-lot",
      productId: "inventory-large-unit",
      storeId: origin.id,
      qty: 1234567,
      receivedQty: 1234567,
      unit: "ml",
      unitCost: 0,
      date: "2026-11-28",
    },
  ];
  state.transfers = [
    {
      id: "inventory-transit",
      sourceId: destination.id,
      targetId: origin.id,
      origin: destination,
      destination: origin,
      status: "in_transit",
      createdAt: "2026-11-28T10:00:00Z",
      deliveryNo: "SJ-SKU-TRANSIT",
      lines: [
        {
          kind: "unit",
          sourceLotId: "transit-packs",
          productId: "inventory-short",
          qty: 37,
          unit: "pcs",
        },
      ],
    },
  ];
  state.branchPrices = [
    {
      productId: longFruit.id,
      storeId: destination.id,
      stockUnit: "kg_butir",
      priceKg: 234567890.12,
      pricePiece: 2345678901.12,
    },
  ];
  await page.reload();
  await page.locator('.shell[data-page="home"]').waitFor();
  await switchSpace("backoffice");
  for (const theme of ["light", "dark"]) {
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page.locator("[data-theme-toggle]").click();
    for (const width of [320, 360, 390, 430, 720, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const view of ["products", "officeInventory"]) {
        step = { phase: "inventory stock on right", theme, width, view };
        await nav(view);
        const inventory = page.locator(".inventory-workspace");
        const toggle = inventory.locator(".inv-filter-toggle");
        if (
          (await toggle.isVisible()) &&
          (await toggle.getAttribute("aria-expanded")) === "false"
        )
          await toggle.click();
        await assertInventoryNumbers(
          inventory,
          `${view} long quantities ${theme} ${width}px`,
        );
        const product = inventory.locator(
          view === "products"
            ? `[data-catalog-product="${longFruit.id}"] > details > summary`
            : `[data-inv-id="${longFruit.id}"]`,
        );
        assert.deepEqual(await product.locator(".inv-stock-quantity").allTextContents(), [
          "12.345,678 kg",
          "9.876 butir",
        ]);
        const largeUnit = inventory.locator(
          view === "products"
            ? '[data-catalog-product="inventory-large-unit"] > details > summary'
            : '[data-inv-id="inventory-large-unit"]',
        );
        assert.equal(
          await largeUnit.locator(".inv-stock-quantity").textContent(),
          "1.234.567 ml",
        );
        await inventory.locator('[data-inv-status="transit"]').click();
        assert.equal(
          await inventory
            .locator(view === "products" ? "[data-catalog-product]" : "[data-inv-id]")
            .count(),
          1,
        );
        const dispatched = inventory.locator(
          view === "products"
            ? '[data-catalog-product="inventory-short"] > details > summary'
            : '[data-inv-id="inventory-short"]',
        );
        assert.equal(
          await dispatched.locator(".inv-stock-quantity").textContent(),
          "37 pcs",
        );
        await inventory.locator('[data-inv-status="onhand"]').click();
        assert.equal(
          await inventory
            .locator(view === "products" ? "[data-catalog-product]" : "[data-inv-id]")
            .count(),
          2,
        );
        await inventory.locator('[data-inv-status=""]').click();
        if ([390, 1280].includes(width)) {
          if (await toggle.isVisible()) await toggle.click();
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
          await page.screenshot({
            path: path.join(output, `${view}-stock-right-list-${theme}-${width}.png`),
            fullPage: true,
          });
          if (await toggle.isVisible()) await toggle.click();
        }
        if (await toggle.isVisible()) await toggle.click();
      }
      step = { phase: "unified price ranges", theme, width, view: "pricing" };
      await nav("pricing");
      const pricing = page.locator("[data-branch-pricing]");
      assert.equal(await pricing.locator("[data-price-product]").count(), 3);
      await assertSkuCardTemplate(pricing, `Unified long prices ${theme} ${width}px`);
      const priceCard = pricing.locator(`[data-price-product="${longFruit.id}"]`);
      assert.match(
        await priceCard.locator("[data-price-sale]").innerText(),
        /123\.456\.789/,
      );
      assert.match(
        await priceCard.locator("[data-price-sale]").innerText(),
        /234\.567\.890/,
      );
      assert.match(
        await priceCard.locator("[data-price-cost]").innerText(),
        /12\.345\.678/,
      );
      const zeroCost = await pricing
        .locator('[data-price-product="inventory-large-unit"] [data-price-cost]')
        .innerText();
      assert.match(zeroCost, /Rp\. 0,00\s*\/ml/);
      assert.doesNotMatch(
        zeroCost,
        /Belum tersedia/,
        "A known zero batch cost must remain distinct from missing cost data",
      );
      if ([390, 1280].includes(width)) {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({
          path: path.join(output, `pricing-sku-long-${theme}-${width}.png`),
          fullPage: true,
        });
      }
    }
  }
  await switchSpace("store");
  await openSidebar(page);
  await page.locator("#active-store").selectOption(origin.id);
  if (await page.locator('.shell[data-mobile-open="true"]').count())
    await page.locator("#pos-sidebar [data-sidebar-toggle]").click();
  for (const [width, theme] of [
    [390, "light"],
    [1280, "dark"],
  ]) {
    step = { phase: "store stock on right", theme, width, view: "stock" };
    await page.setViewportSize({ width, height: 844 });
    if ((await page.locator("html").getAttribute("data-theme")) !== theme)
      await page.locator("[data-theme-toggle]").click();
    await nav("stock");
    const inventory = page.locator('[data-inventory-mode="stock"]');
    await assertInventoryNumbers(inventory, `Store large stock ${theme} ${width}px`);
    await assertLastInventoryCardAboveDock(page, inventory, `Store ${theme} ${width}px`);
    await inventory.locator('[data-inv-status="transit"]').click();
    assert.equal(await inventory.locator("[data-stock-detail]").count(), 1);
    assert.equal(
      await inventory
        .locator('[data-stock-detail="inventory-short"] [data-inv-transit] b')
        .innerText(),
      "37 pcs",
    );
    await inventory.locator('[data-inv-status=""]').click();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: path.join(output, `stock-store-right-${theme}-${width}.png`),
      fullPage: true,
    });
  }
  const selectedTheme = await page.locator("html").getAttribute("data-theme");
  for (const [url, surface] of [
    ["/pos/customer-display.html", ".pairing, .welcome"],
    ["/pos/compress-photos.html", "main"],
    ["/pos-recover.html", "main"],
  ]) {
    step = { ...step, phase: "standalone", view: url };
    await page.goto(new URL(url, "https://test.invalid").href);
    await page.locator(surface).waitFor();
    await assertGlass(page.locator(surface), url);
    assert.equal(await page.locator("html").getAttribute("data-theme"), selectedTheme);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(missing, []);
  fs.writeFileSync(path.join(output, "layouts.json"), JSON.stringify(layouts, null, 2));
  console.log(
    `PASS UI audit: ${views.length} menus × 8 viewport steps × 2 themes, aligned action buttons, breakpoint round trips, product/receipt dialogs, session reload, unique module URLs, supplier note, receiving, payment, correction, transfer, expense and recipe dialogs; shared SKU template for Master/Inventory/Harga with status badges above search, aligned Filter, large photos, full-width details, keyboard card actions, add/edit/variants, physical/transit filters, trace/barcode and refresh; 107 empty SKUs, long names, stock quantities and combined price ranges at 320/360/390/430/720/1280px, role privacy, and final-card dock clearance.`,
  );
} catch (error) {
  // Preserve the exact phase and state; a click timeout alone cannot distinguish
  // a closing animation, a collapsed group, or a navigation that never completed.
  const sidebar = await page
    ?.evaluate((view) => {
      const shell = document.querySelector(".shell"),
        panel = document.querySelector("#pos-sidebar"),
        toggle = document.querySelector("#sidebar-toggle"),
        button = document.querySelector(`#pos-navigation [data-view="${view}"]`);
      const describe = (element) => {
        if (!element) return null;
        const style = getComputedStyle(element),
          rect = element.getBoundingClientRect();
        return {
          inert: element.inert,
          ariaHidden: element.getAttribute("aria-hidden"),
          display: style.display,
          visibility: style.visibility,
          transform: style.transform,
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        };
      };
      return {
        viewport: { width: innerWidth, height: innerHeight },
        mobile: matchMedia("(max-width: 900px)").matches,
        shell: shell ? { ...shell.dataset } : null,
        expanded: toggle?.getAttribute("aria-expanded"),
        panel: describe(panel),
        button: describe(button),
        groupOpen: button?.closest("details")?.open,
      };
    }, step.view)
    .catch((captureError) => ({ unavailable: captureError.message }));
  fs.writeFileSync(
    path.join(output, "failure.json"),
    JSON.stringify({ step, sidebar, error: error.message }, null, 2),
  );
  await page
    ?.screenshot({ path: path.join(output, "failure.png"), fullPage: true })
    .catch((captureError) => console.error(`Screenshot: ${captureError.message}`));
  console.error(
    `FAIL UI audit 117C: ${JSON.stringify(step)}; see ${output}/failure.json`,
  );
  throw error;
} finally {
  await browser.close();
}
