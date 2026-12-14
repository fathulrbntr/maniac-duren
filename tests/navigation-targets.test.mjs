import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parse } from "espree";
import { Node } from "./variant-dom.mjs";
import {
  navigation,
  sections,
  updatePreparationBadges,
} from "../pos/sistem/navigation.mjs";
import { systemDock } from "../pos/ui/system-dock.mjs";

function shell() {
  const titles = Object.fromEntries(sections.flatMap((s) => s.pages).map((p) => [p, p]));
  const root = new Node("body");
  root.innerHTML =
    '<nav id="pos-navigation">' +
    navigation(titles, "orders", () => "", null) +
    "</nav>" +
    systemDock("orders", null);
  return root;
}

test("sidebar and fixed dock share destinations but each scoped target is unique", () => {
  const root = shell();
  const shortcuts = ["home", "reports", "history"];
  for (const view of sections.flatMap((section) => section.pages)) {
    const inDock = shortcuts.includes(view) ? 1 : 0;
    assert.equal(root.querySelectorAll(`nav [data-view="${view}"]`).length, 1 + inDock);
    assert.equal(
      root.querySelectorAll(`#pos-navigation [data-view="${view}"]`).length,
      1,
    );
    assert.equal(
      root.querySelectorAll(`.system-dock [data-view="${view}"]`).length,
      inDock,
    );
  }
  assert.deepEqual(
    root
      .querySelectorAll(".system-dock [data-view]")
      .map((button) => button.dataset.view),
    shortcuts,
  );
});

test("store menu counts pending preparation by source branch and clears completed work", () => {
  const access = {
    workspace: "store",
    stock: true,
    branchStock: true,
    branchNotes: true,
  };
  const titles = { transferPrep: "Transfer stok", wholesale: "Wholesale" };
  const nav = new Node("nav", { "data-workspace-nav": "store" });
  nav.innerHTML = navigation(titles, "home", () => "", access);
  const state = {
    access,
    stores: [
      { id: "a", locationType: "store" },
      { id: "b", locationType: "store" },
    ],
    branchNotes: [
      { sourceId: "a", status: "packing" },
      { sourceId: "b", targetId: "a", status: "packing" },
      { sourceId: "a", status: "approved" },
    ],
    outboundOrders: [
      { sourceId: "a", kind: "wholesale", status: "packing" },
      { sourceId: "a", kind: "wholesale", status: "packing" },
      { sourceId: "a", kind: "transfer", status: "packing" },
      { sourceId: "a", kind: "wholesale", status: "cancelled" },
    ],
  };
  const badge = (key) => nav.querySelector(`[data-preparation-count="${key}"]`);
  updatePreparationBadges(nav, state, "a");
  assert.equal(badge("transferPrep").textContent, "1");
  assert.equal(badge("wholesale").textContent, "2");
  assert.equal(badge("total").textContent, "3");
  assert.match(
    badge("wholesale").parentNode.getAttribute("aria-label"),
    /2 nota perlu disiapkan/,
  );
  const privileged = { ...state, access: { ...access, backoffice: true } };
  updatePreparationBadges(nav, { ...privileged, me: { role: "admin" } }, "a");
  assert.equal(badge("wholesale").hidden, true);
  assert.equal(badge("total").textContent, "1");
  updatePreparationBadges(nav, { ...privileged, me: { role: "owner" } }, "a");
  assert.equal(badge("wholesale").hidden, false);
  assert.equal(badge("wholesale").textContent, "2");
  updatePreparationBadges(nav, state, "b");
  assert.equal(badge("wholesale").hidden, true);
  assert.equal(badge("total").textContent, "1");
  state.branchNotes[1].status = "ready";
  updatePreparationBadges(nav, state, "b");
  assert.equal(badge("total").hidden, true);
  assert.equal(badge("transferPrep").hidden, true);
  assert.equal(
    badge("transferPrep").parentNode.getAttribute("aria-label"),
    "Transfer stok",
  );
  for (const other of [
    { ...access, stock: false },
    { ...access, backoffice: true, workspace: "backoffice" },
  ])
    assert.doesNotMatch(
      navigation(titles, "home", () => "", other),
      /data-preparation-count/,
    );
});

