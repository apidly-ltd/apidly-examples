"""Offline tests: the Apidly API is a fake transport and ssh/scp are a fake runner. Nothing is started or billed.

Run: python -m unittest discover -s tests -v
"""
import json
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

from apidly import Client

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import batch  # noqa: E402

NOW = datetime(2026, 12, 5, 12, 0, 0, tzinfo=timezone.utc)
SSH = {"host": "203.0.113.7", "port": 40022, "user": "root", "command": "ssh -p 40022 root@203.0.113.7"}
PLAN = {"id": "pln_1", "slug": "rtx-4090-1x", "gpuCount": 1, "gpuModel": "RTX 4090", "vramGb": 24, "hourlyPriceUsd": "0.400000"}
QUOTE = {"hourlyPriceUsd": "0.400000", "storageHourlyUsd": "0.010000", "totalHourlyUsd": "0.410000", "balanceUsd": "20.000000",
         "blockers": [], "hourlyPriceMicros": "400000", "storageHourlyMicros": "10000", "totalHourlyMicros": "410000"}


def server(status, connection=None):
    return {"id": "ins_1", "planId": "pln_1", "label": "batch-job", "tags": ["batch"], "status": status,
            "createdAt": "2026-12-05T12:00:00Z", "connection": connection}


class FakeApi:
    """Answers the operations batch.py uses. ``statuses`` is what successive GET /servers/ins_1 return."""

    def __init__(self, quote=None, created=None, statuses=None, deployments=None, delete_fails=0):
        self.quote = quote or QUOTE
        self.created = created or {"deployment": {"id": "dep_1", "status": "active"}, "server": server("provisioning"), "automation": {"saved": True}}
        self.statuses = list(statuses or [server("starting"), server("running", {"ssh": SSH})])
        self.deployments = list(deployments or [])
        self.delete_fails = delete_fails
        self.calls = []

    def client(self):
        return Client(api_key="apk_test", base_url="https://api.test", transport=self, max_retries=0, sleep=lambda s: None)

    def bodies(self, method, path):
        return [b for m, p, q, b in self.calls if m == method and p == path]

    def __call__(self, method, url, headers, body, timeout):
        u = urllib.parse.urlsplit(url)
        path, query = u.path[len("/api/v1"):], dict(urllib.parse.parse_qsl(u.query))
        data = json.loads(body) if body else None
        self.calls.append((method, path, query, data))
        answer = self.route(method, path, query, data)
        status, payload = answer if isinstance(answer, tuple) else (200, answer)
        return status, {"content-type": "application/json"}, json.dumps(payload).encode()

    def route(self, method, path, query, data):
        if (method, path) == ("GET", "/plans"):
            return {"plans": [PLAN], "nextCursor": None}
        if (method, path) == ("GET", "/templates"):
            return {"templates": [{"id": "tpl_x", "slug": "jupyter"}, {"id": "tpl_pt", "slug": "pytorch"}]}
        if (method, path) == ("GET", "/ssh-keys"):
            return {"keys": [{"id": "key_1", "name": "laptop"}]}
        if (method, path) == ("POST", "/servers"):
            return {"dryRun": True, "quote": self.quote} if query.get("dryRun") == "1" else self.created
        if (method, path) == ("GET", "/servers/ins_1"):
            return {"server": self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]}
        if (method, path) == ("GET", "/deployments/dep_1"):
            return {"deployment": self.deployments.pop(0) if len(self.deployments) > 1 else self.deployments[0]}
        if (method, path) == ("POST", "/deployments/dep_1/cancel"):
            return {"deployment": {"id": "dep_1", "status": "cancelled"}}
        if (method, path) == ("GET", "/servers/ins_1/billing"):
            return {"billing": {"totalUsd": "0.123456"}}
        if (method, path) == ("DELETE", "/servers/ins_1"):
            if self.delete_fails:
                self.delete_fails -= 1
                return 503, {"error": {"code": "unavailable", "message": "try again"}}
            return {"server": server("destroyed")}
        return 404, {"error": {"code": "not_found", "message": f"{method} {path}"}}


