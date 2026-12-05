# 14 - Python batch job with a hard time limit

`batch.py` uses the [Python SDK](../03-python-sdk-launch-with-spend-cap) to run one batch job on a GPU server from start to
finish: launch, copy the job and its inputs over SSH, run it under a hard time limit, copy the outputs back, and delete the
server. Put it in cron or a CI job; it never leaves a server running.

Replace `job/run.py` (and `inputs/`) with your own work. It runs on the server in `/workspace/batch` and writes to `outputs/`.
The sample counts words in each input file and records the GPU name through PyTorch.

## What it costs, and what stops it

The dry run (no `--launch`) prices the launch and prints the rules it would set; nothing is created. With `--launch` the server
is created at exactly the quoted price (the API refuses with `price_changed` and creates nothing if it rose). Billing is per
second while the server exists. Prices change: read them from `apidly plans`, not from this file.

Three layers keep the bill bounded:

| Layer | Where | What it does |
| --- | --- | --- |
| `timeout --kill-after=30` | on the server | ends the job at `JOB_MINUTES`; a local timeout covers a lost connection |
| `finally:` in `batch.py` | your computer | deletes the server after success, failure, timeout, Ctrl-C or SIGTERM |
| server automation | Apidly | stop after a maximum runtime, stop at `SPEND_CAP_USD`, delete at a fixed `destroyAt` |

The automation rules are sent with the create request, so they apply even if the script crashes or the network drops:
the server stops and is then deleted at `destroyAt` (start-up, job and a margin). `apidly automation get ins_ID` shows them.

## Install

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt      # the apidly wheel from apidly.com, pinned by sha256; standard library only
```

Python 3.9 or newer, plus `ssh` and `scp` on your PATH. An SSH key on the account (`apidly ssh-keys add ~/.ssh/id_ed25519.pub`)
whose private half your SSH agent or `SSH_IDENTITY` provides.

## Run

```bash
export APIDLY_API_KEY=...            # scope "servers"; deleting needs a key created by an owner or admin
python batch.py                      # plan, price and rules; starts nothing
python batch.py --launch             # runs the job, copies outputs to ./outputs, deletes the server
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_HOURLY_USD` | 0.80 | refuse a launch dearer than this per running hour, disk included |
| `SPEND_CAP_USD` | 2 | server-side stop at this spend |
| `JOB_MINUTES` | 20 | hard limit for the job |
| `READY_MINUTES` | 15 | wait this long for the server to run and answer SSH (a request still under review is cancelled) |
| `MIN_VRAM_GB` | 16 | smallest GPU memory to consider |
| `TEMPLATE` | `pytorch` | template slug (any SSH template) |
| `DISK_GB` | 40 | disk size |
| `SSH_KEY_ID` | first key | which account SSH key to put on the server |
| `SSH_IDENTITY` | none | private key file for `ssh` and `scp` |
| `JOB_COMMAND` | `python3 job/run.py inputs outputs` | what to run in `/workspace/batch` |

Exit code: 0 when the job finished and the server was deleted, 1 otherwise, 130 when interrupted. If the delete fails three
times the script prints `apidly destroy ins_ID`; the `destroyAt` rule deletes it anyway.

## Tests

Offline: the Apidly API is a fake transport and `ssh`/`scp` a fake runner, so nothing is called or billed. They cover the dry
run, the price limit, the rules sent, review and cancellation, the time limits, Ctrl-C and the delete retries.

```bash
python -m unittest discover -s tests -v
```

Docs: [Python SDK](https://apidly.com/docs/sdks) - [Automation](https://apidly.com/docs/automation) - [API reference](https://apidly.com/docs/api-reference)
