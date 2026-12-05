import assert from "node:assert/strict";
import test from "node:test";
import { id } from "../pos/sistem/core.mjs";
import { createStockDemo, applyStockDemoAction } from "../pos/demo/stock-demo.mjs";
import {
  opsPage,
  bindOps,
  clearOrderDraft,
  hasOrderDraft,
} from "../pos/cashier/operations-ui.mjs";
import {
  resetCustomerDisplay,
  observeCustomerDisplay,
} from "../pos/perangkat/customer-display-channel.mjs";
import { Node, makeModal, FormDataAdapter, eventTarget } from "./variant-dom.mjs";
import { fixture } from "./stock-demo-fixture.mjs";

const field = (dialog, name) => dialog.querySelector(`[name="${name}"]`);
const submit = (dialog) => dialog.querySelector("form").fire("submit");
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function checkout(t, { mutate = async () => true, refresh = async () => {} } = {}) {
  const f = fixture(),
    root = new Node(),
    modal = makeModal(),
    dialogs = [],
    posted = [],
    displays = [],
    original = {
      document: globalThis.document,
      FormData: globalThis.FormData,
      localStorage: globalThis.localStorage,
      window: globalThis.window,
    },
    elements = Object.getOwnPropertyDescriptor(Node.prototype, "elements"),
    close = Node.prototype.close;
  let state = createStockDemo(f.state),
    renders = 0;
  state.me = { ...state.me, userId: id() };
  state = applyStockDemoAction(state, "cashier_shift_open", {
    id: id(),
    storeId: f.store,
    openingCash: 0,
  });
  delete state.stockDemo;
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
  // Native dialog close events run after the close() call.
  Node.prototype.close = function () {
    if (this.closed) return;
    this.closed = true;
    this.removeAttribute("open");
    queueMicrotask(() => {
      for (const fn of this.listeners.close || []) fn();
    });
  };
  globalThis.window = {};
  globalThis.FormData = FormDataAdapter;
  globalThis.localStorage = {
    getItem: () => JSON.stringify({ printer: { autoPrint: false } }),
  };
  globalThis.document = {
    ...eventTarget(),
    querySelector: (selector) => root.querySelector(selector),
    querySelectorAll: (selector) => root.querySelectorAll(selector),
    createElement: (tag) => {
      const node = new Node(tag);
      if (tag === "template") node.content = node;
      return node;
    },
  };
  const stopDisplay = observeCustomerDisplay((snapshot) => displays.push(snapshot));
  const ctx = {
    getState: () => state,
    modal: (...args) => {
      const dialog = modal.modal(...args);
      dialogs.push(dialog);
      return dialog;
    },
    mutate: (action, payload) => {
      posted.push({ action, payload: structuredClone(payload) });
      return mutate(action, payload);
    },
    refresh,
    toast: (message) => {
      throw Error(message);
    },
    render() {
      renders++;
      root.innerHTML = opsPage("orders", state, f.store);
      bindOps("orders", state, f.store, ctx);
    },
  };
  t.after(async () => {
    resetCustomerDisplay();
    for (const dialog of dialogs) dialog.close();
    await Promise.resolve();
    stopDisplay();
    clearOrderDraft();
    Object.defineProperty(Node.prototype, "elements", elements);
    Node.prototype.close = close;
    Object.assign(globalThis, original);
  });
  const pick = () =>
    root.querySelector("#order-products").listeners.click[0]({
      target: root.querySelector(`[data-menu-key="product:${f.water.id}"]`),
    });
  clearOrderDraft();
  ctx.render();
  return {
    posted,
    dialogs,
    displays,
    get state() {
      return state;
    },
    get renders() {
      return renders;
    },
    async start(confirm = true) {
      await pick();
      await root.querySelector("#save-order").fire("click");
      const payment = modal.latest;
      field(payment, "payment").value = "QRIS";
      await field(payment, "payment").fire("change");
      field(payment, "paymentConfirmed").checked = true;
      if (confirm) await submit(payment);
      return modal.latest;
    },
    async newCart({ reset = true, closeDialogs = true, changeUser = true } = {}) {
      if (reset) resetCustomerDisplay();
      if (closeDialogs) for (const dialog of [...dialogs]) dialog.close();
      clearOrderDraft();
      // Preserve the state object itself: the guard must capture identity values.
      if (changeUser) Object.assign(state.me, { id: id(), userId: id() });
      ctx.render();
      await pick();
      assert(hasOrderDraft(), "The new cashier has a separate cart");
    },
    refreshSnapshot() {
      state = structuredClone(state);
    },
  };
}

test("a late durable payment cannot clear the next account's cart or open a result", async (t) => {
  const save = deferred(),
    durable = [],
    ui = checkout(t, {
      mutate: async (action, payload) => {
        await save.promise;
        durable.push({ action, payload: structuredClone(payload) });
        return { localSaved: true };
      },
    });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  assert.equal(ui.posted.length, 1);
  await ui.newCart();
  const before = { dialogs: ui.dialogs.length, renders: ui.renders };
  const display = ui.displays.at(-1);
  save.resolve();
  await pending;
  assert.deepEqual(durable, ui.posted, "The original operation still finishes saving");
  assert(hasOrderDraft(), "The old success must not clear the new cart");
  assert.equal(ui.dialogs.length, before.dialogs);
  assert.equal(ui.renders, before.renders);
  assert.equal(ui.displays.at(-1), display);
});

