import assert from "node:assert/strict";
import { test } from "node:test";
import { gpuStep, parseRequest, roomUsd, run, runInSandbox, UNTRUSTED_CODE } from "../agent.mjs";

// --- mocks: no network, no real keys ---
class LimitErr extends Error { constructor() { super("limit"); this.code = "key_limit_reached"; } }
const isLimitError = (e) => e instanceof LimitErr;
const shownPrice = (q) => ({ shownHourlyMicros: q.totalHourlyMicros });

function fakeSandbox({ stdout = '{"gpu_hours":0.5,"note":"x"}\n', fail = false } = {}) {
  const log = { created: [], written: [], ran: [], killed: 0 };
  return {
    log,
    Sandbox: {
      create: async (opts) => {
        log.created.push(opts);
        return {
          files: { write: async (p, c) => { log.written.push([p, c]); } },
          commands: { run: async (cmd, o) => { log.ran.push([cmd, o]); if (fail) throw Object.assign(new Error("exit"), { name: "CommandExitError", exitCode: 1 }); return { stdout, stderr: "", exitCode: 0 }; } },
          kill: async () => { log.killed++; return true; },
        };
      },
    },
  };
}
const limit = (usedUsd, limitUsd) => ({
  known: true, limitUsd, usedUsd, leftUsd: limitUsd === null ? null : Math.max(limitUsd - usedUsd, 0), reached: limitUsd === null ? null : usedUsd >= limitUsd,
});
function fakeApidly({ key = limit(1, 10), member = { known: false }, hourly = "0.80", blockers = [], createError, saved = true, rulesError } = {}) {
  const calls = { status: 0, estimate: 0, create: [], rules: [], stopped: [] };
  return {
    calls,
    getSpendStatus: async () => { calls.status++; return { key: { monthlyLimit: key }, member: { monthlyLimit: member } }; },
    plans: { list: async () => ({ plans: [{ id: "plan_1" }] }) },
    templates: { list: async () => ({ templates: [{ id: "tpl_1", slug: "pytorch" }] }) },
    servers: {
      estimate: async () => { calls.estimate++; return { quote: { totalHourlyUsd: hourly, totalHourlyMicros: String(Number(hourly) * 1e6), blockers } }; },
      // The real API answers 400 without these four fields.
      create: async (b) => {
        calls.create.push(b);
        for (const f of ["planId", "templateId", "label", "diskGb"]) if (b[f] === undefined) throw Object.assign(new Error(`${f} is required`), { code: "validation_error" });
        if (createError) throw createError;
        return { server: { id: "ins_1" }, automation: { saved } };
      },
      setAutomation: async (id, rules) => { calls.rules.push([id, rules]); if (rulesError) throw rulesError; return { rules }; },
      stop: async (id) => { calls.stopped.push(id); return { server: { id } }; },
    },
  };
}
const tasks = (n) => Array.from({ length: n }, (_, i) => ({ name: `t${i + 1}`, code: UNTRUSTED_CODE }));
const base = (fs, ap, extra = {}) => ({ Sandbox: fs.Sandbox, apidly: ap, isLimitError, shownPrice, log: () => {}, e2bKey: "e2b_test", ...extra });

test("the sandbox gets a timeout, no env (no Apidly key inside), and is always killed", async () => {
  const fs = fakeSandbox();
  const r = await runInSandbox(fs.Sandbox, UNTRUSTED_CODE, { apiKey: "e2b_test" });
  assert.equal(r.ok, true);
  assert.equal(fs.log.created[0].timeoutMs, 60_000);
  assert.equal("envs" in fs.log.created[0], false);
  assert.equal(fs.log.ran[0][1].timeoutMs, 30_000);
  assert.equal(fs.log.killed, 1);
});

test("a failing command is reported and the sandbox is still killed", async () => {
  const fs = fakeSandbox({ fail: true });
  const r = await runInSandbox(fs.Sandbox, "boom");
  assert.equal(r.ok, false);
  assert.match(r.error, /CommandExitError \(exit 1\)/);
  assert.equal(fs.log.killed, 1);
});

test("parseRequest accepts one sane JSON line and refuses everything else", () => {
  assert.deepEqual(parseRequest('log\n{"gpu_hours":0.5,"note":"n"}\n'), { gpuHours: 0.5, note: "n" });
  for (const bad of ["", "not json", '{"gpu_hours":-1}', '{"gpu_hours":50}', '{"gpu_hours":"x"}']) assert.equal(parseRequest(bad), null);
});

test("roomUsd takes the smaller of key and member, null without a limit, undefined when unreadable", () => {
  assert.equal(roomUsd({ key: { monthlyLimit: limit(1, 10) }, member: { monthlyLimit: limit(8, 10) } }), 2);
  assert.equal(roomUsd({ key: { monthlyLimit: limit(1, null) }, member: { monthlyLimit: { known: false } } }), null);
  assert.equal(roomUsd({ key: { monthlyLimit: { known: false } } }), undefined);
});

