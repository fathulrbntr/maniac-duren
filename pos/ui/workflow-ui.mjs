import { escape as e } from "../sistem/core.mjs";
import { uiIcon } from "./ui-icons.mjs";

export function filterControlContent(activeCount = 0) {
  const active = activeCount ? `${activeCount} filter aktif` : "";
  return `${uiIcon("settings")}<span${active ? ` title="${active}"` : ""}>Filter</span>${active ? `<span class="sr-only" data-filter-count>${active}</span>` : ""}`;
}

export function filterDisclosure(fields) {
  return `<details class="page-filter"><summary class="filter-trigger">${filterControlContent()}</summary>${fields}</details>`;
}

export function listSearch(input, { action = "", className = "" } = {}) {
  const tag = action ? "div" : "label";
  return `<${tag} class="list-search${className ? " " + e(className) : ""}">${action || uiIcon("search")}${input}</${tag}>`;
}

export function listFilter(search, fields) {
  return `<div class="list-filter-bar">${search}${filterDisclosure(`<div class="filter-fields">${fields}</div>`)}</div>`;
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

export function uploadField(label, attributes) {
  return `<span class="upload-field"><span aria-hidden="true" title="${e(label)}">Unggah</span><input type="file" aria-label="${e(label)}" ${attributes}></span>`;
}
