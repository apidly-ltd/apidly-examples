// An agent loop with two places to run work: an E2B sandbox for code you do not trust (CPU, no Apidly key inside it),
// and Apidly for the one step that needs a GPU. Before each GPU launch it reads its key's spending limit with
// getSpendStatus(); it stops, and never retries, when the limit is reached.
//
// Run: E2B_API_KEY=... APIDLY_API_KEY=... node agent.mjs            # sandbox step + read and quote only
//      E2B_API_KEY=... APIDLY_API_KEY=... node agent.mjs --launch   # may start one capped GPU server per task
import { pathToFileURL } from "node:url";

export const MAX_HOURLY_USD = 1.5; // never launch a plan quoted above this per running hour, disk included
export const MAX_RUNTIME_HOURS = 1;
export const SANDBOX_TIMEOUT_MS = 60_000; // the whole sandbox is killed after this, even if the code hangs
export const COMMAND_TIMEOUT_MS = 30_000; // one command inside it
export const DOCS = "https://apidly.com/docs/agent-errors-and-retries#stop-and-ask-a-person";

// Untrusted code, here a fixed example. It runs ONLY in the sandbox and prints one JSON line: how much GPU it wants.
export const UNTRUSTED_CODE = `import json
print(json.dumps({"gpu_hours": 0.5, "note": "embed 10k documents"}))
`;

/** The one JSON line the sandboxed code printed, or null when it printed none that parses. Never trusted further than this. */
export function parseRequest(stdout) {
  const line = String(stdout).trim().split("\n").at(-1) ?? "";
  try {
    const v = JSON.parse(line);
    const hours = Number(v.gpu_hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > MAX_RUNTIME_HOURS) return null; // more than the agent allows
    return { gpuHours: hours, note: String(v.note ?? "").slice(0, 120) };
  } catch {
    // Output that is not JSON is a refused request, not a crash: the sandbox code is untrusted.
    return null;
  }
}

/** Step 1, CPU: run the code in a fresh E2B sandbox and always kill the sandbox. `Sandbox` is injected for the tests. */
export async function runInSandbox(Sandbox, code, { apiKey } = {}) {
  const sandbox = await Sandbox.create({ apiKey, timeoutMs: SANDBOX_TIMEOUT_MS }); // no envs: no Apidly key in there
  try {
    await sandbox.files.write("/home/user/job.py", code);
    const result = await sandbox.commands.run("python3 /home/user/job.py", { timeoutMs: COMMAND_TIMEOUT_MS });
    return { ok: true, stdout: result.stdout };
  } catch (e) {
    // E2B's CommandExitError carries exitCode/stdout/stderr for a non-zero exit; any error here means "no GPU request".
    return { ok: false, stdout: "", error: `sandbox step failed: ${e?.name ?? "Error"} (exit ${e?.exitCode ?? "n/a"})` };
  } finally {
    await sandbox.kill().catch(() => false); // best effort: the sandbox timeout is the backstop
  }
}

/**
 * Room left this month, the smaller of the key's and the member's limit. `null` = neither has a limit; `undefined` = the
 * key's limit could not be read. A member limit counts even when the key itself has none.
 */
export function roomUsd(status) {
  const lim = status?.key?.monthlyLimit;
  if (!lim?.known) return undefined;
  const member = status?.member?.monthlyLimit;
  const rooms = [lim.leftUsd, member?.known ? member.leftUsd : null].filter((r) => r !== null && r !== undefined);
  return rooms.length > 0 ? Math.min(...rooms) : null;
}

