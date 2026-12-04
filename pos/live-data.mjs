// Live reads update feature-owned data regions. Forms, dialogs and navigation
// keep their existing DOM nodes and event handlers throughout the refresh.
export const liveDataViews = new Set([
  "home",
  "orders",
  "kitchen",
  "discounts",
  "stock",
  "officeInventory",
  "products",
  "supplierNotes",
  "receiving",
  "transfers",
  "history",
  "reports",
]);

export function bindLiveData(root, initialState, update) {
  if (!root) return;
  const actor = initialState.me?.id,
    epoch = initialState.dataEpoch;
  root.setAttribute("data-live-region", "");
  root.addEventListener("pos-data-refresh", (event) => {
    const next = event.detail;
    if (
      !next ||
      next.me?.id !== actor ||
      next.dataEpoch !== epoch ||
      root.isConnected === false
    )
      return;
    const x = globalThis.window?.scrollX,
      y = globalThis.window?.scrollY;
    const scrollers = [root, ...root.querySelectorAll(".inv-content,.table-wrap")].map(
      (node) => ({ node, top: node.scrollTop, left: node.scrollLeft }),
    );
    update(next);
    for (const { node, top, left } of scrollers) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
    if (Number.isFinite(x) && Number.isFinite(y))
      globalThis.window?.scrollTo?.({ left: x, top: y, behavior: "instant" });
  });
}

export function dispatchLiveData(state, root = globalThis.document) {
  root
    ?.querySelectorAll("[data-live-region]")
    .forEach((region) =>
      region.dispatchEvent(new CustomEvent("pos-data-refresh", { detail: state })),
    );
}
