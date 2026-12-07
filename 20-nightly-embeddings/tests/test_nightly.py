"""Offline tests, standard library only: a local HTTP stub plays the embeddings server and a fake `apidly` plays the CLI.
Nothing is started or billed.

Run: python -m unittest discover -s tests -v
"""
import json
import os
import stat
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
FAKE_CLI = """#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$1" in
  exec) [ "${FAKE_FAIL:-}" = exec ] && exit 7 ;;
  start) [ "${FAKE_FAIL:-}" = start ] && exit 8 ;;
esac
exit 0
"""


class Stub(BaseHTTPRequestHandler):
    seen = []

    def log_message(self, *args):
        pass

    def do_GET(self):
        Stub.seen.append((self.path, self.headers.get("Authorization")))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Stub.seen.append((self.path, self.headers.get("Authorization"), len(body["input"])))
        data = [{"embedding": [float(len(t)), 0.5]} for t in body["input"]]
        out = json.dumps({"data": data}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(out)


class EmbedTests(unittest.TestCase):
    def test_embeds_in_batches_with_the_key_from_credentials(self):
        server = HTTPServer(("127.0.0.1", 0), Stub)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        Stub.seen = []
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "credentials.txt").write_text("admin\ntest-key\n")
            (d / "in.jsonl").write_text("".join(json.dumps({"id": i, "text": "x" * (i + 1)}) + "\n" for i in range(5)))
            env = dict(os.environ, EMBED_URL=f"http://127.0.0.1:{server.server_port}", EMBED_BATCH="2",
                       EMBED_CREDENTIALS=str(d / "credentials.txt"), EMBED_IN=str(d / "in.jsonl"), EMBED_OUT=str(d / "out.jsonl"))
            r = subprocess.run(["python3", str(HERE / "embed.py")], env=env, capture_output=True, text=True, timeout=30)
            self.assertEqual(r.returncode, 0, r.stderr)
            rows = [json.loads(line) for line in (d / "out.jsonl").read_text().splitlines()]
        self.assertEqual([x["id"] for x in rows], [0, 1, 2, 3, 4])
        self.assertEqual(rows[2]["embedding"], [3.0, 0.5])
        posts = [s for s in Stub.seen if s[0] == "/embeddings"]
        self.assertEqual([p[2] for p in posts], [2, 2, 1])  # batches of 2
        self.assertTrue(all(s[1] == "Bearer test-key" for s in Stub.seen))

    def test_gives_up_when_the_server_never_becomes_ready(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "credentials.txt").write_text("admin\nk\n")
            env = dict(os.environ, EMBED_URL="http://127.0.0.1:9", EMBED_READY_TRIES="1", EMBED_CREDENTIALS=str(Path(d) / "credentials.txt"))
            r = subprocess.run(["python3", "-c", "import sys; sys.path.insert(0, %r); import embed; embed.wait_ready('k', tries=1, pause=0)" % str(HERE)],
                               env=env, capture_output=True, text=True, timeout=30)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("did not become ready", r.stderr)


class ScriptTests(unittest.TestCase):
    def run_script(self, fail="", docs="{}"):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: subprocess.run(["rm", "-rf", str(d)]))
        cli = d / "apidly"
        cli.write_text(FAKE_CLI)
        cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
        for name in ("nightly-embed.sh", "embed.py"):
            (d / name).write_text((HERE / name).read_text())
        (d / "new_docs.jsonl").write_text(docs)
        log = d / "calls.log"
        env = dict(os.environ, SERVER_ID="ins_1", APIDLY=str(cli), FAKE_LOG=str(log), FAKE_FAIL=fail)
        r = subprocess.run(["bash", str(d / "nightly-embed.sh")], env=env, capture_output=True, text=True, timeout=30)
        calls = log.read_text().splitlines() if log.exists() else []
        return r, calls

    def test_success_stops_the_server_last(self):
        r, calls = self.run_script()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(calls[0], "start ins_1 --wait")
        self.assertEqual(calls[-1], "stop ins_1 --wait")
        self.assertEqual([c.split()[0] for c in calls], ["start", "scp", "scp", "exec", "scp", "stop"])

    def test_a_failed_step_still_stops_the_server(self):
        r, calls = self.run_script(fail="exec")
        self.assertEqual(r.returncode, 7)
        self.assertEqual(calls[-1], "stop ins_1 --wait")
        self.assertNotIn("scp ins_1 :/workspace/out.jsonl", " ".join(calls))

    def test_a_refused_start_still_runs_the_stop(self):
        r, calls = self.run_script(fail="start")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(calls, ["start ins_1 --wait", "stop ins_1 --wait"])

    def test_no_documents_starts_nothing(self):
        r, calls = self.run_script(docs="")
        self.assertEqual(r.returncode, 0)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
