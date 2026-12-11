// These containers hold rows only. Page controls, summaries and pagers stay outside.
const collections = [
  ".table-wrap",
  ".workflow-list",
  ".inv-results",
  ".directory-rows",
  ".team-grid",
  ".recipe-grid",
  ".production-history",
  ".supply-task-grid",
  ".crm-rule-list",
  ".dash-records",
  ".dash-finance-list",
  ".dash-payment-list",
  ".approval-list",
  ".shift-cards",
  ".order-transactions",
  "#history-list",
  "#order-products",
  "#order-draft",
  ".pos-layout .products",
  "[data-list-rows]",
];
const selector = collections.join(",");
const compactSections = [
  [".team-stats, .summary-grid, .petty-balances", "Ringkasan"],
  [".report-sales-chart", "Tren penjualan"],
  [".flat-report-breakdown", "Rincian penjualan"],
  [".production-guide", "Panduan produksi"],
  [
    ".team-filters, .recipe-filters, .crm-toolbar, .attendance-filters, .production-filters, .shift-filters",
    "Filter",
  ],
  ["[data-list-options]", ""],
];
let active;

// Columns beside one another share vertical space. Stacked groups divide what remains
// after the page's actual headings, filters, pagination, footer and dock padding.
function fitLists(root, lists, compact) {
  const viewport = document.documentElement.clientHeight;
  const checkout = root.querySelector(".order-screen");
  const sideBySide =
    checkout?.offsetWidth && window.matchMedia("(min-width: 761px)").matches;
  if (sideBySide) {
    const box = checkout.getBoundingClientRect();
    const tail = root.getBoundingClientRect().bottom - box.bottom;
    const room =
      Math.max(360, Math.floor(viewport - window.scrollY - box.top - tail)) + "px";
    if (checkout.style.getPropertyValue("--checkout-height") !== room)
      checkout.style.setProperty("--checkout-height", room);
  }
  const bands = [];
  const visible = [];
  for (const node of lists) {
    if (
      node.closest("details:not([open]), [hidden], [popover]") ||
      // The catalogue uses the checkout column on wide screens and its own limit on phones.
      (checkout && node.id === "order-products") ||
      (sideBySide && node.id === "order-draft")
    )
      continue;
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    visible.push(node);
    const last = bands.at(-1);
    if (last && box.top < last.bottom - 1 && box.bottom > last.top + 1) {
      last.top = Math.min(last.top, box.top);
      last.bottom = Math.max(last.bottom, box.bottom);
      last.natural = Math.max(last.natural, node.scrollHeight);
    } else {
      bands.push({ top: box.top, bottom: box.bottom, natural: node.scrollHeight });
    }
  }
  if (!visible.length) return;
  const occupied = bands.reduce((n, band) => n + band.bottom - band.top, 0);
  const available =
    viewport - Math.ceil(root.getBoundingClientRect().bottom + window.scrollY - occupied);
  const useful = Math.min(195, viewport * 0.28);
  if (
    available < bands.reduce((sum, b) => sum + Math.min(b.natural, useful), 0) &&
    compact()
  )
    return;
  let remaining = available;
  const heights = bands.map((b) => b.natural).sort((a, b) => a - b);
  let limit = viewport;
  for (const [i, height] of heights.entries()) {
    limit = remaining / (heights.length - i);
    if (height >= limit) break;
    remaining -= height;
  }
  // Long report pages can have several independent sections. Keep each reachable.
  const minimum = limit >= 44 ? 44 : Math.min(132, viewport * 0.22);
  const px = Math.floor(Math.min(viewport * 0.82, Math.max(minimum, limit))) + "px";
  if (root.style.getPropertyValue("--record-list-height") !== px)
    root.style.setProperty("--record-list-height", px);
}

