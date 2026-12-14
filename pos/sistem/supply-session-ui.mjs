import { recordFacts } from "../ui/workflow-ui.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";
import { escape as e, id, num } from "./core.mjs";
import {
  loadWorkflowPending,
  clearWorkflowPending,
  saveWorkflow,
} from "./warehouse-workflow.mjs";
export const field = (label, html) => `<label class="field">${e(label)}${html}</label>`;
export function shipmentHeading(title, badge, facts) {
  return `<section class="record-section"><div class="record-section-title"><h3>${e(title)}</h3>${badge}</div>${recordFacts(facts)}</section>`;
}
export function shipmentBarcodes(count, content, open = false) {
  return `<details class="shipment-barcodes"${open ? " open" : ""}><summary><span>Daftar barcode (<span data-barcode-count>${num(count)}</span>)</span></summary><div data-receive-rows>${content}</div></details>`;
}
// Keep each scan update bounded for large manifests.
export function barcodeRows(root, items, tableFor, bind, newestFirst = false) {
  const box = root.querySelector("[data-receive-rows]");
  if (!box) return;
  const size = 50;
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const show = (page) => {
    const start = page * size;
    const rows = newestFirst
      ? items
          .slice(Math.max(0, items.length - start - size), items.length - start)
          .reverse()
      : items.slice(start, start + size);
    box.dataset.page = String(page);
    box.innerHTML =
      tableFor(rows) +
      (last
        ? `<div class="barcode-pages"><button type="button" data-prev-labels ${page ? "" : "disabled"}>Sebelumnya</button><span>${page + 1} / ${last + 1}</span><button type="button" data-next-labels ${page < last ? "" : "disabled"}>Berikutnya</button></div>`
        : "");
    if (last) {
      box.querySelector("[data-prev-labels]").onclick = () => show(Math.max(0, page - 1));
      box.querySelector("[data-next-labels]").onclick = () =>
        show(Math.min(last, page + 1));
    }
    bind?.(box);
  };
  show(Math.min(last, Number(box.dataset.page) || 0));
}
export function pageActions(more, label) {
  return `<div class="note-actions"><details class="note-tools"><summary aria-label="${e(label)}">${uiIcon("more")}</summary><div>${more}</div></details></div>`;
}
export function noteSegments(name, label, choices, selected) {
  return `<div class="note-segments segmented-control" role="radiogroup" aria-label="${e(label)}">${choices
    .map(
      ([key, text]) =>
        `<label><input class="sr-only" type="radio" name="${e(name)}" value="${e(key)}" ${key === selected ? "checked" : ""}><span>${e(text)}</span></label>`,
    )
    .join("")}</div>`;
}
export function documentSectionTabs() {
  return `<div class="note-document-tabs view-tabs segmented-control" role="group" aria-label="Daftar dokumen">
    ${[
      ["notes", "Nota", "Daftar nota"],
      ["delivery", "Surat", "Surat jalan"],
      ["cancelled", "Dibatalkan"],
    ]
      .map(
        ([key, label, title]) =>
          `<button type="button" data-note-section-tab="${key}" title="${title || label}" aria-pressed="${key === "notes"}">${label}</button>`,
      )
      .join("")}
  </div>`;
}

const documentSections = new Map();
export function bindDocumentSections(root, state, store, workspace) {
  const scope = JSON.stringify([
    state.me?.userId || state.me?.id,
    state.dataEpoch,
    workspace,
    store,
    root.dataset.notePane,
  ]);
  const tabs = root.querySelectorAll("[data-note-section-tab]");
  const select = (section) => {
    documentSections.set(scope, section);
    for (const button of tabs)
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.noteSectionTab === section),
      );
    for (const panel of root.querySelectorAll("[data-note-section], [data-document-for]"))
      panel.hidden = (panel.dataset.noteSection || panel.dataset.documentFor) !== section;
  };
  select(documentSections.get(scope) || "notes");
  for (const button of tabs) button.onclick = () => select(button.dataset.noteSectionTab);
}

export function noteFigures(scope, balance, breakdown, open = false) {
  return `<details class="note-figures" name="${e(scope)}-options" ${open ? "open" : ""}>
    <summary><span class="note-balances" aria-live="polite">${balance}</span><span class="note-disclosure">Rincian</span></summary>
    <div class="note-breakdown">${breakdown}</div></details>`;
}
export const table = (heads, rows, records = false) =>
  `<div class="table-wrap"><table${records ? ' class="record-table"' : ""}><thead><tr>${heads.map((x) => `<th scope="col">${e(x)}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td class="empty" colspan="${heads.length}">Belum ada data.</td></tr>`}</tbody></table></div>`;
