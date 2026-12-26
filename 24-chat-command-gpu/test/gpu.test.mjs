import assert from "node:assert/strict";
import { test } from "node:test";
import { APPS, IDLE, MAX_RUNTIME_HOURS, run, settings } from "../gpu.mjs";

class LimitErr extends Error { constructor() { super("limit"); this.code = "key_limit_reached"; } }
const helpers = { isLimitError: (e) => e instanceof LimitErr, shownPrice: (q) => ({ shownHourlyMicros: q.totalHourlyMicros }) };
const cfg = { planId: "plan_1", sshKeyId: "key_1", maxHourlyUsd: 1.5, spendCapUsd: 5 };
const quiet = () => {};

function fake({ servers = [], hourly = "0.90", blockers = [], createError, saved = true, rulesError } = {}) {
  const calls = { create: [], start: [], stop: [], rules: [] };
  return {
    calls,
    templates: { list: async () => ({ templates: Object.keys(APPS).map((slug) => ({ id: `tpl_${slug}`, slug })) }) },
    servers: {
      list: async () => ({ servers }),
      estimate: async () => ({ quote: { totalHourlyUsd: hourly, totalHourlyMicros: String(Number(hourly) * 1e6), blockers } }),
      create: async (b) => { calls.create.push(b); if (createError) throw createError; return { server: { id: "ins_1" }, automation: { saved } }; },
      setAutomation: async (id, rules) => { calls.rules.push([id, rules]); if (rulesError) throw rulesError; return { rules }; },
      start: async (id) => { calls.start.push(id); },
      stop: async (id) => { calls.stop.push(id); },
    },
  };
}

test("an unknown app or command is refused without an Apidly call", async () => {
  const c = fake();
  assert.match(await run(c, "start", "rm -rf", cfg, helpers, quiet), /^Use:/);
  assert.match(await run(c, "destroy", "comfyui", cfg, helpers, quiet), /^Use:/);
  assert.equal(c.calls.create.length, 0);
});

test("start creates one server with stop rules, tag, and the quoted price", async () => {
  const c = fake();
  const text = await run(c, "start", "comfyui", cfg, helpers, quiet);
  assert.match(text, /apidly tunnel ins_1 8188/);
  const [b] = c.calls.create;
  assert.equal(b.planId, "plan_1");
  assert.deepEqual(b.tags, ["chatbot"]);
  assert.equal(b.automation.maxRuntimeHours, MAX_RUNTIME_HOURS);
  assert.deepEqual(b.automation.idle, IDLE);
  assert.equal(b.automation.spendCapCents, 500);
  assert.equal(b.shownHourlyMicros, "900000");
});

test("a stopped server is started again, a running one is left alone", async () => {
  const stopped = fake({ servers: [{ id: "ins_9", label: "chat-ollama", status: "stopped" }] });
  await run(stopped, "start", "ollama", cfg, helpers, quiet);
  assert.deepEqual(stopped.calls.start, ["ins_9"]);
  assert.equal(stopped.calls.create.length, 0);
  const running = fake({ servers: [{ id: "ins_9", label: "chat-ollama", status: "running" }] });
  await run(running, "start", "ollama", cfg, helpers, quiet);
  assert.equal(running.calls.start.length + running.calls.create.length, 0);
});

test("a price above the limit or a blocker starts nothing", async () => {
  const c = fake({ hourly: "2.00" });
  assert.match(await run(c, "start", "comfyui", cfg, helpers, quiet), /^Not started/);
  const d = fake({ blockers: ["balance"] });
  assert.match(await run(d, "start", "comfyui", cfg, helpers, quiet), /^Not started/);
  assert.equal(c.calls.create.length + d.calls.create.length, 0);
});

test("a limit refusal is reported once and never retried", async () => {
  const c = fake({ createError: new LimitErr() });
  const text = await run(c, "start", "comfyui", cfg, helpers, quiet);
  assert.match(text, /Stopped by a limit \(key_limit_reached\)/);
  assert.equal(c.calls.create.length, 1);
});

test("other errors are logged and answered generically", async () => {
  const seen = [];
  const c = fake({ createError: new Error("boom") });
  assert.match(await run(c, "start", "comfyui", cfg, helpers, (m) => seen.push(m)), /nothing was retried/);
  assert.deepEqual(seen, ["boom"]);
});

test("stop and status", async () => {
  const c = fake({ servers: [{ id: "ins_2", label: "chat-comfyui", status: "running" }] });
  assert.match(await run(c, "stop", "comfyui", cfg, helpers, quiet), /stopping/);
  assert.deepEqual(c.calls.stop, ["ins_2"]);
  assert.equal(await run(c, "status", undefined, cfg, helpers, quiet), "chat-comfyui: running");
});

test("settings needs every variable", () => {
  assert.throws(() => settings({}), /GPU_PLAN/);
  assert.equal(settings({ GPU_PLAN: "p", GPU_SSH_KEY: "k", GPU_MAX_HOURLY_USD: "1.5", GPU_SPEND_CAP_USD: "5" }).spendCapUsd, 5);
});

test("rules that Apidly did not store are set afterwards; when that fails the server is stopped", async () => {
  const c = fake({ saved: false });
  assert.match(await run(c, "start", "comfyui", cfg, helpers, quiet), /apidly tunnel ins_1/);
  assert.equal(c.calls.rules.length, 1);
  const bad = fake({ saved: false, rulesError: new Error("403") });
  assert.match(await run(bad, "start", "comfyui", cfg, helpers, quiet), /Not started: the stop rules could not be saved/);
  assert.deepEqual(bad.calls.stop, ["ins_1"]);
});

test("a spend cap under 10 cents is raised to the 10 the API accepts", async () => {
  const c = fake();
  await run(c, "start", "comfyui", { ...cfg, spendCapUsd: 0.05 }, helpers, quiet);
  assert.equal(c.calls.create[0].automation.spendCapCents, 10);
});
