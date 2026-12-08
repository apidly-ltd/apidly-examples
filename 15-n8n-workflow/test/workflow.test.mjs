// Offline checks of workflow.json: valid structure, guards on every billed step, delete reachable. Run: node --test test/workflow.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const raw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "workflow.json"), "utf8");
const wf = JSON.parse(raw);
const byName = Object.fromEntries(wf.nodes.map((n) => [n.name, n]));
const apidly = wf.nodes.filter((n) => n.type === "n8n-nodes-apidly.apidly");

test("every connection points at an existing node, and every node name is unique", () => {
  assert.equal(new Set(wf.nodes.map((n) => n.name)).size, wf.nodes.length);
  for (const [from, { main }] of Object.entries(wf.connections)) {
    assert.ok(byName[from], from);
    for (const branch of main) for (const c of branch) assert.ok(byName[c.node], c.node);
  }
});

test("quote and launch both carry a spend cap and a maximum runtime", () => {
  for (const name of ["Get Quote", "Launch"]) {
    const p = byName[name].parameters;
    assert.ok(p.spendCapUsd > 0 && p.spendCapUsd <= 5, `${name} spend cap`);
    assert.ok(p.maxRuntimeHours > 0 && p.maxRuntimeHours <= 2, `${name} max runtime`);
  }
  assert.match(byName.Launch.parameters.additionalFields.shownHourlyMicros, /totalHourlyMicros/);
});

test("the order is quote, launch, wait, chat, delete, and the delete does not depend on the chat succeeding", () => {
  const next = (n) => wf.connections[n].main[0][0].node;
  assert.deepEqual(["Get Quote", "No blockers?", "Launch", "Wait", "Chat Completion", "Delete Server"],
    ["Get Quote", next("Get Quote"), next("No blockers?"), next("Launch"), next("Wait"), next("Chat Completion")]);
  assert.equal(byName["Chat Completion"].onError, "continueRegularOutput");
  assert.match(byName["Delete Server"].parameters.serverId, /\$\('Launch'\)\.item\.json\.server\.id/);
});

test("only placeholders are in the file: no key, no real ids", () => {
  assert.ok(!/apc_(live|test)_/.test(raw));
  for (const n of apidly) assert.equal(n.credentials.apidlyApi.id, "REPLACE_WITH_CREDENTIAL_ID");
  assert.equal(byName.Launch.parameters.planId, "REPLACE_WITH_PLAN_ID");
  assert.equal(byName["Chat Completion"].parameters.endpointId, "REPLACE_WITH_ENDPOINT_ID");
});
