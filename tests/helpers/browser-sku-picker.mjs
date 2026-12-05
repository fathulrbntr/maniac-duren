import assert from "node:assert/strict";

// Exercise the visible field. FormData and the downstream UI still use the ID.
export async function pickSku(row, selector, product, by = "sku") {
  const select = row.locator(selector);
  const input = select.locator("xpath=preceding-sibling::input[@data-sku-input][1]");
  await input.click();
  const label = [product.sku, product.name].filter(Boolean).join(" · ");
  const options = input
    .page()
    .getByRole("listbox", { name: "Hasil pencarian" })
    .getByRole("option");
  assert.ok(
    (await options.allTextContents()).includes(label),
    "scoped suggestions contain SKU and product name",
  );
  await input.fill("tidak-ada-SKU-seperti-ini");
  assert.equal(await input.evaluate((el) => el.checkValidity()), false);
  assert.equal(
    await select.inputValue(),
    "",
    "an unmatched query cannot reuse the last ID",
  );
  await input.fill("");
  const fragments = product[by]
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .reverse()
    .slice(0, 2);
  await input.pressSequentially(fragments.map((part) => part.slice(0, 4)).join(" "));
  await input.page().getByRole("option", { name: label, exact: true }).click();
  assert.equal(await select.inputValue(), product.id);
}
