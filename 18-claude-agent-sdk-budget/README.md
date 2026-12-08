# 18 - Claude Agent SDK agent with a budget

`agent.ts` runs a [Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk/overview) agent (TypeScript) that uses the
[Apidly MCP server](../05-mcp-server) as its tools: it finds a GPU plan, prices a server and, only if you pass `--launch`,
starts one. The limits are outside the model.
Companion to the guide [Run GPU tasks from the OpenAI or Claude Agent SDK](https://apidly.com/blog/run-gpu-tasks-from-the-openai-agents-sdk-or-claude-agent-sdk-with-a-budget).

## What costs money, and what stops it

The default run reads and prices; it creates nothing. With `--launch` the agent can start one server, billed per second
while it runs. Layers, from the outside in:

| Layer | Where | What it does |
| --- | --- | --- |
| Key scope and monthly spending limit | Apidly, set on the key | New launches are refused with `403 key_limit_reached` once the limit is used. |
| Monthly budget with a hard stop | Apidly, **Settings** | Set by an owner. The MCP server has no tool to change it. |
| `--allow-writes` and `--max-hourly-usd 1.50` | the MCP command in `options.ts` | Changing tools are off in the default run; a launch quoted above the ceiling is refused. |
| `allowedTools` | `options.ts` | Only the listed `mcp__apidly__<tool>` calls are approved; there is no delete and no payment-link tool. `tools: []` turns the SDK's own shell, file and web tools off. |
| `maxRuntimeHours` on every launch | the system prompt, enforced on the server | The server stops by itself after at most 2 hours, even if this script never comes back. |

`maxTurns` (8) ends a run that loops, and `maxBudgetUsd` caps what the run spends on the model. Neither limits the GPU bill; the
layers above do. Check your SDK version for how it treats tools that are not in `allowedTools`. Prices change: read them from
`apidly plans` or the console, not from this file.

## Install

```bash
npm install        # @anthropic-ai/claude-agent-sdk, pinned
```

Node 22.18 or newer (it runs `.ts` files directly) and Node 18 or newer for the MCP server, which `npx` fetches from apidly.com
(it is not on npm yet). Create the key in the console under **API keys** with the `servers` scope and a monthly spending limit you
are happy to lose; a `read` key is a good first run.

## Run

```bash
export APIDLY_API_KEY=...        # the key with the spending limit
export ANTHROPIC_API_KEY=...     # for the model that drives the agent
node agent.ts                    # read and quote only
node agent.ts --launch           # may start one capped server, 1 hour
apidly servers && apidly usage   # check what it started; stop or delete what you do not need
```

A stopped server stops billing for compute; its disk is kept and still billed until you delete it.

## Offline test

```bash
node --test test/options.test.ts
```

`options.ts` holds the limits and does not import the SDK, so the tests need no install and no network. They check that a
read-only run approves no changing tool, that delete and payment-link tools are never approved, that the price ceiling comes with
the write flag, that the key only travels in `env` and that the run is bounded. No model is called and nothing is billed.
