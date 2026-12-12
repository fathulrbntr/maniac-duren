import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createLiveReadCoordinator } from "../pos/sistem/live-data.mjs";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const app = readFileSync(new URL("../pos/app.js", import.meta.url), "utf8");
const refreshSource = app.slice(
  app.indexOf("async function refresh()"),
  app.indexOf("\nasync function mutate("),
);
const connectionSource = app.slice(
  app.indexOf("async function checkConnection()"),
  app.indexOf("\nfunction showResetRetryArchive("),
);
const manualStart = app.indexOf("  refreshButton.onclick = async () => {");
const manualSource = app.slice(
  manualStart,
  app.indexOf("\n  const shiftContext =", manualStart),
);
const pollSource = app.slice(app.indexOf("setInterval(async () => {"));
const build = new Function(
  "env",
  `const {liveReads,request,captureServerRead,accept,reconcilePendingOperation,reportEvents,performance,config}=env;
   let stateRevision=0,activeSessionId='session-a',mode='live',busy=false,
       startupBusy=false,connectionCheck=null,connectionChecking=false,
       connectionFailed=false,state={},store='';
   const navigator={onLine:true},updateConnectionBanner=()=>{},refreshVisibleData=()=>{},
     document={hidden:false,querySelector:(selector)=>selector==='#report-result'
       ? {dispatchEvent:(event)=>reportEvents.push(event.detail)}
       : selector==='#batch-results' ? {} : null},checkoutSync=null,
     liveDataViews=new Set(['home','reports']),observeKitchen=()=>{},render=()=>{},pendingRetry=()=>null;
   let polling=null,verifiedPoll=null,manualRefreshPending=false,manualRefreshRevision=0,nextPreparationPoll=0,view='home',poll;
   const setInterval=(fn)=>{poll=fn;};
   async function acceptServerState(fresh,read) {
     await accept(fresh,read); state=fresh; stateRevision++; return true;
   }
   ${refreshSource}
   ${connectionSource}
   ${pollSource}
   const refreshButton={isConnected:true,setAttribute(){},removeAttribute(){}};
   const updatePage=()=>true,retryStatus=()=>null,toast=()=>{},hasUnsavedForm=()=>false;
   ${manualSource}
   return {refresh,checkConnection,poll,refreshReport:refreshButton.onclick,
     reports:()=>{view='reports';},
     reportPending:()=>manualRefreshPending,
     pollingSession:()=>polling?.sessionId,
     session:(id)=>{activeSessionId=id;stateRevision++;},
     changed:()=>{stateRevision++;},
     state:()=>state,
     checking:()=>connectionChecking};`,
);
function harness(now = Date.now, config = {}) {
  const calls = [],
    accepted = [],
    reportEvents = [];
  let captures = 0,
    reconciles = 0;
  const api = build({
    liveReads: createLiveReadCoordinator({ now }),
    config,
    performance: { now },
    reportEvents,
    captureServerRead: async () => ({ token: ++captures }),
    request: async (path) => {
      const call = deferred();
      calls.push({ ...call, path });
      return call.promise;
    },
    accept: async (state, read) => accepted.push({ state, read }),
    reconcilePendingOperation: async () => reconciles++,
  });
  return { ...api, calls, accepted, reportEvents, reconciles: () => reconciles };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const snapshot = (id) => ({ me: { id }, products: [], stores: [{ id: "store" }] });

test("a new POS bootstrap can fall back to the original RPC on an older database", async () => {
  const h = harness(Date.now, { readSnapshot: true });
  const pending = h.refresh();
  await tick();
  assert.match(h.calls[0].path, /pos_read_snapshot$/);
  h.calls[0].reject(Object.assign(Error("RPC not found"), { code: "PGRST202" }));
  await tick();
  assert.match(h.calls[1].path, /pos_read$/);
  h.calls[1].resolve(snapshot("owner"));
  assert.equal(await pending, true);
  assert.equal(h.accepted.length, 1);
});

test("Back Office polls skip unchanged snapshots for up to 30s and refresh on a new revision", async () => {
  let now = 0;
  const h = harness(() => now);
  const data = {
    ...snapshot("owner"),
    access: { backoffice: true },
    readRevisionVersion: 166,
  };
  const revisionPath = "/rest/v1/rpc/pos_read_revision",
    fullPath = "/rest/v1/rpc/pos_read",
    snapshotPath = "/rest/v1/rpc/pos_read_snapshot",
    token = "a".repeat(64);
  const next = async (path) => {
    await tick();
    const call = h.calls.shift();
    assert.equal(call?.path, path);
    return call;
  };
  const initial = h.refresh();
  (await next(fullPath)).resolve(data);
  await initial;

  const poll = async (elapsed, fingerprint, readFull) => {
    now += elapsed;
    const pending = h.poll();
    (await next(revisionPath)).resolve(fingerprint);
    if (readFull) (await next(snapshotPath)).resolve(data);
    await pending;
    assert.equal(h.calls.length, 0);
  };
  await poll(5000, token, true);
  await poll(5000, token, false);
  await poll(24999, token, false);
  await poll(1, token, true);
  await poll(5000, "b".repeat(64), true);
  assert.equal(h.accepted.length, 4);
  const manual = h.refresh();
  (await next(snapshotPath)).resolve(data);
  await manual;
  assert.equal(h.accepted.length, 5);
});

test("a revision probe started before an explicit read cannot label the older snapshot", async () => {
  let now = 0;
  const h = harness(() => now);
  const data = {
    ...snapshot("owner"),
    access: { backoffice: true },
    readRevisionVersion: 166,
  };
  let pending = h.refresh();
  await tick();
  h.calls.shift().resolve(data);
  await pending;
  now = 5000;
  const poll = h.poll();
  await tick();
  const probe = h.calls.shift();
  assert.match(probe.path, /pos_read_revision$/);
  pending = h.refresh();
  await tick();
  const manual = h.calls.shift();
  assert.match(manual.path, /pos_read_snapshot$/);
  probe.resolve("a".repeat(64));
  await poll;
  assert.equal(h.calls.length, 0);
  manual.resolve(data);
  await pending;
  now = 10000;
  const retry = h.poll();
  await tick();
  h.calls.shift().resolve("a".repeat(64));
  await tick();
  const full = h.calls.shift();
  assert.match(full?.path, /pos_read_snapshot$/);
  full.resolve(data);
  await retry;
  assert.equal(h.accepted.length, 3);
});

test("manual refresh and connection recovery share one full read and one snapshot token", async () => {
  const h = harness();
  const manual = h.refresh(),
    recovery = h.checkConnection(),
    another = h.refresh();
  await tick();
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve(snapshot("owner"));
  assert.equal(await manual, true);
  await recovery;
  assert.equal(await another, true);
  assert.equal(h.accepted.length, 1, "a snapshot token may only be accepted once");
  assert.equal(h.reconciles(), 1);
});

test("a mutation revision starts a new read and rejects the older in-flight snapshot", async () => {
  const h = harness();
  const old = h.refresh();
  await tick();
  h.changed();
  const fresh = h.refresh();
  await tick();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve(snapshot("after-mutation"));
  assert.equal(await fresh, true);
  h.calls[0].resolve(snapshot("before-mutation"));
  assert.equal(await old, false);
  assert.equal(h.state().me.id, "after-mutation");
  assert.equal(h.accepted.length, 1);
});

for (const oldFinishesFirst of [false, true]) {
  test(`explicit report refresh supersedes a held poll when the old response finishes ${oldFinishesFirst ? "first" : "last"}`, async () => {
    const h = harness();
    h.reports();
    const old = h.poll();
    await tick();
    assert.equal(h.calls.length, 1);
    const fresh = h.refreshReport();
    await tick();
    assert.equal(h.calls.length, 2, "manual report refresh must start a fresh read");
    assert.equal(h.reportPending(), true);

    if (oldFinishesFirst) {
      h.calls[0].resolve(snapshot("old-report"));
      await old;
      assert.deepEqual(h.state(), {}, "old poll cannot publish during manual refresh");
      assert.equal(h.accepted.length, 0);
      assert.equal(h.reportPending(), true);
    }
    h.calls[1].resolve(snapshot("new-report"));
    await fresh;
    assert.equal(h.reportPending(), false);
    if (!oldFinishesFirst) {
      h.calls[0].resolve(snapshot("old-report"));
      await old;
    }
    assert.equal(h.state().me.id, "new-report");
    assert.equal(h.accepted.length, 1, "only the newer snapshot is accepted");
    assert.equal(h.reconciles(), 1);
    assert.deepEqual(h.reportEvents, [], "old poll cannot send report-sync events");
  });
}

test("a new account can recover while the old account read is still in flight", async () => {
  const h = harness();
  const old = h.checkConnection();
  await tick();
  h.session("session-b");
  const fresh = h.checkConnection();
  await tick();
  assert.equal(h.calls.length, 2);
  h.calls[0].resolve(snapshot("old-account"));
  await old;
  assert.equal(h.checking(), true, "old completion cannot dismiss new recovery");
  h.calls[1].resolve(snapshot("new-account"));
  await fresh;
  assert.equal(h.state().me.id, "new-account");
  assert.equal(h.checking(), false);
  assert.equal(h.accepted.length, 1);
});

test("automatic polling in a new account does not wait for the previous account", async () => {
  const h = harness();
  const old = h.poll();
  await tick();
  h.session("session-b");
  const fresh = h.poll();
  await tick();
  assert.equal(h.calls.length, 2);
  assert.equal(h.pollingSession(), "session-b");
  h.calls[0].resolve(snapshot("old-account"));
  await old;
  assert.equal(h.pollingSession(), "session-b");
  h.calls[1].resolve(snapshot("new-account"));
  await fresh;
  assert.equal(h.state().me.id, "new-account");
  assert.equal(h.pollingSession(), undefined);
  assert.equal(h.accepted.length, 1);
});

test("failed automatic reads back off, while explicit retry remains immediate", async () => {
  let clock = 0;
  const reads = createLiveReadCoordinator({ now: () => clock });
  for (const delay of [5000, 10000, 20000, 40000, 60000, 60000]) {
    assert.equal(reads.canPoll("session"), true);
    await assert.rejects(
      reads.run("session", 1, async () => {
        throw Error("statement timeout");
      }),
      /statement timeout/,
    );
    assert.equal(reads.canPoll("session"), false);
    clock += delay - 1;
    assert.equal(reads.canPoll("session"), false);
    clock++;
    assert.equal(reads.canPoll("session"), true);
  }
  await assert.rejects(
    reads.run("session", 1, async () => {
      throw Error("unavailable");
    }),
  );
  assert.equal(reads.canPoll("session"), false);
  assert.equal(
    await reads.run("session", 1, async () => "manual success"),
    "manual success",
  );
  clock += 5000;
  assert.equal(reads.canPoll("session"), true);
});

test("late failure and session reset cannot overwrite a newer read schedule", async () => {
  let clock = 0;
  const reads = createLiveReadCoordinator({ now: () => clock });
  const old = deferred();
  const first = reads.run("session", 1, () => old.promise);
  await reads.run("session", 2, async () => true);
  old.reject(Error("old timeout"));
  await assert.rejects(first);
  clock = 5000;
  assert.equal(reads.canPoll("session"), true);
  const previous = deferred();
  const stale = reads.run("session", 3, () => previous.promise);
  reads.reset();
  await reads.run("session", 3, async () => true);
  previous.reject(Error("closed session"));
  await assert.rejects(stale);
  clock += 5000;
  assert.equal(reads.canPoll("session"), true);
});
