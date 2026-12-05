#!/usr/bin/env bash
# Usage: ./cleanup.sh ins_ID [stop|destroy] [vol_ID]
#   stop     compute charge ends; the server's disk is kept and still billed (default)
#   destroy  copies your pictures home, then deletes the server and its disk; the volume keeps its files
# Pass a volume ID as the third argument to delete the volume as well (its files are gone, no undo; asks first).
set -euo pipefail
ID=${1:?usage: cleanup.sh ins_ID [stop|destroy] [vol_ID]}
MODE=${2:-stop}

if [ "$MODE" = "destroy" ]; then
  apidly scp "$ID" :/workspace/ComfyUI/output ./comfyui-output -r    # outputs live on the server disk, not the volume
  apidly destroy "$ID"
else
  apidly stop "$ID" --wait
fi

if [ -n "${3:-}" ]; then
  apidly volumes rm "$3"
else
  echo "The volume is kept and still billed per hour. Delete it with: apidly volumes rm VOLUME_ID"
fi
