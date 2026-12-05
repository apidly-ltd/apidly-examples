#!/usr/bin/env node
// Offline stand-in for apidly-mcp: same stdio JSON-RPC, same tool names, canned responses in the API's shape from
// responses.json (fictional ids, GPU names and prices). No network call, no key needed.
// It also copies the Apidly-side rules the agent relies on: write tools only with --allow-writes, confirm=true on anything
// that spends, stops or deletes, launches refused above --max-hourly-usd or the call's maxHourlyUsd, and destroy only with
// the server's exact name.
// Usage: MOCK_SCENARIO=happy node mock-mcp.mjs [--allow-writes] [--max-hourly-usd N]
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "responses.json"), "utf8"));
const scenario = process.env.MOCK_SCENARIO || "happy";
if (!recorded.scenarios[scenario]) {
  process.stderr.write(`mock: unknown scenario ${scenario}; one of ${Object.keys(recorded.scenarios).join(", ")}\n`);
  process.exit(2);
}
const responses = { ...recorded.base, ...recorded.scenarios[scenario] };

const argv = process.argv.slice(2);
const writes = argv.includes("--allow-writes");
const capArg = argv.indexOf("--max-hourly-usd");
const cap = capArg >= 0 ? Number(argv[capArg + 1]) : undefined;

const READ = ["get_budget_status", "list_plans", "quote_launch", "check_launch", "get_server", "get_server_cost", "get_server_request", "get_balance"];
const WRITE = ["deploy_server", "stop_server", "destroy_server", "cancel_server_request", "set_server_auto_stop"];
const CONFIRM = new Set(["deploy_server", "stop_server", "destroy_server", "cancel_server_request"]);
// Results that cannot carry text people wrote are plain JSON; the others arrive in an <untrusted-data> block.
const TRUSTED = new Set(["get_budget_status", "list_plans", "check_launch", "get_server_cost", "get_balance"]);

/** Position in each tool's sequence (an array in responses.json is answered one item per call; the last repeats). */
const position = new Map();
/** @type {Record<string, any>} */
const state = { label: null, quotedMicros: null };

const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });
const data = (tool, v) =>
  text(
    TRUSTED.has(tool)
      ? JSON.stringify(v, null, 2)
      : `Data from the Apidly API, inside <untrusted-data>. (mock)\n<untrusted-data>\n${JSON.stringify(v, null, 2).replace(/</g, "\\u003c")}\n</untrusted-data>`
  );

/** @param {string} tool @param {any} args */
function call(tool, args) {
  if (CONFIRM.has(tool) && args.confirm !== true) {
    return text(`Not done. ${tool} changes things; ask the person to confirm, then call again with confirm=true.`, true);
  }
  const entry = responses[tool];
  if (entry === undefined) return text(`mock: no recorded response for ${tool}`, true);
  let r = entry;
  if (Array.isArray(entry)) {
    const i = position.get(tool) ?? 0;
    position.set(tool, i + 1);
    r = entry[Math.min(i, entry.length - 1)];
  }
  if (r && typeof r === "object" && "$error" in r) return text(r.$error, true);
  r = structuredClone(r);

  if (tool === "quote_launch" || tool === "check_launch") {
    Object.assign(r, { planId: args.planId, templateId: args.templateId, diskGb: args.diskGb });
    if (tool === "quote_launch") state.quotedMicros = Number(r.hourlyMicros);
  }
  if (tool === "deploy_server") {
    const limits = [args.maxHourlyUsd, cap].filter((n) => n !== undefined);
    const limit = Math.min(...limits);
    if (limits.length && state.quotedMicros !== null && state.quotedMicros > Math.round(limit * 1e6)) {
      return text(`Not launched: the quoted price is $${state.quotedMicros / 1e6}/h, above the limit of $${limit}/h. Nothing was created.`, true);
    }
    state.label = args.label;
    if (r.server) r.server.label = args.label;
    if (r.deployment) r.deployment.label = args.label;
  }
  if (tool === "get_server" && r.server) r.server.label = state.label;
  if (tool === "get_server_request" && r.deployment) r.deployment.label = state.label;
  if (tool === "destroy_server" && args.serverName !== state.label) {
    return text("Not destroyed: the server's name is not the serverName given. Ask the person to confirm the exact name.", true);
  }
  return data(tool, r);
}

const tools = [...READ, ...(writes ? WRITE : [])].map((name) => ({
  name,
  description: `(mock) ${name}`,
  inputSchema: { type: "object", properties: {} },
}));

process.stderr.write(`apidly-mcp mock ready (${writes ? `writes allowed${cap === undefined ? "" : `, launches up to $${cap}/h`}` : "read-only"}), scenario ${scenario}\n`);

const out = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id === undefined) return; // notifications
  if (msg.method === "initialize") {
    return out(msg.id, { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "apidly", version: "mock" } });
  }
  if (msg.method === "tools/list") return out(msg.id, { tools });
  if (msg.method === "tools/call") {
    const { name, arguments: args = {} } = msg.params ?? {};
    if (!tools.some((t) => t.name === name)) return out(msg.id, text(`Unknown tool ${name}`, true));
    return out(msg.id, call(name, args));
  }
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } })}\n`);
});
