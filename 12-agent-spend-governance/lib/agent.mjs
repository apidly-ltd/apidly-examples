// The task agent: find a plan, price it twice (quote_launch, then the API's check_launch), get approval when needed,
// launch with Apidly-side limits, watch the spend while the work runs, and always clean up.
import { spawn } from "node:child_process";
import { PolicyRefusal } from "./governor.mjs";

/** Exit codes, also written to the audit summary. */
export const EXIT = { done: 0, failed: 1, refused: 2, limit: 3 };

const REQUIRED_TOOLS = ["list_plans", "quote_launch", "check_launch", "deploy_server", "get_server", "get_server_cost", "destroy_server", "stop_server"];

/**
 * @param {{ gov: import("./governor.mjs").Governor, listTools: () => Promise<any[]>, policy: any, task: any,
 *   log: (line: string) => void, sleep: (ms: number) => Promise<void>, signal: AbortSignal, now?: () => number }} o
 * @returns {Promise<number>} exit code
 */
export async function runAgent(o) {
  const { gov, policy, task, log, sleep, signal } = o;
  const now = o.now ?? Date.now;
  /** @type {{ id: string, label: string } | null} */
  let server = null;
  let exit = EXIT.done;
  let reason = "task finished";

  const must = async (tool, args) => {
    const r = await gov.call(tool, args);
    if (!r.ok) throw Object.assign(new Error(`${tool} failed: ${r.text.split("\n")[0]}`), { code: r.code, tool });
    return r.data;
  };

  try {
    // 0. The MCP server must offer every tool the task needs; deploy_server is listed only with --allow-writes.
    const names = new Set((await o.listTools()).map((t) => t.name));
    const missing = REQUIRED_TOOLS.filter((n) => !names.has(n));
    if (missing.length) throw new Error(`apidly-mcp does not offer ${missing.join(", ")} (start it with --allow-writes).`);

    // 1. Organization budget: stop before doing anything if this month's budget is already reached.
    const budget = await gov.call("get_budget_status", {});
    if (budget.ok && budget.data?.status?.level === "reached") {
      throw new PolicyRefusal("The organization's monthly budget is reached.", "org_budget");
    }

    // 2. The cheapest plan that fits, within the policy's hourly price (compute only here; disk is added by the quote).
    const plans = await must("list_plans", {
      minVramGb: task.minVramGb,
      ...(task.gpu ? { gpu: task.gpu } : {}),
      maxPriceUsd: policy.maxHourlyUsd,
      availability: "available",
      sort: "price",
      limit: 5,
    });
    const plan = plans?.plans?.[0];
    if (!plan) throw new PolicyRefusal(`No available plan with ${task.minVramGb} GB GPU memory at or under $${policy.maxHourlyUsd}/h.`, "no_plan");
    log(`plan     ${plan.id} (${plan.gpuCount}x ${plan.gpuModel}, ${plan.vramGb} GB)`);

    // 3. Dry run, twice: the local list-price quote, then the API's own check (price it would lock and every blocker:
    //    balance, organization budget, this key's monthly spending limit).
    const launch = { planId: plan.id, templateId: task.templateId, diskGb: task.diskGb };
    const quote = await must("quote_launch", { ...launch, pricing: task.pricing });
    log(`quote    ${quote.hourlyUsd}/h running (compute ${quote.computeHourlyUsd} + disk ${quote.diskHourlyUsd}), nothing created`);
    if (!(gov.quote?.hourlyUsd <= policy.maxHourlyUsd)) {
      // No point asking the API about a launch the policy would refuse anyway (the governor refuses it again at deploy).
      const message = `${quote.hourlyUsd}/h is above the policy's $${policy.maxHourlyUsd}/h.`;
      gov.audit({ type: "policy", tool: "quote_launch", decision: "refused", rule: "max_hourly", message });
      throw new PolicyRefusal(message, "max_hourly");
    }
    const check = await must("check_launch", { ...launch, pricing: task.pricing });
    log(`check    API total $${Number(check.totalHourlyUsd)}/h, wouldLaunch=${check.wouldLaunch}${check.blockers?.length ? `, blockers: ${check.blockers.map((b) => b.code).join(", ")}` : ""}`);

    // 4. Launch. The governor refuses unless the dry run passed, the price fits and (above the threshold) a human said yes.
    const hourly = gov.agreedHourlyUsd();
    const deployed = await must("deploy_server", {
      ...launch,
      label: task.label,
      pricing: task.pricing,
      tags: ["agent", "governed"],
      maxHourlyUsd: hourly, // Apidly refuses the launch (price_changed) if the price rose since the check
      automation: {
        // Apidly-side stops that hold even if this process dies.
        maxRuntimeHours: policy.maxRuntimeHours,
        spendCapCents: Math.round((policy.maxTaskUsd - gov.spentUsd) * 100),
      },
      confirm: true,
    });
    if (deployed.server) {
      server = { id: deployed.server.id, label: deployed.server.label ?? task.label };
    } else {
      // Some new servers are reviewed by Apidly first; nothing is charged until it runs.
      server = await waitForReview(deployed.deployment, o);
      if (!server) {
        exit = EXIT.refused;
        reason = "launch request still in review; cancelled";
        return exit;
      }
    }
    // The request exists even when its rules could not be stored (`automation.saved` false): then nothing would stop the
    // server if this process died. Set them now; when that fails too, the error ends the run and the cleanup below deletes it.
    if (deployed.automation?.saved !== true) {
      log("warning  Apidly did not store the stop rules with the request; setting them on the server");
      await must("set_server_auto_stop", {
        serverId: server.id,
        maxRuntimeHours: policy.maxRuntimeHours,
        spendCapUsd: Math.max(0.1, policy.maxTaskUsd - gov.spentUsd),
        confirm: true,
      });
    }
    log(`launched ${server.id} at up to $${hourly}/h, auto-stop after ${policy.maxRuntimeHours} h or $${policy.maxTaskUsd}`);

    // 5. Wait until it runs, then do the work while a watchdog reads the spend.
    const started = now();
    const running = await waitForRunning(server.id, o);
    if (!running) {
      [exit, reason] = signal.aborted ? [EXIT.limit, "interrupted (signal)"] : [EXIT.failed, "server did not reach running"];
      return exit;
    }
    const work = startWork(task, running, o);
    for (;;) {
      if (signal.aborted) {
        exit = EXIT.limit;
        reason = "interrupted (signal)";
        break;
      }
      const cost = await gov.call("get_server_cost", { serverId: server.id });
      const spent = gov.spentUsd;
      const hours = (now() - started) / 3.6e6;
      log(`watch    spent $${spent.toFixed(4)} of $${policy.maxTaskUsd}${cost.ok ? "" : " (cost read failed)"}`);
      if (spent >= policy.maxTaskUsd) {
        exit = EXIT.limit;
        reason = `task budget reached ($${spent} >= $${policy.maxTaskUsd})`;
        break;
      }
      if (hours >= policy.maxRuntimeHours) {
        exit = EXIT.limit;
        reason = `runtime limit reached (${policy.maxRuntimeHours} h)`;
        break;
      }
      if (work.done) {
        if (work.code !== 0) {
          exit = EXIT.failed;
          reason = `work command exited with ${work.code}`;
        }
        break;
      }
      await sleep(policy.pollSeconds * 1000);
    }
    work.stop();
    return exit;
  } catch (e) {
    if (e instanceof PolicyRefusal) {
      exit = EXIT.refused;
      reason = `policy: ${e.rule}: ${e.message}`;
    } else {
      exit = e?.code === "price_changed" || e?.code === "key_limit_reached" ? EXIT.refused : EXIT.failed;
      reason = e instanceof Error ? e.message : String(e);
    }
    return exit;
  } finally {
    // 6. Cleanup always runs: success, refusal, error, limit or Ctrl-C.
    if (server) await cleanup(server, o);
    gov.audit({ type: "summary", exit, reason, serverId: server?.id ?? null, spentUsd: gov.spentUsd, approvedBy: gov.approval?.by ?? null });
    log(`done     exit ${exit}: ${reason}; spent $${gov.spentUsd.toFixed(4)}`);
  }
}

