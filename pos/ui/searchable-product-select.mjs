const SELECTOR = [
  'select[name="productId"]',
  'select[name="outputId"]',
  "select[data-rate-product]",
  "select[data-note-product]",
  'select[data-col="productId"]',
  'select[data-col="lotId"]',
  "select[data-rate-batch]",
  'select[name="sourceLotId"]',
  'select[name="lotId"]',
  "[data-ingredient-row] select",
].join(",");

const roots = new WeakMap();
let nextId = 0;

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLocaleLowerCase("id-ID");

function productLabel(product) {
  if (!product) return "";
  return [product.sku || product.id, product.name].filter(Boolean).join(" · ");
}

function createLookup(state) {
  return {
    products: new Map((state.products || []).map((row) => [row.id, row])),
    lots: new Map(
      [...(state.lots || []), ...(state.unitLots || [])].map((row) => [
        row.id,
        row,
      ]),
    ),
    suppliers: new Map((state.suppliers || []).map((row) => [row.id, row])),
  };
}

function labelFor(option, lookup) {
  const value = option.value;
  const product = lookup.products.get(value);
  if (product) return productLabel(product);

  const lot = lookup.lots.get(value);
  if (lot) {
    const item = lookup.products.get(lot.productId);
    const details = [
      lot.date,
      lot.supplierId && lookup.suppliers.get(lot.supplierId)?.name,
      lot.kg != null ? `${lot.kg} kg` : null,
      lot.pieces != null ? `${lot.pieces} butir` : null,
      lot.qty != null ? `${lot.qty} ${lot.unit || ""}`.trim() : null,
    ].filter(Boolean);
    return [productLabel(item) || lot.productId, ...details].join(" · ");
  }
  return text(option.textContent);
}

function isProductSelect(select, state) {
  if (select.matches(SELECTOR)) return true;
  const productIds = new Set((state.products || []).map((row) => row.id));
  const lotIds = new Set(
    [...(state.lots || []), ...(state.unitLots || [])].map((row) => row.id),
  );
  const values = [...select.options]
    .map((option) => option.value)
    .filter(Boolean);
  return (
    values.length > 0 &&
    values.every((value) => productIds.has(value) || lotIds.has(value))
  );
}

