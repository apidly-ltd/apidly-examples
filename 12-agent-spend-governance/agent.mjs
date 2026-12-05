#!/usr/bin/env node
// Governed GPU task agent for Apidly. It talks to the Apidly MCP server (apidly-mcp) over stdio, or to an offline mock
// with canned responses in the API's shape (--mock), and never spends outside its policy.
//
// Real:    APIDLY_API_KEY=... node agent.mjs --task task.json --policy policy.json
// Offline: node agent.mjs --mock happy            (scenarios: see mock/responses.json)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { EXIT, runAgent } from "./lib/agent.mjs";
import { Governor } from "./lib/governor.mjs";
import { McpClient } from "./lib/mcp-client.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({
  options: {
    task: { type: "string", default: join(here, "task.json") },
    policy: { type: "string", default: join(here, "policy.json") },
    audit: { type: "string", default: "audit.jsonl" },
    approve: { type: "string", default: "ask" }, // ask | yes | no
    mock: { type: "string" },
    "work-command": { type: "string" },
    "work-seconds": { type: "string" },
    "poll-seconds": { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (opt.help) {
  console.log(`node agent.mjs [--task FILE] [--policy FILE] [--audit FILE] [--approve ask|yes|no]
                [--work-command "CMD"] [--work-seconds N] [--poll-seconds N] [--mock SCENARIO]
Exit codes: 0 done, 1 failed, 2 refused before spending (policy, approval, Apidly), 3 stopped at a limit.`);
  process.exit(0);
}

const policy = JSON.parse(readFileSync(opt.policy, "utf8"));
const task = JSON.parse(readFileSync(opt.task, "utf8"));
if (opt["work-command"]) task.workCommand = opt["work-command"];
if (opt["work-seconds"]) task.workSeconds = Number(opt["work-seconds"]);
if (opt["poll-seconds"]) policy.pollSeconds = Number(opt["poll-seconds"]);
const log = (line) => console.log(line);

// Apidly side: the MCP server offers write tools only with --allow-writes, and refuses every launch above
// --max-hourly-usd whatever the agent asks. The key's own scope and monthly spending limit apply on top.
let client;
if (opt.mock) {
  client = new McpClient(process.execPath, [join(here, "mock", "mock-mcp.mjs"), "--allow-writes", "--max-hourly-usd", String(policy.maxHourlyUsd)], {
    env: { ...process.env, MOCK_SCENARIO: opt.mock },
  });
} else {
  if (!process.env.APIDLY_API_KEY) {
    console.error("Set APIDLY_API_KEY (a key with the servers scope and a monthly spending limit; see README), or run with --mock happy.");
    process.exit(EXIT.failed);
  }
  client = new McpClient(process.env.APIDLY_MCP_BIN ?? "apidly-mcp", ["--allow-writes", "--max-hourly-usd", String(policy.maxHourlyUsd)]);
}

/** Human approval above the policy's threshold. Without a terminal and without --approve yes, the answer is no. */
const approver = async (req) => {
  const ask = `approve  launch at $${req.hourlyUsd}/h, up to ${req.maxRuntimeHours} h = $${req.projectedUsd} (threshold $${policy.approvalAboveUsd})?`;
  if (opt.approve === "yes") {
    log(`${ask} yes (--approve yes)`);
    return { approved: true, by: "cli-flag" };
  }
  if (opt.approve === "no" || !process.stdin.isTTY) {
    const by = opt.approve === "no" ? "cli-flag" : "no-terminal";
    log(`${ask} no (${by})`);
    return { approved: false, by };
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`${ask} [y/N] `)).trim().toLowerCase();
  rl.close();
  return { approved: a === "y" || a === "yes", by: "terminal" };
};

writeFileSync(opt.audit, "");
const ctl = new AbortController();
let wake = () => {};
const sleep = (ms) =>
  new Promise((r) => {
    if (ctl.signal.aborted) return r();
    const t = setTimeout(r, ms);
    wake = () => {
      clearTimeout(t);
      r();
    };
  });
let interrupts = 0;
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (++interrupts > 1) process.exit(130); // second Ctrl-C: leave now (Apidly's auto-stop rules still apply)
    log(`${sig}: stopping and cleaning up (press again to leave without cleanup)`);
    ctl.abort();
    wake();
  });
}

let code = EXIT.failed;
try {
  const init = await client.start();
  log(`mcp      ${client.readyLine || `${init.serverInfo?.name} ${init.serverInfo?.version}`}${opt.mock ? " [offline mock]" : ""}`);
  const gov = new Governor({ client, policy, auditPath: opt.audit, approver, log });
  code = await runAgent({ gov, listTools: () => client.listTools(), policy, task, log, sleep, signal: ctl.signal });
  log(`audit    ${gov.records.length} lines in ${opt.audit}`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  client.close();
}
process.exit(code);
