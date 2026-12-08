# 21 - An agent that reads its budget before it launches

`agent.py` is a small agent loop for GPU work with the [Python SDK](../03-python-sdk-launch-with-spend-cap). Before each task it
reads the room left on its own key, prices the launch with a dry run and starts a server only if the price per hour times the
maximum runtime fits. If it does not fit, it prints a message for a person and starts nothing. Companion to the docs page
[Agent errors and retries](https://apidly.com/docs/agent-errors-and-retries).

| Step | SDK call | What it does |
| --- | --- | --- |
| 1. Read | `client.me()` | `key.monthlyLimitMicros` minus `key.monthToDateMicros` is the room on the key; the member's limit counts too when it is smaller |
| 2. Quote | `client.servers.estimate(...)` | A dry run: nothing is created or billed. `blockers` lists why a real launch would be refused today |
| 3. Decide | `agent.py` | Launch only if `totalHourlyMicros` x maximum runtime is at most the room; otherwise print a request to a person |
| 4. Launch | `client.servers.create(..., **shown_price(quote))` | At exactly the quoted price, with the rules below |
| 5. Refused | `is_limit_error(err)`, `err.limit_kind` | A reached limit is a decision by a person: report it, stop the loop, never retry |

## What costs money, and what stops it

The default run only reads and quotes. With `--launch`, each task that fits starts one server, billed per second while it runs.
Prices change: read them from `apidly plans`, not from this file.

| Layer | Where | What it does |
| --- | --- | --- |
| Monthly spending limit on the key | Apidly, set by a person on the key | Once it is reached, new launches are refused with `key_limit_reached`. The agent cannot change it. |
| Room check | `agent.py` | The worst case (hourly price x maximum runtime) must fit the room left, so a task is not started that the limit would cut short. |
| `maxRuntimeHours` | server automation | Stops the server after the task's maximum runtime, even if this script never comes back. |
| `idle` (5 percent, 20 minutes) | server automation | Stops it when GPU use stays low. |
| `spendCapCents` | server automation | Stops it when its charge reaches the worst case of that task. |
| `MAX_HOURLY_USD` | `agent.py` | Only plans at or under $1.50 per running hour are considered. |

Limits are checked about every minute; once a limit is reached, new launches are refused. A stopped server stops billing for
compute; its disk is kept and still billed until you delete it.

## Run

```bash
pip install -r requirements.txt           # the SDK, pinned
export APIDLY_API_KEY=...                 # a key with scope "servers" and a monthly spending limit you are happy to lose
python agent.py                           # read and quote one 1-hour task
python agent.py --task embed:2 --task train:6 --launch
apidly servers && apidly usage            # check what it started; stop or delete what you do not need
```

The same read is available to an agent over MCP: the read-only `get_spend_status` tool of the [MCP server](../05-mcp-server)
returns the key's limit and use. Exit code 0 means every task was quoted or launched; 2 means a person has to decide something.

## Offline test

```bash
python -m unittest discover -s tests -v
```

The tests use a fake API transport (standard library, no network): they check the room maths for key and member limits, that a
task that does not fit creates nothing and asks a person, that blockers ask a person, that a limit refusal is attempted once
and ends the loop, that the rules and the quoted price go with the launch, and that other errors are not swallowed.
