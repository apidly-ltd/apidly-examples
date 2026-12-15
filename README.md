# apidly-examples

[![CI](https://github.com/apidly-ltd/apidly-examples/actions/workflows/check.yml/badge.svg)](https://github.com/apidly-ltd/apidly-examples/actions/workflows/check.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/apidly-ltd/apidly-examples/badge)](https://scorecard.dev/viewer/?uri=github.com/apidly-ltd/apidly-examples)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)

Small, runnable examples for [Apidly](https://apidly.com), the AI developer platform from APIDLY LTD: build, deploy and serve AI on GPU servers and serverless endpoints, billed per second with no subscription.

![apidly command help](./docs/cli-help-terminal.png)

![apidly CLI session](./docs/cli-session.svg)

Links: [website](https://apidly.com) - [docs](https://apidly.com/docs) - [API reference](https://apidly.com/docs/api-reference) - [downloads and checksums](https://apidly.com/downloads/latest.json) - [changelog](https://apidly.com/changelog)

Every example reads your key from `APIDLY_API_KEY` (create one in the console under **API keys**), shows the price before it starts anything billed, sets a cap, and says how to stop or delete what it made. Read each script before running it.

| # | Example | Run it with |
| --- | --- | --- |
| 01 | [CLI quickstart](./01-cli-quickstart): deploy a template, SSH in, stop | CLI 0.1.59, `./quickstart.sh` or `./quickstart.ps1` |
| 02 | [JS SDK](./02-js-sdk-launch-with-spend-cap): list plans, launch with a spend cap | `@apidly/sdk` 0.1.58, `node launch.mjs` |
| 03 | [Python SDK](./03-python-sdk-launch-with-spend-cap): the same in Python | `apidly` 0.1.60, `python launch.py` |
| 04 | [Serverless endpoint](./04-serverless-endpoint): OpenAI-compatible call in JS and Python | `node call.mjs`, `python call.py` |
| 05 | [MCP server](./05-mcp-server): config for Claude, Cursor; read-only by default | `apidly-mcp` 0.1.49 ([MCPB bundle](https://github.com/apidly-ltd/apidly-mcp/releases/tag/v0.1.50)) |
| 06 | [Terraform](./06-terraform-server): a priced, capped server (provider installed locally) | `terraform plan` |
| 07 | [GitHub Actions](./07-github-actions-deploy): deploy with the CLI and a secret key | copy `deploy.yml` |
| 08 | [Budget guard](./08-budget-guard): exit-code spend check that can stop servers | `node guard.mjs` |
| 09 | [Ollama server](./09-ollama-server): priced, capped, called with its own key | CLI 0.1.59, `./deploy.sh` |
| 10 | [ComfyUI with a volume](./10-comfyui-with-volume): auto-stop, models kept between servers | CLI 0.1.59, `./deploy.sh` |
| 11 | [Budget guard service](./11-deploy-buttons): Render and Railway deploy buttons, health check, scheduled check | `node server.mjs`, `node --test` |
| 12 | [Agent spend governance](./12-agent-spend-governance): a GPU task agent over MCP with a scoped key, price check, human approval, audit log and cleanup; offline mock included | `node agent.mjs --mock happy`, `npm test` |
| 13 | [RAG with LangChain and vLLM](./13-rag-langchain-vllm): answer from your documents with citations through the `vllm-openai` template's OpenAI-compatible API; offline tests | `python rag.py "question"`, `python -m unittest` |
| 14 | [Python batch job](./14-python-batch-job): launch with the SDK, run under a hard time limit, collect outputs, always delete the server; offline tests | `python batch.py --launch`, `python -m unittest` |
| 15 | [n8n workflow](./15-n8n-workflow): importable workflow with the `n8n-nodes-apidly` node: quote, launch with a spend cap and a maximum runtime, wait, chat completion, delete; offline structure test | import `workflow.json`, `node --test test/workflow.test.mjs` |
| 16 | [LangChain agent with a spend cap](./16-langchain-agent-with-spend-cap): `langchain-apidly` agent on an endpoint under a key with its own spending limit; stops on `key_limit_reached`; offline tests with mocked HTTP | `python agent.py "question"`, `python -m unittest` |
| 17 | [OpenAI Agents SDK agent with a budget](./17-openai-agents-sdk-budget): Python agent on the Apidly MCP server with a tool filter and `--max-hourly-usd`; reads and quotes by default, `--launch` allows one capped server; offline tests with a mock MCP server | `python agent.py`, `python -m unittest` |
| 18 | [Claude Agent SDK agent with a budget](./18-claude-agent-sdk-budget): TypeScript agent on the Apidly MCP server with `allowedTools`, a price ceiling and a run budget; offline tests of the limits | `node agent.ts`, `node --test test/options.test.ts` |
| 19 | [Vercel AI SDK agent with approval](./19-vercel-ai-sdk-approval): `apidlyTools()` with `needsApproval` round trip, a spend cap and runtime limit on every server; offline tests with a scripted model | `node agent.ts`, `node --test test/approval.test.ts` |
| 20 | [Nightly batch embeddings](./20-nightly-embeddings): cron script that starts a server, embeds the day's documents, copies the vectors back and stops the server on exit, with automation rules; offline tests | `./nightly-embed.sh`, `python -m unittest` |
| 21 | [Agent that reads its budget](./21-agent-reads-its-budget): loop that reads the key's remaining limit with `me()`, quotes with a dry run, launches only if hourly price x maximum runtime fits, asks a person if not, stops on a limit refusal without retrying, and sets automation rules; offline tests | `python agent.py`, `python -m unittest` |
| 22 | [Webhook: key limit reached](./22-webhook-limit-reached): receiver that verifies `Apidly-Signature`, skips repeats, pauses a queue file and posts to Slack on `api_key.limit_reached`; offline tests | `node receiver.mjs`, `node --test test/receiver.test.mjs` |
| 23 | [E2B sandbox + GPU step](./23-e2b-sandbox-gpu-agent): agent that runs untrusted code in an E2B sandbox on CPU (no Apidly key inside), then reads its key's limit with `getSpendStatus()`, quotes, launches one capped server only if the worst case fits, and stops on a limit refusal without retrying; offline tests with mocks | `node agent.mjs`, `node --test test/agent.test.mjs` |
| 24 | [Chat command GPU bot](./24-chat-command-gpu): `/gpu start or stop` for Discord or Slack (and a terminal runner) on a key with a monthly spending limit; fixed app list, stop rules and a price lock on every server, limit refusals reported and never retried; offline tests with a mock client | `node chat.mjs status`, `node --test test/gpu.test.mjs` |
| — | [API collections](./collections): every REST operation for Postman and Bruno, with dry-run launch requests and an `APIDLY_API_KEY` variable | import the JSON or open `collections/bruno/apidly` |

Everything installs from apidly.com (checksums in `SHA256SUMS`); each example's README has the exact lines. The packages keep their names (`@apidly/sdk`, `apidly`, `apidly-mcp`).

## Checks

`scripts/check.sh` syntax-checks the JavaScript, Python, shell and JSON files, runs the offline tests of examples 11, 12, 15, 18, 22, 23 and 24 (`node --test`; example 12 against its mock MCP server), of example 19 (`node --test`; needs `ai`, `zod` and the provider tarball, see its README) and of examples 13, 14, 16, 17, 20 and 21 (`python -m unittest`, fake API transport, mock MCP server and local stubs; install the pinned `requirements.txt` of 13, 14, 16, 17 and 21 first) and runs `terraform fmt -check` when Terraform is installed. It never calls the API.

## Community

Questions, ideas and things you built belong in [Discussions](https://github.com/apidly-ltd/apidly-examples/discussions). Reproducible bugs go in [Issues](https://github.com/apidly-ltd/apidly-examples/issues), and [good first issues](https://github.com/apidly-ltd/apidly-examples/labels/good%20first%20issue) are a place to start contributing. Vulnerabilities: see [SECURITY.md](./SECURITY.md), not a public thread.

## Contributing, security, license

[CONTRIBUTING.md](./CONTRIBUTING.md) - [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) - [SECURITY.md](./SECURITY.md) (hello@apidly.com) - Apache License 2.0, see [LICENSE](./LICENSE). Copyright 2026 APIDLY LTD.

<!-- apidly-family -->
---

Part of [Apidly](https://apidly.com) by APIDLY LTD. Docs: [apidly.com/docs](https://apidly.com/docs). More open source: [CLI](https://github.com/apidly-ltd/apidly-cli) · [GPU benchmarks](https://github.com/apidly-ltd/apidly-gpu-benchmarks) · [LangChain, LlamaIndex, Vercel AI SDK](https://github.com/apidly-ltd/apidly-integrations) · [JavaScript SDK](https://github.com/apidly-ltd/apidly-js) · [MCP server](https://github.com/apidly-ltd/apidly-mcp) · [Python SDK](https://github.com/apidly-ltd/apidly-python) · [voice agent](https://github.com/apidly-ltd/apidly-voice-agent) · [GPU budget desk](https://github.com/apidly-ltd/gpu-budget-desk) · [n8n node](https://github.com/apidly-ltd/n8n-nodes-apidly) · [GitHub Action](https://github.com/apidly-ltd/setup-apidly) · [Terraform provider](https://github.com/apidly-ltd/terraform-provider-apidly).
