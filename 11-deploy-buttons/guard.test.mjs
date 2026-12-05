import test from "node:test";
import assert from "node:assert/strict";
import { readConfig, evaluate, runCheck } from "./guard.mjs";
import { createServer } from "./server.mjs";

const cfg = (extra = {}) => readConfig({ APIDLY_API_KEY: "apc_live_test", ...extra });
const bal = (o = {}) => ({ balanceUsd: "50.000000", burnPerHourUsd: "0.500000", monthToDateUsd: "10.000000", state: "ok", ...o });

function fakeFetch(routes, calls = []) {
  return async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method ?? "GET"} ${u.pathname}`;
    calls.push({ key, search: u.search, auth: init.headers?.authorization });
    const r = routes[key];
    if (!r) return new Response("{}", { status: 404 });
    return typeof r === "function" ? r(u) : new Response(JSON.stringify(r), { status: 200 });
  };
}

test("config defaults and validation", () => {
  const c = readConfig({});
  assert.equal(c.maxHourlyUsd, 2);
  assert.equal(c.stopEnabled, false);
  assert.equal(c.baseUrl, "https://apidly.com/api/v1");
  assert.throws(() => readConfig({ MAX_HOURLY_USD: "abc" }));
});

test("evaluate flags each limit", () => {
  assert.deepEqual(evaluate(bal(), cfg()), []);
  assert.equal(evaluate(bal({ burnPerHourUsd: "3" }), cfg()).length, 1);
  assert.equal(evaluate(bal({ monthToDateUsd: "101" }), cfg()).length, 1);
  assert.equal(evaluate(bal({ balanceUsd: "4" }), cfg({ MIN_BALANCE_USD: "5" })).length, 1);
});

test("within limits: no list, no stop", async () => {
  const calls = [];
  const r = await runCheck(cfg({ STOP_SERVERS: "true" }), fakeFetch({ "GET /api/v1/balance": { balance: bal() } }, calls));
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => c.key), ["GET /api/v1/balance"]);
  assert.equal(calls[0].auth, "Bearer apc_live_test");
});

test("over limit, report only: nothing is stopped", async () => {
  const calls = [];
  const r = await runCheck(cfg(), fakeFetch({ "GET /api/v1/balance": { balance: bal({ burnPerHourUsd: "9" }) } }, calls));
  assert.equal(r.over.length, 1);
  assert.equal(r.dryRun, true);
  assert.equal(calls.length, 1);
});

test("over limit with STOP_SERVERS: lists running servers (paged) and stops each", async () => {
  const calls = [];
  const routes = {
    "GET /api/v1/balance": { balance: bal({ burnPerHourUsd: "9" }) },
    "GET /api/v1/servers": (u) =>
      new Response(JSON.stringify(u.searchParams.get("cursor")
        ? { servers: [{ id: "ins_b", label: "b" }], nextCursor: null }
        : { servers: [{ id: "ins_a", label: "a" }], nextCursor: "c1" }), { status: 200 }),
    "POST /api/v1/servers/ins_a/stop": { server: {} },
    "POST /api/v1/servers/ins_b/stop": () => new Response('{"error":{"message":"invalid_state"}}', { status: 409 }),
  };
  const r = await runCheck(cfg({ STOP_SERVERS: "true" }), fakeFetch(routes, calls));
  assert.deepEqual(r.stopped.map((s) => s.id), ["ins_a"]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /ins_b.*409/);
  assert.match(calls[1].search, /status=running/);
});

test("missing key and API failure are reported, not thrown", async () => {
  assert.match((await runCheck(readConfig({}), fakeFetch({}))).errors[0], /APIDLY_API_KEY/);
  const r = await runCheck(cfg(), fakeFetch({ "GET /api/v1/balance": () => new Response('{"error":{"message":"bad key"}}', { status: 401 }) }));
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /401: bad key/);
});

test("HTTP: healthz is open, amounts need the token", async () => {
  const c = cfg({ STATUS_TOKEN: "s3cret" });
  const last = { at: "2026-12-04T00:00:00.000Z", ok: true, over: [], stopped: [], errors: [], balance: bal() };
  const srv = createServer(c, () => last);
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const open = await (await fetch(`${base}/status.json`)).json();
    assert.equal(open.balance, undefined);
    const auth = await (await fetch(`${base}/status.json`, { headers: { authorization: "Bearer s3cret" } })).json();
    assert.equal(auth.balance.balanceUsd, "50.000000");
    assert.ok(!(await (await fetch(`${base}/`)).text()).includes("50.000000"));
    assert.ok((await (await fetch(`${base}/?token=s3cret`)).text()).includes("50.000000"));
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  } finally { srv.close(); }
});
