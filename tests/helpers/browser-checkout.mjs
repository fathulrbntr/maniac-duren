// The checkout fields are visible directly in the cart after a render.
export async function openCheckoutOptions(page) {
  await page.locator("#order-table").waitFor({ state: "visible" });
}
