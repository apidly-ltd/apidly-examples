#!/usr/bin/env bash
# Price a vLLM server, deploy it, and set automatic stops.
# Read before running: this starts a billed server. The price is shown first and nothing starts without a "y".
set -euo pipefail

PLAN=${PLAN:?set PLAN to a plan SLUG from: apidly plans --available --min-vram 24 --sort price --limit 5}
MODEL=${MODEL:-Qwen/Qwen2.5-7B-Instruct}
MAX_MODEL_LEN=${MAX_MODEL_LEN:-8192}

# 1. Price it and see anything that would refuse the request. Nothing starts.
apidly deploy --plan "$PLAN" --template vllm-openai --env "MODEL=$MODEL" --env "MAX_MODEL_LEN=$MAX_MODEL_LEN" --dry-run

# 2. Deploy. Shows the price per hour and asks "Deploy? [y/N]". --wait returns once the server runs.
apidly deploy --plan "$PLAN" --template vllm-openai --env "MODEL=$MODEL" --env "MAX_MODEL_LEN=$MAX_MODEL_LEN" --label rag-vllm --wait

# 3. Note the server ID (ins_...), then set the stops on it.
apidly servers --search rag-vllm
echo "Next, with that ID:"
echo "  apidly automation set ins_ID --idle-threshold 5 --idle-minutes 30   # stop when the GPU is idle for 30 min"
echo "  apidly automation set ins_ID --max-runtime-hours 4                 # stop after 4 h of running"
echo "  apidly automation set ins_ID --spend-cap 5                         # stop after 5 dollars"
echo "  SERVER_ID=ins_ID python rag.py \"How long do refunds take?\""
