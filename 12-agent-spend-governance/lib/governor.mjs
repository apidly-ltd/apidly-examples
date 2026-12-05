// The agent's own governance layer. Every tool call goes through `Governor.call`, which:
//  - refuses any tool that is not on the policy's allowlist,
//  - refuses a billable call unless a fresh dry-run price check (quote_launch + check_launch) for the same launch passed,
//    the price is within the policy, the projected cost fits the remaining task budget, and a human approved it when the
//    projected cost is above the approval threshold,
//  - writes one audit line (JSON) per tool call, policy decision and approval, with the cost known at that moment.
import { appendFileSync } from "node:fs";

/** Tools that start something billed. Each needs a passing dry-run price check first. */
export const BILLABLE = new Set(["deploy_server", "launch_server", "start_server", "clone_server", "launch_again"]);

export class PolicyRefusal extends Error {
  /** @param {string} message @param {string} rule */
  constructor(message, rule) {
    super(message);
    this.rule = rule;
  }
}

/** "$0.46", "0.460000" or 0.46 as a number of US dollars. @param {unknown} v */
export const usd = (v) => (v === null || v === undefined || v === "" ? NaN : Number(String(v).replace(/[$,\s]/g, "")));
/** Micro-dollars (decimal string) as US dollars. @param {unknown} m */
export const usdFromMicros = (m) => (m === null || m === undefined ? NaN : Number(m) / 1e6);
const round = (n) => Math.round(n * 1e6) / 1e6;

/** Arguments as written to the audit log: environment values are never logged, only their names. @param {any} args */
const auditArgs = (args) => {
  if (!args || typeof args !== "object") return args;
  const { env, ...rest } = args;
  return env ? { ...rest, env: Object.keys(env) } : rest;
};

const sameLaunch = (a, b) => a.planId === b.planId && a.templateId === b.templateId && a.diskGb === b.diskGb;

export class Governor {
  /**
   * @param {{ client: { callTool: (name: string, args: object) => Promise<any> }, policy: any, auditPath?: string,
   *   approver: (request: object) => Promise<{ approved: boolean, by: string }>, now?: () => number,
   *   log?: (line: string) => void }} o
   */
  constructor(o) {
    this.client = o.client;
    this.policy = o.policy;
    this.auditPath = o.auditPath;
    this.approver = o.approver;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
    this.seq = 0;
    /** @type {object[]} */
    this.records = [];
    /** Spend of what this task launched, from the last get_server_cost (US dollars). */
    this.spentUsd = 0;
    /** @type {{ planId: string, templateId: string, diskGb: number, hourlyUsd: number, at: number } | null} */
    this.quote = null;
    /** @type {{ planId: string, templateId: string, diskGb: number, hourlyUsd: number, wouldLaunch: boolean, blockers: any[], at: number } | null} */
    this.check = null;
    /** @type {{ hourlyUsd: number, projectedUsd: number, by: string } | null} */
    this.approval = null;
  }

  /** @param {object} record */
  audit(record) {
    const line = { seq: ++this.seq, ts: new Date(this.now()).toISOString(), ...record };
    this.records.push(line);
    if (this.auditPath) appendFileSync(this.auditPath, `${JSON.stringify(line)}\n`);
    return line;
  }

  /** The hourly price a launch is agreed at: the higher of the local quote and the API's own check. */
  agreedHourlyUsd() {
    return Math.max(this.quote?.hourlyUsd ?? NaN, this.check?.hourlyUsd ?? 0);
  }

