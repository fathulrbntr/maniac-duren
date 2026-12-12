import { escape as e, today } from "../sistem/core.mjs";
import { quickPeriods, filterDateRange } from "../sistem/filter-dates.mjs";

export function periodOptions(
  selected,
  { all, calendar, monthToDate, dayKey = "today" } = {},
) {
  const choices = [
    ...(all ? [[all.value, all.label]] : []),
    ...Object.entries(quickPeriods).map(([key, label]) => [
      key === "today" ? dayKey : key,
      label,
    ]),
    ...(calendar
      ? [
          ["week", "Minggu ini"],
          ["month", "Bulan ini"],
        ]
      : []),
    ...(monthToDate ? [["monthToDate", "Bulan ini"]] : []),
    ["custom", "Pilih tanggal"],
  ];
  return choices
    .map(
      ([key, label]) =>
        '<option value="' +
        e(key) +
        '"' +
        (key === selected ? " selected" : "") +
        ">" +
        e(label) +
        "</option>",
    )
    .join("");
}

export function periodField(selected, options) {
  return (
    '<label class="field filter-field"><span>Periode</span><select data-range-preset aria-label="Periode">' +
    periodOptions(selected, options) +
    "</select></label>"
  );
}

// Presets set both bounds before notifying the list. Editing a custom range stays local.
export function bindDateRange(select, from, to, onPeriod) {
  const sync = () => {
    const custom = select.value === "custom" && !select.disabled;
    from.closest("label").hidden = to.closest("label").hidden = !custom;
    from.max = custom ? to.value : "";
    to.min = custom ? from.value : "";
  };
  select.addEventListener("change", () => {
    if (select.value !== "custom") {
      const range = filterDateRange(select.value, today());
      from.value = range.from;
      to.value = range.to;
    } else if (!from.value && !to.value) {
      from.value = to.value = today();
    }
    sync();
    onPeriod?.();
  });
  for (const input of [from, to]) input.addEventListener("change", sync);
  sync();
  return sync;
}
