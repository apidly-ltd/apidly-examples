"""A tiny MCP server over stdio (JSON-RPC, standard library only) that lists the Apidly tool names and does nothing else."""
import json
import sys

TOOLS = ["list_plans", "list_templates", "quote_launch", "check_launch", "launch_server", "set_server_auto_stop",
         "get_server", "stop_server", "destroy_server", "get_budget_status", "create_topup_link"]


def send(message):
    sys.stdout.write(json.dumps(message) + "\n")
    sys.stdout.flush()


for line in sys.stdin:
    if not line.strip():
        continue
    msg = json.loads(line)
    method, ident = msg.get("method"), msg.get("id")
    if ident is None:
        continue  # notifications (initialized) need no answer
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": ident, "result": {"protocolVersion": msg["params"]["protocolVersion"], "capabilities": {"tools": {}},
                                                       "serverInfo": {"name": "mock-apidly", "version": "0"}}})
    elif method == "tools/list":
        tools = [{"name": n, "description": n, "inputSchema": {"type": "object", "properties": {}}} for n in TOOLS]
        send({"jsonrpc": "2.0", "id": ident, "result": {"tools": tools}})
    else:
        send({"jsonrpc": "2.0", "id": ident, "result": {}})
