"""Offline tests: a local mock MCP server stands in for Apidly, and no model is called. Nothing is started or billed.

Run: python -m unittest discover -s tests -v
"""
import asyncio
import sys
import unittest
from pathlib import Path

from agents.mcp import MCPServerStdio, create_static_tool_filter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent  # noqa: E402

MOCK = str(Path(__file__).with_name("mock_mcp.py"))


async def visible_tools(allow_writes: bool):
    server = MCPServerStdio(
        name="mock",
        params={"command": sys.executable, "args": [MOCK]},
        tool_filter=create_static_tool_filter(allowed_tool_names=agent.allowed_tools(allow_writes)),
    )
    async with server:
        return sorted(t.name for t in await server.list_tools())


class FilterTests(unittest.TestCase):
    def test_read_only_run_sees_no_changing_tool(self):
        names = asyncio.run(visible_tools(False))
        self.assertEqual(names, sorted(agent.READ_TOOLS))
        for hidden in ("launch_server", "stop_server", "destroy_server", "create_topup_link"):
            self.assertNotIn(hidden, names)

    def test_launch_run_still_hides_delete_and_payment(self):
        names = asyncio.run(visible_tools(True))
        self.assertIn("launch_server", names)
        self.assertNotIn("destroy_server", names)
        self.assertNotIn("create_topup_link", names)


class ParamsTests(unittest.TestCase):
    def test_read_only_command_has_no_write_flag(self):
        args = agent.server_params(False, "k")["args"]
        self.assertNotIn("--allow-writes", args)

    def test_writes_come_with_a_price_ceiling(self):
        args = agent.server_params(True, "k")["args"]
        self.assertIn("--allow-writes", args)
        self.assertEqual(args[args.index("--max-hourly-usd") + 1], agent.MAX_HOURLY_USD)

    def test_key_only_in_env(self):
        p = agent.server_params(True, "secret-test-key")
        self.assertEqual(p["env"], {"APIDLY_API_KEY": "secret-test-key"})
        self.assertNotIn("secret-test-key", " ".join(p["args"]) + agent.INSTRUCTIONS)

    def test_instructions_say_stop_on_refusal(self):
        self.assertIn("report the error code and stop", agent.INSTRUCTIONS)


if __name__ == "__main__":
    unittest.main()
