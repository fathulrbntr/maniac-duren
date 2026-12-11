import assert from "node:assert/strict";

export async function selectOrderTab(page, key) {
  const keys = ["cashier", "transactions", "void"];
  assert(keys.includes(key));
  const tab = page.locator(`[data-order-tab="${key}"]`);
  await tab.waitFor({ state: "visible" });
  await tab.click();
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  await page.locator(`#order-panel-${key}`).waitFor({ state: "visible" });
  for (const other of keys.filter((name) => name !== key)) {
    await page.locator(`#order-panel-${other}`).waitFor({ state: "hidden" });
  }
}
