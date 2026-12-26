# 12 - Agent spend governance

An agent that launches a GPU server for a task through the [Apidly MCP server](../05-mcp-server), and cannot spend outside a
policy you wrote. Governance is enforced twice: by the agent itself, and by Apidly, so a bug or a prompt injection in the agent
still meets limits it cannot change.

It runs **fully offline** with `--mock`, against a stand-in MCP server that answers with canned responses in the API's shape, so you
can try it and run the tests without an account. Node 18.3 or newer, no dependencies.

```bash
node agent.mjs --mock happy --poll-seconds 0      # asks you to approve the launch; add --approve yes to skip the prompt
npm test                                          # 13 offline tests
```

## What is enforced, and where

| Rule | Agent side ([`lib/governor.mjs`](./lib/governor.mjs)) | Apidly side |
| --- | --- | --- |
| Only some tools | Tool allowlist in `policy.json`; anything else is refused before it is sent | `apidly-mcp` lists write tools only with `--allow-writes`; the key's scope (`servers`) refuses the rest, for example adding credit or changing templates |
| Price check before every billable call | `deploy_server` is refused unless `quote_launch` and `check_launch` passed for the same plan, template and disk in the last 120 s | `check_launch` reports every reason a launch would be refused (`insufficient_balance`, `budget_reached`, `key_limit_reached`) without creating anything |
| Hourly price | Refused above `maxHourlyUsd` | `apidly-mcp --max-hourly-usd` refuses every launch above it; `maxHourlyUsd` on the launch locks the price: if it rose, the API answers `price_changed` and nothing is created |
| Task budget | Projected cost (price x `maxRuntimeHours`) must fit what is left of `maxTaskUsd`; a watchdog reads the server's cost every `pollSeconds` and stops at the budget | The launch carries automation rules `maxRuntimeHours` and `spendCapCents`: Apidly stops the server even if the agent dies |
| Per-key spend cap | | A key with a monthly spending limit: at the limit, new launches and starts with it are refused (`403 key_limit_reached`) |
| Human approval | Above `approvalAboveUsd` a person must say yes (terminal prompt or `--approve yes`); with no terminal the answer is no | Every spending, stopping or deleting tool needs `confirm: true`; `destroy_server` needs the server's exact name |
| Audit | One JSON line per tool call, policy decision and approval, with its cost (`audit.jsonl`) | Every change made with a key is in the organization's audit log with the key as the actor |
| Cleanup | Destroy (or stop) on success, failure, limit and Ctrl-C; falls back to stop if destroy fails | Auto-stop rules above |

How soon the spend limits act: the key's monthly spending limit and the server's spend cap work from metered usage, which is
booked about every minute, so either can be passed by about a minute of spend. The key's limit only refuses new launches and starts;
it never stops a running server. That is why the agent also sets the server's own auto-stop and runs its watchdog (whose reading
lags by up to `pollSeconds` plus that minute). Leave headroom between `maxTaskUsd` and what you can afford.

```mermaid
sequenceDiagram
    autonumber
    actor Human
    participant Agent as agent.mjs
    participant Gov as Governor (policy.json)
    participant MCP as apidly-mcp --allow-writes --max-hourly-usd
    participant API as Apidly API (scoped key, monthly limit)
    Agent->>Gov: list_plans, quote_launch
    Gov->>MCP: allowed (read)
    MCP->>API: plans, list price
    Agent->>Gov: check_launch
    Gov->>MCP: allowed (read)
    MCP->>API: price it would lock + blockers
    Agent->>Gov: deploy_server(maxHourlyUsd, automation, confirm)
    Gov->>Gov: fresh dry run? price <= cap? fits task budget?
    Gov->>Human: approve $0.46 projected?
    Human-->>Gov: yes
    Gov->>MCP: deploy_server
    MCP->>MCP: price <= --max-hourly-usd?
    MCP->>API: POST /servers (price lock, key limit, auto-stop rules)
    loop every pollSeconds
        Agent->>Gov: get_server_cost
        Gov-->>Agent: spent vs maxTaskUsd
    end
    Agent->>Gov: destroy_server(serverName, confirm)
    Gov->>MCP: allowed
    Note over Gov: every step appended to audit.jsonl
```

## Run it against Apidly

