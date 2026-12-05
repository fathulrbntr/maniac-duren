// The same native datalist as the transfer note. The feature still owns the
// select, its scoped options, and the product or lot ID submitted to the server.
const selector = [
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

function listFor(input) {
  const list = document.createElement("datalist");
  list.id = "sku-options-" + ++sequence;
  input.setAttribute("list", list.id);
  input.after(list);
  return list;
}

// Text filters keep accepting partial queries and barcodes. Selecting a full
// suggestion feeds the SKU back into the feature's existing filter.
export function bindProductFilter(input, products) {
  if (!input?.after || !input.ownerDocument?.createElement || input.list) return;
  const list = listFor(input);
  let queries = new Map();
  const refresh = () => {
    queries = new Map(products().map((p) => [productLabel(p), p.sku || p.name]));
    list.replaceChildren(
      ...Array.from(queries.keys(), (label) => new Option(label, label)),
    );
  };
  input.addEventListener("focus", refresh);
  input.addEventListener(
    "input",
    () => {
      if (queries.has(input.value)) input.value = queries.get(input.value);
    },
    true,
  );
}

function bindSelect(select, getState) {
  const input = document.createElement("input");
  input.dataset.skuInput = "";
  input.type = "text";
  input.autocomplete = "off";
  input.placeholder = "Ketik nama atau SKU";
  const label =
    select.labels?.[0] || select.closest(".field")?.querySelector("label, span");
  input.setAttribute(
    "aria-label",
    select.getAttribute("aria-label") ||
      label?.firstChild?.textContent?.trim() ||
      "Nama barang / SKU",
  );
  select.before(input);
  const list = listFor(input);
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  select.classList.add("sku-select-source");
  let committed = select.value;
  let choices = [],
    editing = false;
  const selected = () => choices.find((c) => c.id === select.value);
  const sync = () => {
    editing = false;
    committed = select.value;
    input.value = selected()?.label || "";
    input.placeholder = "Ketik nama atau SKU";
    input.setCustomValidity("");
  };
  const rebuild = () => {
    const state = getState();
    const products = new Map((state.products || []).map((p) => [p.id, p]));
    const lots = new Map(
      [...(state.lots || []), ...(state.unitLots || [])].map((lot) => [lot.id, lot]),
    );
    const recipes = new Map((state.recipes || []).map((r) => [r.id, r]));
    choices = Array.from(select.options)
      .filter((o) => o.value && !o.disabled)
      .map((o) => {
        const lot = lots.get(o.value);
        const recipe = select.name === "recipeId" ? recipes.get(o.value) : null;
        const p = products.get(recipe?.outputId || lot?.productId || o.value);
        let label = p ? productLabel(p) : o.text;
        if ((recipe || lot) && p) {
          const details = o.text
            .replace(p.name, "")
            .replace(/^\s*·\s*|\s*·\s*$/g, "")
            .trim();
          if (details) label += " · " + details;
          if (lot && !o.text.includes(lot.id.slice(0, 8)))
            label += " · " + lot.id.slice(0, 8);
        }
        return { id: o.value, label, sku: p?.sku, name: p?.name };
      });
    const seen = new Set(),
      duplicates = new Set();
    for (const c of choices) {
      if (seen.has(c.label)) duplicates.add(c.label);
      seen.add(c.label);
    }
    for (const c of choices) if (duplicates.has(c.label)) c.label += " · " + c.id;
    list.replaceChildren(...choices.map((c) => new Option(c.label, c.label)));
    input.required = select.required;
    input.disabled = select.disabled;
    if (!editing) sync();
  };
  const invalid = () => input.setCustomValidity("Pilih barang dari daftar SKU.");
  function commit(allowShort) {
    const q = fold(input.value);
    let matches = q ? choices.filter((c) => fold(c.label) === q) : [];
    if (!matches.length && q && allowShort)
      matches = choices.filter((c) => [c.sku, c.name].some((v) => v && fold(v) === q));
    if (matches.length !== 1) {
      select.selectedIndex = -1;
      invalid();
      return false;
    }
    const id = matches[0].id;
    const changed = committed !== id;
    select.value = id;
    sync();
    if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  input.addEventListener("focus", () => {
    if (editing) return;
    input.placeholder = selected()?.label || "Ketik nama atau SKU";
    input.value = "";
  });
  input.addEventListener("input", () => {
    editing = true;
    if (
      !input.value &&
      !select.required &&
      Array.from(select.options).some((o) => !o.value)
    ) {
      select.value = "";
      sync();
      select.dispatchEvent(new Event("change", { bubbles: true }));
    } else commit(false);
  });
  input.addEventListener("blur", () => {
    if (editing) commit(true);
    else sync();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && editing) {
      event.preventDefault();
      select.value = committed;
      sync();
    }
    if (event.key === "Enter" && editing) {
      event.preventDefault();
      commit(true);
    }
  });
  select.addEventListener("change", sync);
  select.addEventListener("sku-sync", sync);
  select.addEventListener("invalid", () => input.focus());
  rebuild();
  return rebuild;
}

export function installProductSearchSelects(root, getState) {
  if (!root?.querySelectorAll || typeof MutationObserver !== "function") return;
  const bound = new WeakMap();
  const bind = (select) => {
    if (!bound.has(select)) bound.set(select, bindSelect(select, getState));
  };
  root.querySelectorAll(selector).forEach(bind);
  new MutationObserver((records) => {
    const changed = new Set();
    for (const record of records) {
      const select = record.target.closest?.("select");
      if (select && bound.has(select)) changed.add(select);
      for (const node of record.addedNodes) {
        if (node.matches?.(selector)) bind(node);
        node.querySelectorAll?.(selector).forEach(bind);
      }
    }
    for (const select of changed) if (select.isConnected) bound.get(select)();
  }).observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "required", "selected"],
  });
}