/** @param {any} deployment @param {any} o */
async function waitForReview(deployment, o) {
  const { gov, policy, log, sleep, signal } = o;
  log(`review   request ${deployment.id} waits for Apidly's review (nothing charged yet)`);
  const until = (o.now ?? Date.now)() + policy.reviewWaitSeconds * 1000;
  while ((o.now ?? Date.now)() < until && !signal.aborted) {
    await sleep(policy.pollSeconds * 1000);
    const r = await gov.call("get_server_request", { requestId: deployment.id });
    const d = r.data?.deployment;
    if (d?.serverId) return { id: d.serverId, label: d.label ?? o.task.label };
    if (d && ["rejected", "failed", "cancelled"].includes(d.status)) return null;
  }
  await gov.call("cancel_server_request", { requestId: deployment.id, confirm: true });
  return null;
}

/** @param {string} serverId @param {any} o */
async function waitForRunning(serverId, o) {
  const { gov, policy, sleep, signal } = o;
  const until = (o.now ?? Date.now)() + policy.startWaitSeconds * 1000;
  while (!signal.aborted) {
    const r = await gov.call("get_server", { serverId });
    const s = r.data?.server;
    if (s?.status === "running") return s;
    if (s && ["error", "stopped", "destroyed", "suspended", "interrupted"].includes(s.status)) return null;
    if ((o.now ?? Date.now)() >= until) return null;
    await sleep(policy.pollSeconds * 1000);
  }
  return null;
}

