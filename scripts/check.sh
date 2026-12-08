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
(cd 18-claude-agent-sdk-budget && node --test test/options.test.ts >/dev/null && echo "ok  18-claude-agent-sdk-budget tests (offline)") || status=1
(cd 20-nightly-embeddings && python3 -m unittest discover -s tests >/dev/null 2>&1 && echo "ok  20-nightly-embeddings tests (offline)") || { echo "FAIL 20-nightly-embeddings tests"; status=1; }
(cd 22-webhook-limit-reached && node --test test/receiver.test.mjs >/dev/null && echo "ok  22-webhook-limit-reached tests (offline)") || status=1
(cd 23-e2b-sandbox-gpu-agent && node --test test/agent.test.mjs >/dev/null && echo "ok  23-e2b-sandbox-gpu-agent tests (offline, mocks)") || status=1
(cd 24-chat-command-gpu && node --test test/gpu.test.mjs >/dev/null && echo "ok  24-chat-command-gpu tests (offline, mock client)") || status=1
(cd 15-n8n-workflow && node --test test/workflow.test.mjs >/dev/null && echo "ok  15-n8n-workflow tests (offline)") || status=1
# Examples 13, 14, 16, 17 and 21: offline unittest suites (fake API transport, local stubs). They need the pinned requirements:
# pip install -r 13-rag-langchain-vllm/requirements.txt -r 14-python-batch-job/requirements.txt -r 16-langchain-agent-with-spend-cap/requirements.txt -r 17-openai-agents-sdk-budget/requirements.txt -r 21-agent-reads-its-budget/requirements.txt
py=${PYTHON:-python3}
for ex in 13-rag-langchain-vllm 14-python-batch-job 16-langchain-agent-with-spend-cap 17-openai-agents-sdk-budget 21-agent-reads-its-budget; do
  case "$ex" in
    13-rag-langchain-vllm) mods="apidly langchain_openai" ;;
    16-langchain-agent-with-spend-cap) mods="langchain_apidly httpx" ;;
    17-openai-agents-sdk-budget) mods="agents" ;;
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
# Example 19: needs ai, zod and the Apidly provider tarball (see its README; CI builds it from a pinned apidly-integrations commit).
if [ -d 19-vercel-ai-sdk-approval/node_modules/@apidly/ai-sdk-provider ]; then
  (cd 19-vercel-ai-sdk-approval && node --test test/approval.test.ts >/dev/null && echo "ok  19-vercel-ai-sdk-approval tests (offline)") || { echo "FAIL 19-vercel-ai-sdk-approval tests: cd 19-vercel-ai-sdk-approval && node --test test/approval.test.ts"; status=1; }
elif [ -n "${CI:-}" ]; then
  echo "FAIL 19-vercel-ai-sdk-approval: dependencies not installed"; status=1
else
  echo "skip 19-vercel-ai-sdk-approval tests: see its README (Install)"
fi
if command -v terraform >/dev/null 2>&1; then
  terraform fmt -check -recursive 06-terraform-server && echo "ok  terraform fmt" || status=1
fi
exit $status
