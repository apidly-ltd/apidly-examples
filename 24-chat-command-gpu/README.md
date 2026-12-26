# 24 - Start a GPU from a Discord or Slack command, with a spending limit on the bot's key

A chat command such as `/gpu start comfyui` and `/gpu stop comfyui` for a small team that shares one GPU. `gpu.mjs` is the part that
talks to Apidly through the [JS SDK](../02-js-sdk-launch-with-spend-cap); `discord.mjs` and `slack.mjs` are thin front ends, and
`chat.mjs` runs the same logic from a terminal so you can try it without a chat app. Matches the guide
[Start a GPU from a Discord or Slack command](https://apidly.com/blog/start-a-gpu-from-a-discord-or-slack-command-with-a-per-key-spend-limit)
(it uses the CLI; this example uses the SDK). Needs Node 20.6 or newer.

| Piece | What it does |
| --- | --- |
| Key with a limit | Create a key for the bot only: `apidly api-keys create discord-gpu-bot --scope servers --monthly-limit 50 --expires 90d`. A key with a limit cannot change limits, so nobody in the chat can raise it |
| Fixed choices | A user picks an app from `APPS`; the plan, SSH key and prices come from `.env`, never from the command |
| Stop rules | `maxRuntimeHours` (3), `idle` (under 5 percent GPU use for 30 minutes) and `spendCapCents` go in the create request, so no server runs without them |
| Price lock | `servers.estimate(...)` first, then `servers.create({ ...body, ...shownPrice(quote) })`: refused, not started, if the price rose or is above `GPU_MAX_HOURLY_USD` |
| One server per app | A stopped server is started again; a running one is left alone; one command runs at a time |
| Limits | `isLimitError(err)` ends the command with a message for a person. It is never retried ([API errors for AI agents](https://apidly.com/docs/agent-errors-and-retries#stop-and-ask-a-person)) |

Limits are checked about every minute; once a limit is reached, new launches are refused. A stopped server keeps its disk, which is
still billed: delete it with `apidly destroy ins_ID` when the team is done.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-sdk-0.1.86.tgz
grep -F apidly-sdk-0.1.86.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install ./apidly-sdk-0.1.86.tgz              # the SDK (isLimitError needs 0.1.59 or newer)
npm install discord.js                          # only for discord.mjs
npm install @slack/bolt                         # only for slack.mjs
cp .env.example .env                            # fill in; keep it out of version control
```

`.env` holds `APIDLY_API_KEY` (the bot's key), `GPU_PLAN` (list plans with `apidly plans --available --min-vram 12 --sort price`),
`GPU_SSH_KEY`, `GPU_MAX_HOURLY_USD` and `GPU_SPEND_CAP_USD`. Discord also needs `DISCORD_TOKEN`, `DISCORD_APP_ID`,
`DISCORD_GUILD_ID` and `DISCORD_ROLE_ID`; Slack needs `SLACK_BOT_TOKEN` and `SLACK_APP_TOKEN`.

## Run

```bash
node --env-file=.env chat.mjs status            # try it from a terminal first
node --env-file=.env chat.mjs start comfyui     # starts one capped server
node --env-file=.env chat.mjs stop comfyui
node --env-file=.env discord.mjs register       # once, then:
node --env-file=.env discord.mjs                # or: node --env-file=.env slack.mjs
```

Only members with `DISCORD_ROLE_ID` can use the Discord command. Slack has no role check built in: add the command to a private
channel. Add an account-wide limit as a second wall with `apidly budget set --monthly LIMIT_USD`.

## Offline test

```bash
node --test test/gpu.test.mjs
```

The tests use a mock client (no key, no network). They check that unknown apps and commands never reach Apidly, that a launch carries
the tag, stop rules and quoted price, that a stopped server is restarted and a running one left alone, that a high price or a
blocker starts nothing, that a limit refusal is reported once and not retried, and that other errors are logged, not swallowed.