/**
 * The work itself: a local command (for example an ssh or rsync line) run with the server's address in its environment,
 * or, without one, a wait of `task.workSeconds`.
 * @param {any} task @param {any} server @param {any} o
 */
function startWork(task, server, o) {
  const state = { done: false, code: 0, stop: () => {} };
  if (task.workCommand) {
    o.log(`work     ${task.workCommand}`);
    const child = spawn(task.workCommand, {
      shell: true,
      stdio: "inherit",
      env: {
        ...process.env,
        APIDLY_SERVER_ID: server.id,
        // connection.ssh is an object { host, port, user, command }, not a string.
        APIDLY_SERVER_SSH: server.connection?.ssh?.command ?? "",
        APIDLY_SERVER_HOST: server.connection?.ssh?.host ?? "",
        APIDLY_SERVER_PORT: String(server.connection?.ssh?.port ?? ""),
        APIDLY_SERVER_USER: server.connection?.ssh?.user ?? "",
      },
    });
    child.on("exit", (code) => Object.assign(state, { done: true, code: code ?? 1 }));
    state.stop = () => child.kill();
  } else {
    const at = (o.now ?? Date.now)() + (task.workSeconds ?? 0) * 1000;
    Object.defineProperty(state, "done", { get: () => (o.now ?? Date.now)() >= at });
  }
  return state;
}

/** Stop or destroy what the task launched, reading its cost first. @param {{ id: string, label: string }} server @param {any} o */
async function cleanup(server, o) {
  const { gov, policy, log } = o;
  try {
    await gov.call("get_server_cost", { serverId: server.id });
    if (policy.cleanup !== "stop") {
      const r = await gov.call("destroy_server", { serverId: server.id, serverName: server.label, confirm: true });
      if (r.ok) return log(`cleanup  destroyed ${server.id}`);
      log(`cleanup  destroy failed (${r.text.split("\n")[0]}); stopping instead`);
    }
    const r = await gov.call("stop_server", { serverId: server.id, confirm: true });
    log(`cleanup  ${r.ok ? `stopped ${server.id} (its disk is kept and billed at the storage rate)` : `stop FAILED for ${server.id}: ${r.text.split("\n")[0]}; stop it in the console`}`);
  } catch (e) {
    log(`cleanup  FAILED for ${server.id}: ${e instanceof Error ? e.message : e}; Apidly's auto-stop rules still apply`);
  }
}

