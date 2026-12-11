import { recordFacts } from "./workflow-ui.mjs";
import { escape as e } from "../sistem/core.mjs";
import {
  closeWorkspaceEditor,
  measureEditor,
  workspaceEditorMedia,
} from "./workspace-editor.mjs";

// Only record readers and existing editors belong here. Never use a row's first button.
const readers = {
  supplierNotes: ["note-open", "session-open"],
  transfers: ["branch-note", "outbound-open", "transfer"],
  transferPrep: ["branch-note", "outbound-open", "transfer"],
  receiving: ["transfer", "outbound-open"],
  legacyTransfers: ["outbound-open", "transfer"],
  stock: ["stock-detail", "stock-history"],
  officeInventory: ["inv-trace"],
  stockOpname: ["opname-open"],
  products: ["catalog-detail"],
  pricing: ["price-product", "transfer-price", "cost-detail"],
  history: ["history-index"],
  shifts: ["shift-detail", "shift-entry"],
  orders: ["op=order_receipt", "op=void_record"],
  cashier: ["receipt"],
  salesreport: ["op=order_receipt", "receipt"],
  employees: ["employee-preview", "detail"],
  kitchen: [],
  service: [],
  cutting: [],
  production: [],
  attendance: [],
  retailFunds: [],
  storeExpenses: ["store-expense-detail", "store-petty-detail"],
  crm: ["member-detail", "point-rule"],
  recipes: ["edit-recipe"],
  waste: ["reject-detail"],
  losses: ["reject-detail"],
  documents: ["open-document"],
  reports: ["batch-detail", "sales-day", "outbound-open", "transfer"],
  discounts: ["review-approval", "edit-discount"],
  stores: ["edit-kind=stores"],
  suppliers: ["edit-kind=suppliers"],
};
const tabs = {
  shifts: ["shift-tab", "aria-selected"],
  storeExpenses: ["expense-tab", "aria-selected"],
  reports: ["report-tab", "aria-pressed"],
  orders: ["order-tab", "aria-selected"],
  crm: ["crm-tab", "aria-pressed"],
  transfers: ["note-tab", "aria-pressed"],
  transferPrep: ["note-tab", "aria-pressed"],
  history: ["history-type", "aria-pressed"],
};
let visit;
let detach;
let intent = 0;

// Async readers may finish after the operator has selected another record or page.
export function recordReadGuard(source) {
  const ticket = intent;
  const fromList = source?.closest(".workspace-content");
  return () =>
    !fromList ||
    (source.isConnected &&
      visible(source) &&
      intent === ticket &&
      !document.querySelector("dialog[open]"));
}

function visible(node) {
  if (node.disabled || node.closest("[hidden], [inert]")) return false;
  const folded = node.closest("details:not([open])");
  if (folded && !folded.firstElementChild?.contains(node)) return false;
  return node.getClientRects().length > 0;
}

function summaryContent(button) {
  const row = button.closest("tr");
  if (row) {
    const heads = row.closest("table").tHead?.rows[0]?.cells || [];
    const fields = Array.from(row.cells, (cell, i) => {
      const copy = cell.cloneNode(true);
      copy.querySelector("[data-summary-open]")?.replaceWith(button.textContent);
      copy
        .querySelectorAll("button, input, select, .record-label, [hidden]")
        .forEach((node) => node.remove());
      const label = heads[i]?.textContent.trim();
      const value = copy.textContent.trim();
      return [label, value];
    });
    return recordFacts(fields);
  }
  const card = button.closest("article");
  const copy = card.cloneNode(true);
  copy.querySelector("[data-summary-open]")?.closest("h3, .header-row > b")?.remove();
  copy
    .querySelectorAll("button, form, input, select, details, [hidden], svg")
    .forEach((node) => node.remove());
  copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  return copy.innerHTML;
}

