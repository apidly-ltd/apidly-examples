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
(cd 15-n8n-workflow && node --test test/ >/dev/null && echo "ok  15-n8n-workflow tests (offline)") || status=1
# Examples 13, 14 and 16: offline unittest suites (fake API transport, local stubs). They need the pinned requirements:
# pip install -r 13-rag-langchain-vllm/requirements.txt -r 14-python-batch-job/requirements.txt -r 16-langchain-agent-with-spend-cap/requirements.txt
py=${PYTHON:-python3}
for ex in 13-rag-langchain-vllm 14-python-batch-job 16-langchain-agent-with-spend-cap; do
  case "$ex" in
    13-rag-langchain-vllm) mods="apidly langchain_openai" ;;
    16-langchain-agent-with-spend-cap) mods="langchain_apidly httpx" ;;
    *) mods="apidly" ;;
  esac
  have=1; for mod in $mods; do "$py" -c "import $mod" 2>/dev/null || have=0; done
  if [ "$have" = 1 ]; then
    (cd "$ex" && "$py" -m unittest discover -s tests >/dev/null 2>&1 && echo "ok  $ex tests (offline)") || { echo "FAIL $ex tests: cd $ex && $py -m unittest discover -s tests -v"; status=1; }
  elif [ -n "${CI:-}" ]; then
    echo "FAIL $ex: requirements not installed"; status=1
  else
    echo "skip $ex tests: pip install -r $ex/requirements.txt"
  fi
done
if command -v terraform >/dev/null 2>&1; then
  terraform fmt -check -recursive 06-terraform-server && echo "ok  terraform fmt" || status=1
fi
exit $status
