import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { openingStockDatabase } from "./opening-stock-db.mjs";

// Both browser sessions use the shipped RPCs and one isolated PostgreSQL database.
// Auth identifiers are fixture-only tokens, with each request's actor serialized
// alongside its SQL so concurrent owner/cashier pages cannot share identity.
export async function voidOwnerApprovalFixture({ stockCorrections = false } = {}) {
  const f = await openingStockDatabase();
  const root = process.cwd();
  let server,
    origin = "",
    serial = Promise.resolve();
  const queue = (work) => {
    const result = serial.then(work);
    serial = result.catch(() => {});
    return result;
  };
  const rpc = async (user, name, action, payload) => {
    await f.as(user);
    return (
      await f.one(`select public.${name}($1,$2::jsonb) s`, [
        action,
        JSON.stringify(payload),
      ])
    ).s;
  };
  try {
    for (const name of [
      "line-discounts-146",
      "per-kg-discounts-148",
      "checkout-outbox-149",
    ])
      await f.db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    const day = (await f.one("select (now() at time zone 'Asia/Jakarta')::date::text d"))
      .d;
    await f.db.query("update md_pos_products set sale_price=10000 where id=$1", [f.unit]);
    const lot = id(),
      shift = id();
    await f.opening("opening_stock_create", {
      id: lot,
      storeId: f.store,
      date: day,
      productId: f.unit,
      costUnit: "pcs",
      unitCost: 2000,
      qty: 10,
    });
    await rpc(f.cashier, "pos_cashier_shift_mutate", "cashier_shift_open", {
      id: shift,
      storeId: f.store,
      openingCash: 0,
    });
    const orders = [id(), id(), id()];
    for (const [index, order] of orders.entries())
      await rpc(f.cashier, "pos_mutate_027", "order_create", {
        id: order,
        storeId: f.store,
        date: day,
        payment: "Tunai",
        paid: 10000,
        note: `Void owner browser ${index + 1}`,
        lines: [{ productId: f.unit, qty: 1, price: 10000 }],
      });
    // A genuine pre-rollout approved request must remain visible and actionable
    // to the owner while the cashier loses the previous completion permission.
    const legacyApproval = id();
    await rpc(f.cashier, "pos_mutate_027", "cashier_approval_request", {
      id: legacyApproval,
      storeId: f.store,
      date: day,
      kind: "void",
      orderId: orders[2],
      reason: "Permintaan sebelum pembaruan",
      returnStock: true,
    });
    await rpc(f.owner, "pos_mutate_027", "cashier_approval_decide", {
      id: id(),
      approvalId: legacyApproval,
      decision: "approved",
      note: "Persetujuan versi sebelumnya",
    });
    await f.db.exec(fs.readFileSync("database/void-owner-approval-150.sql", "utf8"));
    if (stockCorrections)
      for (const patch of ["receipt-finish-performance-151", "void-stock-correction-152"])
        await f.db.exec(fs.readFileSync(`database/${patch}.sql`, "utf8"));
    const calls = [],
      errors = [];
    const identities = { owner: f.owner, cashier: f.cashier };
    const token = (user) => ({
      access_token: user,
      refresh_token: user,
      expires_in: 3600,
      user: { id: user },
    });
    server = http.createServer(async (req, res) => {
      const json = (value, status = 200) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(value));
      };
      try {
        const url = new URL(req.url, origin);
        if (url.pathname === "/api/pos-config")
          return json({ configured: true, url: origin, key: "void-browser-fixture" });
        if (["/api/pos-login", "/auth/v1/token"].includes(url.pathname)) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const user = identities[body.identifier] || body.refresh_token;
          if (!Object.values(identities).includes(user))
            return json({ message: "Unknown fixture account" }, 401);
          return json(token(user));
        }
        if (url.pathname === "/auth/v1/logout") return json({});
        if (url.pathname.startsWith("/rest/v1/rpc/")) {
          const user = String(req.headers.authorization || "").replace(/^Bearer /, "");
          if (!Object.values(identities).includes(user))
            return json({ message: "Fixture login required" }, 401);
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const name = url.pathname.split("/").at(-1);
          calls.push({ user, rpc: name, action: body.action, payload: body.payload });
          if (name === "pos_product_photos") return json([]);
          if (name === "pos_store_logo") return json({ logo: null });
          const result = await queue(async () => {
            await f.as(user);
            if (name === "pos_read") return f.read();
            if (
              [
                "pos_mutate_027",
                "pos_cashier_mutate",
                "pos_cashier_shift_mutate",
                "pos_checkout_terminal_mutate",
                "pos_checkout_commit",
                "pos_void_stock_mutate",
              ].includes(name)
            )
              return rpc(user, name, body.action, body.payload);
            if (name === "pos_cashier_shifts_read")
              return (
                await f.one("select public.pos_cashier_shifts_read($1::jsonb) s", [
                  JSON.stringify(body.filters || {}),
                ])
              ).s;
            throw Error("Unexpected void fixture RPC " + name);
          });
          return json(result);
        }
        const file = path.resolve(
          root,
          "dist",
          "." + (url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname),
        );
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
          res.writeHead(404);
          return res.end();
        }
        const type = /\.m?js$/.test(file)
          ? "text/javascript"
          : file.endsWith(".html")
            ? "text/html"
            : file.endsWith(".css")
              ? "text/css"
              : file.endsWith(".webmanifest")
                ? "application/manifest+json"
                : file.endsWith(".woff2")
                  ? "font/woff2"
                  : file.endsWith(".svg")
                    ? "image/svg+xml"
                    : "image/png";
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(fs.readFileSync(file));
      } catch (error) {
        if (/Unexpected void fixture RPC/.test(error.message)) errors.push(error.message);
        if (!res.destroyed && !res.headersSent)
          json({ message: error.message, code: error.code || "P0001" }, 400);
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    return {
      origin,
      orders,
      legacyApproval,
      shift,
      day,
      calls,
      errors,
      owner: f.owner,
      cashier: f.cashier,
      store: f.store,
      async read(user = f.owner) {
        return queue(async () => {
          await f.as(user);
          return f.read();
        });
      },
      async mutation(user, name, action, payload) {
        return queue(() => rpc(user, name, action, payload));
      },
      async snapshot() {
        return queue(() =>
          f.one(
            `select
          (select qty::float8 from md_pos_unit_lots where id=$1) quantity,
          (select coalesce(sum(revenue),0)::float8 from md_pos_money_journal where store_id=$2) revenue,
          (select count(*)::int from md_pos_cashier_shift_entries where kind='refund') refunds,
          (select count(*)::int from md_pos_cashier_shift_entries where kind='refund' and shift_id=$3) requester_refunds,
          (select count(*)::int from md_pos_cashier_shifts where cashier_id=$4) owner_shifts,
          (select count(*)::int from md_pos_order_runs where status='cancelled' and store_id=$2) cancelled`,
            [lot, f.store, shift, f.owner],
          ),
        );
      },
      async close() {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await serial;
        await f.db.close();
      },
    };
  } catch (error) {
    server?.closeAllConnections();
    server?.close();
    await f.db.close();
    throw error;
  }
}