function dispatchChange(select) {
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function enhance(select, getState, widgets) {
  if (select.dataset.productSearchEnhanced === "true") return;
  select.dataset.productSearchEnhanced = "true";
  select.dataset.productSearchRequired = String(select.required);
  select.required = false;

  const wrapper = document.createElement("div");
  wrapper.className = "product-search-select";
  const input = document.createElement("input");
  input.className = "product-search-select__input";
  input.type = "search";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = "Ketik SKU atau nama barang";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-haspopup", "listbox");
  input.setAttribute("aria-expanded", "false");
  input.required = select.required;
  input.disabled = select.disabled;
  const listId = `product-search-options-${++nextId}`;
  input.setAttribute("aria-controls", listId);

  const panel = document.createElement("div");
  panel.className = "product-search-select__options";
  panel.id = listId;
  panel.setAttribute("role", "listbox");
  panel.hidden = true;

  const parent = select.parentElement;
  if (!parent) return;
  parent.insertBefore(wrapper, select);
  wrapper.append(input);
  select.classList.add("product-search-select__native");
  wrapper.append(select);
  document.body.append(panel);

  let typing = false;
  let activeIndex = -1;
  let choices = [];
  let optionObserver;

  const currentChoices = () => {
    const lookup = createLookup(getState());
    return [...select.options]
      .filter((option) => option.value && !option.disabled)
      .map((option) => {
        const lot = lookup.lots.get(option.value);
        const product =
          lookup.products.get(option.value) ||
          lookup.products.get(lot?.productId);
        const label = labelFor(option, lookup);
        return {
          value: option.value,
          label,
          search: normalized(
            [label, option.value, product?.name, product?.sku]
              .filter(Boolean)
              .join(" "),
          ),
          selected: option.selected,
        };
      });
  };

  const position = () => {
    if (panel.hidden) return;
    const rect = input.getBoundingClientRect();
    const height = Math.min(320, Math.max(120, panel.scrollHeight));
    const roomBelow = window.innerHeight - rect.bottom;
    const top =
      roomBelow >= Math.min(height, 220)
        ? rect.bottom + 6
        : Math.max(8, rect.top - height - 6);
    panel.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8))}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${Math.min(rect.width, window.innerWidth - 16)}px`;
    panel.style.maxHeight = `${Math.min(320, Math.max(120, window.innerHeight - top - 8))}px`;
  };

  const close = () => {
    panel.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeIndex = -1;
  };

  const choose = (choice) => {
    select.value = choice.value;
    typing = true;
    input.value = choice.label;
    input.setCustomValidity("");
    dispatchChange(select);
    typing = false;
    close();
    input.focus();
  };

  const paint = () => {
    const query = normalized(input.value);
    choices = currentChoices()
      .filter((choice) => !query || choice.search.includes(query))
      .slice(0, 100);
    panel.replaceChildren();
    activeIndex = -1;

    if (!choices.length) {
      const empty = document.createElement("div");
      empty.className = "product-search-select__empty";
      empty.textContent = "SKU atau nama barang tidak ditemukan";
      panel.append(empty);
      position();
      return;
    }

    choices.forEach((choice, index) => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "product-search-select__option";
      option.id = `${listId}-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute(
        "aria-selected",
        String(choice.value === select.value),
      );
      option.textContent = choice.label;
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => choose(choice));
      panel.append(option);
    });
    position();
  };

  const reposition = () => {
    if (!panel.hidden) position();
  };
  window.addEventListener("resize", reposition);
  window.addEventListener("scroll", reposition, true);

  const open = () => {
    if (input.disabled) return;
    panel.hidden = false;
    input.setAttribute("aria-expanded", "true");
    paint();
  };

  const sync = () => {
    input.disabled = select.disabled;
    input.required = select.dataset.productSearchRequired === "true";
    if (!input.matches(":focus") && !typing) {
      const selected = [...select.options].find(
        (option) => option.value === select.value,
      );
      input.value = selected
        ? labelFor(selected, createLookup(getState()))
        : "";
      input.setCustomValidity("");
    }
    if (!panel.hidden) paint();
  };

  input.addEventListener("focus", open);
  input.addEventListener("click", open);
  input.addEventListener("input", () => {
    const typed = normalized(input.value);
    const candidates = currentChoices();
    const exact = candidates.find(
      (choice) =>
        normalized(choice.label) === typed ||
        normalized(choice.value) === typed ||
        normalized(choice.label.split(" · ").at(-1)) === typed ||
        normalized(choice.label.split(" · ")[0]) === typed,
    );

    typing = true;
    if (exact) {
      select.value = exact.value;
      input.setCustomValidity("");
      dispatchChange(select);
    } else {
      if (select.value) {
        select.value = "";
        dispatchChange(select);
      }
      input.setCustomValidity(
        typed ? "Pilih barang dari daftar SKU yang tersedia." : "",
      );
    }
    typing = false;
    open();
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (panel.hidden) open();
      if (!choices.length) return;
      activeIndex =
        event.key === "ArrowDown"
          ? Math.min(activeIndex + 1, choices.length - 1)
          : Math.max(activeIndex - 1, 0);
      [...panel.querySelectorAll('[role="option"]')].forEach(
        (option, index) => {
          option.classList.toggle("is-active", index === activeIndex);
        },
      );
      const active = document.getElementById(`${listId}-${activeIndex}`);
      if (active) {
        input.setAttribute("aria-activedescendant", active.id);
        active.scrollIntoView({ block: "nearest" });
      }
    } else if (event.key === "Enter" && !panel.hidden && activeIndex >= 0) {
      event.preventDefault();
      choose(choices[activeIndex]);
    } else if (event.key === "Escape") {
      close();
    }
  });

  select.addEventListener("change", sync);
  optionObserver = new MutationObserver(sync);
  optionObserver.observe(select, {
    attributes: true,
    childList: true,
    subtree: true,
  });
  select.addEventListener("invalid", () => input.focus());
  select.form?.addEventListener("reset", () => requestAnimationFrame(sync));

  const widget = {
    select,
    wrapper,
    panel,
    close,
    destroy() {
      close();
      optionObserver.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      panel.remove();
      wrapper.replaceWith(select);
      select.classList.remove("product-search-select__native");
      select.required = select.dataset.productSearchRequired === "true";
      delete select.dataset.productSearchEnhanced;
      delete select.dataset.productSearchRequired;
    },
  };
  widgets.add(widget);
  sync();
  return widget;
}

export function installProductSearchSelects(root, getState) {
  if (
    !root ||
    typeof root.querySelectorAll !== "function" ||
    typeof root.contains !== "function" ||
    typeof getState !== "function"
  )
    return;
  let registry = roots.get(root);
  if (!registry) {
    registry = { getState, widgets: new Set(), observer: null };
    roots.set(root, registry);
    registry.observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          const candidates = [];
          if (node instanceof HTMLSelectElement) candidates.push(node);
          node
            .querySelectorAll?.("select")
            .forEach((select) => candidates.push(select));
          candidates.forEach((select) => {
            if (isProductSelect(select, registry.getState()))
              enhance(select, registry.getState, registry.widgets);
          });
        }
        if (record.target instanceof HTMLSelectElement) {
          const select = record.target;
          if (isProductSelect(select, registry.getState()))
            enhance(select, registry.getState, registry.widgets);
        }
      }
      for (const widget of registry.widgets) {
        if (!root.contains(widget.select)) {
          widget.destroy();
          registry.widgets.delete(widget);
        }
      }
    });
    registry.observer.observe(root, { childList: true, subtree: true });
  } else {
    registry.getState = getState;
  }

  root.querySelectorAll("select").forEach((select) => {
    if (isProductSelect(select, registry.getState()))
      enhance(select, registry.getState, registry.widgets);
  });
}
