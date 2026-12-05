import { commitMutation } from "../pos/data/mutations.mjs";
import { applySupplyResponse, supplyActions } from "../pos/sistem/warehouse-flow.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { emptyState } from "../pos/sistem/core.mjs";
import { defaultPosCategories } from "../pos/produk/pos-categories.mjs";
import { posCategoryDialog } from "../pos/produk/pos-categories-ui.mjs";
import { makeModal } from "./variant-dom.mjs";
// Execute the application's actual mutation function, with server responses injected.
// This keeps legacy boolean callers and the category's error propagation under test.
const app = fs.readFileSync(new URL("../pos/app.js", import.meta.url), "utf8");
const source = app.slice(
  app.indexOf("async function mutate("),
  app.indexOf("\nfunction login("),
);
const serverStateSource = app.slice(
  app.indexOf("async function captureServerRead("),
  app.indexOf("\nasync function activateCheckoutTerminal("),
);
const build = new Function(
  "env",
  `let {commitMutation,applySupplyResponse,supplyActions,busy=false,mode='live',state,stateRevision=0,checkoutSync=null,document,prepareRetry,settleRetry,pendingRetry,retryStatus,withRetryLock,request,toast,activeSessionId,sessions,navigator,updateConnectionBanner}=env;${serverStateSource};${source};return {mutate,getState:()=>state,isBusy:()=>busy};`,
);
const category = defaultPosCategories().find((c) => c.name === "Durpas"),
  product = {
    id: id(),
    name: "Durpas Bawor 500 gr",
    sku: "DP-BAWOR-500",
    itemType: "finished",
    stockUnit: "pcs",
    salePrice: 40000,
    posCategoryIds: [category.id],
  };
const initial = {
  ...emptyState(),
  me: { id: "fixture-cashier" },
  products: [product],
  posCategories: [category],
  posCategoryMembershipVersion: 2,
};
const serverError = (message, code, definitive = true) =>
  Object.assign(Error(message), { code, definitive });
function harness(failure, extra = {}) {
  const control = { disabled: false, isConnected: true },
    settled = [],
    messages = [],
    requests = [];
  const api = build({
    commitMutation,
    applySupplyResponse,
    supplyActions,
    state: structuredClone(initial),
    activeSessionId: "fixture-session",
    sessions: { read: () => ({ sessionId: "fixture-session" }) },
    navigator: { onLine: true },
    pendingRetry: () => null,
    retryStatus: () => ({ scope: "fixture-scope", pending: null }),
    withRetryLock: async (operation) => operation(),
    updateConnectionBanner() {},
    document: {
      querySelectorAll: (selector) => (selector === "dialog[open]" ? [] : [control]),
      querySelector: () => null,
    },
    prepareRetry: (a, p) => p,
    settleRetry: (...x) => settled.push(x),
    request: async (path, body) => {
      requests.push({ path, body });
      if (failure) throw failure;
      return structuredClone(initial);
    },
    toast: (s) => messages.push(s),
    ...extra,
  });
  return { ...api, settled, messages, requests, control };
}
for (const failure of [
  serverError("Pilihan produk tidak valid atau terlalu banyak", "P0001"),
  serverError("Kategori sudah berubah. Tutup form dan perbarui data.", "P0001"),
  serverError("Hak akses tidak mencukupi", "P0001"),
  serverError(
    "Could not find the function public.pos_menu_category_save(payload) in the schema cache",
    "PGRST202",
  ),
  serverError('relation "public.md_pos_menu_category_products" does not exist', "42P01"),
  serverError("Failed to fetch", undefined, false),
]) {
  const h = harness(failure),
    m = makeModal();
  posCategoryDialog({
    state: h.getState(),
    getState: h.getState,
    categoryId: category.id,
    modal: m.modal,
    mutate: h.mutate,
    render() {
      throw Error("Failed save cannot render success");
    },
    toast() {
      throw Error("Failed save cannot toast success");
    },
  });
  const d = m.latest,
    all = d.querySelector("[data-category-select-all-members]");
  all.checked = true;
  await all.fire("change");
  await d.querySelector("[data-category-remove]").fire("click");
  assert(d.querySelector("#form-error").textContent.includes(failure.message));
  assert(
    !d.querySelector("#form-error").textContent.includes("Periksa pesan kesalahan"),
    "No hidden toast dependency",
  );
  if (["PGRST202", "42P01"].includes(failure.code))
    assert.match(
      d.querySelector("#form-error").textContent,
      /database\/pos-menu-categories.sql/,
    );
  if (!failure.definitive)
    assert.match(
      d.querySelector("#form-error").textContent,
      /Status simpan belum terkonfirmasi.*Data tersimpan di perangkat/,
    );
  assert(d.querySelector("[data-category-member]").checked, "Keep selection to retry");
  assert(!d.querySelector("[data-category-remove]").disabled);
  assert.deepEqual(h.getState(), initial);
  assert(!h.isBusy());
  assert(!h.control.disabled);
  assert.deepEqual(h.settled, [
    [
      "pos_category_save",
      !failure.definitive,
      h.requests[0].body.payload.id,
      "fixture-scope",
    ],
  ]);
  assert.equal(h.requests[0].path, "/rest/v1/rpc/pos_menu_category_save");
  assert.equal(h.requests[0].body.payload.mode, "remove");
}
const receiptTimeout = harness(
  serverError("canceling statement due to statement timeout", "57014", false),
);
await assert.rejects(
  receiptTimeout.mutate(
    "receipt_finish",
    { id: id(), planId: id(), confirmed: true },
    { throwOnError: true },
  ),
  /Status simpan belum terkonfirmasi.*periksa penerimaan atau kirim ulang proses yang sama/,
);
assert(receiptTimeout.messages.every((message) => !message.includes("membayar lagi")));

