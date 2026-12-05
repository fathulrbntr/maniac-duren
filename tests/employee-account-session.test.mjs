import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSessionManager } from "../pos/sistem/session.mjs";

const app = fs.readFileSync(new URL("../pos/app.js", import.meta.url), "utf8");
const begin = app.indexOf("async function createAccount("),
  end = app.indexOf("\nfunction resetWorkspace(", begin);
assert(begin >= 0 && end > begin, "Exercise the actual account request function");
const build = new Function(
  "env",
  `let {mode,activeSessionId,sessions,request,fetch,AbortSignal}=env;
${app.slice(begin, end)}
return {createAccount:createAccount.bind(null,activeSessionId),setActive:(id,nextMode='live')=>{activeSessionId=id;mode=nextMode}};`,
);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const response = (data = { ok: true }, status = 200) => ({
  ok: status < 400,
  json: async () => data,
});
function fixture({ preflight, send, timeout } = {}) {
  const sent = [],
    targets = [],
    started = deferred(),
    targetStarted = deferred();
  const sessions = createSessionManager({
    url: "https://fixture.invalid",
    key: "fixture-public",
    storage: null,
    locks: null,
    fetcher: () => {
      throw Error("An unexpired fixture session must not refresh");
    },
  });
  const saveSession = (name) =>
    sessions.save({
      user: { id: name },
      access_token: name + "-token",
      refresh_token: name + "-refresh",
      expires_in: 3600,
    });
  const initial = saveSession("original-owner");
  const api = build({
    mode: "live",
    activeSessionId: initial.sessionId,
    sessions,
    AbortSignal: timeout ? { timeout } : AbortSignal,
    request: async (path, body) => {
      targets.push({ path, body });
      targetStarted.resolve();
      return preflight ? preflight() : {};
    },
    fetch: async (url, init) => {
      sent.push({ url, init });
      started.resolve();
      return send ? send(url, init) : response();
    },
  });
  return {
    ...api,
    sent,
    targets,
    sessions,
    started: started.promise,
    targetStarted: targetStarted.promise,
    switchAccount: ({ storageOnly = false } = {}) => {
      const saved = saveSession("next-owner");
      if (!storageOnly) api.setActive(saved.sessionId);
    },
    switchDemo: () => api.setActive(initial.sessionId, "stock-demo"),
  };
}

test("employee create and explicit reset use the authorized session and preserve payload", async () => {
  for (const action of ["create", "reset"]) {
    const h = fixture();
    assert.deepEqual(await h.createAccount("employee-fixture", "test-secret", action), {
      ok: true,
    });
    assert.deepEqual(h.targets, [
      {
        path: "/rest/v1/rpc/pos_account_target",
        body: { employee_id: "employee-fixture" },
      },
    ]);
    assert.equal(h.sent.length, 1);
    const { url, init } = h.sent[0];
    assert.equal(url, "/api/pos-employee");
    assert.equal(init.headers.Authorization, "Bearer original-owner-token");
    assert.deepEqual(JSON.parse(init.body), {
      employeeId: "employee-fixture",
      password: "test-secret",
      action,
    });
    assert(init.signal instanceof AbortSignal);
  }
});

test("employee account requests stop when the preflight belongs to an old session", async () => {
  for (const storageOnly of [false, true]) {
    const gate = deferred();
    const h = fixture({ preflight: () => gate.promise });
    const pending = h.createAccount("employee-fixture", "test-secret");
    await h.targetStarted;
    h.switchAccount({ storageOnly });
    gate.resolve({});
    await assert.rejects(pending, { sessionChanged: true });
    assert.equal(
      h.sent.length,
      0,
      "Never send an old form with the next account's token",
    );
  }
});

test("a callback bound to an old employee page cannot create an account in a new session", async () => {
  const h = fixture();
  h.switchAccount();
  await assert.rejects(h.createAccount("employee-fixture", "test-secret"), {
    sessionChanged: true,
  });
  assert.equal(h.targets.length, 0);
  assert.equal(h.sent.length, 0);
});

test("employee account results and errors are discarded after the account changes", async () => {
  for (const failure of [false, true]) {
    const gate = deferred();
    const h = fixture({ send: () => gate.promise });
    const pending = h.createAccount("employee-fixture", "test-secret");
    await h.started;
    h.switchAccount();
    if (failure) gate.reject(Error("A delayed network failure"));
    else gate.resolve(response());
    await assert.rejects(pending, { sessionChanged: true });
    assert.equal(h.sent.length, 1);
    assert.equal(h.sessions.read().userId, "next-owner");
  }
});

test("employee account parsing cannot publish success after cross-tab logout", async () => {
  const body = deferred(),
    parsing = deferred();
  const h = fixture({
    send: async () => ({
      ok: true,
      json: () => {
        parsing.resolve();
        return body.promise;
      },
    }),
  });
  const pending = h.createAccount("employee-fixture", "test-secret");
  await parsing.promise;
  h.sessions.clear();
  body.resolve({ ok: true });
  await assert.rejects(pending, { sessionChanged: true });
  assert.equal(h.sessions.read(), null);
});

test("employee account creation is fenced when switching to demo during preflight", async () => {
  const gate = deferred();
  const h = fixture({ preflight: () => gate.promise });
  const pending = h.createAccount("employee-fixture", "test-secret");
  await h.targetStarted;
  h.switchDemo();
  gate.resolve({});
  await assert.rejects(pending, { sessionChanged: true });
  assert.equal(h.sent.length, 0);
  await assert.rejects(
    h.createAccount("employee-fixture", "test-secret"),
    /login database/,
  );
});

test("employee request and response-body timeouts remain unconfirmed without automatic retry", async () => {
  for (const duringBody of [false, true]) {
    const controller = new AbortController(),
      waiting = deferred(),
      durations = [];
    const h = fixture({
      timeout: (milliseconds) => {
        durations.push(milliseconds);
        return controller.signal;
      },
      send: async (_url, init) => {
        const wait = () =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(init.signal.reason), {
              once: true,
            });
            waiting.resolve();
          });
        return duringBody ? { ok: true, json: wait } : wait();
      },
    });
    const pending = h.createAccount("employee-fixture", "test-secret");
    await waiting.promise;
    controller.abort(new DOMException("Timed out", "TimeoutError"));
    await assert.rejects(pending, /Status akun belum terkonfirmasi/);
    assert.deepEqual(durations, [45000]);
    assert.equal(h.sent.length, 1);
    assert.equal(h.sessions.read().userId, "original-owner");
  }
});

test("account authorization and response failures remain actionable", async () => {
  const denied = fixture({
    preflight: async () => {
      throw Error("Hak akses ditolak");
    },
  });
  await assert.rejects(
    denied.createAccount("employee-fixture", "test-secret"),
    /Hak akses ditolak/,
  );
  assert.equal(denied.sent.length, 0);
  const serverError = fixture({
    send: async () => response({ error: "Email sudah digunakan akun lain" }, 400),
  });
  await assert.rejects(
    serverError.createAccount("employee-fixture", "test-secret"),
    /Email sudah digunakan/,
  );
  const unreadable = fixture({
    send: async () => ({
      ok: false,
      json: async () => {
        throw new SyntaxError("Unexpected HTML");
      },
    }),
  });
  await assert.rejects(
    unreadable.createAccount("employee-fixture", "test-secret"),
    /Respons akun tidak dapat dibaca/,
  );
});
