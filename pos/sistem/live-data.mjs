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
  "transferPrep",
  "wholesale",
  "history",
  "reports",
]);

// Manual refresh, connection recovery and automatic refresh share one read for
// the same session/revision. A newer revision must obtain its own snapshot so a
// response started before a mutation can never be accepted as fresh afterward.
export function createLiveReadCoordinator({ now = Date.now } = {}) {
  const pending = new Map(),
    attempts = new Map();
  let generation = 0;
  return {
    canPoll(scope) {
      return (
        ![...pending.values()].some((entry) => entry.scope === scope) &&
        now() >= (attempts.get(scope)?.nextAt || 0)
      );
    },
    run(scope, revision, read) {
      const key = JSON.stringify([scope, revision]);
      if (pending.has(key)) return pending.get(key).promise;
      const entry = { scope, generation, promise: null };
      const previous = attempts.get(scope);
      const attempt = { failures: previous?.failures || 0, nextAt: 0, entry };
      attempts.set(scope, attempt);
      entry.promise = Promise.resolve()
        .then(read)
        .then(
          (result) => {
            if (generation === entry.generation && attempts.get(scope) === attempt) {
              attempt.failures = 0;
              attempt.nextAt = now() + 5000;
            }
            return result;
          },
          (error) => {
            if (generation === entry.generation && attempts.get(scope) === attempt) {
              attempt.failures++;
              // Slow or unavailable servers must not receive a new full read
              // from every open screen every five seconds indefinitely.
              attempt.nextAt =
                now() + Math.min(60000, 5000 * 2 ** (attempt.failures - 1));
            }
            throw error;
          },
        )
        .finally(() => {
          if (pending.get(key) === entry) pending.delete(key);
        });
      pending.set(key, entry);
      return entry.promise;
    },
    reset() {
      generation++;
      pending.clear();
      attempts.clear();
    },
  };
}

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
    const scrollers = [
      root,
      ...root.querySelectorAll(".inv-content,.table-wrap,[data-scroll-list]"),
    ].map((node) => ({ node, top: node.scrollTop, left: node.scrollLeft }));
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
