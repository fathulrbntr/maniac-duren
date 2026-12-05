import assert from "node:assert/strict";
import test from "node:test";
import {
  bindLiveData,
  dispatchLiveData,
  liveDataViews,
} from "../pos/sistem/live-data.mjs";

test("live data preserves scroll positions while updating feature data", () => {
  const region = new EventTarget();
  region.setAttribute = () => {};
  region.isConnected = true;
  region.scrollTop = 91;
  region.scrollLeft = 13;
  const scroller = { scrollTop: 170, scrollLeft: 6 };
  region.querySelectorAll = () => [scroller];
  const initial = { me: { id: "cashier" }, dataEpoch: "generation", qty: 4 };
  let qty = initial.qty;
  bindLiveData(region, initial, (next) => {
    qty = next.qty;
    region.scrollTop = scroller.scrollTop = 0;
  });
  dispatchLiveData({ ...initial, qty: 3 }, { querySelectorAll: () => [region] });
  assert.equal(qty, 3);
  assert.equal(region.scrollTop, 91);
  assert.equal(scroller.scrollTop, 170);
  assert.equal(scroller.scrollLeft, 6);
});

test("live region rejects data from another account, reset or detached page", () => {
  const region = new EventTarget();
  region.setAttribute = () => {};
  region.querySelectorAll = () => [];
  region.isConnected = true;
  const initial = { me: { id: "owner" }, dataEpoch: "original" };
  let updates = 0;
  bindLiveData(region, initial, () => updates++);
  const send = (state) => dispatchLiveData(state, { querySelectorAll: () => [region] });
  send({ me: { id: "next-user" }, dataEpoch: "original" });
  send({ ...initial, dataEpoch: "after-reset" });
  region.isConnected = false;
  send(initial);
  assert.equal(updates, 0);
  for (const view of [
    "stock",
    "officeInventory",
    "products",
    "receiving",
    "supplierNotes",
    "history",
  ])
    assert(liveDataViews.has(view));
});
