# 13 - Nightly cost report in GitHub Actions

[`report.yml`](./report.yml) runs every night and by manual dispatch. It installs the CLI after checking the downloaded
tarball against `SHA256SUMS`, then collects three read-only JSON snapshots:

- `apidly balance --json`
- `apidly servers --json --all`
- `apidly usage --by tag --json`

The output is appended to the workflow run's **job summary** (`$GITHUB_STEP_SUMMARY`). It is not uploaded as an artifact or
sent to another service.

## Cost

Nothing is deployed, started, stopped or deleted, and this example does not set or change a budget. It makes read-only API
calls only, so it creates no GPU, storage or transfer charge. API rate limits still apply.

## Set up

1. Create an API key with only the read access needed for balance, server listing and usage. Do not use a key that can
   launch or change resources.
2. Add it as a repository secret named `APIDLY_API_KEY`.
3. Copy `report.yml` to `.github/workflows/nightly-cost-report.yml` in the repository where the report should run.
4. Enable Actions if needed. Use **Run workflow** for the first check; the scheduled run starts after the workflow is on
   the default branch.

The workflow has `permissions: contents: read`, a 10-minute job timeout, and no checkout or artifact upload. The nightly
cron is `23 1 * * *` (01:23 UTC); change it if desired.

The JSON can include server labels, tags and usage metadata. Job-summary visibility follows the repository and Actions
run permissions, so use a private repository or a suitable internal destination if that metadata is sensitive.

## Offline checks

No Apidly key or API call is needed to validate the repository:

```bash
./scripts/check.sh
```

The workflow itself only runs in GitHub Actions; do not run it against a live account as part of a pull-request review.
