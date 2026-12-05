# 11 - Budget guard as a web service (Railway and Render)

A tiny Node service (no dependencies, no build step) that checks your Apidly spend on a schedule and, if you switch it on, stops your running servers when a limit is exceeded. It is [example 08](../08-budget-guard) turned into something you can leave running.

| Path | What it does |
| --- | --- |
| `/healthz` | Health check for the platform. Answers `{"ok":true}` without calling the API. |
| `/` | Status page: balance, burn per hour, month to date, last check. Amounts show only with `?token=STATUS_TOKEN`. |
| `/status.json` | The same as JSON; send `Authorization: Bearer STATUS_TOKEN` for amounts. |

API calls it makes (see the [API reference](https://apidly.com/docs/api-reference)): `GET /api/v1/balance` (scope `read`), and only when a limit is exceeded and `STOP_SERVERS=true`: `GET /api/v1/servers?status=running` and `POST /api/v1/servers/{id}/stop` (scope `servers`). The disk of a stopped server is kept, and still charged.

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/apidly-ltd/apidly-examples)

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/[OWNER: template URL after publishing])

On Render the Blueprint is [`render.yaml`](../render.yaml) in the repo root (it points at this folder). You are asked for `APIDLY_API_KEY`; the instance type is `starter` because a free web service sleeps and would skip checks. Check the current price on Render before you click. On Railway the template reads [`railway.toml`](./railway.toml).

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `APIDLY_API_KEY` | required, secret | Create one in the console under **API keys**. Scope `read` reports only; `servers` is needed to stop servers. Add a spend limit to the key. |
| `STATUS_TOKEN` | empty, secret | Without it the page shows no amounts. Render generates one for you. |
| `STOP_SERVERS` | `false` | `true` stops all running servers when a limit is exceeded. Start with `false` and read the log. |
| `MAX_HOURLY_USD` | `2` | Limit on the hourly cost of running servers. |
| `MAX_MONTHLY_USD` | `100` | Limit on month-to-date spend. |
| `MIN_BALANCE_USD` | `0` (off) | Limit on the lowest balance. |
| `CHECK_INTERVAL_MINUTES` | `15` | Minutes between checks (1 or more). |

`PORT` is set by the platform. See [`.env.example`](./.env.example).

## Run and test locally

```bash
APIDLY_API_KEY=... node server.mjs     # then open http://localhost:3000/healthz
node --test                            # offline; the API is faked
```

## Publish the Railway template (owner steps)

1. In Railway, open **Workspace settings > Templates > New template** (or deploy this repo once and use **Create template from project**).
2. Source: `apidly-ltd/apidly-examples`, root directory `11-deploy-buttons`. Start command `node server.mjs` and health check `/healthz` come from `railway.toml`.
3. Add variables: `APIDLY_API_KEY` (no default, description "Apidly API key, scope read or servers"), `STATUS_TOKEN` (default `${{secret(32)}}`), and the rest from the table above with their defaults.
4. Publish, copy the template URL, and replace `[OWNER: template URL after publishing]` in the button above.

Docs: https://apidly.com/docs/tutorial-spending-from-scripts
