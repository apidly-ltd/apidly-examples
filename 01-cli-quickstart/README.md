# 01 - CLI quickstart

Deploy a template to a GPU server, run a command on it over SSH, stop it.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-cli-0.1.58.tgz
grep -F apidly-cli-0.1.58.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install -g ./apidly-cli-0.1.58.tgz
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

Docs: https://apidly.com/docs/cli and https://apidly.com/docs/tutorial-cli-and-api
