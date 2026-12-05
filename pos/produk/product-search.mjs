// Each part may match the SKU, name, variant or barcode, in any order.
export function matchesSearchWords(text, query) {
  const value = String(Array.isArray(text) ? text.join(" ") : (text ?? "")).toLowerCase();
  const needle = String(query ?? "")
    .trim()
    .toLowerCase();
  if (value.includes(needle)) return true;
  const words = needle.match(/[\p{L}\p{N}]+/gu);
  return Boolean(words?.every((word) => value.includes(word)));
}
