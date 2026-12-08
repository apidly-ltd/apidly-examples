# 13 - RAG with LangChain and vLLM

Answer questions about your own documents with [LangChain](https://python.langchain.com) and an open model served by the
`vllm-openai` template on an Apidly GPU server. vLLM speaks the OpenAI-compatible API, so LangChain's `ChatOpenAI` works
after changing the base URL and key.

<a href="https://apidly.com/console/deploy?template=vllm-openai&utm_source=github&utm_medium=readme&utm_campaign=examples-rag-vllm"><picture><source media="(prefers-color-scheme: dark)" srcset="../docs/launch-on-apidly-dark.svg"><img alt="Launch on Apidly" src="../docs/launch-on-apidly-light.svg" height="40"></picture></a>

Opens the launch form with the `vllm-openai` template selected. You review the plan and the spend cap, then press Launch yourself; nothing starts on its own.

`rag.py` reads the server's port-8000 address and its generated API key from the Apidly API, finds the most relevant passages
in `knowledge/` with a small BM25 retriever (no embedding model, so the GPU only serves the chat model), and asks the model to
answer from those passages only, citing the file names. Replace `knowledge/` with your own `.md` or `.txt` files, or swap
`KeywordRetriever` for any LangChain retriever; the chain stays the same.

## What it costs

`deploy.sh` runs `apidly deploy --dry-run` first: it prints the price per running hour (disk included) and anything that would
refuse the launch, and creates nothing. The real deploy shows the price again and asks `Deploy? [y/N]`. Billing is per second
while the server runs; `rag.py` itself starts nothing. Prices change: read them from `apidly plans`, not from this file.

## Install

The CLI as in [01](../01-cli-quickstart). Python 3.11 or newer:

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt      # pinned; the apidly wheel comes from apidly.com with its sha256
```

## Run

```bash
PLAN=<plan slug> MODEL=Qwen/Qwen2.5-7B-Instruct ./deploy.sh
apidly automation set ins_ID --idle-threshold 5 --idle-minutes 30
apidly automation set ins_ID --max-runtime-hours 4

export APIDLY_API_KEY=...            # read access to servers is enough
SERVER_ID=ins_ID python rag.py "How long do refunds take, and can I return a gift card?"
```

The model needs a few minutes to download and load after the server reaches **Running**; until then `rag.py` says port 8000 is
not open yet. A 7B model at 16-bit wants a 24 GB GPU. Gated models need `--env HF_TOKEN=...` at deploy.

Other settings: `MODEL` (default: the first model the server lists), `TOP_K` (passages per question, default 3),
`KNOWLEDGE_DIR` (default `./knowledge`). To skip the Apidly API, set `VLLM_BASE_URL` (ending in `/v1`) and `VLLM_API_KEY`
from `apidly servers show ins_ID`.

Without the gateway the address is plain `http`. For private documents deploy with `--ssh-key ID`, run
`apidly tunnel ins_ID 8000` and use `VLLM_BASE_URL=http://localhost:8000/v1`.

## Tests

Offline: the Apidly API is a fake transport and vLLM is a local stub server, so nothing is called or billed.

```bash
python -m unittest discover -s tests -v
```

## Cleanup

```bash
apidly stop ins_ID       # compute charge ends; disk and downloaded model kept (disk still billed)
apidly destroy ins_ID    # delete the server and its disk: ends every charge
```

Docs: [vLLM guide](https://apidly.com/blog/run-an-open-llm-with-vllm-on-a-cloud-gpu) - [Automation](https://apidly.com/docs/automation) - [Python SDK](https://apidly.com/docs/sdks)
