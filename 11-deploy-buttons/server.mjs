// Budget guard web service: /healthz for the platform, / for a status page, a check on a schedule.
import http from "node:http";
import { readConfig, runCheck } from "./guard.mjs";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function render(cfg, last, authorised) {
  const rows = [];
  rows.push(`<p>Mode: <b>${cfg.stopEnabled ? "stops servers over the limit" : "report only (set STOP_SERVERS=true to stop servers)"}</b>. Check every ${cfg.intervalMinutes} min.</p>`);
  if (!last) rows.push("<p>No check has run yet.</p>");
  else if (!authorised) rows.push(`<p>Last check ${esc(last.at)}: ${last.ok ? (last.over.length ? "over a limit" : "within limits") : "failed"}. Set STATUS_TOKEN and open this page with <code>?token=...</code> to see amounts.</p>`);
  else {
    if (last.balance) rows.push(`<p>Balance $${esc(last.balance.balanceUsd)}, burn $${esc(last.balance.burnPerHourUsd)}/h, month to date $${esc(last.balance.monthToDateUsd)}, state ${esc(last.balance.state)}.</p>`);
    rows.push(`<p>Limits: $${cfg.maxHourlyUsd}/h, $${cfg.maxMonthlyUsd}/month${cfg.minBalanceUsd ? `, minimum balance $${cfg.minBalanceUsd}` : ""}.</p>`);
    rows.push(`<p>Last check ${esc(last.at)}: ${last.ok ? (last.over.length ? "OVER" : "within limits") : "failed"}.</p>`);
    for (const o of last.over) rows.push(`<p>Over: ${esc(o)}</p>`);
    for (const s of last.stopped) rows.push(`<p>Stopped ${esc(s.id)} ${esc(s.label ?? "")}</p>`);
    for (const e of last.errors) rows.push(`<p>Error: ${esc(e)}</p>`);
  }
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Apidly budget guard</title><body style="font:16px system-ui;max-width:42rem;margin:2rem auto;padding:0 1rem"><h1>Apidly budget guard</h1>${rows.join("")}</body>`;
}

export function createServer(cfg, getLast) {
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{"ok":true}');
    }
    const supplied = url.searchParams.get("token") ?? (req.headers.authorization ?? "").replace(/^Bearer /, "");
    const authorised = cfg.statusToken !== "" && supplied === cfg.statusToken;
    const last = getLast();
    if (url.pathname === "/status.json") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify(authorised ? last : last && { at: last.at, ok: last.ok, over: last.over.length > 0 }));
    }
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(render(cfg, last, authorised));
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end('{"error":"not_found"}');
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const cfg = readConfig();
  let last = null;
  const tick = async () => {
    last = await runCheck(cfg);
    console.log(JSON.stringify({ at: last.at, ok: last.ok, over: last.over, stopped: last.stopped.map((s) => s.id), errors: last.errors, dryRun: last.dryRun }));
  };
  createServer(cfg, () => last).listen(cfg.port, () => console.log(`listening on ${cfg.port}`));
  tick();
  setInterval(tick, cfg.intervalMinutes * 60_000);
}
