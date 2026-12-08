// Offline tests of the limits: no SDK call, no model, no network. Run: node --test test/options.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedTools, buildOptions, mcpServer, MAX_HOURLY_USD, SYSTEM_PROMPT } from "../options.ts";

test("a read-only run approves no changing tool", () => {
  const tools = allowedTools(false);
  assert.ok(tools.includes("mcp__apidly__quote_launch"));
  for (const t of ["launch_server", "stop_server", "set_server_auto_stop"]) assert.ok(!tools.includes(`mcp__apidly__${t}`), t);
});

test("a launch run adds launch and stop, never delete or payment", () => {
  const tools = allowedTools(true);
  assert.ok(tools.includes("mcp__apidly__launch_server"));
  for (const t of ["destroy_server", "delete_server", "create_topup_link"]) assert.ok(!tools.includes(`mcp__apidly__${t}`), t);
});

test("every allowed tool uses the mcp__apidly__ prefix", () => {
  assert.ok(allowedTools(true).every((t) => t.startsWith("mcp__apidly__")));
});

test("writes always come with a price ceiling; read-only has no write flag", () => {
  const w = mcpServer(true, "k").args;
  assert.ok(w.includes("--allow-writes"));
  assert.equal(w[w.indexOf("--max-hourly-usd") + 1], MAX_HOURLY_USD);
  assert.ok(!mcpServer(false, "k").args.includes("--allow-writes"));
});

test("the key travels only in env, never in args or the prompt", () => {
  const o = buildOptions(true, "secret-test-key");
  assert.deepEqual(o.mcpServers.apidly.env, { APIDLY_API_KEY: "secret-test-key" });
  assert.ok(!o.mcpServers.apidly.args.join(" ").includes("secret-test-key"));
  assert.ok(!SYSTEM_PROMPT.includes("secret-test-key"));
});

test("the run is bounded and the SDK's own tools are off", () => {
  const o = buildOptions(false, "k");
  assert.ok(o.maxTurns > 0 && o.maxTurns <= 10);
  assert.ok(o.maxBudgetUsd > 0);
  assert.deepEqual(o.tools, []);
  assert.match(SYSTEM_PROMPT, /report the error code and stop/);
});