  /** Throws PolicyRefusal (and audits it) unless the billable call may go ahead. @param {string} tool @param {any} args */
  async gateBillable(tool, args) {
    const p = this.policy;
    const refuse = (rule, message) => {
      this.audit({ type: "policy", tool, decision: "refused", rule, message });
      throw new PolicyRefusal(message, rule);
    };
    const maxAge = p.quoteMaxAgeSeconds * 1000;
    if (!this.quote || !sameLaunch(this.quote, args) || this.now() - this.quote.at > maxAge) {
      refuse("dry_run_required", `${tool} needs a quote_launch for this plan, template and disk from the last ${p.quoteMaxAgeSeconds} s.`);
    }
    if (!this.check || !sameLaunch(this.check, args) || this.now() - this.check.at > maxAge) {
      refuse("dry_run_required", `${tool} needs a check_launch for this plan, template and disk from the last ${p.quoteMaxAgeSeconds} s.`);
    }
    if (!this.check.wouldLaunch) {
      refuse("api_blocker", `check_launch reported blockers: ${this.check.blockers.map((b) => b.code).join(", ")}.`);
    }
    const hourly = this.agreedHourlyUsd();
    if (!(hourly > 0)) refuse("price_unknown", "The quoted price could not be read; nothing unpriced is launched.");
    if (hourly > p.maxHourlyUsd) {
      refuse("max_hourly", `$${hourly}/h is above the policy's $${p.maxHourlyUsd}/h.`);
    }
    if (args.maxHourlyUsd === undefined || args.maxHourlyUsd > hourly + 1e-9) {
      refuse("price_lock", `${tool} must pass maxHourlyUsd at the quoted $${hourly}/h, so a higher price is refused by Apidly.`);
    }
    const projected = round(hourly * p.maxRuntimeHours);
    const remaining = round(p.maxTaskUsd - this.spentUsd);
    if (projected > remaining) {
      refuse("task_budget", `Projected $${projected} (${p.maxRuntimeHours} h at $${hourly}/h) is above the $${remaining} left of the task budget.`);
    }
    if (projected > p.approvalAboveUsd) {
      const request = { tool, hourlyUsd: hourly, projectedUsd: projected, maxRuntimeHours: p.maxRuntimeHours, planId: args.planId };
      const answer = await this.approver(request);
      this.audit({ type: "approval", ...request, approved: answer.approved, by: answer.by });
      if (!answer.approved) refuse("human_denied", `Not approved by ${answer.by}.`);
      this.approval = { hourlyUsd: hourly, projectedUsd: projected, by: answer.by };
    }
    this.audit({ type: "policy", tool, decision: "allowed", hourlyUsd: hourly, projectedUsd: projected, remainingUsd: remaining });
    return { hourly, projected };
  }

  /**
   * Run one tool call under the policy.
   * @param {string} tool @param {object} [args]
   * @returns {Promise<{ ok: boolean, data: any, text: string, code: string | null }>}
   */
  async call(tool, args = {}) {
    if (!this.policy.allowedTools.includes(tool)) {
      this.audit({ type: "policy", tool, decision: "refused", rule: "allowlist", message: `${tool} is not on the policy's tool allowlist.` });
      throw new PolicyRefusal(`${tool} is not on the policy's tool allowlist.`, "allowlist");
    }
    const billable = BILLABLE.has(tool);
    const gate = billable ? await this.gateBillable(tool, args) : null;
    const started = this.now();
    /** @type {{ ok: boolean, data: any, text: string, code: string | null }} */
    let r;
    try {
      r = await this.client.callTool(tool, args);
    } catch (e) {
      r = { ok: false, data: null, text: e instanceof Error ? e.message : String(e), code: "transport" };
    }
    this.observe(tool, args, r);
    this.audit({
      type: "tool",
      tool,
      args: auditArgs(args),
      ok: r.ok,
      ...(r.ok ? {} : { error: r.code ?? r.text.split("\n")[0].slice(0, 200) }),
      ms: this.now() - started,
      billable,
      // A tool call itself is free; a billable one commits up to projectedUsd (hourly price x the policy's runtime).
      costUsd: gate ? gate.projected : 0,
      ...(gate ? { hourlyUsd: gate.hourly, projectedUsd: gate.projected } : {}),
      spentUsd: this.spentUsd,
    });
    return r;
  }

  /** Remember what governance needs from a result. @param {string} tool @param {any} args @param {any} r */
  observe(tool, args, r) {
    if (!r.ok || !r.data) return;
    const d = r.data;
    if (tool === "quote_launch") {
      this.quote = { planId: d.planId, templateId: args.templateId, diskGb: d.diskGb, hourlyUsd: usdFromMicros(d.hourlyMicros), at: this.now() };
      this.check = null; // a new quote needs a new check
    } else if (tool === "check_launch") {
      this.check = {
        planId: args.planId,
        templateId: args.templateId,
        diskGb: args.diskGb,
        hourlyUsd: usd(d.highestWithFallbacksHourlyUsd ?? d.totalHourlyUsd),
        wouldLaunch: d.wouldLaunch === true,
        blockers: Array.isArray(d.blockers) ? d.blockers : [],
        at: this.now(),
      };
    } else if (tool === "get_server_cost") {
      const total = usdFromMicros(d.billing?.totalMicros);
      if (Number.isFinite(total)) this.spentUsd = round(total);
    }
  }
}
