import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { describe as describeEvent, handle, verifySignature } from "../receiver.mjs";

const secret = "whsec_test";
const NOW = 1_800_000_000;
const sign = (body, t = NOW, s = secret) => `t=${t},v1=${createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`;
const event = (over = {}) => JSON.stringify({
  version: 1, id: "evt_1", type: "api_key.limit_reached", createdAt: "2026-12-08T10:00:00.000Z", orgId: "org_1",
  data: { apiKey: { id: "key_1", name: "nightly agent", prefix: "apidly_ab" }, limit: { micros: "50000000", usd: "50.00" }, spent: { micros: "50120000", usd: "50.12" }, month: "2026-12" },
  ...over,
});
const run = (body, header, seen = new Set(), calls = { pause: 0, notify: [] }) =>
  handle({ rawBody: Buffer.from(body), headers: { "apidly-signature": header }, secret, seen, now: NOW,
    pause: async () => { calls.pause++; }, notify: async (t) => { calls.notify.push(t); } }).then((status) => ({ status, calls }));

test("a valid signature passes, a changed body or secret does not", () => {
  const b = event();
  assert.equal(verifySignature(b, sign(b), secret, NOW), true);
  assert.equal(verifySignature(b + " ", sign(b), secret, NOW), false);
  assert.equal(verifySignature(b, sign(b, NOW, "whsec_other"), secret, NOW), false);
  assert.equal(verifySignature(b, undefined, secret, NOW), false);
});

test("old and malformed timestamps are rejected; either v1 value of a rotation may match", () => {
  const b = event();
  assert.equal(verifySignature(b, sign(b, NOW - 301), secret, NOW), false);
  assert.equal(verifySignature(b, sign(b, NOW).replace(`t=${NOW}`, "t=abc"), secret, NOW), false);
  assert.equal(verifySignature(b, `${sign(b, NOW, "whsec_old")},${sign(b).split(",")[1]}`, secret, NOW), true);
});

test("limit_reached pauses the queue and notifies once; a repeat does nothing", async () => {
  const b = event(), seen = new Set(), calls = { pause: 0, notify: [] };
  assert.equal((await run(b, sign(b), seen, calls)).status, 200);
  assert.equal((await run(b, sign(b), seen, calls)).status, 200);
  assert.equal(calls.pause, 1);
  assert.equal(calls.notify.length, 1);
  assert.match(calls.notify[0], /nightly agent.*\$50\.00.*2026-12.*\$50\.12/);
});

test("a bad signature is 401 and reacts to nothing; other events are acknowledged and ignored", async () => {
  const b = event();
  const bad = await run(b, sign(b, NOW, "whsec_other"));
  assert.equal(bad.status, 401);
  assert.equal(bad.calls.pause, 0);
  const other = event({ type: "balance.low", id: "evt_2" });
  const ok = await run(other, sign(other));
  assert.equal(ok.status, 200);
  assert.equal(ok.calls.pause, 0);
});

test("describe falls back to the prefix when the key has no name", () => {
  assert.match(describeEvent(JSON.parse(event({ data: { apiKey: { id: "k", name: null, prefix: "apidly_ab" }, limit: { usd: "1.00" }, spent: { usd: "1.00" }, month: "2026-12" } }))), /"apidly_ab"/);
});
