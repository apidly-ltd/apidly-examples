#!/usr/bin/env bash
# Create a volume for one GPU plan. It is billed per hour from the moment it exists, also while no server uses it.
set -euo pipefail
PLAN=${PLAN:?set PLAN to a plan SLUG}
SIZE=${SIZE:-100}

# Shows the price per hour and asks before it creates anything. Prints the volume ID.
apidly volumes create comfy-models --size "$SIZE" --plan "$PLAN"
apidly volumes
