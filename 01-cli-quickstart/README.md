# 01 - CLI quickstart

Deploy a template to a GPU server, run a command on it over SSH, stop it.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-cli-0.1.59.tgz
grep -F apidly-cli-0.1.59.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install -g ./apidly-cli-0.1.59.tgz
apidly --version
```

Needs Node 18 or newer. Create an API key in the console under **API keys** (scope **Servers**) and add an SSH key under **SSH keys**, then:

```bash
apidly init        # saves the key; in scripts set APIDLY_API_KEY instead
apidly doctor      # checks the key, connection, balance and SSH keys
```

## Run

```bash
PLAN=<plan slug from `apidly plans`> SSH_KEY=<id from `apidly ssh-keys`> ./quickstart.sh
./connect-and-stop.sh ins_ID
```

`quickstart.sh` first runs `deploy --dry-run` (prices the request, starts nothing), then the real `deploy`, which shows the
price per hour and asks `Deploy? [y/N]`. `connect-and-stop.sh` runs `nvidia-smi` over SSH and stops the server. Stopping keeps
the disk, which is still charged; `apidly destroy ins_ID` deletes both.

## Windows PowerShell

Use PowerShell 7.2+ (`pwsh`), Node.js 18+, an SSH client and Apidly CLI 0.1.59. In the install steps
above use `curl.exe` and compare `(Get-FileHash ./apidly-cli-0.1.59.tgz -Algorithm SHA256).Hash`
with the entry for that file in `SHA256SUMS` before installing the package. In an authenticated CLI
session use `apidly plans`, `apidly templates` and `apidly ssh-keys` to choose the inputs.

Both examples were tested with PowerShell 7.4.13 on Linux. They were not tested on Windows.

From this directory run the following, replacing the sample values and setting your own maximum
running rate in USD per hour (disk included):

```powershell
./quickstart.ps1 -Plan 'your-plan-slug' -TemplateId 'pytorch' -SshKeyId 'your-key-id' -MaxHourlyUsd 0.30
```

The script shows the dry-run estimate and starts nothing until you type `deploy`. The CLI enforces
the maximum running-hour price, disk included, with `--expected-price`. This is not a total spend
cap and does not cap disk charges after stopping. Once a server ID is returned, the script waits for it, runs `nvidia-smi`
and attempts to stop it even if waiting or SSH fails. Both scripts accept `-TimeoutSeconds`
(1–86400, default 900) for the readiness check. For an existing server, run
`./connect-and-stop.ps1 -ServerId 'ins_ID'` to run the same check and stop it.

If deploy cannot confirm the ID, check `apidly servers` for the printed label before retrying.
If stop cannot be verified, check the printed server ID immediately. Stopped servers can still
incur storage charges. Destroying a server deletes its disk: only run `apidly destroy ins_ID`
when you confirm the ID and no longer need its data.

Docs: https://apidly.com/docs/cli and https://apidly.com/docs/tutorial-cli-and-api
