import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { warehouseDatabase } from "./warehouse-db.mjs";

// Serve the shipped POS and execute its current RPCs against isolated PostgreSQL.
// Dropping a socket is deliberate: route.fulfill would bypass real network loss.
export async function connectionRecoveryFixture({
  operationEpoch = false,
  lineDiscounts = false,
  checkoutOutbox = false,
  checkoutOnline = false,
  deferCheckoutUpgrade = false,
  cashRounding = false,
  deferCashRoundingUpgrade = false,
  salePrice = 10000,
  loginRole = "cashier",
  staticAsset,
} = {}) {
  if (checkoutOnline) cashRounding = true;
  if (cashRounding) checkoutOutbox = true;
  const db = await warehouseDatabase();
  const root = process.cwd();
  let server;
  try {
    for (const name of [
      "supplier-notes-112",
      "warehouse-workflow-114",
      "transfer-receive-119",
      "supplier-stock-122",
      "branch-sale-prices-123",
      "outbound-batches-126",
      "cash-flow-127",
      "cashier-expenses-128",
      "petty-cash-130",
      "outbound-units-131",
      "branch-stock-132",
      "office-stock-transfers-133",
      "supplier-note-cancel-134",
      "branch-transfer-notes-135",
      "branch-receipt-barcode-136",
      "supplier-note-proof-137",
      "branch-turnover-deposits-138",
      "company-name-139",
      "store-receiving-access-140",
    ])
      await db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));

    if (checkoutOutbox) {
      operationEpoch = lineDiscounts = true;
      for (const name of [
        "stock-opname-141",
        "operation-epoch-142",
        "payment-transfer-debit-143",
        "opening-stock-144",
        "opening-stock-supplier-145",
        "line-discounts-146",
        "opening-stock-batch-147",
        "per-kg-discounts-148",
      ])
        await db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
    }

    const owner = id(),
      cashier = id(),
      secondCashier = checkoutOnline ? id() : null,
      store = id(),
      supplier = id(),
      product = id(),
      plan = id();
    const barcode = "0000123456789";
    const weightBarcode = "92010312260000989786003412";
    const day = (
      await db.query("select ((now() at time zone 'Asia/Jakarta')::date)::text d")
    ).rows[0].d;
    const as = (user) =>
      db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    const mutation = async (rpc, action, payload) =>
      (
        await db.query(`select public.${rpc}($1,$2::jsonb) s`, [
          action,
          JSON.stringify(payload),
        ])
      ).rows[0].s;
    await db.query("insert into md_pos_stores(id,name) values($1,'Cabang Uji Wi-Fi')", [
      store,
    ]);
    for (const [user, role] of [
      [owner, "owner"],
      [cashier, "cashier"],
      ...(secondCashier ? [[secondCashier, "cashier"]] : []),
    ]) {
      await db.query("insert into auth.users values($1,$2)", [
        user,
        `${role}${user === secondCashier ? "-2" : ""}@connection.fixture`,
      ]);
      await db.query("insert into md_pos_staff values($1)", [user]);
      await db.query(
        "insert into md_pos_employees(id,user_id,name,role,store_ids) values($1,$1,$2,$2,$3)",
        [user, role, [store]],
      );
    }
    await as(owner);
    await mutation("pos_mutate_027", "master", {
      id: supplier,
      kind: "suppliers",
      name: "Supplier Uji Koneksi",
    });
    await mutation("pos_mutate_027", "product_save", {
      id: product,
      name: "Air Uji Koneksi",
      sku: "WIFI-TEST-WATER",
      barcode,
      itemType: "direct",
      stockUnit: "pcs",
      category: "Minuman",
      salePrice,
    });
    await mutation("pos_warehouse_mutate", "receipt_plan_save", {
      id: plan,
      storeId: store,
      supplierId: supplier,
      date: day,
      invoiceNo: "WIFI-FIXTURE-001",
      shippingCost: 0,
      lines: [{ productId: product, purchaseCost: 200000, expectedQty: 100 }],
    });
    await mutation("pos_warehouse_mutate", "receipt_quantity", {
      id: id(),
      planId: plan,
      expectedSessionRevision: 0,
      productId: product,
      qty: 100,
    });
    await mutation("pos_warehouse_mutate", "receipt_finish", {
      id: id(),
      planId: plan,
      expectedSessionRevision: 1,
      confirmed: true,
    });
    if (lineDiscounts) {
      if (!checkoutOutbox) {
        await db.exec(fs.readFileSync("database/line-discounts-146.sql", "utf8"));
        await db.exec(fs.readFileSync("database/per-kg-discounts-148.sql", "utf8"));
      }
      await mutation("pos_mutate_027", "discount_save", {
        id: id(),
        storeId: store,
        date: day,
        discountId: id(),
        name: "Wrap timbang",
        kind: "per_kg",
        value: 10000,
        expectedVersion: 0,
        active: true,
      });
      const fruit = (
        await db.query(
          "select id from md_pos_products where stock_unit='kg_butir' order by sku limit 1",
        )
      ).rows[0].id;
      await db.query(
        "update md_pos_products set barcode='9786',price_kg=135000 where id=$1",
        [fruit],
      );
      const fruitPlan = id();
      await mutation("pos_warehouse_mutate", "receipt_plan_save", {
        id: fruitPlan,
        storeId: store,
        supplierId: supplier,
        date: day,
        invoiceNo: "WIFI-WEIGHT-001",
        shippingCost: 0,
        lines: [
          {
            productId: fruit,
            expectedKg: 3.412,
            expectedPieces: 1,
            purchaseCost: 170600,
          },
        ],
      });
      await mutation("pos_warehouse_mutate", "receipt_scan", {
        id: id(),
        planId: fruitPlan,
        expectedSessionRevision: 0,
        barcode: weightBarcode,
      });
      await mutation("pos_warehouse_mutate", "receipt_finish", {
        id: id(),
        planId: fruitPlan,
        expectedSessionRevision: 1,
        confirmed: true,
      });
      for (const [name, active] of [
        ["Promo kasir", true],
        ["Promo lama", false],
      ])
        await mutation("pos_mutate_027", "discount_save", {
          id: id(),
          storeId: store,
          date: day,
          discountId: id(),
          name,
          kind: "amount",
          value: 2500,
          active,
          expectedVersion: 0,
        });
    }
    await as(cashier);
    await mutation("pos_cashier_shift_mutate", "cashier_shift_open", {
      id: id(),
      storeId: store,
      openingCash: 0,
    });
    if (secondCashier) {
      await as(secondCashier);
      await mutation("pos_cashier_shift_mutate", "cashier_shift_open", {
        id: id(),
        storeId: store,
        openingCash: 0,
      });
    }

    let epoch = null;
    if (operationEpoch) {
      if (!checkoutOutbox)
        for (const name of ["stock-opname-141", "operation-epoch-142"])
          await db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
      epoch = id();
      await db.query(
        "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
        [epoch],
      );
    }
    let checkoutEnabled = checkoutOutbox && !deferCheckoutUpgrade;
    if (checkoutEnabled)
      await db.exec(fs.readFileSync("database/checkout-outbox-149.sql", "utf8"));
    if (cashRounding) {
      if (!checkoutEnabled) throw Error("Cash rounding fixture requires checkout 149");
      for (const name of [
        "void-owner-approval-150",
        "receipt-finish-performance-151",
        "void-stock-correction-152",
      ])
        await db.exec(fs.readFileSync(`database/${name}.sql`, "utf8"));
      if (!deferCashRoundingUpgrade)
        await db.exec(fs.readFileSync("database/cash-rounding-down500-153.sql", "utf8"));
    }
    if (checkoutOnline) {
      for (const name of [
        "read-performance-154",
        "supply-read-performance-155",
        "read-memory-156",
        "wholesale-branch-stock-157",
        "wholesale-branch-repair-158",
        "attendance-read-access-159",
        "checkout-device-proof-160",
      ])
        await db.exec(fs.readFileSync("database/" + name + ".sql", "utf8"));
    }
    const loginUser = loginRole === "owner" ? owner : cashier;
    await as(loginUser);
    const control = {
      drop: "",
      failReads: false,
      holdCheckouts: false,
      rejectCheckout: "",
    };
    const checkoutWaiters = new Set();
    const releaseCheckouts = () => {
      control.holdCheckouts = false;
      for (const resume of checkoutWaiters) resume();
      checkoutWaiters.clear();
    };
    const calls = [];
    const errors = [];
    let origin = "";
    let serial = Promise.resolve();
    const queue = (work) => {
      const result = serial.then(work);
      serial = result.catch(() => {});
      return result;
    };
    const token = (user = loginUser) => ({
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
          return json({ configured: true, url: origin, key: "local-fixture" });
        if (["/api/pos-login", "/auth/v1/token"].includes(url.pathname)) {
          if (!checkoutOnline) return json(token());
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          return json(
            token(
              body.identifier === "cashier2" || body.refresh_token === secondCashier
                ? secondCashier
                : loginUser,
            ),
          );
        }
        if (url.pathname.startsWith("/rest/v1/rpc/")) {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const rpc = url.pathname.split("/").at(-1);
          const call = { rpc, action: body.action, payload: body.payload };
          calls.push(call);
          if (rpc === "pos_read" && control.failReads) return req.socket.destroy();
          if (rpc === "pos_product_photos") return json([]);
          if (rpc === "pos_store_logo") return json({ logo: null });
          if (body.action === "order_create" && control.holdCheckouts)
            await new Promise((resolve) => checkoutWaiters.add(resolve));
          if (body.action === "order_create" && control.rejectCheckout)
            return json({ message: control.rejectCheckout, code: "P0001" }, 400);
          // Chromium can transparently retry a broken socket. Keep the outage
          // active until the test restores it, including those same-ID attempts.
          const dropping = body.action === "order_create" ? control.drop : "";
          if (dropping === "before") return req.socket.destroy();
          const result = await queue(async () => {
            if (checkoutOnline) {
              const user = String(req.headers.authorization || "").replace(
                /^Bearer /i,
                "",
              );
              if (![loginUser, secondCashier].includes(user))
                throw Error("Invalid fixture session");
              await as(user);
            }
            if (rpc === "pos_read")
              return (await db.query("select public.pos_read() s")).rows[0].s;
            if (
              [
                "pos_mutate_027",
                "pos_cashier_shift_mutate",
                ...(checkoutEnabled
                  ? ["pos_checkout_commit", "pos_checkout_terminal_mutate"]
                  : []),
              ].includes(rpc)
            )
              return mutation(rpc, body.action, body.payload);
            if (rpc === "pos_payment_settings_save")
              return (
                await db.query("select public.pos_payment_settings_save($1::jsonb) s", [
                  JSON.stringify(body.payload),
                ])
              ).rows[0].s;
            if (rpc === "pos_cashier_shifts_read")
              return (
                await db.query("select public.pos_cashier_shifts_read($1::jsonb) s", [
                  JSON.stringify(body.filters || {}),
                ])
              ).rows[0].s;
            throw Error(`Unexpected fixture RPC ${rpc}`);
          });
          if (dropping === "after") return req.socket.destroy();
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
        res.end(
          staticAsset?.(path.relative(path.join(root, "dist"), file)) ??
            fs.readFileSync(file),
        );
      } catch (error) {
        errors.push(error.message);
        if (!res.destroyed && !res.headersSent)
          json({ message: error.message, code: error.code || "P0001" }, 400);
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    return {
      origin,
      barcode,
      weightBarcode,
      cashier,
      secondCashier,
      store,
      product,
      control,
      calls,
      errors,
      epoch,
      releaseCheckouts,
      async setUnitQuantity(quantity) {
        if (!checkoutOnline) throw Error("Online checkout fixture is disabled");
        return queue(() =>
          db.query(
            "update md_pos_unit_lots set qty=$1 where store_id=$2 and product_id=$3",
            [quantity, store, product],
          ),
        );
      },
      async applyCheckoutUpgrade() {
        if (!checkoutOutbox) throw Error("Checkout upgrade fixture is disabled");
        return queue(async () => {
          await db.exec(fs.readFileSync("database/checkout-outbox-149.sql", "utf8"));
          checkoutEnabled = true;
        });
      },
      async applyCashRoundingUpgrade() {
        if (!cashRounding) throw Error("Cash rounding fixture is disabled");
        return queue(() =>
          db.exec(fs.readFileSync("database/cash-rounding-down500-153.sql", "utf8")),
        );
      },
      async cashSnapshot() {
        return queue(async () => {
          const orders = (
            await db.query(
              `select id, subtotal::float8, total::float8, paid::float8, payment,
                coalesce((to_jsonb(o)->>'cash_rounding')::numeric,0)::float8 cash_rounding,
                to_jsonb(o)->>'cash_rounding_rule' cash_rounding_rule
               from md_pos_order_runs o where store_id=$1 order by created_at,id`,
              [store],
            )
          ).rows;
          const shift = (
            await db.query(
              "select public.pos_shift_json(id) s from md_pos_cashier_shifts where cashier_id=$1 and closed_at is null",
              [cashier],
            )
          ).rows[0]?.s;
          return { orders, shift };
        });
      },
      async rotateEpoch() {
        if (!operationEpoch) throw Error("Epoch fixture is disabled");
        return queue(async () => {
          epoch = id();
          await db.query(
            "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
            [epoch],
          );
          return epoch;
        });
      },
      async snapshot() {
        return queue(async () => {
          const { rows } = await db.query(
            `select
              (select count(*)::int from md_pos_order_runs where store_id=$1) orders,
              (select count(*)::int from md_pos_events where action='order_create' and store_id=$1) events,
              (select count(*)::int from md_pos_money_journal where category='sale' and store_id=$1) payments,
              (select count(*)::int from md_pos_cashier_shift_entries where source_kind='order' and kind='sale') entries,
              (select sum(revenue)::float8 from md_pos_money_journal where category='sale' and store_id=$1) revenue,
              (select sum(qty)::float8 from md_pos_unit_lots where store_id=$1 and product_id=$2) quantity`,
            [store, product],
          );
          return { ...rows[0], revenue: rows[0].revenue || 0 };
        });
      },
      async close() {
        releaseCheckouts();
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        await serial;
        await db.close();
      },
    };
  } catch (error) {
    server?.closeAllConnections();
    server?.close();
    await db.close();
    throw error;
  }
}
