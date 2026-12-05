#!/usr/bin/env bash
# Price an Ollama server, deploy it, and print its address and key.
# Read before running: this starts a billed server. The price is shown first and nothing starts without a "y".
set -euo pipefail

PLAN=${PLAN:?set PLAN to a plan SLUG from: apidly plans --available --min-vram 16 --sort price --limit 5}
MODEL=${MODEL:-qwen2.5:7b}

# 1. Price it and see anything that would refuse the request. Nothing starts.
apidly deploy --plan "$PLAN" --template ollama --env "OLLAMA_MODEL=$MODEL" --dry-run

# 2. Deploy. Shows the price per hour and asks "Deploy? [y/N]". --wait returns once the server runs.
apidly deploy --plan "$PLAN" --template ollama --env "OLLAMA_MODEL=$MODEL" --label ollama --wait

# 3. Note the server ID (ins_...) and read the address ("Port 11434") and the per-server "API key".
apidly servers --search ollama
echo "Next: apidly servers show ins_ID, then ./limits-and-call.sh ins_ID ADDRESS API_KEY"
