// Webhook receiver for api_key.limit_reached. Standard library only; nothing here calls the Apidly API.
// It checks the Apidly-Signature header on the RAW body, ignores repeats, then reacts: it writes a pause file your
// queue workers check, and posts one line to Slack when SLACK_WEBHOOK_URL is set. Apidly sends the event once per key per month.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const TOLERANCE_SECONDS = 300;

/** Apidly-Signature: `t=<unix seconds>,v1=<hex>[,v1=<hex>]` (two v1 values while a secret rotation overlaps). */
export function verifySignature(rawBody, header, secret, now = Date.now() / 1000, tolerance = TOLERANCE_SECONDS) {
  if (typeof header !== "string" || !secret) return false;
  const parts = header.split(",").map((p) => p.trim());
  const t = parts.find((p) => p.startsWith("t="))?.slice(2);
  if (!t || !/^\d+$/.test(t) || Math.abs(now - Number(t)) > tolerance) return false;
  const expected = createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest("hex");
  return parts
    .filter((p) => p.startsWith("v1="))
    .some((p) => {
      const got = Buffer.from(p.slice(3).toLowerCase());
      const want = Buffer.from(expected);
      return got.length === want.length && timingSafeEqual(got, want);
    });
}

/** The one line a person reads. `data` is { apiKey: {id, name, prefix}, limit: {micros, usd}, spent: {micros, usd}, month }. */
export function describe(event) {
  const { apiKey, limit, spent, month } = event.data;
  const name = apiKey.name || apiKey.prefix || apiKey.id;
  return `Apidly key "${name}" reached its monthly limit of $${limit.usd} for ${month} (used $${spent.usd}). New launches with this key are refused; running servers are not stopped.`;
}

/**
 * Handles one delivery. Returns an HTTP status. `seen` is a Set of event ids (use a database in production).
 * Only api_key.limit_reached is acted on; any other event the endpoint subscribes to is acknowledged and ignored.
 */
export async function handle({ rawBody, headers, secret, seen, pause, notify, now }) {
  if (!verifySignature(rawBody, headers["apidly-signature"], secret, now)) return 401;
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return 400;
  }
  if (seen.has(event.id)) return 200; // a retry or a redelivery of an event already handled
  if (event.type === "api_key.limit_reached") {
    await pause(event);
    await notify(describe(event));
  }
  seen.add(event.id);
  return 200;
}

const PAUSE_FILE = process.env.PAUSE_FILE || "queue.paused";
const pause = async (event) => writeFileSync(PAUSE_FILE, JSON.stringify({ at: event.createdAt, key: event.data.apiKey.id, month: event.data.month }) + "\n");
const notify = async (text) => {
  console.log(text);
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) return;
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`Slack answered ${res.status}`); // a non-2xx makes Apidly retry; the event id is not marked seen
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const secret = process.env.APIDLY_WEBHOOK_SECRET;
  if (!secret) {
    console.error("Set APIDLY_WEBHOOK_SECRET to the whsec_... secret shown when you created the endpoint.");
    process.exit(1);
  }
  const seen = new Set();
  createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/apidly") return res.writeHead(404).end();
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 512 * 1024) return res.writeHead(413).end();
      chunks.push(c);
    }
    const status = await handle({ rawBody: Buffer.concat(chunks), headers: req.headers, secret, seen, pause, notify }).catch((err) => {
      console.error(err.message);
      return 500;
    });
    res.writeHead(status).end();
  }).listen(Number(process.env.PORT) || 8787, () => console.log("listening on /apidly"));
}
