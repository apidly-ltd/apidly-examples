# 20 - Nightly batch embeddings with a spend cap

A cron job that starts one Apidly GPU server, embeds the day's new documents on it with the **Embeddings and reranking server
(Infinity)** template, copies the vectors back and stops the server. The server is created once and then started and stopped,
never recreated, so the model stays on its disk. Companion to the guide
[Schedule nightly batch embeddings with a spend cap](https://apidly.com/blog/schedule-nightly-batch-embeddings-with-a-spend-cap).

| File | What it is |
| --- | --- |
| `nightly-embed.sh` | The cron script: start, copy up, embed, copy back; `trap ... EXIT` stops the server however it ends |
| `embed.py` | Runs on the server: waits for the model, embeds `/workspace/in.jsonl` in batches, writes `/workspace/out.jsonl` (standard library only) |
| `setup-limits.sh` | Puts the automation rules on the server once |

## What costs money, and what stops it

A night costs the hourly price times the time the server runs (start, model load, embedding, stop), billed per second. The rest
of the day only its disk is billed. Prices change: read them from `apidly plans` and `apidly cost SERVER_ID`, not from this file.

| Layer | Where | What it does |
| --- | --- | --- |
| `trap ... EXIT` | `nightly-embed.sh` | Stops the server after success, failure and Ctrl-C. `set -e` ends the script at the first failed step. |
| `--max-runtime-hours 2` | server automation | Stops the server two hours after each start; every night is a new window. About twice a normal run. |
| `--idle-threshold 5 --idle-minutes 20` | server automation | Stops it when GPU use stays under 5 percent for 20 minutes, for the night the script dies after the last batch. |
| `--spend-cap LIMIT_USD` | server automation | Stops it when its lifetime charge reaches the amount. A lifetime figure, not a nightly one: review it each month. |
| Monthly budget | Apidly, **Settings** | `apidly budget set --monthly LIMIT_USD`. Limits are checked about every minute; once a limit is reached, new launches are refused. |

The rules live on the server, so they still apply if the scheduler computer is off or loses its network after the start.

## Set up

```bash
# 1. Create the server once and let the first start download the model (see the guide), then stop it
apidly plans --available --min-vram 8 --sort price --limit 3
apidly deploy --plan PLAN_SLUG --template embeddings-server --ssh-key SSH_KEY_ID --label nightly-embeddings --dry-run
apidly deploy --plan PLAN_SLUG --template embeddings-server --ssh-key SSH_KEY_ID --label nightly-embeddings --wait
apidly stop SERVER_ID --wait

# 2. Put the limits on it
SERVER_ID=ins_... LIMIT_USD=5 ./setup-limits.sh

# 3. Run the script once by hand and look at the output before you schedule anything
SERVER_ID=ins_... ./nightly-embed.sh
```

`new_docs.jsonl` (override with `DOCS=`) is your own export of what changed since the last run, one `{"id": ..., "text": ...}` per
line. Producing it is the one part only you can write. Load `vectors-DATE.jsonl` into your vector store when the script ends.
Use the same `EMBED_MODEL` (default `BAAI/bge-small-en-v1.5`) as your search queries.

## Schedule

Give the job its own key, so the scheduler can start and stop servers and do nothing else, then add a cron entry
(`crontab -e`) for 02:30 every night:

```bash
apidly api-keys create nightly-embeddings --scope servers --expires 90d   # the CLI gives the full scope unless you pass --scope
apidly login                                                              # or set APIDLY_API_KEY in the job's environment
```

```text
30 2 * * * SERVER_ID=ins_... APIDLY=/full/path/to/apidly /home/you/embeddings/nightly-embed.sh >> /home/you/embeddings/nightly.log 2>&1
```

Cron has a short search path, hence `APIDLY=` with the full path. The same script runs from a scheduled CI workflow.
A refused start (low balance, a limit you set, no capacity) ends the script with a message in the log, and nothing keeps running.

## Offline test

```bash
python -m unittest discover -s tests -v
```

Standard library only. A local HTTP stub plays the embeddings server (batching, the key from `credentials.txt`, the wait for the
model) and a fake `apidly` plays the CLI: the tests check the order of calls, that the server is stopped after a failed step and
after a refused start, and that an empty export starts nothing. No API call, nothing billed.
