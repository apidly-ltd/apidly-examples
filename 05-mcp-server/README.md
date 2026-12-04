# 05 - MCP server for Claude, Cursor and other assistants

`apidly-mcp` is a Model Context Protocol server (stdio). Out of the box an assistant can only look: list plans and templates,
price a launch, read servers, logs, usage and balance. Writes are off until you pass `--allow-writes`.

## Install

```bash
curl -fsSLO https://apidly.com/downloads/SHA256SUMS
curl -fsSLO https://apidly.com/downloads/apidly-mcp-0.1.49.tgz
grep -F apidly-mcp-0.1.49.tgz SHA256SUMS | sha256sum -c -    # macOS: shasum -a 256 -c -
npm install -g ./apidly-mcp-0.1.49.tgz
apidly-mcp --version
```

Node 18 or newer.

Prefer a one-click install? Download the MCPB bundle from the [v0.1.49 release](https://github.com/apidly-ltd/apidly-mcp/releases/tag/v0.1.49) and open it in a client that supports MCPB.

## Configure

Add one of these entries to your client's MCP settings (the `mcpServers` shape is used by Claude Desktop and Cursor; the file
location depends on the client, so check its documentation). If the client cannot find `apidly-mcp`, use the full path printed
by `which apidly-mcp` as `command`.

- [`read-only.json`](./read-only.json): the default and the safest. Create the key with the **Read only** scope; it cannot change anything at all.
- [`with-writes-capped.json`](./with-writes-capped.json): `--allow-writes` lets the assistant launch, stop and delete servers, and `--max-hourly-usd 1.50` refuses every launch of the session above $1.50 per running hour.

Safety rules enforced by the server itself: a launch needs the quoted price and is refused if it rose; anything that spends, stops
or deletes needs `confirm: true`; the assistant never pays (a top-up is only a link you open yourself).

Check it by hand: `APIDLY_API_KEY=... apidly-mcp --read-only` prints `apidly-mcp VERSION ready (read-only)`.

Docs: https://apidly.com/docs/mcp
