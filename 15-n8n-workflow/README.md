# 15 - n8n workflow: quote, launch with a cap, chat, delete

`workflow.json` is an importable [n8n](https://n8n.io) workflow that uses the [n8n-nodes-apidly](https://github.com/apidly-ltd/n8n-nodes-apidly) community node:

```
Manual Trigger > Get Quote > No blockers? > Launch > Wait > Chat Completion > Delete Server
```

| Step | What it does |
| --- | --- |
| Get Quote | Dry run: the hourly price and any blockers (`insufficient_balance`, ...). Nothing is created or charged. |
| No blockers? | Continues only when the quote has no blockers. |
| Launch | Creates the server with **Spend Cap 2 USD** and **Max Runtime 1 h** (the node refuses to send a launch without both). The price from the quote is passed as the shown price, so the API refuses if it went up. |
| Wait | Gives the server time to start (2 minutes; raise it for big images). |
| Chat Completion | An OpenAI-compatible chat call to one of your serverless endpoints. If it fails, the workflow still goes on to the delete. |
| Delete Server | Deletes the server and its disk, using the ID from the Launch step. |

## What it costs, and what stops it

Billing is per second while the server exists, plus its disk. Read the price from the Get Quote output, not from this file. Three things bound the bill: the spend cap and the maximum runtime (Apidly stops the server itself, even if n8n goes down) and the Delete step. If a run is interrupted before it, delete the server in the console or with `apidly destroy ins_ID`. A stopped server keeps its disk, which is still billed until it is deleted.

## Use it

1. Install the node: **Settings > Community Nodes > Install**, package `n8n-nodes-apidly` (see its README for the current install line).
2. Create an **Apidly API** credential with a key from the console (scope `servers`; a key with its own spending limit is a good choice for automation).
3. **Import from File** > `workflow.json`, then open each Apidly node and pick your credential, a plan and a template (Get Quote and Launch), your endpoint and its model name (Chat Completion). Every `REPLACE_WITH_...` value is a placeholder.
4. Run **Execute workflow** once by hand. Check the Get Quote output before you let it launch.

The chat step calls a serverless endpoint, which is a separate Apidly resource from the server the workflow launches; swap it for any step that uses the server (an HTTP Request, SSH, ...) when your job needs one.

## Screenshot

A screenshot of this workflow on the n8n canvas will be added after it has been run in a real n8n instance: `docs/workflow-canvas.png` (placeholder, not in the repository yet).

## Check without n8n

```bash
node --test test/workflow.test.mjs # offline: structure, guards, order and placeholders of workflow.json
```
