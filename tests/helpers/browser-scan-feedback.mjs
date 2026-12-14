import assert from "node:assert/strict";

// Compare the rendered text with the current theme, including any local CSS overrides.
export async function assertScanColor(locator, token) {
  const result = await locator.evaluate((node, token) => {
    const probe = document.createElement("span");
    probe.style.color = `var(--${token})`;
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { expected, actual: getComputedStyle(node).color, text: node.textContent };
  }, token);
  assert(result.text.trim(), "Expected visible scan feedback");
  assert.equal(result.actual, result.expected, `${result.text} should use --${token}`);
}
