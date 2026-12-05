"""Offline tests: the Apidly API is a fake transport and the vLLM server is a local stub. Run: python -m unittest -v"""
import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from apidly import Client
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import rag  # noqa: E402


def api_with(server):
    """An apidly Client whose transport answers GET /api/v1/servers/{id} with ``server`` and records the calls."""
    calls = []

    def transport(method, url, headers, body, timeout):
        calls.append((method, url, headers))
        if method == "GET" and url.endswith(f"/api/v1/servers/{server['id']}"):
            return 200, {"content-type": "application/json"}, json.dumps({"server": server}).encode()
        return 404, {"content-type": "application/json"}, b'{"error":{"code":"not_found","message":"no"}}'

    return Client(api_key="apk_test", base_url="https://api.test", transport=transport, max_retries=0), calls


def running(**connection):
    return {"id": "ins_1", "planId": "pln_1", "label": "vllm", "tags": [], "status": "running", "createdAt": "2026-12-05T00:00:00Z", "connection": connection}


class ResolveEndpoint(unittest.TestCase):
    def test_gateway_url_is_preferred(self):
        client, calls = api_with(running(
            ports=[{"internal": 22, "host": "203.0.113.7", "external": 40022},
                   {"internal": 8000, "host": "203.0.113.7", "external": 40800, "gatewayUrl": "https://p-8000.example.test/"}],
            login={"kind": "apikey", "key": "srv-key"},
        ))
        self.assertEqual(rag.resolve_endpoint(client, "ins_1"), ("https://p-8000.example.test/v1", "srv-key"))
        self.assertEqual(calls[0][2]["authorization"], "Bearer apk_test")

    def test_direct_address_without_gateway(self):
        client, _ = api_with(running(ports=[{"internal": 8000, "host": "203.0.113.7", "external": 40800}], login={"kind": "apikey", "key": "k"}))
        self.assertEqual(rag.resolve_endpoint(client, "ins_1"), ("http://203.0.113.7:40800/v1", "k"))

    def test_stopped_server(self):
        server = running()
        server.update(status="stopped", connection=None)
        client, _ = api_with(server)
        with self.assertRaisesRegex(rag.EndpointError, "apidly start ins_1"):
            rag.resolve_endpoint(client, "ins_1")

    def test_port_not_open_yet(self):
        client, _ = api_with(running(ports=[{"internal": 22, "host": "h", "external": 1}], login={"kind": "apikey", "key": "k"}))
        with self.assertRaisesRegex(rag.EndpointError, "no port 8000"):
            rag.resolve_endpoint(client, "ins_1")

    def test_missing_key(self):
        client, _ = api_with(running(ports=[{"internal": 8000, "host": "h", "external": 1}]))
        with self.assertRaisesRegex(rag.EndpointError, "no API key"):
            rag.resolve_endpoint(client, "ins_1")

    def test_env_needs_a_target(self):
        with self.assertRaises(rag.EndpointError):
            rag.endpoint_from_env({})
        with self.assertRaisesRegex(rag.EndpointError, "VLLM_API_KEY"):
            rag.endpoint_from_env({"VLLM_BASE_URL": "http://x/v1"})
        self.assertEqual(rag.endpoint_from_env({"VLLM_BASE_URL": "http://x/v1/", "VLLM_API_KEY": "k"}), ("http://x/v1", "k"))


class Retrieval(unittest.TestCase):
    def setUp(self):
        self.docs = rag.load_chunks(rag.HERE / "knowledge")

    def test_chunks_skip_headings_and_keep_sources(self):
        self.assertTrue(self.docs)
        self.assertFalse(any(d.page_content.startswith("#") for d in self.docs))
        self.assertEqual({d.metadata["source"] for d in self.docs}, {"returns.md", "shipping.md", "warranty.md"})

    def test_ranks_the_matching_file_first(self):
        r = rag.KeywordRetriever(docs=self.docs, k=2)
        self.assertEqual(r.invoke("how long does express shipping take")[0].metadata["source"], "shipping.md")
        self.assertEqual(r.invoke("refund to my payment method")[0].metadata["source"], "returns.md")
        self.assertEqual(r.invoke("warranty claim photos")[0].metadata["source"], "warranty.md")

    def test_no_match_returns_nothing(self):
        self.assertEqual(rag.KeywordRetriever(docs=self.docs).invoke("zzzz qqqq"), [])


class Chain(unittest.TestCase):
    def test_prompt_carries_context_and_sources_come_back(self):
        seen = []

        def fake_llm(prompt_value):
            seen.append(prompt_value.to_messages())
            return AIMessage(content="Refunds take 5 business days [returns.md].")

        chain = rag.build_chain(RunnableLambda(fake_llm), rag.KeywordRetriever(docs=rag.load_chunks(rag.HERE / "knowledge"), k=1))
        out = chain.invoke("When does the refund arrive?")
        self.assertEqual(out, {"answer": "Refunds take 5 business days [returns.md].", "sources": ["returns.md"]})
        system, human = seen[0]
        self.assertIn("Context:\n[returns.md] Example Outdoor Co. accepts returns", system.content)
        self.assertIn("Refunds go back", system.content)
        self.assertEqual(human.content, "When does the refund arrive?")


class _StubVllm(BaseHTTPRequestHandler):
    """Just enough of vLLM's OpenAI-compatible API: GET /v1/models and POST /v1/chat/completions, bearer key required."""

    requests = []

    def _send(self, code, payload):
        data = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _authorized(self):
        if self.headers.get("authorization") != "Bearer srv-key":
            self._send(401, {"error": {"message": "bad key"}})
            return False
        return True

    def do_GET(self):  # noqa: N802
        if self._authorized() and self.path == "/v1/models":
            self._send(200, {"object": "list", "data": [{"id": "Qwen/Qwen2.5-7B-Instruct", "object": "model", "created": 0, "owned_by": "vllm"}]})

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        _StubVllm.requests.append(body)
        if self._authorized() and self.path == "/v1/chat/completions":
            self._send(200, {
                "id": "cmpl-1", "object": "chat.completion", "created": 0, "model": body["model"],
                "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": "Free over 75 dollars [shipping.md]."}}],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
            })

    def log_message(self, *args):
        pass


class OpenAICompatibleEndToEnd(unittest.TestCase):
    def test_chatopenai_against_a_local_stub(self):
        httpd = HTTPServer(("127.0.0.1", 0), _StubVllm)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.shutdown)
        base = f"http://127.0.0.1:{httpd.server_port}/v1"
        llm = rag.make_llm(base, "srv-key")  # no MODEL: read from /v1/models
        chain = rag.build_chain(llm, rag.KeywordRetriever(docs=rag.load_chunks(rag.HERE / "knowledge"), k=1))
        out = chain.invoke("Is shipping free?")
        self.assertEqual(out["answer"], "Free over 75 dollars [shipping.md].")
        self.assertEqual(out["sources"], ["shipping.md"])
        sent = _StubVllm.requests[-1]
        self.assertEqual(sent["model"], "Qwen/Qwen2.5-7B-Instruct")
        self.assertEqual(sent["temperature"], 0)
        self.assertIn("[shipping.md]", sent["messages"][0]["content"])


if __name__ == "__main__":
    unittest.main()