/** Step 2, GPU: check the limit, quote, launch. Returns a result object; never retries a refusal. */
export async function gpuStep(apidly, request, { launch, isLimitError, shownPrice }) {
  const status = await apidly.getSpendStatus();
  const room = roomUsd(status);
  if (room === undefined) return { done: false, stop: true, message: "Could not read this key's spending limit; not launching." };
  if (status.key.monthlyLimit.reached) {
    return { done: false, stop: true, message: `This key's monthly limit is reached. Ask a person: ${DOCS}` };
  }
  const { plans } = await apidly.plans.list({ availability: "available", minVramGb: 24, maxPriceUsd: MAX_HOURLY_USD, sort: "price", limit: 1 });
  if (plans.length === 0) return { done: false, stop: false, message: "No available plan within the price limit." };
  // The API refuses a spend cap under 10 cents, and then saves no rules at all.
  const automation = { maxRuntimeHours: MAX_RUNTIME_HOURS, spendCapCents: Math.max(10, Math.ceil(MAX_HOURLY_USD * request.gpuHours * 100)) };
  // POST /servers needs planId, templateId, label and diskGb.
  const { templates } = await apidly.templates.list();
  const template = templates.find((t) => t.slug === "pytorch");
  if (!template) return { done: false, stop: false, message: "No template with slug pytorch." };
  const body = { planId: plans[0].id, templateId: template.id, label: "e2b-agent-gpu-step", diskGb: 40, automation };
  const { quote } = await apidly.servers.estimate(body);
  const worst = Number(quote.totalHourlyUsd) * MAX_RUNTIME_HOURS;
  if (quote.blockers.length > 0 || Number(quote.totalHourlyUsd) > MAX_HOURLY_USD) {
    // Each blocker is { code, message }, for example insufficient_balance.
    return { done: false, stop: false, message: `Not launching: blocked (${quote.blockers.map((b) => b.code).join(", ") || "price"}).` };
  }
  if (room !== null && worst > room) {
    return { done: false, stop: true, message: `Not launching: worst case $${worst.toFixed(2)} is more than the $${room.toFixed(2)} left on this key. Ask a person.` };
  }
  if (!launch) return { done: false, stop: false, message: `Dry run: would launch at $${quote.totalHourlyUsd}/h, worst case $${worst.toFixed(2)}. Pass --launch.` };
  try {
    const { server, automation: saved } = await apidly.servers.create({ ...body, ...shownPrice(quote) });
    // The server exists even when its rules were not stored (`automation.saved` false): set them now, or stop the server.
    if (server && saved?.saved !== true) {
      try {
        await apidly.servers.setAutomation(server.id, automation);
      } catch {
        await apidly.servers.stop(server.id);
        return { done: false, stop: true, message: `The stop rules were not saved, so ${server.id} was stopped. Ask a person.` };
      }
    }
    return { done: true, stop: false, message: `Started ${server?.id ?? "(awaiting review)"}; it stops by itself after ${MAX_RUNTIME_HOURS} h or its spend cap.` };
  } catch (e) {
    if (isLimitError(e)) return { done: false, stop: true, message: `Refused (${e.code}). A person raises limits, not the agent: ${DOCS}` };
    throw e;
  }
}

/** The loop: sandbox step per task, GPU step only when the sandboxed code asked for it, stop on a limit. */
export async function run({ Sandbox, apidly, isLimitError, shownPrice, tasks, launch = false, log = console.log, e2bKey }) {
  const results = [];
  for (const task of tasks) {
    const sb = await runInSandbox(Sandbox, task.code, { apiKey: e2bKey });
    if (!sb.ok) { log(`${task.name}: ${sb.error}`); results.push({ task: task.name, outcome: "sandbox_failed" }); continue; }
    const request = parseRequest(sb.stdout);
    if (!request) { log(`${task.name}: no valid GPU request from the sandbox; no Apidly call.`); results.push({ task: task.name, outcome: "no_request" }); continue; }
    const r = await gpuStep(apidly, request, { launch, isLimitError, shownPrice });
    log(`${task.name}: ${r.message}`);
    results.push({ task: task.name, outcome: r.done ? "launched" : r.stop ? "stopped" : "skipped" });
    if (r.stop) break; // a reached limit ends the whole run
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { Sandbox } = await import("e2b");
  const { Apidly, isLimitError, shownPrice } = await import("@apidly/sdk");
  const apidly = new Apidly({ apiKey: process.env.APIDLY_API_KEY });
  const tasks = [{ name: "embed", code: UNTRUSTED_CODE }, { name: "embed-2", code: UNTRUSTED_CODE }];
  await run({ Sandbox, apidly, isLimitError, shownPrice, tasks, launch: process.argv.includes("--launch"), e2bKey: process.env.E2B_API_KEY });
}