class FakeShell:
    """Stands in for subprocess.run. ``job`` is the exit code of the job command, or an exception to raise."""

    def __init__(self, job=0):
        self.job = job
        self.argv = []

    def __call__(self, argv, timeout, check, text):
        self.argv.append(argv)
        rc = 0
        if argv[0] == "scp" and ":" in argv[-2]:  # download: make the remote "outputs" folder appear
            out = Path(argv[-1]) / "outputs"
            out.mkdir()
            (out / "summary.json").write_text('{"files": ["sample-1.txt"]}')
        if argv[0] == "ssh" and "timeout --kill-after" in argv[-1]:
            if isinstance(self.job, BaseException):
                raise self.job
            rc = self.job
        if check and rc:
            raise subprocess.CalledProcessError(rc, argv)
        return subprocess.CompletedProcess(argv, rc, "", "")


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += s


def make(api, shell=None, **settings):
    out = Path(tempfile.mkdtemp()) / "outputs"
    clock = Clock()
    logs = []
    s = batch.Settings(outputs=out, poll_seconds=10, **settings)
    b = batch.Batch(api.client(), s, run_cmd=shell or FakeShell(), sleep=clock.sleep, clock=clock, now=lambda: NOW, log=logs.append)
    return b, logs


class Rules(unittest.TestCase):
    def test_backstop_rules(self):
        rules = batch.Settings(job_minutes=20, ready_minutes=15, spend_cap_usd=2).automation(NOW)
        # 15 + 20 + 10 = 45 minutes -> 0.75 h; destroy 5 minutes after that.
        self.assertEqual(rules, {"maxRuntimeHours": 0.75, "spendCapCents": 200, "destroyAt": "2026-12-05T12:50:00Z"})

    def test_minimums(self):
        rules = batch.Settings(job_minutes=1, ready_minutes=1, spend_cap_usd=0.01).automation(NOW)
        self.assertEqual(rules["maxRuntimeHours"], 0.25)
        self.assertEqual(rules["spendCapCents"], 10)

    def test_from_env(self):
        s = batch.Settings.from_env({"JOB_MINUTES": "5", "MAX_HOURLY_USD": "1.5", "TEMPLATE": "ubuntu-cuda", "SSH_KEY_ID": "key_9"})
        self.assertEqual((s.job_minutes, s.max_hourly_usd, s.template, s.ssh_key_id), (5.0, 1.5, "ubuntu-cuda", "key_9"))


class DryRun(unittest.TestCase):
    def test_prices_without_creating(self):
        api = FakeApi()
        b, logs = make(api)
        self.assertEqual(b.run(launch=False), 0)
        posts = [(q, d) for m, p, q, d in api.calls if (m, p) == ("POST", "/servers")]
        self.assertEqual(len(posts), 1)
        query, body = posts[0]
        self.assertEqual(query, {"dryRun": "1"})
        self.assertEqual(body["templateId"], "tpl_pt")
        self.assertEqual(body["sshKeyIds"], ["key_1"])
        self.assertEqual(body["automation"]["destroyAt"], "2026-12-05T12:50:00Z")
        self.assertIn("Dry run only. Pass --launch to start the server.", logs)

    def test_refuses_above_the_price_limit(self):
        api = FakeApi(quote=dict(QUOTE, totalHourlyUsd="0.950000"))
        b, logs = make(api)
        self.assertEqual(b.run(launch=True), 1)
        self.assertEqual(len(api.bodies("POST", "/servers")), 1)  # the estimate only
        self.assertTrue(any("above MAX_HOURLY_USD" in line for line in logs))

    def test_refuses_with_blockers(self):
        api = FakeApi(quote=dict(QUOTE, blockers=[{"code": "insufficient_balance", "message": "Add credit first."}]))  # the real shape: code + message
        b, logs = make(api)
        self.assertEqual(b.run(launch=True), 1)
        self.assertIn("Not launching: insufficient_balance (Add credit first.)", logs)


