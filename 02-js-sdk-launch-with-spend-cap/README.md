# 02 - JavaScript SDK: list plans, launch with a spend cap

`launch.mjs` lists the cheapest available plans, prices a launch without creating anything and, with `--launch`, starts the
server at exactly that price with an automatic stop after a maximum runtime or a spend cap.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-sdk-0.1.58.tgz
grep -F apidly-sdk-0.1.58.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install ./apidly-sdk-0.1.58.tgz
```

Node 18 or newer. The package keeps the name `@apidly/sdk`.

## Run

```bash
export APIDLY_API_KEY=...            # scope "servers"
node launch.mjs                      # lists plans and prices the launch; starts nothing
node launch.mjs --launch             # starts the server
```

Environment variables: `MAX_HOURLY_USD` (default 0.80), `SPEND_CAP_USD` (default 2), `MAX_RUNTIME_HOURS` (default 2).

How the cap works: `automation.spendCapCents` and `automation.maxRuntimeHours` are rules kept with the request and applied
once the server exists; `shownPrice(quote)` makes the API refuse the launch with `price_changed` if it got dearer than the
estimate. A stopped server keeps its disk, which is still charged: delete it with `apidly destroy ins_ID` when done.

Docs: https://apidly.com/docs/sdks and https://apidly.com/docs/api-reference
