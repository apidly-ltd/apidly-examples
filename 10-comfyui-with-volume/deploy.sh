#!/usr/bin/env bash
# Create a volume, price a ComfyUI server that mounts it at /volume, deploy it, set an automatic stop.
# Read before running: this creates a billed volume and a billed server. Prices are shown first and each asks for a "y".
set -euo pipefail

PLAN=${PLAN:?set PLAN to a plan SLUG from: apidly plans --available --min-vram 24 --sort price --limit 5}
SSH_KEY=${SSH_KEY:?set SSH_KEY to the id of one of your SSH keys (apidly ssh-keys)}
VOLUME=${VOLUME:?set VOLUME to the id of a volume, or create one first: apidly volumes create comfy-models --size 100 --plan "$PLAN"}

apidly volumes availability "$VOLUME"     # can a server with this volume start now?

# 1. Price it. Nothing starts.
apidly deploy --plan "$PLAN" --template comfyui --ssh-key "$SSH_KEY" \
  --volume "$VOLUME" --mount /volume --env MODEL_URL= --dry-run

# 2. Deploy. Shows the price per hour and asks "Deploy? [y/N]".
apidly deploy --plan "$PLAN" --template comfyui --ssh-key "$SSH_KEY" --label comfyui \
  --volume "$VOLUME" --mount /volume --env MODEL_URL= --wait

apidly servers --search comfyui
echo "Next: ./limits-and-links.sh ins_ID"
