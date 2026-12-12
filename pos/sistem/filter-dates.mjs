export const quickPeriods = {
  today: "Hari ini",
  yesterday: "Kemarin",
  last7: "7 hari",
  last30: "30 hari",
};

// Anchor on a WIB business date. UTC date arithmetic keeps calendar boundaries exact.
export function filterDateRange(period, day) {
  if (period === "all" || period === "") return { from: "", to: "" };
  const d = new Date(day + "T00:00:00Z");
  const iso = () => d.toISOString().slice(0, 10);
  if (period === "week") {
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const from = iso();
    d.setUTCDate(d.getUTCDate() + 6);
    return { from, to: iso() };
  }
  if (period === "month" || period === "monthToDate") {
    const from = day.slice(0, 8) + "01";
    d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return { from, to: period === "month" ? iso() : day };
  }
  const daysBack = { yesterday: 1, last7: 6, last30: 29 }[period] || 0;
  d.setUTCDate(d.getUTCDate() - daysBack);
  return { from: iso(), to: period === "yesterday" ? iso() : day };
}
