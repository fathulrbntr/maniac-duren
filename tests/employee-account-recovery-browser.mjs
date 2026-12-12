import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomUUID as id } from "node:crypto";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { stockOpnameDatabase } from "./helpers/stock-opname-db.mjs";
import { openSidebar } from "./helpers/browser-sidebar.mjs";

const require = createRequire(import.meta.url);
const accounts = require("../pos/server/pos-employee.js");
const login = require("../pos/server/pos-login.js");
const fixture = await stockOpnameDatabase({ seed: false });
const { db, owner, store } = fixture;
const root = process.cwd(),
  errors = [],
  calls = [],
  passwords = new Map([[owner, "owner-fixture-password"]]),
  epoch = id(),
  envKeys = [
    "POS_SUPABASE_URL",
    "POS_SUPABASE_PUBLISHABLE_KEY",
    "POS_SUPABASE_SERVICE_ROLE_KEY",
  ],
  previousEnv = envKeys.map((key) => process.env[key]);
let server,
  browser,
  page,
  origin = "",
  failNextLink = false,
  authCreates = 0,
  authUpdates = 0,
  serial = Promise.resolve();
const queue = (work) => {
  const operation = serial.then(work);
  serial = operation.catch(() => {});
  return operation;
};
const token = (user) => ({
  access_token: user,
  refresh_token: user,
  expires_in: 3600,
  user: { id: user },
});

