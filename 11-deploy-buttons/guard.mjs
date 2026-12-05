// Budget guard core: plain fetch against the documented REST API (https://apidly.com/docs/api-reference), no dependencies.
// GET /api/v1/balance (scope read), GET /api/v1/servers?status=running (read), POST /api/v1/servers/{id}/stop (scope servers).

export function readConfig(env = process.env) {
  const num = (name, fallback) => {
    const raw = env[name];
    if (raw === undefined || raw === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of 0 or more`);
    return n;
  };
  return {
    apiKey: env.APIDLY_API_KEY ?? "",
    baseUrl: (env.APIDLY_BASE_URL ?? "https://apidly.com/api/v1").replace(/\/+$/, ""),
    maxHourlyUsd: num("MAX_HOURLY_USD", 2),
    maxMonthlyUsd: num("MAX_MONTHLY_USD", 100),
    minBalanceUsd: num("MIN_BALANCE_USD", 0),
    intervalMinutes: Math.max(1, num("CHECK_INTERVAL_MINUTES", 15)),
    stopEnabled: ["1", "true", "yes"].includes(String(env.STOP_SERVERS ?? "").toLowerCase()),
    statusToken: env.STATUS_TOKEN ?? "",
    port: num("PORT", 3000),
  };
}

/** Pure: which limits are exceeded. `balance` is the object returned by GET /balance. */
export function evaluate(balance, cfg) {
  const burn = Number(balance.burnPerHourUsd);
  const month = Number(balance.monthToDateUsd);
  const left = Number(balance.balanceUsd);
  const problems = [];
  if (burn > cfg.maxHourlyUsd) problems.push(`running servers cost $${burn}/h, limit $${cfg.maxHourlyUsd}/h`);
  if (month > cfg.maxMonthlyUsd) problems.push(`month to date $${month}, limit $${cfg.maxMonthlyUsd}`);
  if (cfg.minBalanceUsd > 0 && left < cfg.minBalanceUsd) problems.push(`balance $${left}, minimum $${cfg.minBalanceUsd}`);
  return problems;
}

async function call(cfg, fetchFn, method, path) {
  const res = await fetchFn(`${cfg.baseUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${cfg.apiKey}`, accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* keep null */ }
  if (!res.ok) {
    const msg = body?.error?.message ?? body?.message ?? text.slice(0, 200);
    throw new Error(`${method} ${path} answered ${res.status}: ${msg}`);
  }
  return body;
}

async function listRunning(cfg, fetchFn) {
  const out = [];
  let cursor = null;
  do {
    const q = new URLSearchParams({ status: "running", limit: "200" });
    if (cursor) q.set("cursor", cursor);
    const page = await call(cfg, fetchFn, "GET", `/servers?${q}`);
    out.push(...(page.servers ?? []));
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return out;
}

/** One check. Returns a result object; never throws. Stops servers only when cfg.stopEnabled. */
export async function runCheck(cfg, fetchFn = fetch, now = () => new Date()) {
  const result = { at: now().toISOString(), ok: false, over: [], stopped: [], errors: [], balance: null, dryRun: !cfg.stopEnabled };
  try {
    if (!cfg.apiKey) throw new Error("APIDLY_API_KEY is not set");
    const { balance } = await call(cfg, fetchFn, "GET", "/balance");
    result.balance = {
      balanceUsd: balance.balanceUsd,
      burnPerHourUsd: balance.burnPerHourUsd,
      monthToDateUsd: balance.monthToDateUsd,
      state: balance.state,
    };
    result.over = evaluate(balance, cfg);
    result.ok = true;
    if (result.over.length > 0 && cfg.stopEnabled) {
      for (const s of await listRunning(cfg, fetchFn)) {
        try {
          await call(cfg, fetchFn, "POST", `/servers/${encodeURIComponent(s.id)}/stop`);
          result.stopped.push({ id: s.id, label: s.label ?? null });
        } catch (e) {
          result.errors.push(`${s.id}: ${e.message}`);
        }
      }
    }
  } catch (e) {
    result.errors.push(e.message);
  }
  return result;
}
