#!/usr/bin/env bash
# Deploy a server from a template, run a command on it over SSH, then stop it.
# Read before running: this starts a billed server. The price is shown first and nothing starts without a "y".
set -euo pipefail

apidly whoami                                     # organization, balance, runway
apidly plans --available --min-vram 24 --sort price --limit 5
apidly templates
apidly ssh-keys

PLAN=${PLAN:?set PLAN to a plan SLUG from the list above}
TEMPLATE=${TEMPLATE:-pytorch}
SSH_KEY=${SSH_KEY:?set SSH_KEY to the id of one of your SSH keys}

# 1. Price it and see anything that would refuse the request. Nothing starts.
apidly deploy --plan "$PLAN" --template "$TEMPLATE" --ssh-key "$SSH_KEY" --label cli-quickstart --dry-run

# 2. Deploy. Shows the plan, disk and price per hour and asks "Deploy? [y/N]". --wait returns once it runs.
apidly deploy --plan "$PLAN" --template "$TEMPLATE" --ssh-key "$SSH_KEY" --label cli-quickstart --wait

apidly servers