Install the MCP server (checksums from apidly.com):

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-mcp-0.1.50.tgz
grep -F apidly-mcp-0.1.50.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install -g ./apidly-mcp-0.1.50.tgz
```

Create a key just for the agent: the `servers` scope, an expiry, and a monthly spending limit. Destroying a server needs a key
created by an owner or admin; otherwise set `"cleanup": "stop"` in `policy.json`.

```bash
apidly api-keys create agent-task --scope servers --expires 1d --monthly-limit 5
apidly budget set --monthly 100 --alert 50,80,100     # optional: an organization-wide monthly budget
```

Pick a template (`apidly templates`) and put its id in [`task.json`](./task.json), then:

```bash
export APIDLY_API_KEY=...            # the key above; never commit it
node agent.mjs --task task.json --policy policy.json
node agent.mjs --work-command './train.sh'    # optional: your own work, with APIDLY_SERVER_ID, APIDLY_SERVER_SSH (the ssh command), APIDLY_SERVER_HOST, APIDLY_SERVER_PORT and APIDLY_SERVER_USER set
```

`APIDLY_MCP_BIN` points at another `apidly-mcp` binary. Without `--work-command` the agent waits `workSeconds` while watching the spend.

| Exit code | Meaning |
| --- | --- |
| 0 | Task done, server cleaned up |
| 1 | Failed (network, the server did not start, the work command failed); cleanup still ran |
| 2 | Refused before anything was charged: policy, approval, or Apidly (`key_limit_reached`, `price_changed`, review not finished) |
| 3 | Stopped at a limit (task budget, runtime) or by Ctrl-C; cleanup ran |

## Policy

[`policy.json`](./policy.json):

| Field | Default | Meaning |
| --- | --- | --- |
| `maxHourlyUsd` | 1.0 | Most per running hour (compute and disk); also passed to `apidly-mcp --max-hourly-usd` |
| `maxTaskUsd` | 1.0 | Budget for the whole task; also the server's own spend cap |
| `approvalAboveUsd` | 0.4 | A projected cost above this needs a person's yes |
| `maxRuntimeHours` | 1 | Runtime limit; also the server's own `maxRuntimeHours` |
| `quoteMaxAgeSeconds` | 120 | How fresh the dry run must be |
| `pollSeconds` | 30 | Watchdog interval |
| `startWaitSeconds`, `reviewWaitSeconds` | 900, 600 | How long to wait for the server to run, or for a reviewed request (then it is cancelled) |
| `cleanup` | `destroy` | `destroy` or `stop` (a stopped server's disk is still billed) |
| `allowedTools` | 12 tools | The only tools the agent may call |

## Sample run (offline mock)

```text
$ node agent.mjs --mock happy --poll-seconds 0 --approve yes
mcp      apidly-mcp mock ready (writes allowed, launches up to $1/h), scenario happy [offline mock]
plan     plan_mock_24g (1x EXAMPLE-GPU-24G, 24 GB)
quote    $0.46/h running (compute $0.42 + disk $0.04), nothing created
check    API total $0.46/h, wouldLaunch=true
approve  launch at $0.46/h, up to 1 h = $0.46 (threshold $0.4)? yes (--approve yes)
launched srv_mock_1 at up to $0.46/h, auto-stop after 1 h or $1
watch    spent $0.0383 of $1
cleanup  destroyed srv_mock_1
done     exit 0: task finished; spent $0.0767
audit    13 lines in audit.jsonl

$ node agent.mjs --mock overrun --poll-seconds 0 --approve yes --work-seconds 3600
...
watch    spent $0.1200 of $1
watch    spent $0.4800 of $1
watch    spent $1.0400 of $1
cleanup  destroyed srv_mock_1
done     exit 3: task budget reached ($1.04 >= $1); spent $1.0400
```

Audit lines (`audit.jsonl`, shortened):

```json
{"seq":5,"type":"approval","tool":"deploy_server","hourlyUsd":0.46,"projectedUsd":0.46,"maxRuntimeHours":1,"planId":"plan_mock_24g","approved":true,"by":"cli-flag"}
{"seq":6,"type":"policy","tool":"deploy_server","decision":"allowed","hourlyUsd":0.46,"projectedUsd":0.46,"remainingUsd":1}
{"seq":7,"type":"tool","tool":"deploy_server","args":{"planId":"plan_mock_24g","templateId":"tpl_mock_pytorch","diskGb":40,"label":"agent-task-demo","pricing":"on_demand","tags":["agent","governed"],"maxHourlyUsd":0.46,"automation":{"maxRuntimeHours":1,"spendCapCents":100},"confirm":true},"ok":true,"ms":0,"billable":true,"costUsd":0.46,"hourlyUsd":0.46,"projectedUsd":0.46,"spentUsd":0}
{"seq":12,"type":"tool","tool":"destroy_server","args":{"serverId":"srv_mock_1","serverName":"agent-task-demo","confirm":true},"ok":true,"ms":1,"billable":false,"costUsd":0,"spentUsd":0.0767}
{"seq":13,"type":"summary","exit":0,"reason":"task finished","serverId":"srv_mock_1","spentUsd":0.0767,"approvedBy":"cli-flag"}
```

`costUsd` is 0 for a call that starts nothing (tool calls are free) and, for a billable call, the most it may cost under the policy.
`spentUsd` is what the task's server had cost at that moment. Environment values passed to a launch are never written, only their names.

Mock scenarios (`--mock NAME`, responses in [`mock/responses.json`](./mock/responses.json); ids, GPU names and prices are fictional):
`happy`, `over-hourly` (refused after the quote), `key-limit` (Apidly reports `key_limit_reached`), `price-changed` (Apidly's price
lock), `review` (the launch is reviewed first), `overrun` (the watchdog stops at the budget).

## Adapting it

The planner in [`lib/agent.mjs`](./lib/agent.mjs) is a fixed sequence so the example stays readable. To put a language model in
charge, send its tool calls through `Governor.call` instead of to `apidly-mcp` directly: the allowlist, dry-run rule, budget,
approval and audit then apply to whatever the model asks for, and the Apidly-side limits still hold if it finds a way around them.

Docs: [MCP server](https://apidly.com/docs/mcp) - [API keys and spending limits](https://apidly.com/docs/api-keys) - [Check the price](https://apidly.com/docs/tutorial-check-the-price)