try {
  await db.exec(fs.readFileSync("database/operation-epoch-142.sql", "utf8"));
  await db.exec("alter table auth.users add column raw_app_meta_data jsonb");
  await db.query(
    "update md_supply.operation_epoch set epoch=$1,reset_at=now() where singleton",
    [epoch],
  );
  await db.query("update auth.users set email='owner@employee.fixture' where id=$1", [
    owner,
  ]);
  await db.query(
    "update md_pos_employees set email='owner@employee.fixture',username='owner' where user_id=$1",
    [owner],
  );
  await fixture.as(owner);
  await assert.rejects(
    db.query("select public.pos_mutate('employee_link',$1::jsonb)", [
      JSON.stringify({ id: id(), employeeId: id(), userId: id() }),
    ]),
    (error) => error.code === "P0142" && /sudah direset/.test(error.message),
    "The real reset fence must reject the original account-link payload",
  );

  // Serve the shipped UI and both real account/login handlers. Only the Auth
  // provider is a local stand-in; identity, permissions, links and epochs use SQL.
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
      let body = {};
      if (["POST", "PUT"].includes(req.method)) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      }
      if (url.pathname === "/api/pos-config")
        return json({ configured: true, url: origin, key: "account-public-fixture" });
      if (["/api/pos-employee", "/api/pos-login"].includes(url.pathname)) {
        req.body = body;
        res.status = (status) => {
          res.statusCode = status;
          return res;
        };
        res.json = (value) => json(value, res.statusCode);
        return await (url.pathname === "/api/pos-employee" ? accounts : login)(req, res);
      }
      if (url.pathname === "/auth/v1/token") {
        const user = await queue(async () =>
          body.refresh_token
            ? { id: body.refresh_token }
            : fixture.one("select id from auth.users where email=$1", [body.email]),
        );
        if (!user || (!body.refresh_token && passwords.get(user.id) !== body.password))
          return json({ error: "invalid credentials" }, 400);
        return json(token(user.id));
      }
      if (url.pathname.startsWith("/auth/v1/admin/users")) {
        assert.equal(req.headers.authorization, "Bearer account-private-fixture");
        const userId = req.method === "POST" ? id() : url.pathname.split("/").at(-1);
        if (req.method === "POST") {
          authCreates++;
          await queue(() =>
            db.query("insert into auth.users values($1,$2,$3::jsonb)", [
              userId,
              body.email,
              JSON.stringify(body.app_metadata),
            ]),
          );
        } else authUpdates++;
        passwords.set(userId, body.password);
        return json({ id: userId });
      }
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const rpc = url.pathname.split("/").at(-1);
        if (rpc === "pos_product_photos") return json([]);
        if (rpc === "pos_store_logo") return json({ logo: null });
        calls.push({ rpc, action: body.action, payload: body.payload });
        if (body.action === "employee_link" && failNextLink) {
          failNextLink = false;
          return json({ message: "Koneksi akun uji terputus." }, 503);
        }
        const result = await queue(async () => {
          const actor = req.headers.authorization?.replace(/^Bearer /, "");
          if (actor !== "account-private-fixture") await fixture.as(actor || "");
          if (rpc === "pos_read") return fixture.read();
          if (["pos_mutate", "pos_mutate_027"].includes(rpc))
            return (
              await fixture.one(`select public.${rpc}($1,$2::jsonb) s`, [
                body.action,
                JSON.stringify(body.payload),
              ])
            ).s;
          const argumentsByRpc = {
            pos_account_target: body.employee_id,
            pos_login_identity: body.identifier,
            pos_login_throttle: body.bucket,
          };
          if (Object.hasOwn(argumentsByRpc, rpc))
            return (
              await fixture.one(`select public.${rpc}($1) s`, [argumentsByRpc[rpc]])
            ).s;
          throw Error("Unexpected employee-account RPC " + rpc);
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
            : file.endsWith(".woff2")
              ? "font/woff2"
              : file.endsWith(".webmanifest")
                ? "application/manifest+json"
                : "image/png";
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(fs.readFileSync(file));
    } catch (error) {
      errors.push(error.message);
      if (!res.headersSent)
        json({ message: error.message, code: error.code || "P0001" }, 400);
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  process.env.POS_SUPABASE_URL = origin;
  process.env.POS_SUPABASE_PUBLISHABLE_KEY = "account-public-fixture";
  process.env.POS_SUPABASE_SERVICE_ROLE_KEY = "account-private-fixture";
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  const ownerContext = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  page = await ownerContext.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  const signIn = async (target, identifier, password) => {
    await target.goto(origin + "/pos/");
    await target.locator("#login-form").waitFor({ state: "visible" });
    await target.locator("[name=identifier]").fill(identifier);
    await target.locator("[name=password]").fill(password);
    await target.locator("#login-form [type=submit]").click();
    await target.locator("#pos-main").waitFor({ state: "visible" });
  };
  await signIn(page, "owner", "owner-fixture-password");
  await openSidebar(page);
  await page.locator('[data-workspace="backoffice"]').click();
  await openSidebar(page);
  const employees = page.locator('#pos-navigation [data-view="employees"]');
  const group = employees.locator("xpath=ancestor::details");
  if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  await employees.click();
  await page.locator("[data-employee-new]").waitFor();

  const create = async (username) => {
    await page.locator("[data-employee-new]").click();
    const dialog = page.locator("dialog[open]:has([name=username])");
    await dialog.locator("[name=username]").fill(username);
    await dialog.locator("[name=name]").fill("Karyawan " + username);
    await dialog.locator("[name=email]").fill(username + "@employee.fixture");
    await dialog.locator("[name=role]").selectOption("cashier");
    await dialog.locator(`[name=storeIds][value="${store}"]`).check();
    await dialog.locator('[name=permissions][value="produce"]').check();
    await dialog.locator("[name=initialPassword]").fill("initial-fixture-password");
    await dialog.locator('button[type="submit"]').click();
    return dialog;
  };
  const employee = (username) =>
    queue(() =>
      fixture.one("select * from md_pos_employees where username=$1", [username]),
    );
  const confirmFreshLogin = async (username, password, userId) => {
    const context = await browser.newContext();
    const fresh = await context.newPage();
    fresh.on("pageerror", (error) => errors.push(error.message));
    try {
      await signIn(fresh, username, password);
      assert.equal(
        await fresh.evaluate(
          (origin) =>
            JSON.parse(localStorage.getItem("maniac-pos-session-v1:" + origin)).userId,
          origin,
        ),
        userId,
      );
      assert.match(await fresh.locator("#pos-main").innerText(), /Karyawan/);
    } finally {
      await context.close();
    }
  };

  const normal = await create("account.success");
  await normal.waitFor({ state: "hidden" });
  const created = await employee("account.success");
  assert(created.user_id);
  assert.equal(authCreates, 1);
  assert.deepEqual(created.store_ids, [store]);
  assert.deepEqual(created.permissions, ["produce"]);
  await confirmFreshLogin("account.success", "initial-fixture-password", created.user_id);

  failNextLink = true;
  const retry = await create("account.retry");
  await retry
    .locator("#form-error")
    .filter({ hasText: "Data karyawan sudah tersimpan. Koneksi akun uji terputus." })
    .waitFor();
  const saved = await employee("account.retry");
  assert.equal(saved.user_id, null);
  assert.equal(authCreates, 2);
  const beforeLogin = await fetch(origin + "/api/pos-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: "account.retry",
      password: "initial-fixture-password",
    }),
  });
  assert.equal(beforeLogin.status, 401, "An unlinked Auth user must not enter POS");
  assert(await retry.locator("[name=name]").isDisabled());
  assert(await retry.locator("[name=initialPassword]").isEnabled());
  await retry.locator("[name=initialPassword]").fill("retried-fixture-password");
  await retry.getByRole("button", { name: "Coba lagi", exact: true }).click();
  await retry.waitFor({ state: "hidden" });
  const recovered = await employee("account.retry");
  assert.equal(recovered.id, saved.id);
  assert(recovered.user_id);
  assert.equal(authCreates, 2, "Retry must reuse the first Auth account");
  assert.equal(authUpdates, 0, "Account-create retries must never reset a password");
  const saves = calls.filter(
    (call) => call.action === "employee_save" && call.payload.employeeId === saved.id,
  );
  assert.equal(saves.length, 1, "Retry must not save a second employee record");
  const links = calls.filter(
    (call) => call.action === "employee_link" && call.payload.employeeId === saved.id,
  );
  assert.equal(links.length, 2);
  assert.deepEqual(links[0].payload, links[1].payload);
  assert.equal(links[1].payload.dataEpoch, epoch);
  assert.equal(links[1].payload.userId, recovered.user_id);
  const changedPasswordLogin = await fetch(origin + "/api/pos-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      identifier: "account.retry",
      password: "retried-fixture-password",
    }),
  });
  assert.equal(
    changedPasswordLogin.status,
    401,
    "Changing the create retry must not replace the existing Auth password",
  );
  await confirmFreshLogin("account.retry", "initial-fixture-password", recovered.user_id);
  assert.deepEqual(errors, []);
  console.log(
    "PASS real UI/account/login with active SQL reset fence: new account login, partial-save retry, owned Auth reuse, stable link ID and preserved password.",
  );
} finally {
  await browser?.close();
  server?.closeAllConnections();
  if (server) await new Promise((resolve) => server.close(resolve));
  await serial;
  await db.close();
  envKeys.forEach((key, index) => {
    if (previousEnv[index] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[index];
  });
}
