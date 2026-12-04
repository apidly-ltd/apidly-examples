#!/usr/bin/env bash
# Run a command on the server over SSH, then stop it. Usage: ./connect-and-stop.sh ins_ID
set -euo pipefail
ID=${1:?usage: connect-and-stop.sh ins_ID}

apidly ssh "$ID" -- nvidia-smi        # runs the command on the server and prints the GPU table
apidly stop "$ID" --wait              # the disk is kept, and still charged, while stopped
# apidly start "$ID" --wait           # bring it back
# apidly destroy "$ID"                # delete the server and its disk: ends every charge (asks first)
