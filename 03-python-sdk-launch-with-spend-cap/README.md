# 03 - Python SDK: list plans, launch with a spend cap

The same flow as example 02, in Python: list the cheapest available plans, price a launch without creating anything and, with
`--launch`, start the server at exactly that price with an automatic stop after a maximum runtime or a spend cap.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-0.1.60-py3-none-any.whl
grep -F apidly-0.1.60-py3-none-any.whl SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
pip install ./apidly-0.1.60-py3-none-any.whl
```

Python 3.9 or newer, standard library only.

## Run

```bash
export APIDLY_API_KEY=...            # scope "servers"
python launch.py                     # lists plans and prices the launch; starts nothing
python launch.py --launch            # starts the server
```

Environment variables: `MAX_HOURLY_USD` (default 0.80), `SPEND_CAP_USD` (default 2), `MAX_RUNTIME_HOURS` (default 2).
`shown_price(quote)` makes the API refuse the launch (`price_changed`) if it got dearer than the estimate. A stopped server keeps
its disk, which is still charged: delete it with `apidly destroy ins_ID` when done.

Docs: https://apidly.com/docs/sdks