class Launch(unittest.TestCase):
    def test_happy_path(self):
        api, shell = FakeApi(), FakeShell()
        b, logs = make(api, shell)
        self.assertEqual(b.run(launch=True), 0)
        create = [d for m, p, q, d in api.calls if (m, p) == ("POST", "/servers") and not q][0]
        self.assertEqual(create["shownHourlyMicros"], "410000")  # shown_price(quote): refused if the price rose
        self.assertEqual(create["automation"], {"maxRuntimeHours": 0.75, "spendCapCents": 200, "destroyAt": "2026-12-05T12:50:00Z"})
        job = [a for a in shell.argv if a[0] == "ssh" and "timeout" in a[-1]][0]
        self.assertEqual(job[-1], "cd /workspace/batch && timeout --kill-after=30 1200 bash -c 'python3 job/run.py inputs outputs'")
        self.assertIn("root@203.0.113.7", job)
        self.assertTrue((b.settings.outputs / "summary.json").exists())
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))
        self.assertIn("cost so far: $0.123456", logs)

    def test_job_failure_still_collects_and_deletes(self):
        api = FakeApi()
        b, logs = make(api, FakeShell(job=2))
        self.assertEqual(b.run(launch=True), 1)
        self.assertIn("failed: The job exited with code 2.", logs)
        self.assertTrue((b.settings.outputs / "summary.json").exists())
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_remote_time_limit(self):
        api = FakeApi()
        b, logs = make(api, FakeShell(job=124), job_minutes=5)
        self.assertEqual(b.run(launch=True), 1)
        self.assertIn("failed: The job hit the 5-minute limit and was stopped.", logs)
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_local_time_limit(self):
        api = FakeApi()
        b, logs = make(api, FakeShell(job=subprocess.TimeoutExpired("ssh", 390)))
        self.assertEqual(b.run(launch=True), 1)
        self.assertTrue(any("No answer from the server" in line for line in logs))
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_ctrl_c_deletes(self):
        api = FakeApi()
        b, logs = make(api, FakeShell(job=KeyboardInterrupt()))
        self.assertEqual(b.run(launch=True), 130)
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_server_error_deletes_without_ssh(self):
        api = FakeApi(statuses=[server("error")])
        shell = FakeShell()
        b, logs = make(api, shell)
        self.assertEqual(b.run(launch=True), 1)
        self.assertEqual(shell.argv, [])
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_not_ready_in_time_deletes(self):
        api = FakeApi(statuses=[server("starting")])
        b, logs = make(api, ready_minutes=1)
        self.assertEqual(b.run(launch=True), 1)
        self.assertIn("failed: Server ins_1 was not ready within 1 minutes.", logs)
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_delete_retries_then_reports(self):
        api = FakeApi(delete_fails=3)
        b, logs = make(api)
        self.assertEqual(b.run(launch=True), 1)
        self.assertEqual(len([c for c in api.calls if c[0] == "DELETE"]), 3)
        self.assertTrue(any("COULD NOT DELETE ins_1" in line for line in logs))

    def test_delete_succeeds_on_retry(self):
        api = FakeApi(delete_fails=1)
        b, _ = make(api)
        self.assertEqual(b.run(launch=True), 0)


class Review(unittest.TestCase):
    def test_request_approved_then_runs(self):
        api = FakeApi(
            created={"deployment": {"id": "dep_1", "status": "pending_approval"}, "server": None, "automation": {"saved": True}},
            deployments=[{"id": "dep_1", "status": "pending_approval"}, {"id": "dep_1", "status": "active", "serverId": "ins_1"}],
        )
        b, _ = make(api)
        self.assertEqual(b.run(launch=True), 0)
        self.assertEqual(api.calls[-1][:2], ("DELETE", "/servers/ins_1"))

    def test_undecided_request_is_cancelled(self):
        api = FakeApi(
            created={"deployment": {"id": "dep_1", "status": "pending_approval"}, "server": None},
            deployments=[{"id": "dep_1", "status": "pending_approval"}],
        )
        b, logs = make(api, ready_minutes=1)
        self.assertEqual(b.run(launch=True), 1)
        self.assertIn(("POST", "/deployments/dep_1/cancel"), [c[:2] for c in api.calls])
        self.assertNotIn("DELETE", [c[0] for c in api.calls])


class Job(unittest.TestCase):
    def test_job_script_runs_locally(self):
        out = Path(tempfile.mkdtemp())
        here = Path(batch.__file__).parent
        subprocess.run([sys.executable, str(here / "job" / "run.py"), str(here / "inputs"), str(out)], check=True, capture_output=True)
        summary = json.loads((out / "summary.json").read_text())
        self.assertEqual(summary["files"], ["sample-1.txt", "sample-2.txt"])
        self.assertEqual(json.loads((out / "sample-1.json").read_text())["words"], 9)


if __name__ == "__main__":
    unittest.main()
