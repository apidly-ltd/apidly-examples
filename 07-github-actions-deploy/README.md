# 07 - GitHub Actions: deploy with the CLI

[`deploy.yml`](./deploy.yml) is a manually started workflow (`workflow_dispatch`) that installs the CLI, checks the balance,
deploys a server at a price cap, runs a command over SSH and always destroys the server at the end, even when the job fails.

## Set up

1. Create an API key in the console under **API keys** with the **Servers** scope (not Full access) and, if you can, an expiry.
2. Add it as a repository secret named `APIDLY_API_KEY`.
3. Copy `deploy.yml` to `.github/workflows/` in your repository and run it from the **Actions** tab.

How it stays safe:

- `--expected-price` refuses the deploy when today's price per running hour (disk included) is above your limit.
- `apidly balance --below 10` fails the job with exit code 3 before anything starts when the balance is under $10.
- `apidly destroy --yes` runs under `if: always()`, so the server and its disk do not keep billing.
- `timeout-minutes` bounds the whole job. The SSH step needs an SSH key registered in your organization and an SSH agent or key available to the runner; add one (for example with `webfactory/ssh-agent`) or replace that step with your own job.

`deploy --json` prints the new server as `.server.id`, as used in https://apidly.com/docs/tutorial-cli-and-api.
