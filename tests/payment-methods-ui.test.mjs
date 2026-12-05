import assert from "node:assert/strict";
import test from "node:test";
import { Node, FormDataAdapter, makeModal } from "./variant-dom.mjs";
import {
  availablePayments,
  defaultPaymentSettings,
  isPaymentLabel,
  paymentCatalogVersion,
  paymentMethods,
  paymentSettingsFor,
  requireEnabledPayment,
  savePaymentSettingsDemo,
} from "../pos/pengaturan/payment-methods.mjs";
import {
  bindPayments,
  paymentInfo,
  paymentOptions,
  paymentsPage,
} from "../pos/pengaturan/payment-methods-ui.mjs";
import { validPayment } from "../pos/cashier/cashier.mjs";

const store = "outlet";
const banks = ["bca", "bri", "bni", "mandiri", "cimb", "permata", "bsi"];
const fixture = () => ({
  me: { role: "owner" },
  stores: [{ id: store, name: "Toko" }],
  paymentMethodsVersion: paymentCatalogVersion,
  paymentSettings: [],
});
const rendered = (html) => {
  const root = new Node();
  root.innerHTML = html;
  return root;
};

test("settings and checkout offer one Transfer and bank choices exclusively as Debit", () => {
  const state = fixture(),
    page = rendered(paymentsPage(state, store)),
    transfer = page.querySelector('[data-payment-group="bank"]'),
    card = page.querySelector('[data-payment-group="card"]');
  assert.deepEqual(
    transfer.querySelectorAll("[data-method]").map((node) => node.dataset.method),
    ["transfer"],
  );
  for (const bank of banks) {
    assert(card.querySelector(`[data-method="debit_${bank}"]`));
    assert.equal(page.querySelector(`[data-method="${bank}"]`), null);
  }
  assert.doesNotMatch(
    page.textContent,
    /Transfer (BCA|BRI|BNI|Mandiri|CIMB|Permata|BSI)/,
  );
  assert.deepEqual(
    availablePayments(state, store).map((method) => method.label),
    ["Tunai", "QRIS", "Transfer"],
    "new Debit banks do not change the existing active defaults",
  );
  const config = defaultPaymentSettings();
  for (const group of Object.keys(config.groups)) config.groups[group] = true;
  for (const method of paymentMethods) config.methods[method.id].enabled = true;
  state.paymentSettings.push({ storeId: store, revision: 1, config });
  const select = rendered(`<select>${paymentOptions(state, store)}</select>`),
    groups = select.querySelectorAll("optgroup"),
    bankGroup = groups.find((node) => node.getAttribute("label") === "Transfer Bank"),
    cardGroup = groups.find(
      (node) => node.getAttribute("label") === "Kartu Debit / Kredit",
    );
  assert.deepEqual(
    bankGroup.querySelectorAll("option").map((node) => node.value),
    ["Transfer"],
  );
  assert.deepEqual(
    cardGroup.querySelectorAll("option").map((node) => node.value),
    [
      "Kartu Debit",
      "Debit BCA",
      "Debit BRI",
      "Debit BNI",
      "Debit Mandiri",
      "Debit CIMB Niaga",
      "Debit Permata",
      "Debit BSI",
      "Kartu Kredit",
    ],
  );
});

test("owner settings save Debit bank details and checkout follows category toggles", async (t) => {
  const globals = { document: globalThis.document, FormData: globalThis.FormData };
  t.after(() => Object.assign(globalThis, globals));
  const state = fixture(),
    root = rendered(paymentsPage(state, store)),
    dialogs = makeModal(),
    calls = [];
  globalThis.document = { querySelector: (selector) => root.querySelector(selector) };
  globalThis.FormData = FormDataAdapter;
  const ctx = {
    getState: () => state,
    modal: dialogs.modal,
    render() {},
    toast() {},
    async mutate(action, payload, options) {
      calls.push({ action, payload: structuredClone(payload), options });
      savePaymentSettingsDemo(state, payload);
      return true;
    },
  };
  bindPayments(ctx, store);
  assert(root.querySelector('[data-method="debit_bca"]').disabled);
  const card = root.querySelector('[data-group="card"]');
  card.checked = true;
  await card.fire("change");
  assert.equal(root.querySelector('[data-method="debit_bca"]').disabled, false);
  const debit = root.querySelector('[data-method="debit_bca"]');
  debit.checked = true;
  await debit.fire("change");
  await root.querySelector('[data-payment-edit="debit_bca"]').fire("click");
  const dialog = dialogs.latest;
  dialog.querySelector('[name="bank"]').value = "BCA";
  dialog.querySelector('[name="accountName"]').value = "Pemilik <Toko>";
  dialog.querySelector('[name="accountNumber"]').value = "0012345678";
  await dialog.querySelector("form").fire("submit");
  await root.querySelector("#payment-settings-form").fire("submit");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, "payment_settings_save");
  assert.equal(calls[0].options.throwOnError, true);
  assert.equal(calls[0].payload.expectedRevision, 0);
  assert.equal(calls[0].payload.config.methods.debit_bca.accountNumber, "0012345678");
  assert.equal(calls[0].payload.config.methods.bca, undefined);
  const reloaded = rendered(paymentsPage(state, store));
  assert(reloaded.querySelector('[data-method="debit_bca"]').checked);
  assert.equal(reloaded.querySelector("toko"), null, "account name is escaped");
  assert.match(paymentInfo(state, store, "Debit BCA"), /0012345678/);
  assert.equal(requireEnabledPayment(state, store, "Debit BCA").id, "debit_bca");
  assert.throws(() => requireEnabledPayment(state, store, "Transfer BCA"), /tidak aktif/);
  state.paymentSettings[0].config.groups.card = false;
  assert(!availablePayments(state, store).some((method) => method.group === "card"));
  assert(availablePayments(state, store).some((method) => method.id === "transfer"));
  state.paymentSettings[0].config.groups.card = true;
  state.paymentSettings[0].config.groups.bank = false;
  assert(!availablePayments(state, store).some((method) => method.group === "bank"));
  assert(availablePayments(state, store).some((method) => method.id === "debit_bca"));
});

