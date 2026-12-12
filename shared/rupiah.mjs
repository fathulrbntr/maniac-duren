const digits = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function rupiahNumber(value) {
  if (value == null || String(value).trim() === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  const formatted = digits.format(amount);
  return formatted === "-0,00" ? "0,00" : formatted;
}

export function money(value) {
  const formatted = rupiahNumber(value);
  if (formatted === "—") return formatted;
  return formatted.startsWith("-") ? "-Rp. " + formatted.slice(1) : "Rp. " + formatted;
}
