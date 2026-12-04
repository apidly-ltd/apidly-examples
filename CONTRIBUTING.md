# Contributing

Thanks for helping. Examples here should stay small, correct and honest.

- One folder per example, each with a `README.md` that says what it does, what it costs and how to run it.
- Use only calls, flags and fields that exist in the released CLI, SDKs, MCP server or provider. Link the docs page
  at https://apidly.com/docs that describes them.
- Never call the real API in tests or CI. Never commit a key; read `APIDLY_API_KEY` from the environment.
- Anything that starts a billed resource must show the price first, set a cap (spend cap, max runtime or `--expected-price`)
  and stop or delete what it created.
- Run `scripts/check.sh` before opening a pull request. It syntax-checks the JavaScript and Python and formats the Terraform; it makes no network call.
- By contributing you agree your work is licensed under Apache-2.0 (see [LICENSE](./LICENSE)).

Bugs in the Apidly service or the clients themselves: write to hello@apidly.com or use the issue tracker of the matching repository.
