// Offline tests: a scripted model and a fake fetch stand in for the model and the Apidly API. Nothing is started or billed.
// Needs the dependencies (npm install, then the provider tarball, see the README). Run: node --test test/approval.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { MAX_ROUNDS, ruleDecide, runWithApproval, tools, type PendingCall } from "../approval.ts";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const CREATE = { planId: "pl_1", templateId: "tp_1", label: "agent-test", spendCapUsd: 2, maxRuntimeHours: 1 };

/** A model that calls createServer once, then answers in text. */
function scripted(input: object) {
  let turn = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => {
      turn += 1;
      const content =
        turn === 1
          ? [{ type: "tool-call" as const, toolCallId: "call_1", toolName: "createServer", input: JSON.stringify(input) }]
          : [{ type: "text" as const, text: "Done." }];
      return { content, finishReason: { unified: turn === 1 ? "tool-calls" : "stop", raw: undefined }, usage, warnings: [] } as never;
    },
  });
}

function fakeApi() {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ server: { id: "srv_1", status: "creating" }, deployment: { id: "dep_1", status: "queued" } }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

test("an approved createServer starts one server with the cap and the runtime as automation rules", async () => {
  const api = fakeApi();
  const asked: PendingCall[] = [];
  const out = await runWithApproval({
    model: scripted(CREATE),
    tools: tools({ apiKey: "test-key", fetch: api.fetch }),
    prompt: "start a server",
    decide: (call) => (asked.push(call), true),
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].toolName, "createServer");
  const posts = api.calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 1);
  assert.match(posts[0].url, /\/api\/v1\/servers$/);
  assert.deepEqual((posts[0].body as { automation: unknown }).automation, { spendCapCents: 200, maxRuntimeHours: 1 });
  assert.equal(out.text, "Done.");
});

test("a refused createServer never reaches the API", async () => {
  const api = fakeApi();
  const out = await runWithApproval({
    model: scripted(CREATE),
    tools: tools({ apiKey: "test-key", fetch: api.fetch }),
    prompt: "start a server",
    decide: () => false,
  });
  assert.equal(api.calls.length, 0);
  assert.deepEqual(out.log.map((l) => l.approved), [false]);
});

test("a spend cap above the limit is refused by the tool schema before anyone is asked", async () => {
  const api = fakeApi();
  let asked = 0;
  await runWithApproval({
    model: scripted({ ...CREATE, spendCapUsd: 50 }),
    tools: tools({ apiKey: "test-key", fetch: api.fetch }),
    prompt: "start a server",
    decide: () => (asked++, true),
  });
  assert.equal(asked, 0);
  assert.equal(api.calls.filter((c) => c.method === "POST").length, 0);
});

test("the rule approves only small, short, labelled launches and never a delete", () => {
  const call = (toolName: string, input: object): PendingCall => ({ approvalId: "a", toolName, input });
  assert.equal(ruleDecide(call("createServer", CREATE)), true);
  assert.equal(ruleDecide(call("createServer", { ...CREATE, spendCapUsd: 3 })), false);
  assert.equal(ruleDecide(call("createServer", { ...CREATE, maxRuntimeHours: 2 })), false);
  assert.equal(ruleDecide(call("createServer", { ...CREATE, label: "prod" })), false);
  assert.equal(ruleDecide(call("deleteServer", { serverId: "srv_1" })), false);
});

test("the loop is bounded", () => {
  assert.ok(MAX_ROUNDS > 0 && MAX_ROUNDS <= 5);
});