export const recordCells = (heads, cells) =>
  cells
    .map(
      (value, i) =>
        `<td><span class="record-label" aria-hidden="true">${e(heads[i])}</span>${value}</td>`,
    )
    .join("");
// Keep one set of controls and column labels across the table and phone layouts.
export function recordTable(heads, rows) {
  return table(
    heads,
    rows.map((row) =>
      Array.isArray(row)
        ? `<tr>${recordCells(heads, row)}</tr>`
        : `<tr data-progress="${e(row.progress)}">${recordCells(heads, row.cells)}</tr>`,
    ),
    true,
  );
}
// A single detail action covers the row on both touch and keyboard.
export function workflowList(rows) {
  if (!rows.length) return '<p class="empty">Belum ada data.</p>';
  return `<div class="workflow-list"><table class="record-table"><thead class="sr-only"><tr><th>Dokumen</th><th>Status dan tindakan</th></tr></thead><tbody>${rows
    .map(
      ({ title, detail, progress, badge, action }) =>
        `<tr data-progress="${e(progress)}"><td><strong>${e(title)}</strong><small>${e(detail)}</small></td><td>${badge}${action}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}
export const name = (s, key, v) => s[key]?.find((x) => x.id === v)?.name || "—";
export const options = (xs, value) =>
  xs
    .map(
      (x) =>
        `<option value="${e(x.id)}" ${x.id === value ? "selected" : ""}>${e(x.name)}</option>`,
    )
    .join("");
export function sessionDialog(ctx, title, body) {
  const d = ctx.modal(e(title), body, "Tutup");
  d.classList.add("supply-modal");
  d.querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    d.close();
  };
  return d;
}
export function submitSession(d, ctx, key, action, payload, onDone, onFailure) {
  let working = false;
  const request = id();
  d.querySelector("form").onsubmit = async (ev) => {
    ev.preventDefault();
    if (working || !ev.currentTarget.reportValidity()) return;
    working = true;
    try {
      await saveWorkflow(ctx.getState(), key, ctx, action, {
        id: request,
        ...payload(ev.currentTarget),
      });
      d.dataset.dirty = "false";
      d.close();
      ctx.render();
      onDone?.();
    } catch (err) {
      d.querySelector("#form-error").textContent = err.message;
      onFailure?.();
    } finally {
      working = false;
    }
  };
}
export function bindRecovery(d, ctx, key, reopen) {
  const box = document.createElement("div");
  box.className = "notice";
  box.dataset.workflowRecovery = "";
  d.querySelector("form").prepend(box);
  const draw = () => {
    const s = ctx.getState(),
      pending = loadWorkflowPending(s, key);
    if (pending && s.supplyEvents?.some((x) => x.id === pending.payload.id))
      clearWorkflowPending(s, key);
    const saved = loadWorkflowPending(s, key);
    box.hidden = !saved;
    const beforeReset = saved && s.dataEpoch && saved.payload?.dataEpoch !== s.dataEpoch;
    box.innerHTML = beforeReset
      ? "<p>Catatan sebelum reset tetap tersimpan di perangkat dan tidak dapat dikirim ulang. Tutup dokumen lama dan gunakan data terbaru.</p>"
      : saved
        ? '<p>Penyimpanan sebelumnya belum dikonfirmasi. Data dan ID operasi tetap disimpan di perangkat ini.</p><button type="button" data-session-refresh title="Periksa hasil penyimpanan">Periksa</button><button type="button" data-session-retry title="Kirim ulang">Ulangi</button>'
        : "";
    box.querySelector("[data-session-refresh]")?.addEventListener("click", async () => {
      try {
        await ctx.refresh();
        d.dataset.dirty = "false";
        d.close();
        ctx.render();
        reopen();
      } catch (err) {
        d.querySelector("#form-error").textContent = err.message;
      }
    });
    box.querySelector("[data-session-retry]")?.addEventListener("click", async () => {
      try {
        await saveWorkflow(ctx.getState(), key, ctx, saved.action, saved.payload);
        d.dataset.dirty = "false";
        d.close();
        ctx.render();
        reopen();
      } catch (err) {
        d.querySelector("#form-error").textContent = err.message;
        draw();
      }
    });
  };
  draw();
  return draw;
}