export function bindRecordPreviews(root, { view, scope, modal }) {
  detach?.();
  const pageKey = JSON.stringify([scope, view]);
  if (visit?.pageKey !== pageKey) {
    intent++;
    visit = { pageKey };
  }
  if (!root) return;
  const selectors = (readers[view] || []).map((key) => "[data-" + key + "]");
  selectors.push("[data-summary-open]");
  if (!readers[view] && !root.querySelector("[data-summary-open], [data-preview-table]"))
    return;
  const selector = selectors.join(",");
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let frame = 0;
  let marked;
  const media = workspaceEditorMedia();
  const header = root.parentElement.querySelector(".topbar");
  const measure = () => measureEditor(header);
  const bounds = new ResizeObserver(measure);
  const empty = document.createElement("aside");
  empty.className = "panel record-placeholder";
  empty.setAttribute("aria-label", "Panel detail");
  empty.innerHTML = '<h2></h2><p class="muted" role="status"></p>';
  root.after(empty);
  let pinned = false;
  const updateLayout = () => {
    // Cash registers, report summaries and branch selection have their own working surfaces.
    pinned =
      view !== "cashier" &&
      (view !== "orders" ||
        root.querySelector(
          '[data-order-tab]:not([data-order-tab="cashier"])[aria-selected="true"]',
        )) &&
      (view !== "reports" || !root.querySelector('[data-report-kind="summary"]')) &&
      !(view === "attendance" && root.querySelector("#office-branch")?.value === "");
    root.toggleAttribute("data-record-workspace", !!pinned);
    if (pinned && header) bounds.observe(header);
    else bounds.disconnect();
  };
  const emptyContent = (hasRecords) => {
    const pane = root.querySelector("[data-note-pane]:not([hidden])");
    const section = pane?.querySelector("[data-note-section]:not([hidden])");
    const voidTab =
      view === "orders" &&
      root.querySelector('[data-order-tab="void"][aria-selected="true"]');
    const expensePane =
      view === "storeExpenses"
        ? root.querySelector("[data-expense-detail]:not([hidden])")
        : null;
    const title =
      (view === "shifts" &&
        (currentSection() === "entries"
          ? "Detail transaksi kasir"
          : "Detail shift kasir")) ||
      expensePane?.dataset.expenseDetail ||
      (voidTab
        ? "Detail void"
        : pane
          ? section?.dataset.noteSection === "delivery"
            ? "Detail surat jalan"
            : "Detail nota " +
              (pane.dataset.notePane === "wholesale" ? "wholesale" : "transfer")
          : "Detail " +
            (view === "supplierNotes"
              ? root.querySelector("[data-supplier-receipts]")
                ? "penerimaan"
                : "nota supplier"
              : "data"));
    const message = hasRecords
      ? "Pilih data dari daftar untuk melihat detailnya."
      : expensePane?.dataset.emptyHint ||
        [...(section || root).querySelectorAll(".empty")]
          .find(visible)
          ?.textContent.trim() ||
        "Belum ada data untuk ditampilkan.";
    const heading = empty.firstElementChild,
      body = empty.lastElementChild;
    if (heading.textContent !== title) heading.textContent = title;
    if (body.textContent !== message) body.textContent = message;
    return { title, message };
  };
  const identity = (node) => {
    if (node.hasAttribute("data-summary-open"))
      return ["summary", node.dataset.summaryOpen].join(":");
    const attr = readers[view]
      ?.find((key) => node.matches("[data-" + key + "]"))
      ?.split("=")[0];
    return (
      attr +
      ":" +
      (node.dataset.recordId ||
        node.dataset.editId ||
        node.dataset.id ||
        node.getAttribute("data-" + attr))
    );
  };
  const currentSection = () => {
    const tab = tabs[view];
    const kind = tab
      ? root
          .querySelector("[data-" + tab[0] + "][" + tab[1] + '="true"]')
          ?.getAttribute("data-" + tab[0]) || ""
      : "";
    if (tab?.[0] !== "note-tab") return kind;
    const section = root.querySelector('[data-note-section-tab][aria-pressed="true"]');
    return [kind, section?.dataset.noteSectionTab].join("/");
  };
  const updateSection = () => {
    const section = currentSection();
    if (section === visit.section) return;
    intent++;
    visit.section = section;
    visit.used = false;
    visit.selected = null;
    visit.preferred = null;
    visit.picking = false;
  };
  updateSection();
  updateLayout();
  if (pinned) measure();
  const setMark = (node) => {
    if (marked === node) return;
    marked?.removeAttribute("data-current-record");
    marked?.removeAttribute("aria-current");
    marked = node;
    if (node) {
      node.setAttribute("data-current-record", identity(node));
      node.setAttribute("aria-current", "true");
    }
  };
  const sync = () => {
    frame = 0;
    if (!root.isConnected) return;
    for (const table of root.querySelectorAll("[data-preview-table]")) {
      for (const row of table.querySelectorAll("tbody > tr")) {
        const cell = row.cells[0];
        if (
          !cell ||
          cell.colSpan > 1 ||
          cell.querySelector("button") ||
          row.querySelector(selector)
        )
          continue;
        const label =
          cell.querySelector("b, strong, code") ||
          [...cell.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        if (!label) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "record-title";
        button.dataset.summaryOpen = row.dataset.recordId || row.textContent.trim();
        button.textContent = label.textContent.trim();
        label.replaceWith(button);
      }
    }
    updateSection();
    updateLayout();
    const records = root.querySelectorAll(selector);
    const firstVisible = [...records].find(
      (node) => !node.hasAttribute("data-preview-manual") && visible(node),
    );
    const info = pinned ? emptyContent(!!firstVisible) : null;
    const dialog = document.querySelector("dialog[open]");
    if (dialog?.hasAttribute("data-empty-record")) {
      if (firstVisible || !pinned || media.matches) {
        dialog.close();
      }
      return;
    }
    if (!dialog && visit.used) {
      // Keep the focused row selected while its detail is being read.
      if (visit.picking || marked !== document.activeElement) setMark(null);
      return;
    }
    if (dialog) {
      if (visit.selected) {
        const selected = [...records].find(
          (node) => identity(node) === visit.selected && visible(node),
        );
        setMark(selected);
        if (
          !selected &&
          dialog.dataset.previewRecord === visit.selected &&
          dialog.classList.contains("detail-dialog") &&
          dialog.dataset.editorLayout === "panel" &&
          !dialog.matches('[data-dirty="true"], [data-scan-queue-pending="true"]') &&
          !dialog.querySelector('[data-dirty="true"]') &&
          document.querySelectorAll("dialog[open]").length === 1
        ) {
          void closeWorkspaceEditor().then((closed) => {
            if (closed && root.isConnected) {
              visit.used = false;
              schedule();
            }
          });
        }
      }
      return;
    }
    if (
      root.contains(document.activeElement) &&
      document.activeElement.matches("input, textarea, select, [contenteditable=true]")
    )
      return;
    if (visit.refreshRoot === root) return;
    visit.refreshRoot = null;
    const first =
      (visit.preferred &&
        [...records].find(
          (node) => identity(node) === visit.preferred && visible(node),
        )) ||
      firstVisible;
    if (!first) {
      if (
        pinned &&
        !media.matches &&
        !visit.picking &&
        !root.querySelector('[data-shifts-data][aria-busy="true"]')
      ) {
        const blank = modal(
          e(info.title),
          `<p class="empty">${e(info.message)}</p>`,
          "Tutup",
          { emptyRecord: true },
        );
        blank.querySelector("form").onsubmit = (event) => event.preventDefault();
      }
      return;
    }
    visit.preferred = null;
    first.setAttribute("data-opening-preview", "");
    try {
      first.click();
    } finally {
      first.removeAttribute("data-opening-preview");
    }
  };
  const schedule = () => {
    if (!frame && root.isConnected) frame = requestAnimationFrame(sync);
  };
  const observer = new MutationObserver((changes) => {
    if (
      visit.refreshRoot === root &&
      changes.some((change) => change.type === "childList")
    )
      visit.refreshRoot = null;
    schedule();
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["hidden", "aria-selected", "aria-pressed", "open"],
  });
  const refresh =
    "[data-supply-refresh],[data-refresh],[data-inv-refresh],[data-opname-refresh],[data-cost-refresh],[data-shifts-refresh],[data-retail-refresh],#refresh-production,#documents-refresh,#waste-refresh,#ops-refresh,#report-refresh";
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest?.(refresh);
      const dialog = document.querySelector('dialog[open][data-editor-layout="panel"]');
      if (
        !button ||
        !root.contains(button) ||
        !dialog ||
        !visit.selected ||
        dialog.dataset.previewRecord !== visit.selected ||
        document.querySelector("dialog:modal") ||
        dialog.matches('[data-dirty="true"], [data-scan-queue-pending="true"]') ||
        dialog.querySelector('[data-dirty="true"]')
      )
        return;
      visit.preferred = visit.selected;
      visit.used = false;
      visit.refreshRoot = root;
    },
    { capture: true, ...options },
  );
  root.addEventListener(
    "click",
    (event) => {
      const node = event.target.closest(selector);
      if (!node || !root.contains(node)) return;
      updateSection();
      intent++;
      visit.refreshRoot = null;
      visit.preferred = null;
      visit.used = true;
      visit.picking = false;
      visit.selected = identity(node);
      setMark(node);
      node.focus({ preventScroll: true });
      if (node.hasAttribute("data-summary-open")) {
        const title =
          node.closest("[data-preview-table]")?.dataset.previewTable || node.textContent;
        const d = modal(e(title), summaryContent(node), "Tutup");
        d.querySelector("form").onsubmit = (ev) => {
          ev.preventDefault();
          d.close();
        };
      }
    },
    { capture: true, ...options },
  );
  root.addEventListener("focusout", schedule, options);
  document.addEventListener(
    "close",
    (event) => {
      const dialog = event.target;
      if (
        dialog.matches?.("dialog[data-editor-layout]") &&
        !dialog.open &&
        (dialog.returnValue !== "exit-record" ||
          !dialog.hasAttribute("data-record-detail"))
      ) {
        visit.picking = !media.matches && dialog.hasAttribute("data-pick-record");
        visit.used = visit.picking;
        visit.preferred = visit.selected;
      }
      schedule();
    },
    { capture: true, ...options },
  );
  media.addEventListener(
    "change",
    () => {
      if (media.matches && visit.picking) {
        visit.used = visit.picking = false;
        visit.preferred = visit.selected;
      }
      schedule();
    },
    options,
  );
  detach = () => {
    controller.abort();
    observer.disconnect();
    bounds.disconnect();
    empty.remove();
    root.removeAttribute("data-record-workspace");
    cancelAnimationFrame(frame);
    setMark(null);
    detach = null;
  };
  schedule();
}
