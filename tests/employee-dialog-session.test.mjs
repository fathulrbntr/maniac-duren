import assert from "node:assert/strict";
import { emptyState } from "../pos/sistem/core.mjs";
import { bindEmployees, employeesPage } from "../pos/karyawan/employees-ui.mjs";
import { Node, makeModal, FormDataAdapter } from "./variant-dom.mjs";

const globals = { document: globalThis.document, FormData: globalThis.FormData },
  elements = Object.getOwnPropertyDescriptor(Node.prototype, "elements"),
  matches = Node.prototype.matches,
  customValidity = Node.prototype.setCustomValidity;
Node.prototype.matches = function (selector) {
  return matches.call(this, selector.replace(/\[([\w-]+)=([^"\]\s]+)\]/g, '[$1="$2"]'));
};
Node.prototype.setCustomValidity = function (message) {
  this.validationMessage = message;
};
Object.defineProperty(Node.prototype, "elements", {
  configurable: true,
  get() {
    const controls = this.querySelectorAll("input,select,textarea,button");
    controls.namedItem = (name) => controls.find((node) => node.name === name) || null;
    for (const node of controls) if (node.name) controls[node.name] ||= node;
    return controls;
  },
});
globalThis.FormData = class extends FormDataAdapter {
  get(name) {
    return this.getAll(name)[0] ?? null;
  }
  getAll(name) {
    return [...this].filter(([key]) => key === name).map(([, value]) => value);
  }
};
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise((resolve) => setImmediate(resolve)),
  form = (dialog) => dialog.querySelector("form"),
  submit = (dialog) => form(dialog).fire("submit"),
  error = (dialog) => dialog.querySelector("#form-error").textContent,
  button = (dialog) => dialog.querySelector('[type="submit"]');
function harness() {
  const state = {
    ...emptyState(),
    employeeVersion: 16,
    employeeDetailsVersion: 70,
    me: { id: "owner", name: "Owner", role: "owner" },
    stores: [{ id: "store", name: "Harapan Indah" }],
    employees: [false, true].map((linked) => ({
      id: linked ? "linked" : "unlinked",
      user_id: linked ? "auth-user" : null,
      name: linked ? "Karyawan Akun" : "Karyawan Baru",
      email: linked ? "linked@example.test" : "unlinked@example.test",
      role: "staff",
      active: true,
      store_ids: ["store"],
      permissions: [],
    })),
  };
  const body = new Node("body"),
    modal = makeModal(),
    calls = { saved: [], accounts: [], refresh: 0, render: 0, toasts: [] },
    results = {
      save: async () => true,
      account: async () => ({}),
      refresh: async () => {},
    };
  body.innerHTML = employeesPage("employees", state, "store");
  globalThis.document = {
    body,
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
  };
  bindEmployees("employees", state, "store", {
    modal(title, html) {
      const dialog = modal.modal(title, html);
      body.append(dialog);
      return dialog;
    },
    async mutate(action, payload) {
      calls.saved.push({ action, payload });
      return results.save();
    },
    async createAccount(employeeId, _password, action = "create") {
      calls.accounts.push({ employeeId, action });
      return results.account();
    },
    async refresh() {
      calls.refresh++;
      return results.refresh();
    },
    render() {
      calls.render++;
    },
    toast(message) {
      calls.toasts.push(message);
    },
  });
  return {
    calls,
    results,
    async open(kind) {
      const selector = {
        new: "[data-employee-new]",
        create: '[data-account="unlinked"]',
        reset: '[data-password="linked"]',
      }[kind];
      await body.querySelector(selector).fire("click");
      const dialog = modal.latest;
      if (kind === "new") {
        form(dialog).elements.name.value = "Karyawan Test";
        form(dialog).elements.email.value = "new@example.test";
        form(dialog).elements.initialPassword.value = "fixture-password";
      } else form(dialog).elements.password.value = "fixture-password";
      return dialog;
    },
  };
}
function quiet(calls) {
  assert.equal(calls.render, 0, "An old dialog cannot render the current workspace");
  assert.deepEqual(calls.toasts, [], "An old dialog cannot notify the new account");
}
try {
  // Awaiting even a synchronous transform yields; closing here must prevent save.
  let h = harness(),
    dialog = await h.open("new"),
    pending = submit(dialog);
  dialog.close();
  await pending;
  assert.equal(h.calls.saved.length, 0, "Closed forms cannot start employee_save");
  assert.equal(h.calls.accounts.length, 0);
  quiet(h.calls);

  h = harness();
  dialog = await h.open("new");
  let gate = deferred();
  h.results.save = () => gate.promise;
  pending = submit(dialog);
  await tick();
  assert.equal(h.calls.saved.length, 1);
  dialog.close();
  gate.resolve(true);
  await pending;
  assert.equal(
    h.calls.accounts.length,
    0,
    "Committed saves cannot start a new-session account request",
  );
  assert.equal(h.calls.refresh, 0);
  quiet(h.calls);

  for (const kind of ["new", "create", "reset"]) {
    for (const outcome of ["success", "failure", "sessionChanged"]) {
      h = harness();
      dialog = await h.open(kind);
      gate = deferred();
      h.results.account = () => gate.promise;
      pending = submit(dialog);
      await tick();
      assert.equal(h.calls.accounts.length, 1);
      await submit(dialog);
      assert.equal(
        h.calls.accounts.length,
        1,
        "Pending account requests cannot be duplicated",
      );
      dialog.close();
      if (outcome === "success") gate.resolve({});
      else
        gate.reject(
          Object.assign(Error("Respons akun tertunda"), {
            sessionChanged: outcome === "sessionChanged",
          }),
        );
      await pending;
      assert.equal(h.calls.refresh, 0, `${kind}: closed account result cannot refresh`);
      assert.equal(error(dialog), "");
      quiet(h.calls);
      await submit(dialog);
      assert.equal(h.calls.accounts.length, 1, "A closed form cannot submit again");
    }
  }

  for (const kind of ["new", "create", "reset"]) {
    h = harness();
    dialog = await h.open(kind);
    h.results.account = async () => {
      throw Object.assign(Error("Sesi berubah"), { sessionChanged: true });
    };
    await submit(dialog);
    assert.equal(h.calls.refresh, 0);
    assert.equal(error(dialog), "");
    quiet(h.calls);
  }

  for (const kind of ["new", "create"]) {
    for (const outcome of ["success", "failure"]) {
      h = harness();
      dialog = await h.open(kind);
      gate = deferred();
      h.results.refresh = () => gate.promise;
      pending = submit(dialog);
      await tick();
      assert.equal(h.calls.refresh, 1);
      assert(
        dialog.open,
        "Keep account dialog open while refreshing its committed result",
      );
      dialog.close();
      if (outcome === "success") gate.resolve();
      else gate.reject(Error("Penyegaran akun tertunda"));
      await pending;
      quiet(h.calls);
    }
  }

  for (const kind of ["new", "create", "reset"]) {
    h = harness();
    dialog = await h.open(kind);
    h.results.account = async () => {
      throw Error("Permintaan akun terlalu lama. Periksa akun lalu coba lagi.");
    };
    await submit(dialog);
    assert(dialog.open, `${kind}: an active error stays reviewable`);
    assert.match(error(dialog), /Permintaan akun terlalu lama/);
    assert.equal(button(dialog).textContent, "Coba lagi");
    assert.equal(button(dialog).disabled, false);
    h.results.account = async () => ({});
    await submit(dialog);
    assert(!dialog.open, `${kind}: a normal retry can finish`);
    assert.equal(h.calls.accounts.length, 2);
    assert.deepEqual(h.calls.accounts[0], h.calls.accounts[1]);
    assert.equal(h.calls.saved.length, kind === "new" ? 1 : 0);
  }

  for (const kind of ["new", "create"]) {
    h = harness();
    dialog = await h.open(kind);
    h.results.refresh = async () => {
      throw Error("Penyegaran gagal");
    };
    await submit(dialog);
    assert(dialog.open);
    assert.equal(button(dialog).textContent, "Coba lagi");
    h.results.refresh = async () => {};
    await submit(dialog);
    assert(!dialog.open);
    assert.equal(
      h.calls.accounts.length,
      1,
      "Refresh retry preserves the committed Auth result",
    );
    assert.equal(h.calls.refresh, 2);
    assert.equal(h.calls.saved.length, kind === "new" ? 1 : 0);
  }
  console.log(
    "PASS employee dialog sessions: closed saves/account/refresh results remain silent; active timeout and refresh retries retain committed employee/Auth work.",
  );
} finally {
  Object.assign(globalThis, globals);
  Object.defineProperty(Node.prototype, "elements", elements);
  Node.prototype.matches = matches;
  if (customValidity) Node.prototype.setCustomValidity = customValidity;
  else delete Node.prototype.setCustomValidity;
}
