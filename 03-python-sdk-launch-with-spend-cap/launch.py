"""List plans, price a launch, then start a server with a spend cap and a maximum runtime.

Starts a billed server only when you pass --launch. Run: APIDLY_API_KEY=... python launch.py [--launch]
"""
import os
import sys

from apidly import ApiError, Client, shown_price

MAX_HOURLY_USD = float(os.environ.get("MAX_HOURLY_USD", "0.80"))  # refuse anything dearer per running hour
SPEND_CAP_USD = float(os.environ.get("SPEND_CAP_USD", "2"))  # the server stops after this much spend
MAX_RUNTIME_HOURS = int(os.environ.get("MAX_RUNTIME_HOURS", "2"))
launch = "--launch" in sys.argv[1:]

client = Client(api_key=os.environ["APIDLY_API_KEY"])

# 1. Plans that can be started now, cheapest first.
plans = client.plans.list(
    availability="available", min_vram_gb=24, max_price_usd=MAX_HOURLY_USD, sort="price", limit=5
)["plans"]
for p in plans:
    print(f"{p['slug']}  {p['gpuCount']}x {p['gpuModel']}  {p['vramGb']} GB  ${p['hourlyPriceUsd']}/h")
if not plans:
    sys.exit("No available plan within the price limit.")

templates = client.templates.list()["templates"]
template = next((t for t in templates if t["slug"] == "pytorch"), templates[0])
keys = client.ssh_keys.list()["keys"]

request = dict(
    plan_id=plans[0]["id"],
    template_id=template["id"],
    label="sdk-spend-cap",
    disk_gb=40,
    ssh_key_ids=[k["id"] for k in keys[:1]],
    # Applied once the server exists: stop after the runtime or the spend, whichever comes first.
    automation={"maxRuntimeHours": MAX_RUNTIME_HOURS, "spendCapCents": round(SPEND_CAP_USD * 100)},
)

# 2. Price it without creating anything.
quote = client.servers.estimate(**request)["quote"]
print(f"per running hour, disk included: ${quote['totalHourlyUsd']}; blockers: {', '.join(quote['blockers']) or 'none'}")
if quote["blockers"] or float(quote["totalHourlyUsd"]) > MAX_HOURLY_USD:
    sys.exit("Not launching: blocked or above MAX_HOURLY_USD.")
if not launch:
    sys.exit("Dry run only. Pass --launch to start the server.")

# 3. Launch at exactly that price: the API refuses (price_changed) and creates nothing if it rose meanwhile.
try:
    result = client.servers.create(**request, **shown_price(quote))
except ApiError as e:
    sys.exit(f"{e.code}: {e}")
server = result["server"]
if server is None:
    print("Waiting for approval, deployment status:", result["deployment"]["status"])
else:
    print(f"Started {server['id']} ({server['status']}). It stops by itself after {MAX_RUNTIME_HOURS} h or ${SPEND_CAP_USD}.")
    print(f"Delete it when done: apidly destroy {server['id']}")
