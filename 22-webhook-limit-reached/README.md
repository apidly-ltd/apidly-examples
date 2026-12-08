# 22 - React when a key reaches its spending limit

`receiver.mjs` is a small webhook receiver (Node 22, standard library only). It checks the signature of each delivery and, on
`api_key.limit_reached`, pauses your job queue and posts one line to Slack. Apidly sends that event once per key per month,
when the key's month-to-date use reaches its monthly spending limit. Companion to the docs page
[Webhooks](https://apidly.com/docs/api-webhooks) and to [example 21](../21-agent-reads-its-budget), which reads the same limit
from the agent's side.

| Step | Where | What it does |
| --- | --- | --- |
| 1. Verify | `verifySignature` | `Apidly-Signature: t=<unix seconds>,v1=<hex>`: HMAC-SHA256 of `<t>.<raw body>` keyed with the endpoint secret (`whsec_...`), compared in constant time; deliveries more than 5 minutes old are refused. During a secret rotation the header carries two `v1` values and either may match |
| 2. Ignore repeats | `handle` | The envelope `id` is the same on every retry and redelivery, so an event already handled is answered 200 and skipped |
| 3. Pause | `pause` | Writes `queue.paused` (or `PAUSE_FILE`); have your workers stop taking jobs while the file exists |
| 4. Tell a person | `notify` | Prints the line and posts it to `SLACK_WEBHOOK_URL` when set. If Slack fails, the receiver answers 500 and Apidly retries |

The event body is the envelope `{ version, id, type, createdAt, orgId, data }`; for this event `data` is
`{ apiKey: { id, name, prefix }, limit: { micros, usd }, spent: { micros, usd }, month }`. It never contains the key itself.

Apidly can also post a short message straight to a Slack, Discord or Teams incoming-webhook URL (set the endpoint's `format`);
those messages carry no signature header. Use this receiver when you want to act on the event, not just read it.

## What costs money, and what stops it

The receiver starts nothing and calls no API: it costs nothing to run beyond wherever you host it. The limit itself is set by a
person on the key; once it is reached, new launches with that key are refused, and servers that are already running are not
stopped. Limits are checked about every minute. Pausing your queue keeps your own workers from producing work that cannot be
launched; to stop running servers, use automation rules (see [example 08](../08-budget-guard)).

## Run

```bash
export APIDLY_WEBHOOK_SECRET=whsec_...        # shown once when you create the endpoint; keep it out of git
export SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...   # optional
node receiver.mjs                             # listens on :8787, path /apidly (PORT to change)
```

Expose it over HTTPS (a tunnel or your own host), then create a JSON endpoint for `api_key.limit_reached` in the console under
**Webhooks**, or with the CLI/SDK (`apidly.webhooks.create({ url, events: ["api_key.limit_reached"] })`). Send a test delivery from
the console to check the signature path. Keep `seen` in a database if you run more than one instance.

## Offline test

```bash
node --test test/receiver.test.mjs
```

The tests sign bodies themselves (no network): they check a valid and a tampered signature, the replay window, a rotation with two
`v1` values, that a repeated event pauses and notifies once, that a bad signature reacts to nothing, and that other events are
acknowledged and ignored.
