// Offline tests: the agent against the mock MCP server (no network, no key). Run: node --test test/agent.test.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Governor, PolicyRefusal } from "../lib/governor.mjs";
import { McpClient } from "../lib/mcp-client.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(readFileSync(join(root, "policy.json"), "utf8"));
const dir = mkdtempSync(join(tmpdir(), "apidly-agent-test-"));
let n = 0;

/** Run the agent offline; returns its exit code, output and audit lines. */
function run(scenario, ...extra) {
  const audit = join(dir, `audit-${++n}.jsonl`);
  const r = spawnSync(process.execPath, [join(root, "agent.mjs"), "--mock", scenario, "--poll-seconds", "0", "--audit", audit, ...extra], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = readFileSync(audit, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return { code: r.status, out: r.stdout + r.stderr, lines, tools: lines.filter((l) => l.type === "tool") };
}
const called = (res, tool) => res.tools.filter((l) => l.tool === tool);
const summary = (res) => res.lines.at(-1);

test("happy path: dry run, approval, capped launch, watch, destroy; every call audited", () => {
  const res = run("happy", "--approve", "yes");
  assert.equal(res.code, 0, res.out);
  const seq = (tool) => called(res, tool)[0].seq;
  assert.ok(seq("quote_launch") < seq("check_launch") && seq("check_launch") < seq("deploy_server"));
  const approval = res.lines.find((l) => l.type === "approval");
  assert.deepEqual([approval.approved, approval.projectedUsd], [true, 0.46]);
  const deploy = called(res, "deploy_server")[0];
  assert.equal(deploy.args.confirm, true);
  assert.equal(deploy.args.maxHourlyUsd, 0.46); // Apidly refuses the launch if the price rose
  assert.deepEqual(deploy.args.automation, { maxRuntimeHours: 1, spendCapCents: 100 }); // Apidly-side auto-stop
  assert.equal(deploy.costUsd, 0.46);
  assert.equal(called(res, "list_plans")[0].costUsd, 0);
  assert.equal(called(res, "destroy_server")[0].ok, true);
  assert.deepEqual([summary(res).type, summary(res).exit, summary(res).approvedBy], ["summary", 0, "cli-flag"]);
  for (const l of res.tools) assert.ok(policy.allowedTools.includes(l.tool));
});

test("approval denied (or no terminal): nothing is launched", () => {
  for (const extra of [["--approve", "no"], []]) {
    const res = run("happy", ...extra);
    assert.equal(res.code, 2, res.out);
    assert.equal(called(res, "deploy_server").length, 0);
    assert.equal(res.lines.find((l) => l.type === "policy" && l.decision === "refused").rule, "human_denied");
  }
});

test("price above the policy: refused after the quote, before any check or launch", () => {
  const res = run("over-hourly", "--approve", "yes");
  assert.equal(res.code, 2);
  assert.equal(called(res, "check_launch").length, 0);
  assert.equal(called(res, "deploy_server").length, 0);
  assert.match(summary(res).reason, /max_hourly/);
});

test("key spending limit reached (Apidly check_launch blocker): nothing is launched", () => {
  const res = run("key-limit", "--approve", "yes");
  assert.equal(res.code, 2);
  assert.equal(called(res, "deploy_server").length, 0);
  assert.match(summary(res).reason, /key_limit_reached/);
});

test("price changed at launch (Apidly price lock): nothing created, nothing to clean up", () => {
  const res = run("price-changed", "--approve", "yes");
  assert.equal(res.code, 2);
  assert.equal(called(res, "deploy_server")[0].error, "price_changed");
  assert.equal(called(res, "destroy_server").length, 0);
});

test("spend overrun: the watchdog stops at the task budget and destroys the server", () => {
  const res = run("overrun", "--approve", "yes", "--work-seconds", "3600");
  assert.equal(res.code, 3, res.out);
  assert.equal(called(res, "destroy_server")[0].ok, true);
  assert.equal(summary(res).spentUsd, 1.04);
  assert.match(summary(res).reason, /task budget reached/);
});

test("launch reviewed first: waits for the request, then runs and cleans up", () => {
  const res = run("review", "--approve", "yes");
  assert.equal(res.code, 0, res.out);
  assert.ok(called(res, "get_server_request").length >= 1);
  assert.equal(called(res, "destroy_server")[0].ok, true);
});

test("failed work command: exit 1 and the server is still destroyed", () => {
  const res = run("happy", "--approve", "yes", "--work-command", "exit 4");
  assert.equal(res.code, 1, res.out);
  assert.equal(called(res, "destroy_server")[0].ok, true);
});

test("rules that Apidly did not store are set on the server afterwards", () => {
  const res = run("rules-unsaved", "--approve", "yes");
  assert.equal(res.code, 0, res.out);
  const set = called(res, "set_server_auto_stop")[0];
  assert.deepEqual([set.args.maxRuntimeHours, set.args.spendCapUsd], [1, 1]);
  assert.equal(called(res, "destroy_server")[0].ok, true);
});

test("rules that were stored are not set again", () => {
  assert.equal(called(run("happy", "--approve", "yes"), "set_server_auto_stop").length, 0);
});

test("the work command gets the server's address from connection.ssh (an object), not [object Object]", () => {
  const res = run("happy", "--approve", "yes", "--work-command", 'test "$APIDLY_SERVER_HOST" = 203.0.113.10 && test "$APIDLY_SERVER_PORT" = 22022 && test "$APIDLY_SERVER_USER" = root && test "$APIDLY_SERVER_SSH" = "ssh -p 22022 root@203.0.113.10"');
  assert.equal(res.code, 0, res.out);
});

test("Ctrl-C while the server starts: stops waiting and destroys the server", async () => {
  const audit = join(dir, "audit-sigint.jsonl");
  const child = spawn(process.execPath, [join(root, "agent.mjs"), "--mock", "happy", "--approve", "yes", "--poll-seconds", "5", "--work-seconds", "3600", "--audit", audit]);
  let out = "";
  const code = await new Promise((resolve) => {
    child.stdout.on("data", (b) => {
      out += b;
      if (out.includes("launched ") && !child.killed) child.kill("SIGINT");
    });
    child.on("exit", resolve);
  });
  assert.equal(code, 3, out);
  assert.match(out, /cleanup  destroyed srv_mock_1/);
});

// The governor alone, with a fake client: refusals happen before any call is made.
function governor(over = {}) {
  const calls = [];
  let t = 1_000_000;
  const results = {
    quote_launch: { planId: "p1", diskGb: 40, hourlyMicros: "500000" },
    check_launch: { totalHourlyUsd: "0.500000", wouldLaunch: true, blockers: [] },
  };
  const gov = new Governor({
    client: { callTool: async (name, args) => (calls.push({ name, args }), { ok: true, data: results[name] ?? {}, text: "", code: null }) },
    policy: { ...policy, ...over },
    approver: async () => ({ approved: true, by: "test" }),
    now: () => t,
  });
  return { gov, calls, advance: (ms) => (t += ms) };
}
const launch = { planId: "p1", templateId: "t1", diskGb: 40, label: "x", maxHourlyUsd: 0.5, confirm: true };

test("governor: a tool off the allowlist is refused and never called", async () => {
  const { gov, calls } = governor();
  await assert.rejects(gov.call("create_topup_link", {}), (e) => e instanceof PolicyRefusal && e.rule === "allowlist");
  assert.equal(calls.length, 0);
});

test("governor: a billable call needs a fresh quote and check for the same launch", async () => {
  const { gov, calls, advance } = governor();
  await assert.rejects(gov.call("deploy_server", launch), { rule: "dry_run_required" });
  await gov.call("quote_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await assert.rejects(gov.call("deploy_server", launch), { rule: "dry_run_required" }); // no check yet
  await gov.call("check_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await assert.rejects(gov.call("deploy_server", { ...launch, diskGb: 80 }), { rule: "dry_run_required" }); // other launch
  advance((policy.quoteMaxAgeSeconds + 1) * 1000);
  await assert.rejects(gov.call("deploy_server", launch), { rule: "dry_run_required" }); // stale
  assert.equal(calls.filter((c) => c.name === "deploy_server").length, 0);
});

test("governor: price lock, task budget and approval threshold", async () => {
  const { gov, calls } = governor({ maxTaskUsd: 0.4 });
  await gov.call("quote_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await gov.call("check_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await assert.rejects(gov.call("deploy_server", { ...launch, maxHourlyUsd: 0.6 }), { rule: "price_lock" });
  await assert.rejects(gov.call("deploy_server", launch), { rule: "task_budget" }); // 0.5 x 1 h > 0.4
  const ok = governor();
  await ok.gov.call("quote_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await ok.gov.call("check_launch", { planId: "p1", templateId: "t1", diskGb: 40 });
  await ok.gov.call("deploy_server", { ...launch, env: { HF_TOKEN: "secret-value" } });
  assert.equal(ok.gov.records.find((r) => r.type === "approval").approved, true); // 0.5 > 0.4 threshold
  assert.ok(!JSON.stringify(ok.gov.records).includes("secret-value")); // env values are never logged
  assert.equal(calls.filter((c) => c.name === "deploy_server").length, 0);
});

test("Apidly side (as mocked): writes need --allow-writes, confirm=true and a price under --max-hourly-usd", async () => {
  const mock = join(root, "mock", "mock-mcp.mjs");
  const ro = new McpClient(process.execPath, [mock]);
  await ro.start();
  assert.ok(!(await ro.listTools()).some((t) => t.name === "deploy_server"));
  ro.close();
  const rw = new McpClient(process.execPath, [mock, "--allow-writes", "--max-hourly-usd", "0.30"]);
  await rw.start();
  const args = { planId: "p1", templateId: "t1", diskGb: 40, label: "x" };
  await rw.callTool("quote_launch", args);
  assert.match((await rw.callTool("deploy_server", { ...args, maxHourlyUsd: 5 })).text, /^Not done/);
  const capped = await rw.callTool("deploy_server", { ...args, maxHourlyUsd: 5, confirm: true });
  assert.equal(capped.ok, false);
  assert.match(capped.text, /above the limit of \$0.3\/h/);
  rw.close();
});
