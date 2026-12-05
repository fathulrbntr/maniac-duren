import fs from "node:fs";
import { randomUUID as id, randomBytes } from "node:crypto";
import { openingStockDatabase } from "./opening-stock-db.mjs";

export async function checkoutOnlineDatabase({ install = true } = {}) {
  const f = await openingStockDatabase({ seed: true });
  try {
    for (const patch of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
      "void-owner-approval-150",
      "receipt-finish-performance-151",
      "void-stock-correction-152",
      "cash-rounding-down500-153",
      "read-performance-154",
      "supply-read-performance-155",
      "read-memory-156",
      "wholesale-branch-stock-157",
      "wholesale-branch-repair-158",
      "attendance-read-access-159",
    ])
      await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    const epoch = id();
    await f.db.query("update md_supply.operation_epoch set epoch=$1 where singleton", [
      epoch,
    ]);
    await f.db.query("update md_pos_products set sale_price=10000 where id=$1", [f.unit]);
    const lot = id();
    await f.opening("opening_stock_create", {
      id: lot,
      storeId: f.store,
      dataEpoch: epoch,
      date: day,
      productId: f.unit,
      costUnit: "pcs",
      unitCost: 2000,
      qty: 20,
    });
    await f.as(f.cashier);
    const rpc = async (name, action, payload) =>
      (
        await f.one(`select public.${name}($1,$2::jsonb) s`, [
          action,
          JSON.stringify(payload),
        ])
      ).s;
    const shift = id();
    await rpc("pos_cashier_shift_mutate", "cashier_shift_open", {
      id: shift,
      storeId: f.store,
      dataEpoch: epoch,
      openingCash: 0,
    });
    const device = () => ({ terminalId: id(), proof: randomBytes(32).toString("hex") });
    const envelope = (device, payload) => ({
      ...payload,
      checkoutDeviceId: device.terminalId,
      checkoutDeviceProof: device.proof,
    });
    const claim = (device, action = "checkout_terminal_claim", extra = {}) =>
      rpc(
        "pos_checkout_terminal_mutate",
        action,
        envelope(device, {
          id: id(),
          storeId: f.store,
          dataEpoch: epoch,
          checkoutTerminalId: device.terminalId,
          ...extra,
        }),
      );
    const payment = (device, extra = {}) => ({
      id: id(),
      storeId: f.store,
      dataEpoch: epoch,
      date: day,
      checkoutTerminalId: device.terminalId,
      checkoutShiftId: shift,
      checkoutOnline: true,
      payment: "Tunai",
      paid: 10000,
      lines: [{ productId: f.unit, qty: 1, price: 10000 }],
      ...extra,
    });
    const commit = (device, payload, action = "order_create") =>
      rpc("pos_checkout_commit", action, envelope(device, payload));
    if (install)
      await f.db.exec(fs.readFileSync("database/checkout-device-proof-160.sql", "utf8"));
    return {
      ...f,
      day,
      lot,
      epoch,
      shift,
      rpc,
      device,
      envelope,
      claim,
      payment,
      commit,
    };
  } catch (error) {
    await f.db.close();
    throw error;
  }
}
