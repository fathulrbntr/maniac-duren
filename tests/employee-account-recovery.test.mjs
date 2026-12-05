import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const accounts = require("../pos/server/pos-employee.js");
const login = require("../pos/server/pos-login.js");
const resetMessage =
  "Data operasional sudah direset. Muat ulang untuk memakai data baru. Pengiriman sebelum reset tetap disimpan di perangkat dan tidak boleh dikirim kembali.";

async function fixture(run) {
  const previousFetch = globalThis.fetch;
  const keys = [
    "POS_SUPABASE_URL",
    "POS_SUPABASE_PUBLISHABLE_KEY",
    "POS_SUPABASE_SERVICE_ROLE_KEY",
  ];
  const previousEnv = keys.map((key) => process.env[key]);
  process.env.POS_SUPABASE_URL = "https://fixture.supabase.co";
  process.env.POS_SUPABASE_PUBLISHABLE_KEY = "public-fixture";
  process.env.POS_SUPABASE_SERVICE_ROLE_KEY = "private-fixture";
  const f = {
    actor: id(),
    epoch: id(),
    employee: {
      id: id(),
      email: "new.employee@test.local",
      username: "new.employee",
      active: true,
      userId: null,
    },
    users: new Map(),
    events: new Map(),
    calls: [],
    denied: false,
  };
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const failure = (message) => response({ message }, 400);
  const linkedUser = () => f.users.get(f.employee.userId);
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    const payload = JSON.parse(options.body);
    f.calls.push({ path, method: options.method, headers: options.headers, payload });
    if (path === "/rest/v1/rpc/pos_account_target") {
      if (f.denied) return failure("Hak akses ditolak");
      if (f.targetOverride) return response(f.targetOverride);
      const user = [...f.users.values()].find((row) => row.email === f.employee.email);
      const owned = user?.app_metadata.employee_id === f.employee.id;
      return response({
        email: f.employee.email,
        linked: !!f.employee.userId,
        userId: f.employee.userId || (owned ? user.id : null),
        active: f.employee.active,
        existingUnrelated: !!user && !owned && !f.employee.userId,
      });
    }
    if (path === "/rest/v1/rpc/pos_read")
      return response(
        f.snapshotOverride || { me: { userId: f.actor }, dataEpoch: f.epoch },
      );
    if (path.startsWith("/auth/v1/admin/users")) {
      assert.equal(options.headers.Authorization, "Bearer private-fixture");
      if (options.method === "PUT") {
        const user = f.users.get(path.split("/").at(-1));
        assert(user, "Password recovery must target an existing owned account");
        user.password = payload.password;
        return response({ id: user.id });
      }
      assert.equal(options.method, "POST");
      assert.equal(
        [...f.users.values()].some((user) => user.email === payload.email),
        false,
        "Recovery must never create a second Auth user",
      );
      const user = { id: id(), ...payload };
      f.users.set(user.id, user);
      if (f.resetDuringCreate) {
        f.resetDuringCreate = false;
        f.epoch = id();
      }
      if (f.loseCreateResponse) {
        f.loseCreateResponse = false;
        throw Error("Koneksi terputus setelah akun Auth dibuat");
      }
      return response({ id: user.id });
    }
    if (path === "/rest/v1/rpc/pos_mutate") {
      assert.equal(options.headers.Authorization, "Bearer owner-fixture");
      assert.equal(options.headers.apikey, "public-fixture");
      assert.equal(payload.action, "employee_link");
      const p = payload.payload;
      if (p.dataEpoch !== f.epoch)
        return response({ code: "P0142", message: resetMessage }, 400);
      if (f.loseLinkRequest) {
        f.loseLinkRequest = false;
        throw Error("Koneksi terputus sebelum tautan akun tersimpan");
      }
      if (f.events.has(p.id)) {
        assert.deepEqual(f.events.get(p.id), p);
        return response({});
      }
      assert.equal(f.employee.userId, null);
      assert.equal(p.employeeId, f.employee.id);
      assert.equal(f.users.get(p.userId)?.app_metadata.employee_id, f.employee.id);
      f.employee.userId = p.userId;
      f.events.set(p.id, p);
      if (f.loseLinkResponse) {
        f.loseLinkResponse = false;
        throw Error("Koneksi terputus setelah tautan akun tersimpan");
      }
      return response({});
    }
    if (path === "/rest/v1/rpc/pos_login_throttle") return response(true);
    if (path === "/rest/v1/rpc/pos_login_identity") {
      const matches = [f.employee.username, f.employee.email].includes(
        payload.identifier,
      );
      const user = linkedUser();
      return response(
        matches && f.employee.active && user
          ? { email: user.email, userId: user.id }
          : null,
      );
    }
    if (path === "/auth/v1/token") {
      const user = linkedUser();
      return user?.password === payload.password && user?.email === payload.email
        ? response({
            access_token: "access-fixture",
            refresh_token: "refresh-fixture",
            expires_in: 3600,
            user: { id: user.id },
          })
        : failure("Invalid login credentials");
    }
    throw Error("Unexpected account endpoint: " + path);
  };
  f.invoke = async (handler, body, authorization = "Bearer owner-fixture") => {
    const res = {
      code: 200,
      setHeader() {},
      status(code) {
        this.code = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    await handler(
      {
        method: "POST",
        body,
        headers: { authorization, "x-forwarded-for": "127.0.0.1" },
      },
      res,
    );
    return res;
  };
  f.create = (password = "initial-password", auth) =>
    f.invoke(accounts, { employeeId: f.employee.id, password }, auth);
  f.login = (password = "initial-password") =>
    f.invoke(login, { identifier: f.employee.username, password });
  f.authWrites = () => f.calls.filter((call) => call.path.includes("/admin/users"));
  f.links = () => f.calls.filter((call) => call.path === "/rest/v1/rpc/pos_mutate");
  try {
    await run(f);
  } finally {
    globalThis.fetch = previousFetch;
    keys.forEach((key, index) => {
      if (previousEnv[index] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[index];
    });
  }
}

test("an existing client creates and logs in a new employee after an operational reset", async () => {
  await fixture(async (f) => {
    assert.equal((await f.login()).code, 401);
    assert.equal((await f.create()).code, 200);
    assert.equal(f.users.size, 1);
    assert.equal(f.events.size, 1);
    const readIndex = f.calls.findIndex((call) => call.path.endsWith("/pos_read"));
    const authIndex = f.calls.findIndex((call) => call.path.includes("/admin/users"));
    assert(readIndex >= 0 && readIndex < authIndex);
    assert.equal(f.calls[readIndex].headers.Authorization, "Bearer owner-fixture");
    assert.equal(f.calls[readIndex].headers.apikey, "public-fixture");
    const link = f.links()[0].payload.payload;
    assert.equal(link.dataEpoch, f.epoch);
    assert.equal(link.userId, f.employee.userId);
    assert.match(link.id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert(!JSON.stringify(link).includes("password"));
    const result = await f.login();
    assert.equal(result.code, 200);
    assert.equal(result.body.user.id, f.employee.userId);
    assert(!JSON.stringify(result.body).includes("private-fixture"));
  });
});

test("a lost Auth create response recovers the owned user without changing its original password", async () => {
  await fixture(async (f) => {
    f.loseCreateResponse = true;
    assert.equal((await f.create()).code, 400);
    assert.equal(f.users.size, 1);
    assert.equal(f.employee.userId, null);
    assert.equal((await f.login()).code, 401);
    assert.equal((await f.create("corrected-password")).code, 200);
    assert.equal(f.users.size, 1);
    assert.equal(f.authWrites().filter((call) => call.method === "POST").length, 1);
    assert.equal(f.authWrites().filter((call) => call.method === "PUT").length, 0);
    assert.equal((await f.login("corrected-password")).code, 401);
    assert.equal((await f.login()).code, 200);
  });
});

test("an interrupted link keeps its operation ID and original password across retries", async () => {
  await fixture(async (f) => {
    f.loseLinkRequest = true;
    assert.equal((await f.create()).code, 400);
    assert.equal(f.events.size, 0);
    assert.equal((await f.create("corrected-password")).code, 200);
    assert.equal(f.events.size, 1);
    assert.deepEqual(f.links()[0].payload, f.links()[1].payload);
    assert.equal(f.authWrites().filter((call) => call.method === "POST").length, 1);
    assert.equal(f.authWrites().filter((call) => call.method === "PUT").length, 0);
    assert.equal((await f.login("corrected-password")).code, 401);
    assert.equal((await f.login()).code, 200);
  });
});

test("concurrent orphan recovery cannot change the original password after another retry links it", async () => {
  await fixture(async (f) => {
    f.loseLinkRequest = true;
    assert.equal((await f.create()).code, 400);
    const results = await Promise.all([
      f.create("different-retry-password-one"),
      f.create("different-retry-password-two"),
    ]);
    assert.deepEqual(
      results.map((result) => result.code),
      [200, 200],
    );
    assert.equal(f.users.size, 1);
    assert.equal(f.events.size, 1);
    assert.equal(f.authWrites().filter((call) => call.method === "POST").length, 1);
    assert.equal(f.authWrites().filter((call) => call.method === "PUT").length, 0);
    assert(
      f
        .links()
        .every((call) => call.payload.payload.id === f.links()[0].payload.payload.id),
    );
    assert.equal((await f.login()).code, 200);
    assert.equal((await f.login("different-retry-password-one")).code, 401);
    assert.equal((await f.login("different-retry-password-two")).code, 401);
  });
});

test("a lost committed link response is reconciled without overwriting a linked account", async () => {
  await fixture(async (f) => {
    f.loseLinkResponse = true;
    assert.equal((await f.create()).code, 400);
    assert.equal(f.events.size, 1);
    const writes = f.authWrites().length;
    assert.equal((await f.create("ignored-on-linked-account")).code, 200);
    assert.equal(f.authWrites().length, writes);
    assert.equal(f.links().length, 1);
    assert.equal(f.events.size, 1);
    assert.equal((await f.login()).code, 200);
    assert.equal((await f.login("ignored-on-linked-account")).code, 401);
  });
});

test("a reset during account creation rejects the captured epoch without refreshing it", async () => {
  await fixture(async (f) => {
    const originalEpoch = f.epoch;
    f.resetDuringCreate = true;
    const result = await f.create();
    assert.equal(result.code, 400);
    assert.equal(result.body.error, resetMessage);
    assert.equal(f.calls.filter((call) => call.path.endsWith("/pos_read")).length, 1);
    assert.equal(f.links().length, 1);
    assert.equal(f.links()[0].payload.payload.dataEpoch, originalEpoch);
    assert.equal(f.employee.userId, null);
    assert.equal(f.events.size, 0);
    assert.equal((await f.create()).code, 200);
    assert.equal(f.users.size, 1);
    assert.equal(f.links()[1].payload.payload.dataEpoch, f.epoch);
    assert.notEqual(f.links()[0].payload.payload.id, f.links()[1].payload.payload.id);
    assert.equal((await f.login()).code, 200);
  });
});

test("creation rejects missing authorization, denied targets, inactive employees and unrelated users before Auth writes", async () => {
  for (const kind of ["unauthenticated", "denied", "inactive", "unrelated"])
    await fixture(async (f) => {
      if (kind === "denied") f.denied = true;
      if (kind === "inactive") f.employee.active = false;
      if (kind === "unrelated") {
        const user = { id: id(), email: f.employee.email, app_metadata: {} };
        f.users.set(user.id, user);
      }
      const result = await f.create(
        "initial-password",
        kind === "unauthenticated" ? "" : undefined,
      );
      assert.equal(result.code, kind === "unauthenticated" ? 401 : 400, kind);
      assert.equal(f.authWrites().length, 0, kind);
      assert.equal(f.links().length, 0, kind);
      assert.equal(
        f.calls.some((call) => call.path.endsWith("/pos_read")),
        false,
        kind,
      );
    });
});

test("missing or malformed epoch/actor snapshots fail before an Auth user is created", async () => {
  for (const kind of ["missing", "invalid-epoch", "missing-actor", "invalid-actor"])
    await fixture(async (f) => {
      f.snapshotOverride = { me: { userId: f.actor }, dataEpoch: f.epoch };
      if (kind === "missing") delete f.snapshotOverride.dataEpoch;
      if (kind === "invalid-epoch") f.snapshotOverride.dataEpoch = "wrong";
      if (kind === "missing-actor") delete f.snapshotOverride.me;
      if (kind === "invalid-actor") f.snapshotOverride.me.userId = "wrong";
      assert.equal((await f.create()).code, 400, kind);
      assert.equal(f.authWrites().length, 0, kind);
      assert.equal(f.links().length, 0, kind);
    });
});

test("malformed account targets cannot direct an Auth update", async () => {
  await fixture(async (f) => {
    f.targetOverride = {
      email: f.employee.email,
      active: true,
      linked: false,
      userId: "../another-account",
    };
    assert.equal((await f.create()).code, 400);
    assert.equal(f.authWrites().length, 0);
  });
});

test("linked password reset still uses the authorized target and updates its password", async () => {
  await fixture(async (f) => {
    assert.equal((await f.create()).code, 200);
    const result = await f.invoke(accounts, {
      employeeId: f.employee.id,
      password: "reset-password",
      action: "reset",
    });
    assert.equal(result.code, 200);
    assert.equal(f.users.size, 1);
    assert.equal(f.events.size, 1);
    assert.equal((await f.login("reset-password")).code, 200);
    assert.equal((await f.login()).code, 401);
  });
});

test("a valid null epoch before the first reset remains supported", async () => {
  await fixture(async (f) => {
    f.epoch = null;
    assert.equal((await f.create()).code, 200);
    assert.equal(f.links()[0].payload.payload.dataEpoch, null);
    assert.equal((await f.login()).code, 200);
  });
});
