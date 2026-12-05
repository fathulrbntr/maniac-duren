// Keep punctuation inside each fragment so "MK-F" remains one SKU fragment.
// Separate words may match across the name, SKU, variant or barcode, in any order.
export function matchesSearchWords(text, query) {
  const value = String(Array.isArray(text) ? text.join(" ") : (text ?? "")).toLowerCase();
  const words = String(query ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/);
  return words.every((word) => value.includes(word));
}
