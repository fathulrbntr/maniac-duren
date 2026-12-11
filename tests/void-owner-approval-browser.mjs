import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID as id } from "node:crypto";
import { chromium } from "playwright";
import { acceptConfirmations } from "./helpers/browser-confirmation.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";
import { selectOrderTab } from "./helpers/browser-order-tabs.mjs";
import { voidOwnerApprovalFixture } from "./helpers/void-owner-approval-fixture.mjs";

const f = await voidOwnerApprovalFixture({ stockCorrections: true });
const screenshots = "test-results/void-owner-approval";
const errors = [];
fs.mkdirSync(screenshots, { recursive: true });
let browser, cashier, owner;
const initial = {
  quantity: 7,
  revenue: 30000,
  refunds: 0,
  requester_refunds: 0,
  owner_shifts: 0,
  cancelled: 0,
};
try {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const cashierContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const ownerContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  cashier = await cashierContext.newPage();
  owner = await ownerContext.newPage();
  for (const page of [cashier, owner]) {
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await acceptConfirmations(page);
  }
  const login = async (page, account) => {
    await page.goto(f.origin + "/pos/");
    await page.locator("#login-form").waitFor({ state: "visible" });
    await page.locator('[name="identifier"]').fill(account);
    await page.locator('[name="password"]').fill("fixture");
    await page.locator('#login-form [type="submit"]').click();
    await page.locator("#pos-main").waitFor({ state: "visible" });
  };
  const navigate = async (page, view, workspace) => {
    await page.locator("#pos-main").waitFor({ state: "visible" });
    await openSidebar(page);
    if (workspace) {
      await page.locator(`[data-workspace="${workspace}"]`).click();
      await openSidebar(page);
    }
    const button = page.locator(`#pos-navigation [data-view="${view}"]`);
    const group = button.locator("xpath=ancestor::details");
    if ((await group.count()) && (await group.getAttribute("open")) === null)
      await group.locator("summary").click();
    await button.click();
    if (view === "orders") await selectOrderTab(page, "transactions");
    else await page.locator(".approval-list").waitFor({ state: "visible" });
  };
  const closeDialogs = async (page) => {
    for (let n = 0; n < 5 && (await page.locator("dialog[open]").count()); n++) {
      const dialog = page.locator("dialog[open]").last();
      if (await dialog.locator(".modal-head .close").isHidden()) break;
      const handle = await dialog.elementHandle();
      await dialog.locator(".modal-head .close").click();
      await page.waitForFunction((element) => !element.isConnected, handle);
      await handle.dispose();
    }
  };
  const voidButton = (order) =>
    cashier.locator(`[data-receipt-void][data-id="${order}"]`);
  const selectReceipt = async (order) => {
    await cashier
      .locator(`#order-panel-transactions [data-op="order_receipt"][data-id="${order}"]`)
      .click();
    await voidButton(order).waitFor({ state: "visible" });
  };
  const request = async (order, reason) => {
    await closeDialogs(cashier);
    await selectReceipt(order);
    await voidButton(order).click();
    await cashier.locator('dialog[open] [name="reason"]').fill(reason);
    await cashier.locator('dialog[open] [name="returnStock"]').selectOption("true");
    await cashier.locator('dialog[open] [type="submit"]').click();
    await cashier
      .locator("dialog[open]")
      .filter({ hasText: "Permintaan void terkirim" })
      .waitFor();
    await closeDialogs(cashier);
    const approval = (await f.read()).cashierApprovals.find(
      (a) => a.details.orderId === order,
    );
    assert(approval);
    assert.equal(approval.status, "pending");
    assert.equal(approval.requested_by, f.cashier);
    return approval;
  };
  const refresh = async (page, view) => {
    await closeDialogs(page);
    await page.reload();
    await page.locator("#pos-main").waitFor({ state: "visible" });
    await navigate(page, view);
  };
  const direct = (page, user, action, payload) =>
    page.evaluate(
      async (input) => {
        const response = await fetch("/rest/v1/rpc/pos_mutate_027", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${input.user}`,
          },
          body: JSON.stringify({ action: input.action, payload: input.payload }),
        });
        return { status: response.status, body: await response.json() };
      },
      { user, action, payload },
    );

  assert.deepEqual(await f.snapshot(), initial);
  await login(cashier, "cashier");
  await navigate(cashier, "orders");
  assert.equal(
    await cashier.locator('#pos-navigation [data-view="discounts"]').count(),
    0,
  );
  await selectReceipt(f.orders[0]);
  assert.equal(await voidButton(f.orders[0]).innerText(), "Void");

  // A request changes only its workflow record. The cashier's money and stock
  // stay booked while the owner reviews the transaction in a separate session.
  const first = await request(f.orders[0], "Pelanggan membatalkan pembelian");
  assert.deepEqual(await f.snapshot(), initial);
  await selectReceipt(f.orders[0]);
  await voidButton(f.orders[0]).click();
  assert.match(
    await cashier.locator("dialog[open]").innerText(),
    /Menunggu owner|menunggu.*owner/i,
  );
  assert.equal(await cashier.locator('dialog[open] [name="refundConfirmed"]').count(), 0);
  assert.equal(await cashier.locator('dialog[open] [name="reason"]').count(), 0);
  await cashier.screenshot({
    path: `${screenshots}/cashier-waiting.png`,
    fullPage: true,
  });
  await closeDialogs(cashier);
  const second = await request(f.orders[1], "Permintaan untuk diperiksa owner");
  assert.deepEqual(await f.snapshot(), initial);

  // Even an approval saved by the old UI gives a cashier no completion action.
  await selectReceipt(f.orders[2]);
  await voidButton(f.orders[2]).click();
  assert.equal(await cashier.locator('dialog[open] [name="refundConfirmed"]').count(), 0);
  assert.match(await cashier.locator("dialog[open]").innerText(), /owner/i);
  await closeDialogs(cashier);
  const epoch = (await f.read(f.cashier)).dataEpoch;
  const deniedApproval = await direct(cashier, f.cashier, "cashier_approval_decide", {
    id: id(),
    approvalId: first.id,
    decision: "approved",
    refundConfirmed: true,
    dataEpoch: epoch,
  });
  assert.equal(deniedApproval.status, 400);
  assert.match(deniedApproval.body.message, /owner/i);
  const deniedVoid = await direct(cashier, f.cashier, "order_void", {
    id: id(),
    storeId: f.store,
    orderId: f.orders[2],
    approvalId: f.legacyApproval,
    date: f.day,
    refundConfirmed: true,
    dataEpoch: epoch,
  });
  assert.equal(deniedVoid.status, 400);
  assert.match(deniedVoid.body.message, /owner/i);
  assert.deepEqual(await f.snapshot(), initial);

  await login(owner, "owner");
  await navigate(owner, "discounts", "backoffice");
  const review = async (approvalId) => {
    await owner.locator(`[data-review-approval="${approvalId}"]`).click();
    await owner.locator('dialog[open] [name="decision"]').waitFor({ state: "visible" });
  };
  await review(first.id);
  assert.match(
    await owner.locator("dialog[open]").innerText(),
    /Pelanggan membatalkan pembelian/,
  );
  assert.match(await owner.locator("dialog[open]").innerText(), /cashier/i);
  assert.equal(
    await owner.locator('dialog[open] [name="refundConfirmed"]').isChecked(),
    false,
  );
  await owner
    .locator('dialog[open] [name="note"]')
    .fill("Owner memeriksa transaksi dan refund");
  await owner.locator('dialog[open] [name="refundConfirmed"]').check();
  await owner.screenshot({ path: `${screenshots}/owner-review.png`, fullPage: true });
  await owner.locator('dialog[open] [type="submit"]').click();
  await owner.locator("dialog[open]").filter({ hasText: "Pesanan dibatalkan" }).waitFor();
  const afterFirst = {
    quantity: 8,
    revenue: 20000,
    refunds: 1,
    requester_refunds: 1,
    owner_shifts: 0,
    cancelled: 1,
  };
  assert.deepEqual(await f.snapshot(), afterFirst);
  let state = await f.read();
  let order = state.orders.find((o) => o.id === f.orders[0]);
  assert.equal(order.status, "cancelled");
  assert.equal(order.payment_status, "refunded");
  assert.equal(order.void_meta.by, f.owner);
  assert.equal(order.void_meta.approvedBy, f.owner);
  assert.equal(state.cashierApprovals.find((a) => a.id === first.id).status, "used");
  const decision = f.calls.findLast(
    (call) =>
      call.user === f.owner &&
      call.action === "cashier_approval_decide" &&
      call.payload.approvalId === first.id,
  );
  assert(decision);
  await f.mutation(f.owner, decision.rpc, decision.action, decision.payload);
  assert.deepEqual(
    await f.snapshot(),
    afterFirst,
    "A repeated decision must not refund twice",
  );

  // Reject does not require a refund confirmation and keeps the sale active.
  await closeDialogs(owner);
  await review(second.id);
  await owner.locator('dialog[open] [name="decision"]').selectOption("rejected");
  await owner
    .locator('dialog[open] [name="note"]')
    .fill("Pesanan tetap diterima pelanggan");
  await owner.locator('dialog[open] [type="submit"]').click();
  await owner
    .locator(`[data-review-approval="${second.id}"]`)
    .waitFor({ state: "detached" });
  assert.deepEqual(await f.snapshot(), afterFirst);
  state = await f.read();
  assert.equal(state.cashierApprovals.find((a) => a.id === second.id).status, "rejected");
  assert.equal(state.orders.find((o) => o.id === f.orders[1]).payment_status, "paid");

  // The migrated approved request is finalized by the owner without a new
  // cashier request or an owner-owned cash register shift.
  await closeDialogs(owner);
  await review(f.legacyApproval);
  await owner.locator('dialog[open] [name="returnStock"]').selectOption("false");
  await owner.locator('dialog[open] [name="refundConfirmed"]').check();
  await owner.locator('dialog[open] [type="submit"]').click();
  await owner.locator("dialog[open]").filter({ hasText: "Pesanan dibatalkan" }).waitFor();
  assert.equal((await f.snapshot()).quantity, 8);
  state = await f.read();
  assert.equal(
    state.cashierApprovals.find((a) => a.id === f.legacyApproval).details
      .requestedReturnStock,
    true,
  );
  assert.equal(
    state.orders.find((o) => o.id === f.orders[2]).void_meta.returnStock,
    false,
  );
  // Owner fixes an already completed mistaken waste from its actual receipt.
  await owner.locator("#result-receipt").click();
  await owner.locator("#correct-void-stock").click();
  await owner.locator('dialog[open] [name="returnStock"]').selectOption("true");
  await owner
    .locator('dialog[open] [name="reason"]')
    .fill("Salah memilih waste, barang masih utuh");
  await owner.locator('dialog[open] [name="physicalConfirmed"]').check();
  await owner.locator('dialog[open] [type="submit"]').click();
  await owner
    .locator("dialog[open]")
    .filter({ hasText: "Koreksi stok tersimpan" })
    .waitFor();
  assert.deepEqual(await f.snapshot(), {
    quantity: 9,
    revenue: 10000,
    refunds: 2,
    requester_refunds: 2,
    owner_shifts: 0,
    cancelled: 2,
  });
  const corrected = await f.snapshot();
  const correctionCall = f.calls.findLast(
    (call) => call.action === "order_void_stock_correct",
  );
  assert(correctionCall);
  await f.mutation(
    f.owner,
    correctionCall.rpc,
    correctionCall.action,
    correctionCall.payload,
  );
  assert.deepEqual(
    await f.snapshot(),
    corrected,
    "replayed correction must not duplicate stock or refund",
  );

  await refresh(cashier, "orders");
  await selectReceipt(f.orders[1]);
  assert.equal(await voidButton(f.orders[0]).count(), 0);
  assert.equal(await voidButton(f.orders[2]).count(), 0);
  assert.equal(await voidButton(f.orders[1]).count(), 1);
  await selectOrderTab(cashier, "void");
  await cashier.locator(`[data-op="void_record"][data-id="${f.orders[0]}"]`).click();
  assert.match(
    await cashier.locator("dialog[open] .receipt-print").innerText(),
    /VOID \/ DIBATALKAN/,
  );
  assert.match(
    await cashier.locator("dialog[open] .receipt-print").innerText(),
    /Pelaksana: owner/,
  );
  assert.equal(await cashier.locator("#correct-void-stock").count(), 0);
  assert.equal(
    f.calls.filter((call) => call.user === f.cashier && call.action === "order_void")
      .length,
    1,
    "Only the explicitly forged denied HTTP request may attempt cashier finalization",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(f.errors, []);
  console.log(
    "PASS void owner approval browser: cashier requests only, pending invariants, server denial, separate owner session, atomic approval/refund, requester shift, replay, rejection, legacy approvals, owner condition override, completed void correction without double stock/refund and cashier receipt refresh",
  );
} catch (error) {
  for (const [name, page] of [
    ["cashier", cashier],
    ["owner", owner],
  ])
    if (page) {
      await page
        .screenshot({ path: `${screenshots}/${name}-failure.png`, fullPage: true })
        .catch(() => {});
      fs.writeFileSync(
        `${screenshots}/${name}-failure.html`,
        await page.content().catch(() => ""),
      );
    }
  throw error;
} finally {
  await browser?.close();
  await f.close();
}
