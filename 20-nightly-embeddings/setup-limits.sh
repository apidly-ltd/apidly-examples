#!/usr/bin/env bash
# Put the stop rules on the server once. They live on the server, so they apply to every start, even if the
# scheduler computer is off or cut off halfway. Read before running: it changes the server's automation rules.
set -euo pipefail
SERVER_ID=${SERVER_ID:?set SERVER_ID to your server id (ins_...)}
LIMIT_USD=${LIMIT_USD:?set LIMIT_USD to the most this server may be charged over its whole life}
APIDLY=${APIDLY:-apidly}

# Stop 2 hours after each start (a new run starts a new window), or when the GPU stays under 5 percent for 20 minutes
# (the night the script crashes after the last batch; loading the model leaves the GPU quiet too, so keep the minutes long),
# or when the lifetime charge reaches LIMIT_USD. The cap is a lifetime figure, not a nightly one: review it each month.
"$APIDLY" automation set "$SERVER_ID" --max-runtime-hours 2 --idle-threshold 5 --idle-minutes 20 --spend-cap "$LIMIT_USD"
"$APIDLY" automation get "$SERVER_ID"