test("fixed dock preserves order and role access despite legacy account preferences", (t) => {
  const entries = new Map([
    [
      "maniac-pos-dock-v1:cut1:store",
      '["cutting","cutting","retailFunds","scan","unknown"]',
    ],
    ["maniac-pos-dock-v1:cut2:store", "[]"],
    ["maniac-pos-dock-v1:cut1:backoffice", '["retailFunds","products"]'],
    ["maniac-pos-dock-v1:cut1:demo", '["orders","stock"]'],
  ]);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (key) => entries.get(key) ?? null },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const root = new Node("body");
  for (const [access, expected] of [
    [{}, ["home", "history"]],
    [{ sell: true }, ["home", "history"]],
    [{ finance: true }, ["home", "reports", "history"]],
    [{ workspace: "store", sell: true, cut: true }, ["home", "history"]],
    [{ workspace: "store", sell: true, reports: true }, ["home", "reports", "history"]],
    [
      { workspace: "warehouse", stock: true, trace: true },
      ["home", "reports", "history"],
    ],
    [
      { workspace: "backoffice", backoffice: true, reports: true },
      ["home", "reports", "history"],
    ],
  ]) {
    for (const userId of ["cut1", "cut2", "other"]) {
      for (const demo of [false, true]) {
        root.innerHTML = systemDock("history", access, { userId, demo });
        const buttons = root.querySelectorAll(".dock-pages button");
        assert.deepEqual(
          buttons.map((button) => button.dataset.view),
          expected,
        );
        assert.deepEqual(
          root
            .querySelectorAll("[data-dock-left] button")
            .map((button) => button.dataset.view),
          expected.filter((id) => id !== "history"),
        );
        assert.deepEqual(
          root
            .querySelectorAll("[data-dock-right] button")
            .map((button) => button.dataset.view),
          ["history"],
        );
        assert.equal(root.querySelectorAll("[data-dock-settings]").length, 0);
        assert.equal(root.querySelectorAll("[data-dock-scan]").length, 0);
        const scanner = root.querySelectorAll("[data-item-lookup]");
        assert.equal(scanner.length, 1);
        assert.equal(scanner[0].attrs["aria-label"], "Pindai barang");
        assert.equal(scanner[0].attrs["aria-haspopup"], "dialog");
        const menu = root.querySelectorAll("[data-sidebar-toggle]");
        assert.equal(menu.length, 1);
        assert.equal(menu[0].attrs["aria-label"], "Buka sidebar");
        assert.equal(menu[0].attrs["aria-controls"], "pos-sidebar");
        assert.equal(root.querySelectorAll('[aria-current="page"]').length, 1);
        assert.equal(root.querySelector('[aria-current="page"]').dataset.view, "history");
        assert(
          buttons.every((button) => button.attrs["aria-label"] && button.attrs.title),
        );
      }
    }
  }
});

test("browser navigation locators do not collide when the sidebar and dock coexist", () => {
  const root = shell(),
    failures = [];
  const directory = new URL("./", import.meta.url);
  for (const file of fs
    .readdirSync(directory)
    .filter((f) => /browser.*\.(mjs|cjs)$/.test(f) || f === "reports-app-smoke.mjs")) {
    const ast = parse(fs.readFileSync(new URL(file, directory), "utf8"), {
      ecmaVersion: "latest",
      sourceType: "module",
    });
    const walk = (node) => {
      if (!node?.type) return;
      if (node.type === "CallExpression" && node.callee?.property?.name === "locator") {
        const selector = node.arguments[0]?.value;
        if (
          typeof selector === "string" &&
          /^(nav|#pos-navigation)(?:\s+\[data-view=.+\])?$/.test(selector)
        ) {
          // A zero match is intentional for negative role/retired-menu assertions.
          // The minimal DOM adapter only implements quoted attribute values.
          const normalized = selector.replace(
            /\[data-view=([a-z]+)\]/g,
            '[data-view="$1"]',
          );
          const count = root.querySelectorAll(normalized).length;
          if (count > 1) failures.push(`${file}: ${selector} matches ${count} elements`);
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value?.type) walk(value);
      }
    };
    walk(ast);
  }
  assert.deepEqual(failures, []);
});
