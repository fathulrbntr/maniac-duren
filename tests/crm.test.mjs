// A durable journal must be readable after writing, just like browser storage.
const retryStorageData = new Map();
globalThis.localStorage = {
  getItem: (key) => retryStorageData.get(key) ?? null,
  setItem: (key, value) => retryStorageData.set(key, String(value)),
  removeItem: (key) => retryStorageData.delete(key),
};
import assert from "node:assert/strict";
import { prepareRetry, pendingRetry, reconcileRetry } from "../pos/sistem/retry.mjs";
import { id, today } from "../pos/sistem/core.mjs";
import {
  normalizePhone,
  normalizeMember,
  pointsFor,
  contactsCsv,
  readCrmDemo,
} from "../pos/crm/crm.mjs";
import {
  createStockDemo,
  applyStockDemoAction as apply,
} from "../pos/demo/stock-demo.mjs";
import { fixture } from "./stock-demo-fixture.mjs";
const f = fixture();
let s = createStockDemo(f.state);
assert.equal(normalizePhone("0812-3456-7890"), "6281234567890");
assert.equal(normalizePhone("+62 812 3456 7890"), "6281234567890");
assert.throws(() => normalizePhone("0812+345678"));
assert.throws(() =>
  normalizeMember({ name: "A", phone: "081234567890", waOptIn: false }),
);
assert.throws(() =>
  normalizeMember({ name: "Nadia", phone: "081234567890", email: "bad", waOptIn: false }),
);
const memberId = id(),
  mp = {
    id: id(),
    memberId,
    expectedRevision: 0,
    name: "Nadia <Test>",
    phone: "081234567890",
    email: "",
    active: true,
    waOptIn: true,
  };
s = apply(s, "crm_member_save", mp);
s = apply(s, "crm_member_save", mp);
assert.equal(s.members.length, 1);
assert.throws(
  () => apply(s, "crm_member_save", { ...mp, id: id(), memberId: id() }),
  /sudah terdaftar/,
);
const rule = {
  id: id(),
  productId: f.water.id,
  unit: "pcs",
  points: 5,
  stepQty: 2,
  active: true,
  expectedRevision: 0,
};
s = apply(s, "crm_rule_save", rule);
s = apply(s, "crm_rule_save", {
  ...rule,
  id: id(),
  productId: f.fruit.id,
  unit: "kg",
  stepQty: 0.1,
  points: 1,
});
assert.equal(
  pointsFor(s, [
    { productId: f.water.id, qty: 1 },
    { productId: f.water.id, qty: 2 },
  ]).points,
  5,
);
assert.equal(
  pointsFor(s, [
    { productId: f.fruit.id, kg: 0.1, pieces: 1 },
    { productId: f.fruit.id, kg: 0.2, pieces: 1 },
  ]).points,
  3,
);
s = apply(s, "cashier_shift_open", { id: id(), storeId: f.store, openingCash: 0 });
const sale = {
  id: id(),
  storeId: f.store,
  date: today(),
  memberId,
  payment: "Tunai",
  paid: 450000,
  lines: [{ productId: f.water.id, qty: 3, price: 150000 }],
};
s = apply(s, "order_create", sale);
s = apply(s, "order_create", sale);
assert.equal(s.orders[0].pointsEarned, 5);
assert.equal(readCrmDemo(s, { payload: { memberId } }).members[0].balance, 5);
assert.equal(s.pointLedger.length, 1);
s = apply(s, "order_create", { ...sale, id: id(), memberId: null });
assert.equal(s.orders[1].customer, null);
s = apply(s, "crm_rule_save", { ...rule, id: id(), points: 100, expectedRevision: 1 });
const req = {
  id: id(),
  storeId: f.store,
  date: today(),
  kind: "void",
  orderId: sale.id,
  reason: "Uji void",
  returnStock: true,
};
s = apply(s, "cashier_approval_request", req);
const voidp = {
  decision: "approved",
  id: id(),
  storeId: f.store,
  date: today(),
  orderId: sale.id,
  approvalId: req.id,
  refundConfirmed: true,
};
s = apply(s, "cashier_approval_decide", voidp);
s = apply(s, "cashier_approval_decide", voidp);
assert.equal(s.pointLedger.length, 2);
assert.equal(readCrmDemo(s, { payload: { memberId } }).members[0].balance, 0);
s = apply(s, "crm_member_save", { ...mp, id: id(), expectedRevision: 1, waOptIn: false });
assert.equal(readCrmDemo(s, { payload: { export: true } }).members.length, 0);
const csv = contactsCsv([
  {
    name: '=HYPERLINK("bad")',
    phone: "6281234567890",
    email: "",
    active: true,
    waOptIn: true,
    balance: 5,
  },
  { name: "Private", active: true, waOptIn: false },
]);
assert(csv.includes("'=HYPERLINK"));
assert(!csv.includes("Private"));
const cashier = { ...s, me: { ...s.me, role: "cashier" }, access: { sell: true } };
assert.equal(readCrmDemo(cashier).members.length, 0);
assert.throws(() => readCrmDemo(cashier, { payload: { export: true } }), /owner/);
assert.throws(
  () => apply(cashier, "crm_rule_save", { ...rule, id: id(), expectedRevision: 2 }),
  /owner/,
);
const demo = createStockDemo({
  ...s,
  members: [{ name: "Real customer" }],
  pointLedger: [{ points: 100 }],
});
assert.deepEqual(demo.members, []);
assert.deepEqual(demo.pointLedger, []);
const retryId = id();
prepareRetry("crm_member_save", { id: retryId, memberId: id(), name: "Retry" });
assert(pendingRetry());
assert(reconcileRetry({ crmEvents: [{ id: retryId }] }));
assert.equal(pendingRetry(), null);
console.log(
  "PASS CRM model: identity validation, deduplication, product rules, decimal and split lines, paid/guest/refund/retry, opt-out export, CSV escaping, permissions and demo isolation",
);
