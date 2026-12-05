#!/usr/bin/env bash
# Offline checks: syntax only, no API call, nothing is started.
set -euo pipefail
cd "$(dirname "$0")/.."
status=0
for f in $(git ls-files '*.mjs'); do node --check "$f" && echo "ok  $f" || status=1; done
for f in $(git ls-files '*.py'); do python3 -m py_compile "$f" && echo "ok  $f" || status=1; done
for f in $(git ls-files '*.sh'); do bash -n "$f" && echo "ok  $f" || status=1; done
for f in $(git ls-files '*.json'); do python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$f" && echo "ok  $f" || status=1; done
(cd 11-deploy-buttons && node --test >/dev/null && echo "ok  11-deploy-buttons tests") || status=1
(cd 12-agent-spend-governance && node --test test/agent.test.mjs >/dev/null && echo "ok  12-agent-spend-governance tests (offline mock)") || status=1
if command -v terraform >/dev/null 2>&1; then
  terraform fmt -check -recursive 06-terraform-server && echo "ok  terraform fmt" || status=1
fi
exit $status