test("room left: quotes, launches at the shown price with automation rules", async () => {
  const ap = fakeApidly();
  const out = await run({ ...base(fakeSandbox(), ap), tasks: tasks(1), launch: true });
  assert.deepEqual(out, [{ task: "t1", outcome: "launched" }]);
  assert.equal(ap.calls.status, 1);
  assert.equal(ap.calls.create[0].shownHourlyMicros, "800000");
  assert.equal(ap.calls.create[0].automation.maxRuntimeHours, 1);
});

test("room: a member limit counts when the key has none", () => {
  assert.equal(roomUsd({ key: { monthlyLimit: limit(1, null) }, member: { monthlyLimit: limit(8, 10) } }), 2);
});

test("blockers are { code, message } objects and are named by code", async () => {
  const ap = fakeApidly({ blockers: [{ code: "insufficient_balance", message: "Add credit." }] });
  const r = await gpuStep(ap, { gpuHours: 0.5 }, { launch: true, isLimitError, shownPrice });
  assert.match(r.message, /insufficient_balance/);
  assert.equal(ap.calls.create.length, 0);
});

test("a tiny GPU request still gets a spend cap the API accepts (10 cents or more)", async () => {
  const ap = fakeApidly();
  await gpuStep(ap, { gpuHours: 0.01 }, { launch: true, isLimitError, shownPrice });
  assert.equal(ap.calls.create[0].automation.spendCapCents, 10);
});

test("rules that were not saved are set afterwards; when that fails the server is stopped", async () => {
  const ap = fakeApidly({ saved: false });
  const r = await gpuStep(ap, { gpuHours: 0.5 }, { launch: true, isLimitError, shownPrice });
  assert.equal(r.done, true);
  assert.equal(ap.calls.rules.length, 1);
  const bad = fakeApidly({ saved: false, rulesError: new Error("403") });
  const r2 = await gpuStep(bad, { gpuHours: 0.5 }, { launch: true, isLimitError, shownPrice });
  assert.deepEqual([r2.done, r2.stop, bad.calls.stopped], [false, true, ["ins_1"]]);
});

test("without --launch nothing is created", async () => {
  const ap = fakeApidly();
  const out = await run({ ...base(fakeSandbox(), ap), tasks: tasks(1) });
  assert.equal(out[0].outcome, "skipped");
  assert.equal(ap.calls.create.length, 0);
});

test("limit already reached: stops before any quote or launch, later tasks never run", async () => {
  const ap = fakeApidly({ key: limit(10, 10) });
  const fs = fakeSandbox();
  const out = await run({ ...base(fs, ap), tasks: tasks(3), launch: true });
  assert.deepEqual(out, [{ task: "t1", outcome: "stopped" }]);
  assert.equal(ap.calls.estimate, 0);
  assert.equal(fs.log.created.length, 1);
});

test("worst case above the room left: stops and asks a person", async () => {
  const ap = fakeApidly({ key: limit(9.5, 10) });
  const out = await run({ ...base(fakeSandbox(), ap), tasks: tasks(2), launch: true });
  assert.deepEqual(out, [{ task: "t1", outcome: "stopped" }]);
  assert.equal(ap.calls.create.length, 0);
});

test("a limit refusal at launch is final: no retry, run ends", async () => {
  const ap = fakeApidly({ createError: new LimitErr() });
  const out = await run({ ...base(fakeSandbox(), ap), tasks: tasks(3), launch: true });
  assert.deepEqual(out, [{ task: "t1", outcome: "stopped" }]);
  assert.equal(ap.calls.create.length, 1);
});

test("other errors are not swallowed", async () => {
  const ap = fakeApidly({ createError: new Error("boom") });
  await assert.rejects(run({ ...base(fakeSandbox(), ap), tasks: tasks(1), launch: true }), /boom/);
});

test("code that asks for nothing valid never reaches Apidly", async () => {
  const ap = fakeApidly();
  const out = await run({ ...base(fakeSandbox({ stdout: "hello" }), ap), tasks: tasks(1), launch: true });
  assert.equal(out[0].outcome, "no_request");
  assert.equal(ap.calls.status, 0);
});

test("a failed sandbox step skips the task and the loop goes on", async () => {
  const ap = fakeApidly();
  const out = await run({ ...base(fakeSandbox({ fail: true }), ap), tasks: tasks(2), launch: true });
  assert.deepEqual(out.map((o) => o.outcome), ["sandbox_failed", "sandbox_failed"]);
  assert.equal(ap.calls.status, 0);
});

test("gpuStep: unreadable limit means no launch", async () => {
  const ap = fakeApidly({ key: { known: false } });
  const r = await gpuStep(ap, { gpuHours: 0.5 }, { launch: true, isLimitError, shownPrice });
  assert.equal(r.stop, true);
  assert.equal(ap.calls.create.length, 0);
});
