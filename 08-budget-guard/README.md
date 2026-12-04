# 08 - Spend-cap and budget guard

[`guard.mjs`](./guard.mjs) reads your balance, the hourly cost of your running servers and this month's spend, compares them with
limits you set and exits with a code a scheduler understands. With `--stop` it also stops the running servers when a limit is exceeded.

| Exit code | Meaning |
| --- | --- |
| 0 | Within limits |
| 3 | A limit is exceeded (servers were stopped if you passed `--stop`) |
| 1 | The check failed (network, rejected key) |

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-sdk-0.1.58.tgz
grep -F apidly-sdk-0.1.58.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install ./apidly-sdk-0.1.58.tgz
```

## Run

```bash
export APIDLY_API_KEY=...        # Read only is enough without --stop; --stop needs the "servers" scope
MAX_HOURLY_USD=2 MAX_MONTHLY_USD=100 node guard.mjs
```

Run it from cron or CI, for example hourly: `0 * * * * APIDLY_API_KEY=... node /path/to/guard.mjs --stop`.

## Built-in alternatives

- Per server: `apidly automation set ID --spend-cap 5 --max-runtime-hours 4` stops it after $5 or 4 hours.
- Whole organization: `apidly budget set --monthly 100 --alert 50,80,100` sets a monthly budget with alerts, and `apidly budget status` shows it.
- Shell only: `apidly balance --below 20` exits with code 3 when the balance is under $20.

Docs: https://apidly.com/docs/tutorial-spending-from-scripts
