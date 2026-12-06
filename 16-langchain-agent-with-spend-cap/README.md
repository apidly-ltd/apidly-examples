# 16 - LangChain agent with a spend cap

`agent.py` is a small [LangChain](https://python.langchain.com) agent that talks to one of your Apidly serverless endpoints
with [`langchain-apidly`](https://github.com/apidly-ltd/apidly-integrations/tree/main/langchain-apidly) (`ChatApidly` and the
read-only `ApidlyToolkit`) under an API key that has its own **spending limit**. It can read your plans, templates, servers
and monthly budget; it cannot start, stop or delete anything.

## What costs money, and what stops it

Each question makes model calls on your endpoint, billed per second while a worker runs. Three limits keep that bounded, and
the one that matters is not in this script:

| Limit | Where | What it does |
| --- | --- | --- |
| Key spending limit | Apidly, set on the key | At the limit the endpoint answers `403 key_limit_reached`. A prompt-injected or looping agent cannot raise it. |
| `max_retries=0` and the `key_limit_reached` check | `agent.py` | A refused call is not repeated; the agent prints why and exits with code 3. |
| `MAX_STEPS` (6) and `MAX_TOKENS` (512) | `agent.py` | One question makes at most 6 model calls of at most 512 tokens. |

Create the key in the console under **API keys**: give it the narrowest scope that works (`servers` to call endpoints) and a
spending limit you are happy to lose. Prices change: read them from the console, not from this file.

## Install

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt     # langchain-apidly from GitHub at a pinned commit (not on PyPI yet)
```

Python 3.10 or newer.

## Run

```bash
export APIDLY_API_KEY=...           # the key with the spending limit
export APIDLY_ENDPOINT_ID=...       # a serverless endpoint of yours (console > Endpoints)
export MODEL=Qwen/Qwen2.5-7B-Instruct   # the model it serves; tool calling needs a model and template that support it
python agent.py "How much of my monthly budget is used?"
```

Exit code: 0 answered, 1 error, 3 the key's spending limit is reached.

## Offline test

```bash
python -m unittest discover -s tests -v
```

Every HTTP call (the endpoint and the Apidly API) goes to `httpx.MockTransport`; nothing is billed. It covers the tool loop,
the request the endpoint receives, a read-only toolkit, the 403 `key_limit_reached` stop (one request, no retry) and the step cap.
