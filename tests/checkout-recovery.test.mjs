import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import {
  inspectCheckoutPending,
  inspectPending,
  recoverPos,
} from "../pos/pemeliharaan/pos-recovery.mjs";

const indexedDB = new IDBFactory();
const name = "maniac-pos-checkout-v1";
const open = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("operations", { keyPath: ["scope", "id"] });
      request.result.createObjectStore("snapshots", { keyPath: "scope" });
      request.result.createObjectStore("meta", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
const rows = [
  { scope: "account-A", id: "one", status: "pending", payload: { paid: 10000 } },
  { scope: "account-B", id: "two", status: "review", payload: { paid: 20000 } },
  { scope: "account-A", id: "three", status: "synced", payload: { paid: 30000 } },
  { scope: "account-C", id: "four", status: "future-format", payload: { paid: 40000 } },
];
const db = await open();
await new Promise((resolve, reject) => {
  const tx = db.transaction(["operations", "snapshots", "meta"], "readwrite");
  for (const row of rows) tx.objectStore("operations").put(row);
  tx.objectStore("snapshots").put({ scope: "account-A", state: { me: { id: "A" } } });
  tx.objectStore("meta").put({ key: "device", value: "stable-terminal" });
  tx.oncomplete = resolve;
  tx.onabort = () => reject(tx.error);
});
db.close();
const count = await inspectCheckoutPending(indexedDB);
assert.deepEqual(count, { pending: 2, protectedAccounts: 1 });
assert(!JSON.stringify(count).includes("paid"), "maintenance exposes only counts");
const report = await inspectPending({ indexedDB });
assert.equal(report.pending, 2);
assert.equal(report.checkoutPending, 2);
assert.equal(report.protectedAccounts, 1);
assert.deepEqual(report.backup, [], "other cashiers' payloads are not exported");
const result = await recoverPos({ origin: "https://pos.test", indexedDB });
assert.equal(result.pending, 2);
assert.equal(result.checkoutPending, 2);
const preserved = await open();
try {
  const read = (store) =>
    new Promise((resolve, reject) => {
      const tx = preserved.transaction(store);
      const request = tx.objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  assert.deepEqual(
    await read("operations"),
    rows.sort((a, b) => a.scope.localeCompare(b.scope)),
  );
  assert.deepEqual(await read("meta"), [{ key: "device", value: "stable-terminal" }]);
  assert.equal((await read("snapshots")).length, 1);
} finally {
  preserved.close();
}
assert.deepEqual(await inspectCheckoutPending(new IDBFactory()), {
  pending: 0,
  protectedAccounts: 0,
});
console.log(
  "PASS maintenance counts pending/review without exposing or deleting checkout records",
);