export function bindListScroll(root, scope) {
  const positions = active?.scope === scope ? active.positions : new Map();
  active?.detach();
  if (!root || root.querySelector(".supplier-note-office")) {
    active = null;
    return;
  }
  const keys = new WeakMap();
  let lists = [],
    frame = 0,
    discover = true;
  const pending = new Set();
  const schedule = () => {
    if (!frame && root.isConnected) frame = requestAnimationFrame(layout);
  };
  // A full render can replace the list element, even when only the data changed.
  const keyFor = (node, counts) => {
    const parent =
      node.closest(
        "[data-status],[data-location-section],[data-note-pane],[data-crm-panel],[data-report-kind],[id]:not(.workspace-content)",
      ) || root;
    const section =
      parent.dataset.status ||
      parent.dataset.locationSection ||
      parent.dataset.notePane ||
      parent.dataset.crmPanel ||
      parent.dataset.reportKind ||
      parent.id ||
      "";
    const type =
      node.dataset.listRows || node.id || collections.find((s) => node.matches(s));
    const name = section + "/" + type;
    const index = counts.get(name) || 0;
    counts.set(name, index + 1);
    return name + "/" + index;
  };
  const folded = new Map();
  const narrow = () =>
    root.clientWidth < 720 || document.documentElement.clientHeight < 740;
  // Keep the original form, filters and event handlers. Only fold an optional
  // section when its size leaves too little room for the actual rows.
  function compact() {
    if (!narrow() || typeof HTMLElement.prototype.showPopover !== "function")
      return false;
    for (const [match, title] of compactSections) {
      for (const panel of root.querySelectorAll(match)) {
        if (
          folded.has(panel) ||
          panel.closest("[hidden], details, [popover]") ||
          panel.contains(document.activeElement) ||
          panel.getBoundingClientRect().height < 78
        )
          continue;
        // Keep a section containing the only available records directly accessible.
        if (
          panel.querySelector(selector) &&
          !lists.some(
            (list) =>
              !panel.contains(list) &&
              list.offsetHeight &&
              !list.closest("[hidden], [popover], details:not([open])"),
          )
        )
          continue;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "list-options-button page-filter";
        button.textContent = panel.dataset.listOptions || title;
        panel.before(button);
        panel.setAttribute("popover", "auto");
        panel.setAttribute("data-list-popover", "");
        button.popoverTargetElement = panel;
        const place = (event) => {
          if (event.newState !== "open") return;
          const box = button.getBoundingClientRect();
          const gap = 8;
          const width = Math.min(
            480,
            root.clientWidth - 2 * gap,
            window.innerWidth - 2 * gap,
          );
          const bottom =
            document.querySelector(".system-dock")?.getBoundingClientRect().top ||
            window.innerHeight;
          const height = Math.min(420, Math.max(100, bottom - 2 * gap));
          const top = Math.max(gap, Math.min(box.bottom + gap, bottom - height - gap));
          panel.style.setProperty("--options-top", top + "px");
          panel.style.setProperty(
            "--options-left",
            Math.max(gap, Math.min(box.left, window.innerWidth - width - gap)) + "px",
          );
          panel.style.setProperty("--options-width", width + "px");
          panel.style.setProperty("--options-height", height + "px");
        };
        panel.addEventListener("beforetoggle", place);
        folded.set(panel, { button, place });
        schedule();
        return true;
      }
    }
    return false;
  }
  function unfold(panel, { button, place }) {
    panel.removeEventListener("beforetoggle", place);
    panel.removeAttribute("popover");
    panel.removeAttribute("data-list-popover");
    for (const name of ["top", "left", "width", "height"])
      panel.style.removeProperty("--options-" + name);
    button.remove();
    folded.delete(panel);
  }
  function layout() {
    frame = 0;
    if (!root.isConnected) return;
    for (const [panel, entry] of folded) {
      if (!root.contains(panel) || !narrow()) unfold(panel, entry);
    }
    if (discover) {
      discover = false;
      const counts = new Map();
      lists = [...root.querySelectorAll(selector)].filter(
        (node) =>
          !node.closest("form, dialog, template") &&
          !node.parentElement.closest(selector),
      );
      for (const node of lists) {
        const key = keyFor(node, counts);
        if (keys.get(node) !== key) {
          keys.set(node, key);
          node.setAttribute("data-scroll-list", "");
          if (positions.has(key)) pending.add(node);
        }
      }
    }
    fitLists(root, lists, compact);
    for (const node of pending) {
      if (!node.isConnected) pending.delete(node);
      else if (node.clientHeight && node.scrollHeight > node.clientHeight) {
        node.scrollTop = positions.get(keys.get(node)) || 0;
        pending.delete(node);
      }
    }
  }
  const save = (e) => {
    const key = keys.get(e.target);
    if (key && e.target.clientHeight && e.target.scrollHeight > e.target.clientHeight)
      positions.set(key, e.target.scrollTop);
  };
  const finishSelection = (event) => {
    const record = event.target.closest?.(
      "[data-current-record], [data-open-page-editor]",
    );
    const popover = record?.closest("[data-list-popover]");
    if (popover?.matches(":popover-open") && document.querySelector("dialog[open]"))
      popover.hidePopover();
  };
  root.addEventListener("click", finishSelection);
  // Native scroll events are captured because they do not bubble from the list.
  root.addEventListener("scroll", save, true);
  const changes = new MutationObserver((items) => {
    if (items.some((i) => i.type === "childList")) discover = true;
    schedule();
  });
  changes.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [
      "hidden",
      "open",
      "aria-expanded",
      "aria-selected",
      "aria-pressed",
      "data-filters-open",
    ],
  });
  const size = new ResizeObserver(schedule);
  size.observe(root);
  window.addEventListener("resize", schedule);
  root.addEventListener("load", schedule, true);
  active = {
    scope,
    positions,
    detach() {
      cancelAnimationFrame(frame);
      changes.disconnect();
      size.disconnect();
      for (const [panel, entry] of folded) unfold(panel, entry);
      root.removeEventListener("click", finishSelection);
      root.removeEventListener("scroll", save, true);
      root.removeEventListener("load", schedule, true);
      window.removeEventListener("resize", schedule);
    },
  };
  layout();
}
