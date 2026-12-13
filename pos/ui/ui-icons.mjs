import { appIcons } from "../vendor/apps-sdk-icons.mjs";

// Operational symbols without a matching Apps SDK icon use the same 24px grid.
const operationalIcons = {
  camera:
    '<path d="M5 6.5h2.5L9 4h6l1.5 2.5H19a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 19 19.5H5A2.5 2.5 0 0 1 2.5 17V9A2.5 2.5 0 0 1 5 6.5Z"/><circle cx="12" cy="12.5" r="3.75"/>',
  scan: '<path d="M8 3.5H6A2.5 2.5 0 0 0 3.5 6v2m12.5-4.5h2A2.5 2.5 0 0 1 20.5 6v2m0 8v2a2.5 2.5 0 0 1-2.5 2.5h-2m-8 0H6A2.5 2.5 0 0 1 3.5 18v-2M7.5 8v8m3-8v8m4-8v8m3-8v8"/>',
  truck:
    '<path d="M4 5.5h9a1.5 1.5 0 0 1 1.5 1.5v9.5H9m-4.5 0H3V7a1.5 1.5 0 0 1 1-1.5ZM14.5 9H17a2 2 0 0 1 1.6.8l2.5 3.2a2 2 0 0 1 .4 1.2v2.3h-1.4m-5.6 0h1.2"/><circle cx="6.8" cy="16.8" r="2.2"/><circle cx="18" cy="16.8" r="2.2"/>',
  warehouse:
    '<path d="M3.5 9.3a1.5 1.5 0 0 1 .8-1.3l6.8-3.8a1.8 1.8 0 0 1 1.8 0L19.7 8a1.5 1.5 0 0 1 .8 1.3V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19ZM8 20v-8h8v8m-8-5h8"/>',
  store:
    '<path d="M4 10.5v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M3 9l1.7-4.4a1.5 1.5 0 0 1 1.4-1h11.8a1.5 1.5 0 0 1 1.4 1L21 9v.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM9 20v-5h6v5"/>',
  calculator:
    '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M8.5 8h7m-7 4h1.5m4 0h1.5m-7 4h1.5m4 0h1.5"/>',
  wallet:
    '<path d="M4 8V6.7a2 2 0 0 1 1.5-1.9l9-2.1a1 1 0 0 1 1.2 1v3M5.5 7.5H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2.5 2.5 0 0 1-2.5-2.5v-8a2.5 2.5 0 0 1 2-2.5ZM20 12h-4a2 2 0 0 0 0 4h4"/>',
  percent:
    '<path d="m5.5 18.5 13-13"/><circle cx="7" cy="7" r="2.6"/><circle cx="17" cy="17" r="2.6"/>',
  printer:
    '<path d="M7 8V3.8h10V8m-10 9H5a2 2 0 0 1-2-2v-4.5A2.5 2.5 0 0 1 5.5 8h13a2.5 2.5 0 0 1 2.5 2.5V15a2 2 0 0 1-2 2h-2m-1-6h1"/><rect x="7" y="14" width="10" height="6.5" rx="1"/>',
  recycle:
    '<path d="m8 7.3 1.9-3.2a2.4 2.4 0 0 1 4.2 0l2.4 4.1m-3.7-1 3.8 1 1-3.8M18.4 12l2 3.4a2.4 2.4 0 0 1-2.1 3.6h-4.7m2.6-2.6L13.5 19l2.7 2.7M9.3 19H5.7a2.4 2.4 0 0 1-2.1-3.6L6 11.2m.9 3.6L6 11l-3.8 1"/>',
  fruit:
    '<path d="m5.3 10 .1-2.6L8 7l1-2.2 2.5.4 2.2-1.1 1.8 1.4 2.4.3.7 2.3 1.6 1.6-.4 2.3.7 2.3-1.6 1.7-.6 2.3-2.4.6-1.9 1.6-2.3-.5-2.2.5-1.6-1.7-2.4-.6-.4-2.4-1.5-1.9.9-2.1ZM14 6c.4-2 1.6-3.1 3.5-3.5M9.2 16.5c3.1-1.3 5.2-3.9 6.1-7"/>',
  drink:
    '<path d="M5 8h14m-13 0 1.5 11a2 2 0 0 0 2 1.7h5a2 2 0 0 0 2-1.7L18 8M11.5 8l1.7-4.5H17"/>',
  dessert:
    '<path d="m8.5 14 3.5 6.8 3.5-6.8M7.7 8.5a4.4 4.4 0 0 1 8.6-1.6c.2.6.3 1.1.2 1.6a2.7 2.7 0 0 1-.6 5.3H8.1a2.7 2.7 0 0 1-.4-5.3Z"/>',
};

export function uiIcon(name, className = "ui-icon") {
  const custom = Object.hasOwn(operationalIcons, name) && operationalIcons[name];
  const body = custom
    ? `<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${custom}</g>`
    : Object.hasOwn(appIcons, name)
      ? appIcons[name]
      : appIcons.grid;
  return `<svg class="${className}" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false">${body}</svg>`;
}
export function categoryIcon(name) {
  const key = String(name).toLowerCase();
  return uiIcon(
    /buah|duren|durian/.test(key)
      ? "fruit"
      : /minum|coffee|kopi/.test(key)
        ? "drink"
        : /dessert|es |pancake/.test(key)
          ? "dessert"
          : /makan|olahan|durpas|coral/.test(key)
            ? "food"
            : "grid",
  );
}
