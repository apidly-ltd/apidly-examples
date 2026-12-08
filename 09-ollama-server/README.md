# 09 - Ollama on a GPU server

Start the `ollama` template, call its API with the server's own key, and make sure it stops when idle. Matches the guide
[Run Ollama on a GPU server, billed by the second](https://apidly.com/blog/run-ollama-on-a-gpu-server-billed-by-the-second).

<a href="https://apidly.com/console/deploy?template=ollama&utm_source=github&utm_medium=readme&utm_campaign=examples-ollama"><picture><source media="(prefers-color-scheme: dark)" srcset="../docs/launch-on-apidly-dark.svg"><img alt="Launch on Apidly" src="../docs/launch-on-apidly-light.svg" height="40"></picture></a>

Opens the launch form with the `ollama` template selected. You review the plan and the spend cap, then press Launch yourself; nothing starts on its own.

## What it costs

`deploy.sh` runs `apidly deploy --dry-run` first: it prints the price per running hour (disk included) and anything that would
refuse the launch, and creates nothing. The real deploy shows the price again and asks `Deploy? [y/N]`; it sends that price with
the request, so if the price rose in between, nothing starts. Billing is per second while the server runs. Prices change: read
them from `apidly plans`, not from this file.

## Caps

`limits-and-call.sh` sets three rules on the server: stop after 30 minutes below 5 percent GPU use, stop after 8 hours of
running, stop after 5 dollars of spend. `apidly automation get ins_ID` shows what is set.

## Run

Install and sign in as in [01](../01-cli-quickstart) (`apidly init`, or `APIDLY_API_KEY`).

```bash
PLAN=<plan slug> MODEL=qwen2.5:7b ./deploy.sh
apidly servers show ins_ID            # "Port 11434" is the address, "API key" the key
./limits-and-call.sh ins_ID ADDRESS API_KEY
```

The address is plain `http`. For private prompts add `--ssh-key ID` to the deploy, run `apidly tunnel ins_ID 11434` and use
`localhost:11434` as the address.

## Cleanup

```bash
./cleanup.sh ins_ID            # stop: compute charge ends, disk and models kept (disk still billed)
./cleanup.sh ins_ID destroy    # delete the server and its disk: ends every charge, asks first
apidly stop --all --older-than 2h   # end-of-day habit
```
