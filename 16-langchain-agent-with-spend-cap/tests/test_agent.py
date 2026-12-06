"""Offline tests: every HTTP call (the endpoint and the Apidly API) goes to a mock transport. Nothing is billed.

Run: python -m unittest discover -s tests -v
"""
import json
import sys
import unittest
from pathlib import Path

import httpx
from langchain_apidly import ApidlyToolkit
from langchain_apidly._api import ApidlyAPI

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent  # noqa: E402


def completion(message):
    return {"id": "c1", "object": "chat.completion", "created": 1, "model": "m",
            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 4, "total_tokens": 9}}


TOOL_CALL = {"role": "assistant", "content": None,
             "tool_calls": [{"id": "call_1", "type": "function", "function": {"name": "apidly_budget_status", "arguments": "{}"}}]}
BUDGET = {"status": {"level": "ok", "percentUsed": 12}}


class Mock:
    """Scripted endpoint answers, plus a recorder for what the agent sent."""

    def __init__(self, endpoint_answers):
        self.endpoint_answers, self.endpoint_requests, self.api_requests = list(endpoint_answers), [], []

    def endpoint(self, request):
        self.endpoint_requests.append(request)
        status, body = self.endpoint_answers.pop(0)
        return httpx.Response(status, json=body)

    def api(self, request):
        self.api_requests.append(request)
        return httpx.Response(200, json=BUDGET)

    def llm(self):
        return agent.build_model("m", "ep_1", api_key="apc_test_key",
                                 http_client=httpx.Client(transport=httpx.MockTransport(self.endpoint)))

    def tools(self):
        api = ApidlyAPI(api_key="apc_test_key", transport=httpx.MockTransport(self.api))
        return ApidlyToolkit(api=api, allow_stop=False).get_tools()


class AgentTests(unittest.TestCase):
    def test_tool_call_then_answer(self):
        m = Mock([(200, completion(TOOL_CALL)), (200, completion({"role": "assistant", "content": "12 percent is used."}))])
        self.assertEqual(agent.run_agent("budget?", m.llm(), m.tools()), "12 percent is used.")
        self.assertEqual([r.url.path for r in m.api_requests], ["/api/v1/budget/status"])
        first = m.endpoint_requests[0]
        self.assertEqual(first.url.path, "/api/v1/endpoints/ep_1/openai/v1/chat/completions")
        self.assertEqual(first.headers["authorization"], "Bearer apc_test_key")
        self.assertEqual(json.loads(first.content)["max_tokens"], agent.MAX_TOKENS)

    def test_toolkit_is_read_only(self):
        names = {t.name for t in Mock([]).tools()}
        self.assertEqual(names, {"apidly_list_plans", "apidly_list_templates", "apidly_list_servers", "apidly_budget_status"})

    def test_key_limit_stops_the_agent_without_a_retry(self):
        denied = {"error": {"code": "key_limit_reached", "message": "This key has reached its spending limit."}}
        m = Mock([(403, denied)])
        with self.assertRaises(agent.KeyLimitReached):
            agent.run_agent("budget?", m.llm(), m.tools())
        self.assertEqual(len(m.endpoint_requests), 1)

    def test_a_looping_model_is_stopped_at_max_steps(self):
        m = Mock([(200, completion(TOOL_CALL))] * 3)
        out = agent.run_agent("budget?", m.llm(), m.tools(), max_steps=3)
        self.assertIn("Stopped after 3", out)
        self.assertEqual(len(m.endpoint_requests), 3)


if __name__ == "__main__":
    unittest.main()