const blocked = harness(null, {
  prepareRetry() {
    throw Error(
      "Pengiriman sebelumnya belum pasti. Klik Perbarui stok untuk memeriksa status sebelum membuat transaksi berbeda.",
    );
  },
});
await assert.rejects(
  blocked.mutate("pos_category_save", {}, { throwOnError: true }),
  /Pengiriman sebelumnya belum pasti/,
);
assert.equal(blocked.requests.length, 0);
assert.equal(blocked.settled.length, 0);
const busy = harness(null, { busy: true });
await assert.rejects(
  busy.mutate("pos_category_save", {}, { throwOnError: true }),
  /Tunggu proses/,
);
assert.equal(await busy.mutate("sale", {}), false);
assert.equal(busy.requests.length, 0);
const legacy = harness(serverError("Penjualan gagal", "P0001"));
const legacyOperation = { id: id() };
assert.equal(
  await legacy.mutate("sale", legacyOperation),
  false,
  "Existing boolean callers do not start throwing",
);
assert.deepEqual(legacy.settled, [["sale", false, legacyOperation.id, "fixture-scope"]]);
const ok = harness(null);
const categoryOperation = { id: id() };
assert.equal(
  await ok.mutate("pos_category_save", categoryOperation, { throwOnError: true }),
  true,
);
assert.deepEqual(ok.settled, [
  [
    "pos_category_save",
    false,
    categoryOperation.id,
    "fixture-scope",
    { confirmed: true },
  ],
]);
assert(!ok.isBusy());
assert(!ok.control.disabled);
// Supplier quick-add opens a child dialog over the unfinished note.
// Mutation failures belong to the child, while the parent draft remains untouched.
const dialogs = makeModal();
const parent = dialogs.modal("Nota", '<input name="invoiceNo" value="NOTA-0001">');
const child = dialogs.modal(
  "Tambah supplier",
  '<input name="name" value="Supplier baru">',
);
const nested = harness(serverError("Supplier gagal disimpan", "P0001"), {
  document: {
    querySelectorAll: (selector) => (selector === "dialog[open]" ? [parent, child] : []),
  },
});
await assert.rejects(
  nested.mutate(
    "master",
    { kind: "suppliers", id: id(), name: "Supplier baru" },
    { throwOnError: true },
  ),
  /Supplier gagal disimpan/,
);
assert.equal(parent.querySelector("#form-error").textContent, "");
assert.match(child.querySelector("#form-error").textContent, /Supplier gagal disimpan/);
assert.equal(parent.querySelector('[name="invoiceNo"]').value, "NOTA-0001");
console.log(
  "PASS actual app → category error flow: exact SQL/network/permission/schema/retry errors visible inside dialog, no false success, selection retained, uncertain operation retained, controls restored, legacy callers unchanged.",
);
