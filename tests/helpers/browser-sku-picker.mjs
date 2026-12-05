import assert from "node:assert/strict";

// Exercise the visible field. FormData and the downstream UI still use the ID.
export async function pickSku(row, selector, product, by = "sku") {
  const select = row.locator(selector);
  const input = select.locator("xpath=preceding-sibling::input[@data-sku-input][1]");
  await input.focus();
  const label = [product.sku, product.name].filter(Boolean).join(" · ");
  assert.ok(
    (await input.evaluate((el) => Array.from(el.list.options, (o) => o.value))).includes(
      label,
    ),
    "scoped suggestions contain SKU and product name",
  );
  await input.fill("tidak-ada-SKU-seperti-ini");
  assert.equal(await input.evaluate((el) => el.checkValidity()), false);
  assert.equal(
    await select.inputValue(),
    "",
    "an unmatched query cannot reuse the last ID",
  );
  await input.fill(product[by]);
  await input.press("Enter");
  assert.equal(await select.inputValue(), product.id);
}
