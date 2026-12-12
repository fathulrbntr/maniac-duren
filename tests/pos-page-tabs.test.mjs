import assert from "node:assert/strict";
import { id, today } from "../pos/sistem/core.mjs";
import { createStockDemo, applyStockDemoAction } from "../pos/demo/stock-demo.mjs";
import {
  opsPage,
  bindOps,
  clearOrderDraft,
  hasOrderDraft,
} from "../pos/cashier/operations-ui.mjs";
import { fixture } from "./stock-demo-fixture.mjs";
import { Node, makeModal, FormDataAdapter } from "./variant-dom.mjs";

const f = fixture(),
  root = new Node(),
  modal = makeModal(),
  drinks = f.state.posCategories.find((category) => category.name === "Minuman").id;
f.water.posCategoryIds = [drinks];
let state = createStockDemo(f.state),
  store = f.store;
const mutateFixture = (action, payload) => {
  state = applyStockDemoAction(state, action, {
    id: id(),
    date: today(),
    storeId: store,
    ...payload,
  });
};
mutateFixture("cashier_shift_open", { openingCash: 0 });
const recipeOrder = id(),
  directOrder = id();
for (const [orderId, productId] of [
  [recipeOrder, f.menu.id],
  [directOrder, f.water.id],
]) {
  const product = state.products.find((item) => item.id === productId);
  mutateFixture("order_create", {
    id: orderId,
    payment: "Tunai",
    paid: product.salePrice,
    lines: [{ productId: product.id, qty: 1, price: product.salePrice }],
  });
}
const otherOrder = { ...state.orders[1], id: id(), store_id: f.otherStore };
state.orders.push(otherOrder);

const click = Node.prototype.click;
Node.prototype.click = function () {
  this.onclick?.();
};
const globals = {
  document: globalThis.document,
  FormData: globalThis.FormData,
  fetch: globalThis.fetch,
};
const elements = Object.getOwnPropertyDescriptor(Node.prototype, "elements"),
  replace = Node.prototype.replaceWith;
Object.defineProperty(Node.prototype, "elements", {
  configurable: true,
  get() {
    return new Proxy(
      { namedItem: (name) => this.querySelector(`[name="${name}"]`) },
      {
        get: (target, key) =>
          key in target ? target[key] : this.querySelector(`[name="${key}"]`),
      },
    );
  },
});
Node.prototype.replaceWith = function (other) {
  const index = this.parent.children.indexOf(this);
  other.parent = this.parent;
  this.parent.children[index] = other;
};
globalThis.document = {
  querySelector: (selector) => root.querySelector(selector),
  querySelectorAll: (selector) => root.querySelectorAll(selector),
  createElement: (tag) => {
    const node = new Node(tag);
    if (tag === "template") node.content = node;
    return node;
  },
};
globalThis.FormData = FormDataAdapter;
globalThis.fetch = () => {
  throw Error("Switching POS tabs must not make a network request");
};
const ctx = {
  getState: () => state,
  modal: modal.modal,
  toast() {},
  mutate() {
    throw Error("Switching POS tabs must not write a transaction");
  },
  render,
};
function render() {
  root.innerHTML = opsPage("orders", state, store);
  bindOps("orders", state, store, ctx);
}
const tab = (key) => root.querySelector(`[data-order-tab="${key}"]`);
const panel = (key) => root.querySelector(`#order-panel-${key}`);
function selected(key) {
  for (const name of ["cashier", "transactions", "void"]) {
    const button = tab(name);
    if (!button) continue;
    assert.equal(button.getAttribute("role"), "tab");
    assert.equal(button.getAttribute("aria-selected"), String(name === key));
    assert.equal(button.tabIndex, name === key ? 0 : -1);
    assert.equal(button.getAttribute("aria-controls"), `order-panel-${name}`);
    assert.equal(panel(name).getAttribute("role"), "tabpanel");
    assert.equal(panel(name).getAttribute("aria-labelledby"), `order-tab-${name}`);
    assert.equal(panel(name).hidden, name !== key);
  }
}
function key(button, value) {
  let prevented = false;
  button.onkeydown({
    key: value,
    preventDefault() {
      prevented = true;
    },
  });
  return prevented;
}
const orderRow = (orderId) =>
  root.querySelector(`[data-op="order_receipt"][data-id="${orderId}"]`)?.parentNode;

