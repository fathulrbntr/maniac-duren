import assert from "node:assert/strict";

export async function selectOrderTab(page, key) {
  assert(["cashier", "transactions"].includes(key));
  const tab = page.locator(`[data-order-tab="${key}"]`);
  await tab.waitFor({ state: "visible" });
  await tab.click();
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  await page.locator(`#order-panel-${key}`).waitFor({ state: "visible" });
  const other = page.locator(
    `#order-panel-${key === "cashier" ? "transactions" : "cashier"}`,
  );
  await other.waitFor({ state: "hidden" });
}
