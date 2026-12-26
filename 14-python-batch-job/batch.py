"""Run a batch job on a GPU server with a hard time limit, collect the outputs, and delete the server.

1. Pick the cheapest available plan under MAX_HOURLY_USD and price the launch (nothing is created).
2. With --launch: create the server at exactly that price, with server-side rules as a backstop that work even if this
   script dies: stop after a maximum runtime, stop at a spend cap, and delete the server at a fixed time.
3. Wait until it runs, copy ./job and ./inputs over SSH, run the job under `timeout`, copy /workspace/batch/outputs back.
4. Always delete the server at the end, on success, failure, timeout or Ctrl-C, and print what it cost.

Run: APIDLY_API_KEY=... python batch.py            # dry run: plan, price and the rules it would set
     APIDLY_API_KEY=... python batch.py --launch   # starts a billed server, then deletes it
"""
from __future__ import annotations

import math
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from apidly import ApiError, Client, shown_price

HERE = Path(__file__).resolve().parent
REMOTE_DIR = "/workspace/batch"
FAILED_STATES = {"error", "destroyed", "interrupted", "suspended"}
FAILED_DEPLOYMENTS = {"rejected", "failed", "cancelled"}


@dataclass
class Settings:
    max_hourly_usd: float = 0.80  # refuse anything dearer per running hour, disk included
    spend_cap_usd: float = 2.0  # server-side: the server stops after this much spend
    job_minutes: float = 20  # hard limit for the job itself (remote `timeout`, then a local one)
    ready_minutes: float = 15  # how long to wait for the server to run and answer SSH
    min_vram_gb: int = 16
    template: str = "pytorch"
    disk_gb: int = 40
    ssh_key_id: Optional[str] = None  # default: the first SSH key on the account
    identity: Optional[str] = None  # private key file for ssh/scp (default: your ssh config / agent)
    command: str = "python3 job/run.py inputs outputs"
    inputs: Path = field(default_factory=lambda: HERE / "inputs")
    job: Path = field(default_factory=lambda: HERE / "job")
    outputs: Path = field(default_factory=lambda: HERE / "outputs")
    poll_seconds: float = 10

    @classmethod
    def from_env(cls, env: Dict[str, str]) -> "Settings":
        s = cls()
        for name, cast in (("max_hourly_usd", float), ("spend_cap_usd", float), ("job_minutes", float),
                           ("ready_minutes", float), ("min_vram_gb", int), ("disk_gb", int)):
            if env.get(name.upper()):
                setattr(s, name, cast(env[name.upper()]))
        s.template = env.get("TEMPLATE", s.template)
        s.ssh_key_id = env.get("SSH_KEY_ID") or None
        s.identity = env.get("SSH_IDENTITY") or None
        s.command = env.get("JOB_COMMAND", s.command)
        return s

    def automation(self, now: datetime) -> Dict[str, Any]:
        """Server-side rules. They act without this script: if it crashes or loses its connection, the server still stops,
        and is deleted at ``destroyAt``. The margin covers start-up, copying and cleanup."""
        budget = timedelta(minutes=self.ready_minutes + self.job_minutes + 10)
        hours = max(0.25, math.ceil(budget.total_seconds() / 900) / 4)  # whole quarter hours, at least 0.25
        return {
            "maxRuntimeHours": hours,
            "spendCapCents": max(10, round(self.spend_cap_usd * 100)),
            "destroyAt": (now + budget + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }


class JobFailed(Exception):
    """The batch did not complete; the message says why. The server is still deleted."""


Runner = Callable[..., "subprocess.CompletedProcess[str]"]


@dataclass
class Batch:
    client: Client
    settings: Settings
    run_cmd: Runner = subprocess.run
    sleep: Callable[[float], None] = time.sleep
    clock: Callable[[], float] = time.monotonic
    now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)
    log: Callable[[str], None] = print
    known_hosts: str = field(default_factory=lambda: os.path.join(tempfile.mkdtemp(prefix="apidly-batch-"), "known_hosts"))

    # ----- 1. choose and price -------------------------------------------------------------------------------------
    def plan_request(self) -> Dict[str, Any]:
        s = self.settings
        plans = self.client.plans.list(
            availability="available", min_vram_gb=s.min_vram_gb, max_price_usd=s.max_hourly_usd, sort="price", limit=5
        )["plans"]
        if not plans:
            raise JobFailed(f"No available plan with {s.min_vram_gb} GB or more under ${s.max_hourly_usd}/h.")
        plan = plans[0]
        templates = self.client.templates.list()["templates"]
        template = next((t for t in templates if t["slug"] == s.template), None)
        if template is None:
            raise JobFailed(f"No template with slug {s.template!r}.")
        keys = self.client.ssh_keys.list()["keys"]
        key_ids = [k["id"] for k in keys if k["id"] == s.ssh_key_id] if s.ssh_key_id else [k["id"] for k in keys[:1]]
        if not key_ids:
            raise JobFailed("The job runs over SSH: add a key first (apidly ssh-keys add ~/.ssh/id_ed25519.pub).")
        self.log(f"plan {plan['slug']}: {plan['gpuCount']}x {plan['gpuModel']}, {plan['vramGb']} GB, ${plan['hourlyPriceUsd']}/h")
        return dict(
            plan_id=plan["id"],
            template_id=template["id"],
            label="batch-job",
            disk_gb=s.disk_gb,
            ssh_key_ids=key_ids,
            tags=["batch"],
            automation=s.automation(self.now()),
        )

    def quote(self, request: Dict[str, Any]) -> Dict[str, Any]:
        quote = self.client.servers.estimate(**request)["quote"]
        # Each blocker is {"code": ..., "message": ...}, for example insufficient_balance.
        blockers = [f"{b['code']} ({b['message']})" for b in quote["blockers"]]
        self.log(f"per running hour, disk included: ${quote['totalHourlyUsd']}; blockers: {', '.join(blockers) or 'none'}")
        if blockers:
            raise JobFailed("Not launching: " + ", ".join(blockers))
        if float(quote["totalHourlyUsd"]) > self.settings.max_hourly_usd:
            raise JobFailed(f"Not launching: ${quote['totalHourlyUsd']}/h is above MAX_HOURLY_USD (${self.settings.max_hourly_usd}).")
        return quote

    # ----- 2. launch and wait --------------------------------------------------------------------------------------
    def launch(self, request: Dict[str, Any], quote: Dict[str, Any]) -> Dict[str, Any]:
        """Create the server at the quoted price (``price_changed`` and nothing created if it rose meanwhile)."""
        result = self.client.servers.create(**request, **shown_price(quote))
        if result.get("automation") and not result["automation"].get("saved", True):
            self.log("warning: the automation rules were not stored; the script still deletes the server at the end")
        return result

    def wait_for_server(self, result: Dict[str, Any], deadline: float) -> str:
        """The id of the server once it exists. A request under review is cancelled if it is not decided in time."""
        if result.get("server"):
            return result["server"]["id"]
        deployment = result["deployment"]
        self.log(f"request {deployment['id']} is {deployment['status']}; waiting up to READY_MINUTES")
        while True:
            if deployment.get("serverId"):
                return deployment["serverId"]
            if deployment["status"] in FAILED_DEPLOYMENTS:
                raise JobFailed(f"Request {deployment['id']} was {deployment['status']}: {deployment.get('reason') or ''}".strip())
            if self.clock() >= deadline:
                self.client.deployments.cancel(deployment["id"])
                raise JobFailed(f"Request {deployment['id']} was not decided in time and was cancelled.")
            self.sleep(self.settings.poll_seconds)
            deployment = self.client.deployments.get(deployment["id"])["deployment"]

    def wait_until_ready(self, server_id: str, deadline: float) -> Dict[str, Any]:
        """The SSH address once the server runs and answers SSH."""
        while True:
            server = self.client.servers.get(server_id)["server"]
            if server["status"] in FAILED_STATES:
                raise JobFailed(f"Server {server_id} is {server['status']}: {server.get('statusMessage') or server.get('startError') or ''}".strip())
            ssh = (server.get("connection") or {}).get("ssh")
            if server["status"] == "running" and ssh and self.ssh(ssh, "true", timeout=30, check=False).returncode == 0:
                return ssh
            if self.clock() >= deadline:
                raise JobFailed(f"Server {server_id} was not ready within {self.settings.ready_minutes:g} minutes.")
            self.sleep(self.settings.poll_seconds)

    # ----- 3. run the job over SSH ---------------------------------------------------------------------------------
    def _opts(self) -> List[str]:
        opts = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new",
                "-o", f"UserKnownHostsFile={self.known_hosts}"]
        return opts + (["-i", self.settings.identity] if self.settings.identity else [])

    def ssh(self, ssh: Dict[str, Any], remote: str, timeout: float, check: bool = True) -> "subprocess.CompletedProcess[str]":
        argv = ["ssh", "-p", str(ssh["port"]), *self._opts(), f"{ssh['user']}@{ssh['host']}", remote]
        return self.run_cmd(argv, timeout=timeout, check=check, text=True)

    def scp(self, ssh: Dict[str, Any], sources: Sequence[str], target: str, timeout: float) -> None:
        self.run_cmd(["scp", "-P", str(ssh["port"]), *self._opts(), "-r", *sources, target], timeout=timeout, check=True, text=True)

    def run_job(self, ssh: Dict[str, Any]) -> None:
        s = self.settings
        remote = f"{ssh['user']}@{ssh['host']}"
        self.ssh(ssh, f"mkdir -p {REMOTE_DIR}/outputs", timeout=60)
        self.scp(ssh, [str(s.job), str(s.inputs)], f"{remote}:{REMOTE_DIR}/", timeout=600)
        seconds = int(s.job_minutes * 60)
        # `timeout` ends the job on the server at the limit (KILL 30 s later if it ignores TERM); the local timeout
        # covers a lost connection.
        command = f"cd {REMOTE_DIR} && timeout --kill-after=30 {seconds} bash -c {shlex.quote(s.command)}"
        self.log(f"running, hard limit {s.job_minutes:g} min: {s.command}")
        try:
            done = self.ssh(ssh, command, timeout=seconds + 90, check=False)
        except subprocess.TimeoutExpired as e:
            raise JobFailed(f"No answer from the server within {s.job_minutes:g} minutes plus margin.") from e
        if done.returncode == 124 or done.returncode == 137:
            raise JobFailed(f"The job hit the {s.job_minutes:g}-minute limit and was stopped.")
        if done.returncode != 0:
            raise JobFailed(f"The job exited with code {done.returncode}.")

    def collect(self, ssh: Dict[str, Any]) -> None:
        """Copy the remote outputs folder into a temporary folder, then merge it into ``settings.outputs``."""
        with tempfile.TemporaryDirectory(prefix="apidly-batch-out-") as tmp:
            self.scp(ssh, [f"{ssh['user']}@{ssh['host']}:{REMOTE_DIR}/outputs"], tmp, timeout=600)
            shutil.copytree(Path(tmp) / "outputs", self.settings.outputs, dirs_exist_ok=True)
        self.log(f"outputs copied to {self.settings.outputs}")

    # ----- 4. always clean up --------------------------------------------------------------------------------------
    def destroy(self, server_id: str) -> bool:
        try:
            billing = self.client.servers.billing(server_id).get("billing", {})
            if billing.get("totalUsd"):
                self.log(f"cost so far: ${billing['totalUsd']}")
        except ApiError:
            pass  # the cost is informational; deleting matters
        for attempt in range(3):
            try:
                self.client.servers.delete(server_id)
                self.log(f"deleted {server_id}")
                return True
            except ApiError as e:
                self.log(f"delete attempt {attempt + 1} failed: {e.code}: {e}")
                self.sleep(5)
        self.log(f"COULD NOT DELETE {server_id}. Run: apidly destroy {server_id} (its destroyAt rule deletes it anyway).")
        return False

    def run(self, launch: bool) -> int:
        try:
            request = self.plan_request()
            quote = self.quote(request)
        except (JobFailed, ApiError) as e:
            self.log(str(e))
            return 1
        self.log(f"rules: {request['automation']}")
        if not launch:
            self.log("Dry run only. Pass --launch to start the server.")
            return 0
        deadline = self.clock() + self.settings.ready_minutes * 60
        server_id: Optional[str] = None
        ssh: Optional[Dict[str, Any]] = None
        code = 1
        try:
            server_id = self.wait_for_server(self.launch(request, quote), deadline)
            self.log(f"server {server_id}")
            ssh = self.wait_until_ready(server_id, deadline)
            self.run_job(ssh)
            code = 0
        except (JobFailed, ApiError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
            self.log(f"failed: {e}")
        except KeyboardInterrupt:
            self.log("interrupted")
            code = 130
        finally:
            if ssh is not None:
                try:
                    self.collect(ssh)  # partial outputs are worth keeping after a failure too
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
                    self.log(f"could not copy outputs: {e}")
                    code = code or 1
            if server_id is not None and not self.destroy(server_id):
                code = code or 1
        return code


def _on_sigterm(signum: int, frame: Any) -> None:
    raise KeyboardInterrupt


def main(argv: Sequence[str]) -> int:
    # SIGTERM (a CI cancel, `kill`) takes the same path as Ctrl-C, so the server is still deleted.
    signal.signal(signal.SIGTERM, _on_sigterm)
    batch = Batch(Client(api_key=os.environ.get("APIDLY_API_KEY")), Settings.from_env(dict(os.environ)))
    return batch.run(launch="--launch" in argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
