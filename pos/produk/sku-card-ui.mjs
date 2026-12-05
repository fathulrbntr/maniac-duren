import { escape as e } from "../sistem/core.mjs";
import { productPhoto } from "./product-photos.mjs";
import { uiIcon } from "../ui/ui-icons.mjs";

// Feature renderers supply escaped HTML for meta, extra, summary, and row values.
// Product identity and photo URLs are escaped here so every SKU card shares one
// photo / identity / value structure without sharing business calculations.
export function skuCardHeader({
  product,
  title = product.name,
  meta = "",
  extra = "",
  summary = "",
}) {
  const photo = productPhoto(product);
  return `<span class="inv-card-top sku-card-top"><span class="inv-photo">${
    photo
      ? `<img src="${e(photo)}" alt="" loading="lazy" decoding="async">`
      : `<span>${uiIcon("box")}</span>`
  }</span><span class="inv-copy"><b class="sku-card-name" data-sku-name title="${e(title)}">${e(title)}</b><span class="inv-sku" title="${e(product.sku || "—")}">${e(product.sku || "—")}</span>${meta ? `<small class="inv-kind">${meta}</small>` : ""}${extra}</span><span class="sku-card-value">${summary}</span></span>`;
}

export function skuCardRows(rows) {
  return `<span class="inv-stock-details sku-card-details">${rows
    .map(({ label, value, attributes = {} }) => {
      const attrs = Object.entries(attributes)
        .filter(([name]) => /^(?:data|aria)-[a-z][a-z0-9-]*$/.test(name))
        .map(([name, content]) => ` ${name}="${e(content)}"`)
        .join("");
      return `<span class="inv-stock-detail-row"${attrs}><span>${e(label)}</span><b>${value}</b></span>`;
    })
    .join("")}</span>`;
}

// Native buttons and details summaries keep their own keyboard behavior. This
// helper is for a focusable whole-card action, without catching nested controls.
export function bindSkuCardActivation(root, selector) {
  root.addEventListener("keydown", (event) => {
    if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
    const card = event.target.closest(selector);
    if (!card || event.target !== card) return;
    event.preventDefault();
    card.click();
  });
}
