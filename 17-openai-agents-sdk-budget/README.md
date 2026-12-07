# 17 - OpenAI Agents SDK agent with a budget

`agent.py` runs an [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/) agent that uses the
[Apidly MCP server](../05-mcp-server) as its tools: it finds a GPU plan, prices a server and, only if you pass `--launch`,
starts one. The limits are outside the model: it cannot edit them, and an injected instruction cannot either.
Companion to the guide [Run GPU tasks from the OpenAI or Claude Agent SDK](https://apidly.com/blog/run-gpu-tasks-from-the-openai-agents-sdk-or-claude-agent-sdk-with-a-budget).

## What costs money, and what stops it

The default run reads and prices; it creates nothing. With `--launch` the agent can start one server, billed per second
while it runs. Five layers bound that, from the outside in:

| Layer | Where | What it does |
| --- | --- | --- |
| Key scope and monthly spending limit | Apidly, set on the key | New launches are refused with `403 key_limit_reached` once the limit is used. |
| Monthly budget with a hard stop | Apidly, **Settings** | Set by an owner. The MCP server has no tool to change it. |
| `--allow-writes` and `--max-hourly-usd 1.50` | the MCP command in `agent.py` | Changing tools are off in the default run; a launch quoted above the ceiling is refused. |
| `tool_filter` | `agent.py` | The model only sees the listed tools. There is no delete tool and no payment-link tool. |
| `maxRuntimeHours` on every launch | the instructions, enforced on the server | The server stops by itself after at most 2 hours, even if this script never comes back. |

`MAX_TURNS` (8) ends a run that loops. It limits model turns, not the GPU bill. Prices change: read them from `apidly plans`
or the console, not from this file.

## Install

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt     # openai-agents, pinned
```

Python 3.10 or newer, and Node 18 or newer: the MCP server is started with `npx`, which fetches `apidly-mcp.tgz` from
apidly.com (it is not on npm yet). Create the key in the console under **API keys** with the `servers` scope and a monthly
spending limit you are happy to lose. A `read` key is a good first run: the changing tools then fail whatever the flags say.

## Run

```bash
export APIDLY_API_KEY=...     # the key with the spending limit
export OPENAI_API_KEY=...     # for the model that drives the agent
python agent.py               # read and quote only
python agent.py --launch      # may start one capped server, 1 hour
apidly servers && apidly usage    # check what it started; stop or delete what you do not need
```

A stopped server stops billing for compute; its disk is kept and still billed until you delete it.

## Offline test

```bash
python -m unittest discover -s tests -v
```

A local mock MCP server (standard library, no network) lists the Apidly tool names. The tests check that the filter hides the
changing tools in a read-only run, that delete and payment-link tools are never visible, that the price ceiling comes with the
write flag and that the key only travels in `env`. No model is called and nothing is billed.
