# 23 - An agent that runs untrusted code in an E2B sandbox and calls Apidly only for GPU work

`agent.mjs` is a small agent loop (Node 20 or newer) with two places to run work. Code you do not trust runs in an
[E2B](https://e2b.dev) sandbox on CPU, with no Apidly key inside it. The one step that needs a GPU goes to Apidly, and only
after the agent has read its own key's spending limit with `getSpendStatus()` from the [JS SDK](../02-js-sdk-launch-with-spend-cap).
When the limit is reached the agent stops and tells a person; it never retries. Companion to
[example 21](../21-agent-reads-its-budget) (the same check with `me()` in Python) and the docs page
[Agent errors and retries](https://apidly.com/docs/agent-errors-and-retries).

| Step | Where | What it does |
| --- | --- | --- |
| 1. Sandbox | `runInSandbox` | `Sandbox.create({ timeoutMs })`, `files.write`, `commands.run(cmd, { timeoutMs })`, then `kill()` in a `finally`. No `envs`: the sandbox never sees `APIDLY_API_KEY`. A non-zero exit throws E2B's `CommandExitError`; the agent reports it and moves on |
| 2. Read the request | `parseRequest` | The sandboxed code prints one JSON line (`gpu_hours`, `note`). Anything else, or more hours than the agent allows, is refused without an Apidly call |
| 3. Check the limit | `apidly.getSpendStatus()` | `key.monthlyLimit` (and the member's) gives `leftUsd` and `reached`. A limit that cannot be read counts as "do not launch" |
| 4. Quote | `servers.estimate(...)` | A dry run: nothing is created or billed. The worst case (hourly price x maximum runtime) must fit the room left |
| 5. Launch | `servers.create({ ...body, ...shownPrice(quote) })` | At exactly the quoted price, with `maxRuntimeHours` and `spendCapCents` on the server |
| 6. Refused | `isLimitError(err)` | A reached limit is a decision by a person: report it, end the run |

## What costs money, and what stops it

The sandbox is billed by E2B (see their pricing; the sandbox here lives at most 60 seconds). The default run reads and quotes only;
with `--launch`, each task whose worst case fits starts one Apidly server, billed per second while it runs.

| Layer | Where | What it does |
| --- | --- | --- |
| Monthly spending limit on the key | Apidly, set by a person on the key | Once it is reached, new launches are refused with `key_limit_reached`. The agent cannot change it |
| Limit read | `agent.mjs` | `getSpendStatus()` before every GPU step; the run ends when the key is at its limit or the worst case does not fit |
| `maxRuntimeHours` and `spendCapCents` | server automation | Stop the server after one hour or its worst-case charge, even if this script never comes back |
| `MAX_HOURLY_USD` ($1.50) | `agent.mjs` | Only plans at or under that price per running hour are considered |
| Sandbox timeout (60 s) and command timeout (30 s) | E2B | The sandbox ends even if the code hangs; `kill()` runs in a `finally` |

Limits are checked about every minute; once a limit is reached, new launches are refused. A stopped server keeps its disk, which
is still billed: delete it with `apidly destroy ins_ID` when done.

## Install

```bash
npm install                                   # e2b, pinned to 2.67.1
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-sdk-0.1.86.tgz
grep -F apidly-sdk-0.1.86.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install --no-save ./apidly-sdk-0.1.86.tgz               # getSpendStatus() and isLimitError are in 0.1.59 and newer
```

## Run

```bash
export E2B_API_KEY=...        # from your E2B account; used only by Sandbox.create
export APIDLY_API_KEY=...     # scope "servers", with a monthly spending limit you are happy to lose
node agent.mjs                # sandbox step, then limit check and quote; starts nothing
node agent.mjs --launch       # may start one capped GPU server per task
apidly servers && apidly usage
```

The example task is fixed in `agent.mjs` (`UNTRUSTED_CODE`). Replace it with code your own agent generated.

## Offline test

```bash
node --test test/agent.test.mjs
```

The tests inject mocks for the E2B `Sandbox` and the Apidly client (no keys, no network). They check the sandbox timeout, that no
env is passed in, that the sandbox is killed after a success and after a failure, that invalid output never reaches Apidly, the
room check (limit reached, worst case too large, limit unreadable), that a limit refusal at launch ends the run without a retry,
and that other errors are not swallowed.
