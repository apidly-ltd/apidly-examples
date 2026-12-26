// The part of a chat bot that talks to Apidly. It is the same for Discord, Slack or a terminal: `run(client, sub, app, env)`
// returns the text to post back. The bot's key has a monthly spending limit nobody in the chat can raise; every server it
// creates has stop rules; a user can only pick an app from APPS, never a plan.

export const APPS = {
  comfyui: { name: "ComfyUI", port: 8188 },
  ollama: { name: "Ollama", port: 11434 },
};
export const TAG = "chatbot";
export const MAX_RUNTIME_HOURS = 3;
export const IDLE = { thresholdPct: 5, minutes: 30 };
export const DOCS = "https://apidly.com/docs/agent-errors-and-retries#stop-and-ask-a-person";

const label = (app) => `chat-${app}`;
const USAGE = `Use: /gpu start|stop ${Object.keys(APPS).join("|")}, or /gpu status.`;

/** Settings from the environment, e.g. a `.env` file. GPU_PLAN is a plan id you chose once. Prices are US dollars. */
export function settings(env = process.env) {
  const need = (k) => {
    if (!env[k]) throw new Error(`Set ${k} (see the README).`);
    return env[k];
  };
  return {
    planId: need("GPU_PLAN"),
    sshKeyId: need("GPU_SSH_KEY"),
    maxHourlyUsd: Number(need("GPU_MAX_HOURLY_USD")),
    spendCapUsd: Number(need("GPU_SPEND_CAP_USD")),
  };
}

async function findServer(client, app) {
  const { servers } = await client.servers.list({ tag: TAG, limit: 50 });
  return servers.find((s) => s.label === label(app));
}

async function start(client, app, cfg, { isLimitError, shownPrice }) {
  const found = await findServer(client, app);
  if (found?.status === "running") return found.id;
  if (found && found.status !== "stopped") return null; // starting, stopping or in review: do nothing
  if (found) {
    await client.servers.start(found.id);
    return found.id;
  }
  const { templates } = await client.templates.list({ q: app });
  const template = templates.find((t) => t.slug === app);
  if (!template) throw new Error(`no template "${app}"`);
  const body = {
    planId: cfg.planId,
    templateId: template.id,
    label: label(app),
    tags: [TAG],
    diskGb: 40,
    sshKeyIds: [cfg.sshKeyId],
    // Stop rules travel with the request, so there is no moment when the server runs without them.
    automation: {
      maxRuntimeHours: MAX_RUNTIME_HOURS,
      idle: IDLE,
      spendCapCents: Math.max(10, Math.round(cfg.spendCapUsd * 100)), // the API refuses a cap under 10 cents
    },
  };
  const { quote } = await client.servers.estimate(body);
  if (quote.blockers.length > 0 || Number(quote.totalHourlyUsd) > cfg.maxHourlyUsd) {
    throw Object.assign(new Error("price"), { notStarted: `blocked or above $${cfg.maxHourlyUsd}/h` });
  }
  // Launch at exactly the quoted price: refused, not started, if it rose meanwhile.
  const { server, automation } = await client.servers.create({ ...body, ...shownPrice(quote) });
  // The server exists even when its rules were not stored (`automation.saved` false): set them now, or stop it.
  if (server && automation?.saved !== true) {
    try {
      await client.servers.setAutomation(server.id, body.automation);
    } catch {
      await client.servers.stop(server.id);
      throw Object.assign(new Error("rules"), { notStarted: "the stop rules could not be saved, so the server was stopped" });
    }
  }
  return server?.id ?? null;
}

let busy = false; // one command at a time: a double click must not launch twice

/** The one entry point of the bots. Never throws; a limit is reported and never retried. */
export async function run(client, sub, app, cfg, helpers, log = console.error) {
  if (sub !== "status" && !Object.hasOwn(APPS, app ?? "")) return USAGE;
  if (sub !== "status" && sub !== "start" && sub !== "stop") return USAGE;
  if (busy) return "Another command is still running. Try again in a minute.";
  busy = true;
  try {
    if (sub === "status") {
      const { servers } = await client.servers.list({ tag: TAG, limit: 50 });
      return servers.length ? servers.map((s) => `${s.label}: ${s.status}`).join("\n") : "No GPU servers yet.";
    }
    if (sub === "stop") {
      const found = await findServer(client, app);
      if (!found || found.status === "stopped") return `${APPS[app].name} is not running.`;
      await client.servers.stop(found.id);
      return `${APPS[app].name} is stopping.`;
    }
    const id = await start(client, app, cfg, helpers);
    if (!id) return `${APPS[app].name} is not ready yet (in review or changing state). Check /gpu status.`;
    return `${APPS[app].name} is starting. When it runs, connect with: apidly tunnel ${id} ${APPS[app].port}`;
  } catch (e) {
    log(e?.code ?? e?.message ?? e);
    if (helpers.isLimitError(e)) {
      return `Stopped by a limit (${e.code}). A person has to change it; the bot does not retry. ${DOCS}`;
    }
    if (e?.notStarted) return `Not started: ${e.notStarted}.`;
    return "That did not work, and nothing was retried. See the bot's log.";
  } finally {
    busy = false;
  }
}
