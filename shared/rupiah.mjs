const digits = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function money(value) {
  if (value == null || String(value).trim() === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  const absolute = digits.format(Math.abs(amount)).replace(/,00$/, "");
  return (amount < 0 && absolute !== "0" ? "-Rp. " : "Rp. ") + absolute;
}
