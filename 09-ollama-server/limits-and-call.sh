#!/usr/bin/env bash
# Set an automatic stop and a spend cap, then call the Ollama API.
# Usage: ./limits-and-call.sh ins_ID ADDRESS API_KEY   (ADDRESS is host:port from `apidly servers show ins_ID`)
# Private prompts: run `apidly tunnel ins_ID 11434` in another terminal (needs an SSH key at deploy) and pass localhost:11434.
set -euo pipefail
ID=${1:?usage: limits-and-call.sh ins_ID ADDRESS API_KEY}
ADDRESS=${2:?address, for example 203.0.113.7:41234}
KEY=${3:?the API key from apidly servers show}
MODEL=${MODEL:-qwen2.5:7b}

# Stop when GPU use stays below 5 percent for 30 minutes, after 8 hours of running, or after 5 dollars of spend.
apidly automation set "$ID" --idle-threshold 5 --idle-minutes 30
apidly automation set "$ID" --max-runtime-hours 8
apidly automation set "$ID" --spend-cap 5
apidly automation get "$ID"

apidly ports "$ID"                       # checks that port 11434 answers

# Plain http: the key and prompt are not encrypted on the way. Use the tunnel for anything private.
curl -sS "http://$ADDRESS/api/generate" \
  -H "Authorization: Bearer $KEY" \
  -d "{\"model\": \"$MODEL\", \"prompt\": \"Explain per-second billing in one sentence.\", \"stream\": false}"
echo
apidly cost "$ID"                        # what this server has cost so far
