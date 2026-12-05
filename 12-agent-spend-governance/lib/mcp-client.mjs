// A minimal MCP client over stdio (newline-delimited JSON-RPC 2.0): enough to start `apidly-mcp` (or the offline mock),
// list its tools and call them. No dependencies.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2025-06-18";

export class McpClient {
  /** @param {string} command @param {string[]} args @param {{ env?: NodeJS.ProcessEnv, timeoutMs?: number }} [opts] */
  constructor(command, args, opts = {}) {
    this.command = command;
    this.args = args;
    this.env = opts.env ?? process.env;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.nextId = 1;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
    this.pending = new Map();
    this.readyLine = "";
  }

  async start() {
    this.child = spawn(this.command, this.args, { env: this.env, stdio: ["pipe", "pipe", "pipe"] });
    this.child.on("error", (e) => this.failAll(new Error(`could not start ${this.command}: ${e.message}`)));
    this.child.on("exit", (code) => this.failAll(new Error(`${this.command} exited (code ${code})`)));
    createInterface({ input: this.child.stdout }).on("line", (line) => this.onLine(line));
    // The server logs to stderr (never the key); keep its first line, e.g. "apidly-mcp 0.1.50 ready (writes allowed, ...)".
    createInterface({ input: this.child.stderr }).on("line", (line) => {
      if (!this.readyLine) this.readyLine = line;
    });
    const init = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "apidly-example-agent-spend-governance", version: "0.1.0" },
    });
    this.notify("notifications/initialized", {});
    return init;
  }

  /** @param {string} line */
  onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(`MCP error ${msg.error.code}: ${msg.error.message}`));
    else p.resolve(msg.result);
  }

  /** @param {Error} e */
  failAll(e) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
  }

  /** @param {string} method @param {object} params @returns {Promise<any>} */
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  /** @param {string} method @param {object} params */
  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async listTools() {
    const r = await this.request("tools/list", {});
    return r.tools ?? [];
  }

  /** @param {string} name @param {object} args @returns {Promise<{ ok: boolean, data: any, text: string, code: string | null }>} */
  async callTool(name, args) {
    const r = await this.request("tools/call", { name, arguments: args });
    return parseResult(r);
  }

  close() {
    this.failAll(new Error("closed"));
    this.child?.stdin.end();
    this.child?.kill();
  }
}

/**
 * A `tools/call` result as data. apidly-mcp sends JSON text, inside an `<untrusted-data>` block when it can carry text
 * people wrote (labels, logs). Errors are text such as "HTTP 403, key_limit_reached: ..."; `code` is that API code.
 * @param {any} result
 */
export function parseResult(result) {
  const text = (result?.content ?? []).map((/** @type {any} */ c) => c.text ?? "").join("\n");
  const block = /<untrusted-data>\n([\s\S]*?)\n<\/untrusted-data>/.exec(text);
  let data = null;
  try {
    data = JSON.parse(block && !result?.isError ? block[1] : text);
  } catch {
    data = null;
  }
  const code = /^HTTP \d{3}, ([a-z_]+)/.exec(text)?.[1] ?? null;
  return { ok: !result?.isError, data, text, code };
}
