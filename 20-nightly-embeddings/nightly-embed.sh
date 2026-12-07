#!/usr/bin/env bash
# Nightly: start the embeddings server, embed the day's documents on it, copy the vectors back, stop the server.
# Read before running: this starts a billed server (per second while it runs). Run it once by hand before you schedule it.
# The server is stopped when the script ends, whatever happens (success, failure, Ctrl-C), and the limits set by
# ./setup-limits.sh stop it even if this computer is off or loses its network halfway.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

SERVER_ID=${SERVER_ID:?set SERVER_ID to your server id (ins_...): apidly servers --search nightly-embeddings}
DOCS=${DOCS:-new_docs.jsonl}          # your own export of what changed since the last run: {"id": ..., "text": ...} per line
APIDLY=${APIDLY:-apidly}              # cron has a short PATH: set this to the full path if the log says "command not found"

[ -s "$DOCS" ] || { echo "$DOCS is missing or empty: nothing to embed, nothing started."; exit 0; }

# Whatever happens below, the server is stopped when the script ends.
trap '"$APIDLY" stop "$SERVER_ID" --wait' EXIT

"$APIDLY" start "$SERVER_ID" --wait
"$APIDLY" scp "$SERVER_ID" embed.py :/workspace/embed.py
"$APIDLY" scp "$SERVER_ID" "$DOCS" :/workspace/in.jsonl
"$APIDLY" exec "$SERVER_ID" -- python3 /workspace/embed.py
"$APIDLY" scp "$SERVER_ID" :/workspace/out.jsonl "vectors-$(date +%F).jsonl"
echo "wrote vectors-$(date +%F).jsonl: load it into your vector store"
