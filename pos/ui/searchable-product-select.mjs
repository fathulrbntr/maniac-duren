import { bindSuggestions } from "./search-suggestions.mjs";

// Each feature retains its own options and submitted value.
const productSelects = [
  "select[data-product]",
  "select[data-rate-product]",
  "select[data-note-product]",
  'select[name="productId"]',
  'select[name="outputId"]',
  'select[name="recipeId"]',
  "[data-ingredient-row] select",
  'select[data-col="productId"]',
  'select[data-col="lotId"]',
  'select[name="lotId"]',
  'select[name="sourceLotId"]',
  "select[data-rate-batch]",
  "select[data-unit-lot]",
  "select#trace-lot",
].join(",");
let sequence = 0;
const fold = (text) =>
  String(text ?? "")
    .trim()
    .toLowerCase();
export const productLabel = (p) => [p.sku, p.name].filter(Boolean).join(" · ");

// Search filters keep their raw query. Transfer rows use the full display label.
export function bindProductFilter(input, products, valueFor) {
  if (
    !input?.after ||
    !input.ownerDocument?.createElement ||
    input.dataset.productSuggestions
  )
    return;
  input.dataset.productSuggestions = "true";
  const choices = () =>
    products().map((p) => ({
      product: p,
      label: productLabel(p),
      barcode: p.barcode,
      variant: p.variant,
    }));
  const picker = bindSuggestions(
    input,
    choices,
    ({ product }) => {
      input.value = valueFor ? valueFor(product) : product.sku || product.name;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { freeText: !valueFor },
  );
  input.addEventListener("input", () => {
    if (input.value.trim()) picker.show();
    else picker.close();
  });
}

function selectChoices(select, state) {
  const products = new Map((state?.products || []).map((p) => [p.id, p]));
  const lots = new Map(
    [...(state?.lots || []), ...(state?.unitLots || [])].map((lot) => [lot.id, lot]),
  );
  const recipes =
    select.name === "recipeId"
      ? new Map((state?.recipes || []).map((r) => [r.id, r]))
      : null;
  const choices = Array.from(select.options)
    .filter(
      (o) =>
        !o.matches(":disabled, [hidden]") &&
        !o.closest("optgroup[hidden]") &&
        (o.value || !select.required),
    )
    .map((o) => {
      const lot = lots.get(o.value);
      const recipe = recipes?.get(o.value);
      const p = products.get(recipe?.outputId || lot?.productId || o.value);
      let label = p ? productLabel(p) : o.label;
      if ((recipe || lot) && p) {
        const details = o.text
          .replace(p.name, "")
          .replace(/^\s*·\s*|\s*·\s*$/g, "")
          .trim();
        if (details) label += " · " + details;
        if (lot && !o.text.includes(lot.id.slice(0, 8)))
          label += " · " + lot.id.slice(0, 8);
      }
      return {
        id: o.value,
        label,
        sku: p?.sku,
        name: p?.name,
        barcode: p?.barcode,
        variant: p?.variant,
        group: o.closest("optgroup")?.label,
      };
    });
  const seen = new Set(),
    duplicates = new Set();
  for (const c of choices) {
    if (seen.has(fold(c.label))) duplicates.add(fold(c.label));
    seen.add(fold(c.label));
  }
  for (const c of choices)
    if (duplicates.has(fold(c.label)))
      c.label += " · " + (c.group ? c.group + " · " : "") + c.id;
  return choices;
}

function bindSelect(select, getState) {
  const product = select.matches(productSelects);
  const input = document.createElement("input");
  input.dataset.selectSearch = "";
  if (product) input.dataset.skuInput = "";
  input.type = "text";
  input.autocomplete = "off";
  const labels = Array.from(select.labels || []);
  const label = labels[0] || select.closest(".field")?.querySelector("label, span");
  const caption =
    select.getAttribute("aria-label") ||
    label?.firstChild?.textContent?.trim() ||
    label?.querySelector("span")?.textContent?.trim() ||
    select.title ||
    (product ? "Nama barang / SKU" : "Pilih opsi");
  input.setAttribute("aria-label", caption);
  for (const attr of ["aria-labelledby", "aria-describedby", "title", "form"])
    if (select.hasAttribute(attr)) input.setAttribute(attr, select.getAttribute(attr));
  select.before(input);
  input.id = "pos-select-input-" + ++sequence;
  for (const l of labels) if (l.htmlFor === select.id && select.id) l.htmlFor = input.id;
  select.dataset.searchInput = input.id;
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  select.classList.add("sku-select-source");
  let committed = select.value,
    editing = false,
    choices = [];

  const picker = bindSuggestions(
    input,
    () => choices,
    (choice) => {
      input.value = choice.label;
      commit(true);
    },
  );

  function sync() {
    picker.close();
    editing = false;
    committed = select.value;
    const option = select.selectedOptions[0];
    input.value =
      choices.find((c) => c.id === committed)?.label ||
      (option?.value ? option.label : "");
    input.defaultValue = input.value;
    input.placeholder = product
      ? "Ketik nama atau SKU"
      : select.options[0]?.value === ""
        ? select.options[0].label
        : "Ketik atau pilih";
    input.setCustomValidity("");
  }
  function rebuild() {
    choices = selectChoices(select, product ? getState() : null);

    input.disabled = select.disabled;
    input.required = select.required;
    input.hidden = select.hidden;
    if (!editing || select.disabled) sync();
    else {
      // Replacing options can select the first item while a search is incomplete.
      select.selectedIndex = -1;
      if (!choices.some((c) => c.id === committed)) committed = "";
      picker.refresh();
    }
  }
  function commit(allowShort) {
    const q = fold(input.value);
    let matches = choices.filter((c) => (q ? fold(c.label) === q : c.id === ""));
    if (!matches.length && q && allowShort)
      matches = choices.filter((c) => [c.sku, c.name].some((v) => v && fold(v) === q));
    if (matches.length !== 1) {
      select.selectedIndex = -1;
      input.setCustomValidity(
        product ? "Pilih barang dari daftar SKU." : "Pilih salah satu opsi dalam daftar.",
      );
      return false;
    }
    // Typing "1" must not select table 1 while the operator is entering "12".
    if (
      !allowShort &&
      choices.some((c) => fold(c.label) !== q && fold(c.label).startsWith(q))
    ) {
      select.selectedIndex = -1;
      input.setCustomValidity("Selesaikan pilihan dari daftar.");
      return false;
    }
    const changed = committed !== matches[0].id;
    select.value = matches[0].id;
    sync();
    if (changed) {
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
    }
    return true;
  }
  function startQuery() {
    if (editing) return;
    input.placeholder = input.value || input.placeholder;
    input.value = "";
  }
  input.addEventListener("focus", () => {
    if (!editing) sync();
    startQuery();
  });
  input.addEventListener("click", startQuery, true);
  input.addEventListener("input", (event) => {
    event.stopPropagation();
    editing = true;
    if (!commit(event.inputType === "insertReplacementText")) picker.show();
  });
  input.addEventListener("change", (event) => {
    event.stopPropagation();
    if (editing) commit(true);
  });
  input.addEventListener("blur", () => {
    if (!editing) return sync();
    if (!commit(true) && !select.form) {
      // Standalone filters have no form validation. Restore the last applied filter.
      select.value = committed;
      sync();
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && editing) {
      event.preventDefault();
      event.stopPropagation();
      select.value = committed;
      sync();
    } else if (event.key === "Enter" && editing) {
      event.preventDefault();
      commit(true);
    }
  });
  select.addEventListener("focus", () => input.focus());
  select.addEventListener("invalid", (event) => {
    event.preventDefault();
    input.focus();
  });
  select.addEventListener("change", sync);
  select.addEventListener("select-sync", sync);
  rebuild();
  if (document.activeElement === select) input.focus({ preventScroll: true });
  return {
    rebuild,
    sync,
    syncChanged() {
      if (!editing && select.value !== committed) sync();
    },
  };
}

export function installSearchableSelects(root, getState) {
  if (!root?.querySelectorAll || typeof MutationObserver !== "function") return;
  const bound = new WeakMap();
  const selector = "select:not([multiple], [data-native-select])";
  const bind = (select) => {
    if (select.size <= 1 && !bound.has(select))
      bound.set(select, bindSelect(select, getState));
  };
  root.querySelectorAll(selector).forEach(bind);
  // Features can reset related filters or choose defaults when an action completes.
  const reflectChanges = () => {
    for (const source of root.querySelectorAll("select[data-search-input]"))
      bound.get(source)?.syncChanged();
  };
  root.addEventListener("change", () => queueMicrotask(reflectChanges));
  root.addEventListener("click", (event) => {
    if (event.target.closest?.("button")) queueMicrotask(reflectChanges);
  });
  root.addEventListener("reset", (event) => {
    queueMicrotask(() =>
      Array.from(event.target.elements || []).forEach((el) => bound.get(el)?.sync()),
    );
  });
  new MutationObserver((records) => {
    const changed = new Set();
    for (const record of records) {
      const select =
        record.target.closest?.("select") ||
        record.target.parentElement?.closest("select");
      if (select && bound.has(select)) changed.add(select);
      if (record.type !== "childList") continue;
      for (const node of record.addedNodes) {
        if (!node.isConnected) continue;
        if (node.matches?.(selector)) bind(node);
        node.querySelectorAll?.(selector).forEach(bind);
      }
    }
    for (const select of changed) if (select.isConnected) bound.get(select).rebuild();
  }).observe(root, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["disabled", "required", "selected", "hidden", "value", "label"],
  });
}
