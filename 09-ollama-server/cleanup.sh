#!/usr/bin/env bash
# Usage: ./cleanup.sh ins_ID [destroy]
# Stop ends the compute charge; the disk (and the models on it) is kept and still billed.
# Destroy deletes the server and its disk and ends every charge. It cannot be undone and asks first.
set -euo pipefail
ID=${1:?usage: cleanup.sh ins_ID [destroy]}

if [ "${2:-}" = "destroy" ]; then
  apidly destroy "$ID"
else
  apidly stop "$ID" --wait
  # apidly start "$ID" --wait    # bring it back; read `apidly servers show` again, the address can change
fi
