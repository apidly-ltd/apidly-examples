// Call a serverless endpoint through its OpenAI-compatible base URL. Node 18+, no dependencies.
// Run: APIDLY_API_KEY=... ENDPOINT_ID=epn_... MODEL=Qwen/Qwen2.5-7B-Instruct node call.mjs
const key = process.env.APIDLY_API_KEY;
const id = process.env.ENDPOINT_ID;
const model = process.env.MODEL;
if (!key || !id || !model) {
  console.error("Set APIDLY_API_KEY, ENDPOINT_ID and MODEL.");
  process.exit(1);
}

const base = `https://apidly.com/api/v1/endpoints/${id}/openai/v1`;
const res = await fetch(`${base}/chat/completions`, {
  method: "POST",
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ model, messages: [{ role: "user", content: "Say hello in five words." }] }),
  signal: AbortSignal.timeout(10 * 60_000), // the first call waits for a worker to start
});
if (!res.ok) {
  console.error(res.status, await res.text());
  process.exit(1);
}
const reply = await res.json();
console.log(reply.choices?.[0]?.message?.content);