test("legacy settings keep Transfer available without reclassifying accounts or enabling Debit", () => {
  const state = fixture(),
    config = defaultPaymentSettings();
  for (const bank of banks) delete config.methods[`debit_${bank}`];
  config.methods.bca = {
    enabled: true,
    bank: "BCA",
    accountName: "Rekening lama",
    accountNumber: "000999",
    note: "Transfer lama",
  };
  config.methods.transfer.enabled = false;
  config.methods.transfer.accountNumber = "000123";
  state.paymentSettings.push({ storeId: store, revision: 4, config });
  const before = structuredClone(state),
    projected = paymentSettingsFor(state, store);
  assert.equal(projected.revision, 4);
  assert.equal(projected.config.methods.bca, undefined);
  assert.equal(projected.config.methods.transfer.enabled, true);
  assert.equal(projected.config.methods.transfer.accountNumber, "000123");
  assert.equal(projected.config.groups.card, false);
  for (const bank of banks) {
    assert.equal(projected.config.methods[`debit_${bank}`].enabled, false);
    assert.equal(projected.config.methods[`debit_${bank}`].accountNumber, "");
  }
  assert.deepEqual(state, before, "reading settings never rewrites stored legacy data");
  config.groups.bank = false;
  assert.equal(paymentSettingsFor(state, store).config.groups.bank, false);
  assert(!availablePayments(state, store).some((method) => method.group === "bank"));
  assert.equal(isPaymentLabel("Transfer BCA"), true, "historical label remains known");
  assert.equal(validPayment({ payment: "Transfer BCA", paid: 10000 }, 10000), 10000);
  assert.throws(() => requireEnabledPayment(state, store, "Transfer BCA"), /tidak aktif/);
  assert.equal(paymentInfo(state, store, "Transfer BCA"), "");
});

test("older databases cannot save the new catalog or advertise unsupported Debit banks", (t) => {
  const original = globalThis.document;
  t.after(() => (globalThis.document = original));
  const state = fixture(),
    config = defaultPaymentSettings();
  state.paymentMethodsVersion = 84;
  config.groups.card = true;
  config.methods.debit_bca.enabled = true;
  state.paymentSettings.push({ storeId: store, revision: 1, config });
  const root = rendered(paymentsPage(state, store));
  globalThis.document = { querySelector: (selector) => root.querySelector(selector) };
  assert(root.querySelector("fieldset").disabled);
  bindPayments({ getState: () => state }, store);
  assert.equal(root.querySelector("#payment-settings-form").onsubmit, undefined);
  const labels = availablePayments(state, store).map((method) => method.label);
  assert(labels.includes("Kartu Debit"));
  assert(!labels.includes("Debit BCA"));
  config.methods.bca = { ...config.methods.transfer, enabled: true };
  config.methods.transfer.enabled = false;
  assert(
    !availablePayments(state, store).some((method) => method.id === "transfer"),
    "legacy server has not yet consolidated bank transfers",
  );
  config.methods.transfer.enabled = true;
  state.paymentMethodsVersion = 0;
  assert.deepEqual(
    availablePayments(state, store).map((method) => method.label),
    ["Tunai", "QRIS", "Transfer"],
  );
  state.paymentMethodsVersion = paymentCatalogVersion;
  state.me.role = "cashier";
  assert.equal(rendered(paymentsPage(state, store)).querySelector("form"), null);
});
