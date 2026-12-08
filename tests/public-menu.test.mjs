import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import menu from "../web/menu/logic.js";

const catalog = JSON.parse(
  readFileSync(new URL("../web/menu/menu.json", import.meta.url), "utf8"),
);
test("published menu has unique products, no sample labels and valid home links", () => {
  const products = menu.documentData(catalog).products;
  const ids = new Set(products.map((p) => p.id));
  assert.equal(ids.size, products.length);
  assert(products.every((p) => p.category !== "coba" && p.description !== "asfas"));
  const html = readFileSync(new URL("../web/index.html", import.meta.url), "utf8");
  for (const [, id] of html.matchAll(/href="\/menu\/?#([^"]+)"/g))
    assert(ids.has(id), id);
  assert.doesNotMatch(html, /href="#"/);
  assert(html.includes('href="https://www.instagram.com/maniacduren/"'));
  assert.match(html, /https:\/\/www\.tiktok\.com\/@maniacduren\.lc/);
});
test("draft merges only changed fields, guards deletions and requires a decision on competing changes", () => {
  const before = {
    id: "fruit",
    name: "Durian",
    price: 50000,
    description: "",
    image: "a",
  };
  const next = { ...before, description: "Pilihan" };
  const current = { ...before, price: 55000, image: "b" };
  assert.deepEqual(menu.mergeProduct(before, next, current), {
    ...current,
    description: "Pilihan",
  });
  const conflict = { ...current, description: "Premium" };
  assert.equal(menu.mergeProduct(before, next, conflict), null);
  assert.deepEqual(menu.mergeProduct(before, next, conflict, true), {
    ...conflict,
    description: "Pilihan",
  });
  assert.equal(menu.mergeProduct(before, next, undefined, true), null);
  assert.deepEqual(menu.mergeProduct(before, next, next), next);
  assert.equal(current.description, "");
});
test("a failed local write keeps the latest data in the tab without reverting to a stale copy", async () => {
  const env = {
    localStorage: {
      getItem: () => "[1]",
      setItem() {
        throw Error("quota");
      },
    },
  };
  runInNewContext(
    readFileSync(new URL("../web/menu/logic.js", import.meta.url), "utf8"),
    env,
  );
  const store = env.MenuLogic.localStore("draft");
  assert.equal(store.read(), "[1]");
  assert.equal(await store.exclusive(() => store.write([2])), false);
  assert.equal(store.read(), "[2]");
  assert.equal(store.write([3]), false);
  assert.equal(store.read(), "[3]");
});
test("cart keeps per-item notes, limits, stock checks and the WhatsApp total", () => {
  const products = [
    { id: "a", name: "Monthong", price: 75000, unit: "kg" },
    { id: "b", price: null },
  ];
  const cart = menu.reconcile(
    [
      { id: "a", qty: 2, note: "manis" },
      { id: "b", qty: 1 },
      { id: "c", qty: 1 },
    ],
    products,
  );
  assert.deepEqual(cart, [{ id: "a", qty: 2, note: "manis" }]);
  assert.match(menu.message(cart, products), /manis[\s\S]+150\.000/);
  assert.equal(menu.reconcile([{ id: "a", qty: 100 }], products)[0].qty, 99);
});