test("a late payment failure cannot alter the next account's UI", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  await ui.newCart();
  const before = { dialogs: ui.dialogs.length, renders: ui.renders };
  const display = ui.displays.at(-1);
  save.reject(Error("Old request timed out"));
  await pending;
  assert(hasOrderDraft());
  assert.equal(ui.dialogs.length, before.dialogs);
  assert.equal(ui.renders, before.renders);
  assert.equal(confirmation.querySelector("#form-error").textContent, "");
  assert.equal(confirmation.querySelector("#confirmation-status").textContent, "");
  assert.equal(ui.displays.at(-1), display);
});

test("a workspace reset fences late success even when the same employee returns", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  await ui.newCart({ changeUser: false });
  const count = ui.dialogs.length;
  save.resolve({ localSaved: true });
  await pending;
  assert(hasOrderDraft());
  assert.equal(ui.dialogs.length, count);
});

test("a changed Auth identity fences late success before the display reset", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  ui.state.me.userId = id();
  await ui.newCart({ reset: false, changeUser: false });
  const count = ui.dialogs.length;
  save.resolve({ localSaved: true });
  await pending;
  assert(hasOrderDraft());
  assert.equal(ui.dialogs.length, count);
});

for (const stage of ["payment", "confirmation"])
  test(`closing a stale ${stage} dialog does not open a cancellation popup or resubmit`, async (t) => {
    const ui = checkout(t);
    const dialog = await ui.start(stage === "confirmation");
    const count = ui.dialogs.length;
    await ui.newCart();
    assert.equal(ui.dialogs.length, count);
    await submit(dialog);
    assert.equal(ui.posted.length, 0);
    assert.equal(ui.dialogs.length, count);
    assert(hasOrderDraft());
  });

test("a payment retry cannot dispatch into a new session after its refresh finishes", async (t) => {
  const refresh = deferred(),
    ui = checkout(t, {
      mutate: async () => {
        throw Error("Response lost");
      },
      refresh: () => refresh.promise,
    });
  const confirmation = await ui.start();
  await submit(confirmation);
  assert.match(
    confirmation.querySelector("#confirmation-status").textContent,
    /belum pasti/,
  );
  const retry = submit(confirmation);
  await ui.newCart();
  const count = ui.dialogs.length;
  refresh.resolve();
  await retry;
  assert.equal(ui.posted.length, 1, "Only the original payment was dispatched");
  assert.equal(ui.dialogs.length, count);
  assert(hasOrderDraft());
});

test("same-session snapshot refresh still allows exactly one successful checkout", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  ui.refreshSnapshot();
  save.resolve({ localSaved: true });
  await pending;
  await submit(confirmation);
  assert.equal(ui.posted.length, 1);
  assert(!hasOrderDraft());
  assert.match(ui.dialogs.at(-1).textContent, /Transaksi sudah terkonfirmasi/);
});

test("a payment completing after its dialog closes preserves the next same-account cart", async (t) => {
  const save = deferred(),
    durable = [],
    ui = checkout(t, {
      mutate: async (action, payload) => {
        await save.promise;
        durable.push({ action, payload: structuredClone(payload) });
        return { localSaved: true };
      },
    });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  confirmation.close();
  await Promise.resolve();
  await ui.newCart({ reset: false, changeUser: false });
  const count = ui.dialogs.length;
  save.resolve();
  await pending;
  assert.deepEqual(durable, ui.posted);
  assert(hasOrderDraft(), "Detached confirmation must not clear a later cart");
  assert.equal(ui.dialogs.length, count);
});

test("forced close during a save reports an unconfirmed result instead of cancellation", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  confirmation.close();
  await Promise.resolve();
  save.resolve({ localSaved: true });
  await pending;
  assert.match(ui.dialogs.at(-1).textContent, /Status pembayaran belum pasti/);
  assert.doesNotMatch(ui.dialogs.at(-1).textContent, /Pesanan belum disimpan/);
  assert.equal(ui.posted.length, 1);
});

test("confirmation blocks closing while saving and unlocks after a definitive failure", async (t) => {
  const save = deferred(),
    ui = checkout(t, { mutate: () => save.promise });
  const confirmation = await ui.start();
  const pending = submit(confirmation);
  const closeButtons = confirmation.querySelectorAll(".close");
  assert(closeButtons.length > 0);
  assert(closeButtons.every((button) => button.disabled));
  const cancel = () => {
    const event = new Event("cancel", { cancelable: true });
    for (const listener of confirmation.listeners.cancel || []) listener(event);
    return event;
  };
  assert(
    cancel().defaultPrevented,
    "Escape / Android Back cannot dismiss an active save",
  );
  save.reject(Object.assign(Error("Stock rejected"), { definitive: true }));
  await pending;
  assert(closeButtons.every((button) => !button.disabled));
  assert(!confirmation.querySelector("[type=submit]").disabled);
  assert.match(confirmation.querySelector("#form-error").textContent, /Stock rejected/);
  assert(!cancel().defaultPrevented);
  confirmation.close();
  await Promise.resolve();
  assert.match(ui.dialogs.at(-1).textContent, /Pembayaran dibatalkan/);
  assert(hasOrderDraft());
  assert.equal(ui.posted.length, 1);
});
