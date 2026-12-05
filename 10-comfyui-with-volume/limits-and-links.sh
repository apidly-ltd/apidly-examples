#!/usr/bin/env bash
# Set the automatic stop, link the volume's folders into ComfyUI, open the private tunnel.
# Usage: ./limits-and-links.sh ins_ID   (run after "Finishing setup" has cleared; see `apidly logs ins_ID --follow`)
set -euo pipefail
ID=${1:?usage: limits-and-links.sh ins_ID}

# Stop when GPU use stays below 5 percent for 20 minutes, after 6 hours of running, or after 10 dollars of spend.
apidly automation set "$ID" --idle-threshold 5 --idle-minutes 20
apidly automation set "$ID" --max-runtime-hours 6
apidly automation set "$ID" --spend-cap 10
apidly automation get "$ID"

# Folders on the volume, linked into ComfyUI's model folders (the volume is mounted at /volume, not /workspace).
apidly ssh "$ID" -- 'mkdir -p /volume/checkpoints /volume/loras \
  && ln -sfn /volume/checkpoints /workspace/ComfyUI/models/checkpoints/volume \
  && ln -sfn /volume/loras /workspace/ComfyUI/models/loras/volume'

apidly servers show "$ID"                 # "Sign-in user" admin, "Sign-in password"
echo "Opening a private tunnel: http://localhost:8188 (Ctrl-C closes it)"
apidly tunnel "$ID" 8188