try {
  clearOrderDraft();
  render();
  selected("cashier");
  assert.equal(root.querySelector(".order-page-tabs").getAttribute("role"), "tablist");
  assert.equal(root.querySelector("[data-order-count]").textContent, "2");
  assert.equal(root.querySelectorAll(".order-transaction").length, 2);
  assert.equal(root.querySelector(`[data-id="${otherOrder.id}"]`), null);
  assert.match(orderRow(recipeOrder).textContent, /Lunas/);
  assert.match(orderRow(recipeOrder).textContent, /Antre/);
  assert.equal(orderRow(recipeOrder).querySelector('[data-op="pay"]'), null);
  assert.equal(orderRow(recipeOrder).querySelector('[data-op="order_complete"]'), null);
  assert.match(orderRow(directOrder).textContent, /Selesai/);

  await root.querySelector("#order-products").listeners.click[0]({
    target: root.querySelector(`[data-menu-key="product:${f.water.id}"]`),
  });
  const search = root.querySelector("#order-search"),
    note = root.querySelector("#order-note"),
    table = root.querySelector("#order-table"),
    options = root.querySelector(".order-options"),
    cart = root.querySelector("#order-draft"),
    cartLine = cart.querySelector(".order-cart-line"),
    cashier = panel("cashier"),
    transactions = panel("transactions"),
    category = root.querySelector(`[data-order-category="${drinks}"]`);
  assert.equal(cartLine.querySelector("[data-line-discount]"), null);
  assert.match(cartLine.textContent, /Tanpa promo/);
  search.value = "Air";
  await search.fire("input");
  note.value = "Meja depan, jangan hapus";
  table.value = "7";
  assert.equal(table.closest("details"), null);
  await root.querySelector(".order-categories").listeners.click[0]({ target: category });
  const total = root.querySelector("#order-total").textContent;
  assert(hasOrderDraft());
  await tab("transactions").fire("click");
  selected("transactions");
  await tab("cashier").fire("click");
  selected("cashier");
  assert.equal(panel("cashier"), cashier);
  assert.equal(panel("transactions"), transactions);
  assert.equal(root.querySelector("#order-search"), search);
  assert.equal(search.value, "Air");
  assert.equal(root.querySelector("#order-note"), note);
  assert.equal(note.value, "Meja depan, jangan hapus");
  assert.equal(table.value, "7");
  assert.equal(
    options.querySelector("#order-discount"),
    root.querySelector("#order-discount"),
  );
  assert.equal(category.getAttribute("aria-pressed"), "true");
  assert.equal(cart.querySelector(".order-cart-line"), cartLine);
  assert.equal(root.querySelector("#order-total").textContent, total);

  for (const [from, press, to] of [
    ["cashier", "ArrowRight", "transactions"],
    ["transactions", "ArrowRight", "void"],
    ["void", "ArrowRight", "cashier"],
    ["cashier", "ArrowLeft", "void"],
    ["transactions", "Home", "cashier"],
    ["cashier", "End", "void"],
    ["void", "ArrowLeft", "transactions"],
  ]) {
    assert(key(tab(from), press));
    selected(to);
    assert.equal(Node.activeElement, tab(to));
  }
  assert.equal(key(tab("transactions"), "Escape"), false);
  selected("transactions");

  const cancelled = {
    ...state.orders[0],
    id: id(),
    status: "cancelled",
    payment_status: "refunded",
  };
  state.orders.push(cancelled);
  const request = {
    id: id(),
    kind: "void",
    store_id: store,
    requested_by: state.me.id,
    status: "pending",
    expires_at: "2099-12-31",
    details: { orderId: recipeOrder, reason: "Barang dikembalikan" },
  };
  state.cashierApprovals.push(request, {
    ...request,
    id: id(),
    store_id: f.otherStore,
    details: { orderId: otherOrder.id },
  });
  const oldQueue = root.querySelector(".order-queue");
  mutateFixture("order_start", { orderId: recipeOrder });
  mutateFixture("order_ready", { orderId: recipeOrder });
  await root.querySelector("#order-products").listeners["stock-refresh"][0]({
    detail: state,
  });
  selected("transactions");
  assert.notEqual(root.querySelector(".order-queue"), oldQueue);
  assert.equal(root.querySelector("[data-order-count]").textContent, "2");
  assert.equal(orderRow(cancelled.id), undefined);
  assert.equal(panel("void").querySelectorAll('[data-op="void_record"]').length, 2);
  assert.match(panel("void").textContent, /Menunggu owner/);
  assert.match(panel("void").textContent, /Void selesai/);
  assert(!panel("void").querySelector(`[data-id="${otherOrder.id}"]`));
  assert.equal(panel("transactions"), transactions);
  assert.match(orderRow(recipeOrder).textContent, /Lunas/);
  assert.match(orderRow(recipeOrder).textContent, /Siap/);
  assert(orderRow(recipeOrder).querySelector('[data-op="order_complete"]'));
  assert.equal(orderRow(recipeOrder).querySelector('[data-op="pay"]'), null);
  assert.equal(root.querySelector("#order-search"), search);
  assert.equal(note.value, "Meja depan, jangan hapus");
  assert.equal(category.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelector("#order-total").textContent, total);
  assert(hasOrderDraft());

  ctx.render();
  selected("transactions");
  assert(hasOrderDraft(), "An ordinary refresh must preserve the draft");
  store = f.otherStore;
  render();
  selected("cashier");
  assert.equal(root.querySelector("[data-order-count]").textContent, "1");
  await tab("transactions").fire("click");
  state = { ...state, me: { ...state.me, id: id() } };
  render();
  selected("cashier");
  await tab("transactions").fire("click");
  clearOrderDraft();
  render();
  selected("cashier");
  assert.equal(hasOrderDraft(), false);

  state = { ...state, access: { ...state.access, sell: false } };
  render();
  selected("transactions");
  assert.equal(tab("cashier"), null);
  assert.equal(panel("cashier"), null);
  assert.equal(root.querySelector("#save-order"), null);
  assert.equal(root.querySelectorAll(".order-transaction-actions button").length, 0);
  assert(root.querySelector('[data-op="order_receipt"]'));
  console.log(
    "PASS POS page tabs: accessible panels and keyboard, mounted cart/search/options, queue refresh and paid kitchen status, user/outlet scope, logout reset and read-only permissions.",
  );
} finally {
  if (click) Node.prototype.click = click;
  else delete Node.prototype.click;
  clearOrderDraft();
  Object.assign(globalThis, globals);
  if (elements) Object.defineProperty(Node.prototype, "elements", elements);
  else delete Node.prototype.elements;
  if (replace) Node.prototype.replaceWith = replace;
  else delete Node.prototype.replaceWith;
}
