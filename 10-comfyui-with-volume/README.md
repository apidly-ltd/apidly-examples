# 10 - ComfyUI with a volume

Start the `comfyui` template with a volume mounted at `/volume`, stop it automatically when the GPU goes quiet, and keep your
models between servers. Matches the guide
[Run ComfyUI on a GPU server and stop paying when you stop](https://apidly.com/blog/run-comfyui-on-a-gpu-server-and-stop-paying-when-you-stop).

<a href="https://apidly.com/console/deploy?template=comfyui&utm_source=github&utm_medium=readme&utm_campaign=examples-comfyui"><picture><source media="(prefers-color-scheme: dark)" srcset="../docs/launch-on-apidly-dark.svg"><img alt="Launch on Apidly" src="../docs/launch-on-apidly-light.svg" height="40"></picture></a>

Opens the launch form with the `comfyui` template selected. You review the plan and the spend cap, then press Launch yourself; nothing starts on its own.

## What it costs

Two billed things. The volume is charged per hour from the moment it exists, also while no server uses it; `apidly volumes create`
shows that price and asks first. The server is billed per second while it runs: `deploy.sh` runs `--dry-run` first (price per
hour, disk included, creates nothing), then the real deploy shows the price again and asks `Deploy? [y/N]`. Read prices from
`apidly plans`, not from this file.

## Caps

`limits-and-links.sh` sets: stop after 20 minutes below 5 percent GPU use, after 6 hours of running, after 10 dollars of spend.
The idle rule never stops a server that has just started, and a long batch keeps the GPU busy so it is not cut off.

## Run

Install and sign in as in [01](../01-cli-quickstart); add an SSH key (`apidly ssh-keys add ~/.ssh/id_ed25519.pub`).

```bash
PLAN=<plan slug> ./create-volume.sh                              # prints the volume ID
PLAN=<plan slug> SSH_KEY=<id> VOLUME=<volume id> ./deploy.sh     # prints the server ID
./limits-and-links.sh ins_ID                                     # after "Finishing setup" clears
```

The volume is mounted when the server is created and cannot be attached to a running one. `--env MODEL_URL=` skips the starter
model download; leave it out to get Stable Diffusion 1.5. Put your checkpoints in `/volume/checkpoints`, for example
`apidly scp ins_ID ./model.safetensors :/volume/checkpoints/`.

## Stop, destroy, keep the volume

```bash
./cleanup.sh ins_ID              # stop: compute charge ends, disk kept and still billed
./cleanup.sh ins_ID destroy      # pictures copied home, server and its disk deleted; the volume keeps its files
./cleanup.sh ins_ID destroy vol_ID   # ... and the volume deleted too
```

A volume is not a backup: keep a copy of anything you cannot recreate.
