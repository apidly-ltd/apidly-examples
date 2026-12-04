# 04 - Call a serverless endpoint (OpenAI-compatible)

A serverless endpoint gives you one HTTPS address for an HTTP server and runs it on as many GPU workers as your traffic needs.
For an OpenAI-compatible server (the vLLM endpoint worker template, or an endpoint created **From a model**), the endpoint's
OpenAI base URL works with any OpenAI client:

```
https://apidly.com/api/v1/endpoints/EPN_ID/openai/v1
```

Both scripts call `POST {base}/chat/completions` with your API key as a bearer token, using only the standard library of
their language. See https://apidly.com/docs/endpoints.

## Create the endpoint first

In the console choose **Endpoints > New endpoint > From a model**, or from a terminal (this costs money while workers run;
see `apidly endpoints create --help` for the `--max-spend` hourly cap):

```bash
apidly endpoints create --model Qwen/Qwen2.5-7B-Instruct --min-workers 0 --max-workers 2 --dry-run   # prices it, creates nothing
apidly endpoints create --model Qwen/Qwen2.5-7B-Instruct --min-workers 0 --max-workers 2
```

Or with the SDK: `apidly.endpoints.create({ model, minWorkers: 0, maxWorkers: 2, maxHourlySpendUsd: "3" })`. With
`minWorkers: 0` the endpoint scales to zero when idle, and `apidly.endpoints.pause(id)` releases the workers.

## Run

```bash
export APIDLY_API_KEY=... ENDPOINT_ID=epn_... MODEL=Qwen/Qwen2.5-7B-Instruct
node call.mjs      # Node 18+
python call.py     # Python 3.9+
```

The first request waits while a worker starts, so allow a few minutes.

## Per-token Model API

A separate Model API at `https://apidly.com/v1` (per-token billing, no servers) is documented at
https://apidly.com/docs/model-api; it is not switched on for every account yet, so these examples use an endpoint you create.
