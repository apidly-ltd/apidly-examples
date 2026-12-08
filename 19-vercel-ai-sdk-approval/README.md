# 19 - Vercel AI SDK agent with approval

`agent.ts` runs a [Vercel AI SDK](https://ai-sdk.dev) agent with `apidlyTools()` from
[`@apidly/ai-sdk-provider`](https://github.com/apidly-ltd/apidly-integrations/tree/main/ai-sdk-provider). The model can read plans,
templates, servers and the monthly budget. When it wants to start a server, `createServer` does not run: the SDK returns an approval
request, and `approval.ts` shows it to you (or to a rule), sends your answer back and lets the model continue.
Companion to the guide [Let a Vercel AI SDK agent start GPU servers with approval and a spend cap](https://apidly.com/blog/let-a-vercel-ai-sdk-agent-start-gpu-servers-with-approval-and-a-spend-cap).

## What costs money, and what stops it

Each question makes model calls on your endpoint (billed per second while a worker runs). A launch starts a server, billed per
second while it runs. These layers bound that:

| Layer | Where | What it does |
| --- | --- | --- |
| Key scope and monthly spending limit | Apidly, set on the key | New launches are refused with `403 key_limit_reached` once the limit is used. |
| Approval | `approval.ts` | `createServer` and `deleteServer` wait for your answer. A "no" goes back to the model as a refusal. |
| `maxSpendCapUsd: 3`, `maxRuntimeHours: 2` | `approval.ts` | The upper bounds in the tool's input schema; a larger value is rejected before anyone is asked. Every server it starts carries both as automation rules, so it stops by itself. |
| `MAX_STEPS` (6) and `MAX_ROUNDS` (4) | `approval.ts` | A model that keeps calling tools, or keeps asking, stops. |

The cap and hours inside those bounds are the model's choice, so read the request before you answer `y`. Only set
`requireApproval: false` when the bounds are already what you would accept without looking. Prices change: read them from
`apidly plans` or the console, not from this file.

## Install

The provider is not on npm yet: build it from a clone, then install the tarball next to `ai` and `zod`.

```bash
git clone https://github.com/apidly-ltd/apidly-integrations
(cd apidly-integrations/ai-sdk-provider && npm ci && npm run build && npm pack)
npm install                                                    # ai and zod, pinned
npm install --no-save ./apidly-integrations/ai-sdk-provider/apidly-ai-sdk-provider-*.tgz
```

Node 22.18 or newer (it runs `.ts` files directly). Create the key in the console under **API keys** with the `servers` scope and a
monthly spending limit you are happy to lose; a `read` key is a good first run, because then `createServer` fails.

## Run

```bash
export APIDLY_API_KEY=...                 # the key with the spending limit
export APIDLY_ENDPOINT_ID=...             # a serverless endpoint of yours (console > Endpoints)
export APIDLY_MODEL=Qwen/Qwen3-8B         # the model it serves; tool calling needs a model and template that support it
node agent.ts                             # asks "Approve? (y/N)" before each launch
node agent.ts --rule                      # nobody asks: ruleDecide approves only a cap <= 2 USD, <= 1 hour, label agent-*
apidly servers && apidly usage            # check what it started; stop or delete what you do not need
```

This is the approval flow of AI SDK 7 (`ai` 7.1.1 here); with another major version, check its tool approval page.

## Offline test

```bash
node --test test/approval.test.ts
```

A scripted model and a fake `fetch` stand in for the model and the Apidly API. The tests check that an approved launch sends one
POST with the cap and the runtime as automation rules, that a refused one sends nothing, that a cap above the limit is rejected
before anyone is asked, and that the rule never approves a delete. No key, no network, nothing billed.
