import { matchesSearchWords } from "../produk/product-search.mjs";

let sequence = 0;
let closeActive;

// Keep the list inside the active modal for focus and accessibility. The popover
// top layer keeps it visible even inside a scrolling table or clipped form.
export function bindSuggestions(input, choices, choose, { freeText = false } = {}) {
  const id = "pos-choices-" + ++sequence;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  let panel,
    listeners,
    observer,
    visible = [],
    selected = -1,
    choosing = false;

  function close() {
    if (!panel) return;
    listeners.abort();
    observer.disconnect();
    panel.remove();
    panel = null;
    selected = -1;
    visible = [];
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-controls");
    if (closeActive === close) closeActive = undefined;
  }

  function place() {
    const box = input.getBoundingClientRect();
    const view = window.visualViewport;
    const top = view?.offsetTop || 0,
      left = view?.offsetLeft || 0;
    const bottom = top + (view?.height || window.innerHeight);
    const right = left + (view?.width || window.innerWidth);
    if (!box.width || box.bottom <= top || box.top >= bottom) return close();
    const below = bottom - box.bottom - 8,
      above = box.top - top - 8;
    const upwards = below < Math.min(panel.scrollHeight + 2, 260) && above > below;
    const width = Math.min(Math.max(box.width, 180), right - left - 12);
    Object.assign(panel.style, {
      width: width + "px",
      maxHeight: Math.max(40, Math.min(260, upwards ? above : below)) + "px",
      left: Math.max(left + 6, Math.min(box.left, right - width - 6)) + "px",
    });
    panel.style.top =
      (upwards ? box.top - panel.offsetHeight - 3 : box.bottom + 3) + "px";
  }

  function pick(index) {
    const choice = visible[index];
    if (!choice || input.readOnly || input.matches(":disabled")) return close();
    close();
    choosing = true;
    try {
      choose(choice);
    } finally {
      choosing = false;
    }
  }

  function show() {
    if (
      choosing ||
      input.readOnly ||
      input.matches(":disabled") ||
      !input.isConnected ||
      document.activeElement !== input
    )
      return close();
    if (!panel) {
      closeActive?.();
      closeActive = close;
      panel = document.createElement("div");
      panel.id = id;
      panel.className = "pos-search-results";
      panel.setAttribute("role", "listbox");
      panel.setAttribute("aria-label", "Hasil pencarian");
      panel.setAttribute("popover", "manual");
      (input.closest("[data-filter-popup], dialog") || document.body).append(panel);
      panel.showPopover?.();
      input.setAttribute("aria-expanded", "true");
      input.setAttribute("aria-controls", id);
      listeners = new AbortController();
      const options = { signal: listeners.signal };
      window.addEventListener("resize", place, options);
      window.visualViewport?.addEventListener("resize", place, options);
      window.visualViewport?.addEventListener("scroll", place, options);
      document.addEventListener(
        "scroll",
        (event) => {
          if (!panel.contains(event.target)) place();
        },
        { ...options, capture: true },
      );
      document.addEventListener(
        "pointerdown",
        (event) => {
          if (event.target !== input && !panel.contains(event.target)) close();
        },
        { ...options, capture: true },
      );
      observer = new MutationObserver(() => {
        if (
          !input.isConnected ||
          input.matches(":disabled") ||
          input.readOnly ||
          input.closest("dialog:not([open])")
        )
          close();
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["open", "readonly", "disabled"],
      });
      panel.onmousedown = (event) => event.preventDefault();
      panel.onclick = (event) => {
        const option = event.target.closest("[role=option]");
        if (option) pick(Number(option.dataset.index));
      };
    }
    visible = choices().filter((choice) =>
      matchesSearchWords([choice.label, choice.barcode, choice.variant], input.value),
    );
    // Free text can still match an invoice, supplier or scan outside the SKU suggestions.
    if (freeText && !visible.length) return close();
    selected = -1;
    input.removeAttribute("aria-activedescendant");
    const nodes = visible.map((choice, index) => {
      const option = document.createElement("div");
      option.id = id + "-" + index;
      option.dataset.index = index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.textContent = choice.label;
      return option;
    });
    if (!nodes.length) {
      const empty = document.createElement("div");
      empty.setAttribute("role", "status");
      empty.textContent = "Tidak ada hasil";
      nodes.push(empty);
    }
    panel.replaceChildren(...nodes);
    panel.scrollTop = 0;
    place();
  }

  input.addEventListener("click", show);
  input.addEventListener("blur", close);
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape" && panel) {
        event.preventDefault();
        close();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!panel) show();
        if (!panel || !visible.length) return;
        event.preventDefault();
        if (selected >= 0)
          panel.children[selected].setAttribute("aria-selected", "false");
        const last = visible.length - 1;
        selected =
          event.key === "ArrowDown"
            ? Math.min(selected + 1, last)
            : selected < 0
              ? last
              : Math.max(selected - 1, 0);
        const option = panel.children[selected];
        option.setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", option.id);
        option.scrollIntoView({ block: "nearest" });
      } else if (
        event.key === "Enter" &&
        panel &&
        (selected >= 0 || (!freeText && input.value.trim() && visible.length === 1))
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(Math.max(0, selected));
      }
    },
    true,
  );
  return {
    show,
    close,
    refresh() {
      if (panel) show();
    },
  };
}
