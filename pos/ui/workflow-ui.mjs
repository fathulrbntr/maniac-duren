import { escape as e } from "../sistem/core.mjs";
import { uiIcon } from "./ui-icons.mjs";

export function filterControlContent(activeCount = 0) {
  const active = activeCount ? `${activeCount} filter aktif` : "";
  return `${uiIcon("settings")}<span${active ? ` title="${active}"` : ""}>Filter</span>${active ? `<span class="sr-only" data-filter-count>${active}</span>` : ""}`;
}

export function filterDisclosure(fields) {
  return `<details class="page-filter"><summary class="filter-trigger">${filterControlContent()}</summary>${fields}</details>`;
}

export function formSection(number, title, description = "") {
  return `<div class="form-section-heading"><span class="workflow-number" aria-hidden="true">${number}</span><div><h3>${title}</h3>${description ? `<p>${description}</p>` : ""}</div></div>`;
}

// Fact values are plain text, including amounts already formatted for the outlet.
export function recordFacts(entries, { metrics = false } = {}) {
  const rows = entries.filter(([label, value]) => label && value != null && value !== "");
  if (!rows.length) return "";
  return `<dl class="record-facts${metrics ? " record-metrics" : ""}">${rows
    .map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`)
    .join("")}</dl>`;
}
