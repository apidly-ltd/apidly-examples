# Contributing

Thanks for helping. Examples here should stay small, correct and honest.

## Report a bug

Open an issue at https://github.com/apidly-ltd/apidly-examples/issues using the bug report form (which example, what you ran,
what you expected, what happened; no keys or personal data). Security problems go to hello@apidly.com; see [SECURITY.md](./SECURITY.md).
For a new example, use the example request form first. We reply to issues and pull requests on working days.

## Rules for every example

- One folder per example, each with a `README.md` that says what it does, what it costs and how to run it.
- Use only calls, flags and fields that exist in the released CLI, SDKs, MCP server or provider. Link the docs page
  at https://apidly.com/docs that describes them.
- Never call the real API in tests or CI. Never commit a key; read `APIDLY_API_KEY` from the environment.
- Anything that starts a billed resource must show the price first, set a cap (spend cap, max runtime or `--expected-price`)
  and stop or delete what it created.
- Run `scripts/check.sh` before opening a pull request. It syntax-checks the JavaScript and Python and formats the Terraform; it makes no network call.
- By contributing you agree your work is licensed under Apache-2.0 (see [LICENSE](./LICENSE)).

Bugs in the Apidly service or the clients themselves: write to hello@apidly.com or use the issue tracker of the matching repository.

## Build and set up

Nothing to build: the examples run with Node 18+ (JavaScript), Python 3.9+ and Terraform, as each example's `README.md` says.
Set up with `git clone` and run `scripts/check.sh`.

## Coding style

Keep each example short and readable: 2-space indent and double quotes in JavaScript, PEP 8 in Python, `terraform fmt` for Terraform
(checked by `scripts/check.sh`). Match the surrounding code.

## Test policy

Every new or changed example must pass `scripts/check.sh` (syntax, JSON validity, Terraform formatting) before merge. Examples that
add logic worth testing include an offline test that never calls the real API. CI runs the checks on each pull request and each push to `main`.

## Releases

Changes are listed in [CHANGELOG.md](./CHANGELOG.md) and tagged `vX.Y.Z` (Semantic Versioning); release notes name any fixed vulnerabilities.
