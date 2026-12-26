"""An agent loop that reads its own budget before it launches anything.

For each task the loop (1) reads the room left on its key with ``client.me()``, (2) quotes the launch with a dry run,
(3) launches only if the hourly price times the maximum runtime fits that room, otherwise it asks a person, (4) treats a
limit refusal as final: it stops and reports, it never retries, and (5) puts automation rules on every server it starts
(maximum runtime, idle stop, spend cap) so the server stops even if this script dies.

Nothing here can raise a limit: the key's spending limit is set by a person in the console.

Run: APIDLY_API_KEY=... python agent.py                      # read and quote only
     APIDLY_API_KEY=... python agent.py --launch             # may start one billed server per task
     APIDLY_API_KEY=... python agent.py --task embed:2 --task train:6 --launch
"""
from __future__ import annotations

import argparse
import math
import os
import sys
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

from apidly import ApiError, Client, is_limit_error, shown_price

DOCS = "https://apidly.com/docs/agent-errors-and-retries#stop-and-ask-a-person"
MAX_HOURLY_USD = 1.50  # never launch a plan quoted above this per running hour, disk included
IDLE_THRESHOLD_PCT = 5  # stop when GPU use stays under this ...
IDLE_MINUTES = 20  # ... for this long


@dataclass
class Task:
    name: str
    max_runtime_hours: float


def remaining_micros(me: Dict[str, Any]) -> Optional[int]:
    """Room left this month on the calling key, and on its member when that has a limit too: the smaller one, in micros
    (millionths of a dollar). ``None`` when neither has a limit (the monthly budget and the balance still apply)."""
    rooms: List[int] = []
    for scope in (me.get("key") or {}, me.get("member") or {}):
        if scope.get("monthlyLimitMicros") is not None:
            rooms.append(int(scope["monthlyLimitMicros"]) - int(scope.get("monthToDateMicros") or 0))
    return max(min(rooms), 0) if rooms else None


def worst_case_micros(quote: Dict[str, Any], max_runtime_hours: float) -> int:
    """Hourly price (compute plus disk) times the hours the automation rule allows: the most this launch can cost."""
    return math.ceil(int(quote["totalHourlyMicros"]) * max_runtime_hours)


def automation_rules(cost_micros: int, max_runtime_hours: float) -> Dict[str, Any]:
    return {
        "maxRuntimeHours": max_runtime_hours,
        "idle": {"thresholdPct": IDLE_THRESHOLD_PCT, "minutes": IDLE_MINUTES},
        # A micro is 1/1,000,000 of a dollar, a cent 10,000. The API refuses a cap under 10 cents and then saves no rules at all.
        "spendCapCents": max(10, math.ceil(cost_micros / 10_000)),
    }


def usd(micros: int) -> str:
    return f"${micros / 1_000_000:.2f}"


class BudgetAgent:
    def __init__(self, client: Client, launch: bool = False, say: Callable[[str], None] = print) -> None:
        self.client = client
        self.launch = launch
        self.say = say

    def request(self, task: Task) -> Dict[str, Any]:
        plans = self.client.plans.list(availability="available", min_vram_gb=24, max_price_usd=MAX_HOURLY_USD, sort="price", limit=1)["plans"]
        if not plans:
            raise LookupError(f"No available plan with 24 GB under ${MAX_HOURLY_USD}/h.")
        templates = self.client.templates.list()["templates"]
        template = next(t for t in templates if t["slug"] == "pytorch")
        keys = self.client.ssh_keys.list()["keys"]
        return dict(plan_id=plans[0]["id"], template_id=template["id"], label=f"agent-{task.name}", disk_gb=40,
                    ssh_key_ids=[k["id"] for k in keys[:1]], tags=["agent"])

    def step(self, task: Task) -> str:
        """One task. Returns "launched", "quoted", "ask" (a person decides) or "stop" (a limit was reached)."""
        room = remaining_micros(self.client.me())  # 1. read the budget
        request = self.request(task)
        quote = self.client.servers.estimate(**request)["quote"]  # 2. dry run: nothing is created or billed
        cost = worst_case_micros(quote, task.max_runtime_hours)
        room_text = "no key limit" if room is None else f"{usd(room)} left on the key"
        self.say(f"{task.name}: {usd(int(quote['totalHourlyMicros']))}/h x {task.max_runtime_hours} h = {usd(cost)}; {room_text}.")
        if quote["blockers"]:
            codes = ", ".join(b["code"] for b in quote["blockers"])  # each blocker is {"code": ..., "message": ...}
            self.say(f"{task.name}: a launch would be refused today ({codes}). Asking a person.")
            return "ask"
        if room is not None and cost > room:  # 3. does not fit: ask, do not shrink the job on our own
            self.say(f"{task.name}: needs {usd(cost)} but only {usd(room)} is left. Please raise the key's monthly limit "
                     f"in the console (API keys) or shorten the job, then run me again.")
            return "ask"
        if not self.launch:
            self.say(f"{task.name}: fits. Quote only; pass --launch to start it.")
            return "quoted"
        try:
            result = self.client.servers.create(**request, **shown_price(quote), automation=automation_rules(cost, task.max_runtime_hours))
        except ApiError as err:
            if is_limit_error(err):  # 4. a limit is a decision by a person: report it and stop, never retry
                self.say(f"{task.name}: stopped, {err.limit_kind} limit reached ({err.code}). Not retrying; ask a person. {DOCS}")
                return "stop"
            raise
        server = result.get("server") or {}
        rules = automation_rules(cost, task.max_runtime_hours)
        if server and not (result.get("automation") or {}).get("saved"):
            # The server exists even when its rules were not stored; without them nothing stops it. Set them now, or stop it.
            try:
                self.client.servers.set_automation(server["id"], rules)
            except ApiError as err:
                self.client.servers.stop(server["id"])
                self.say(f"{task.name}: the stop rules were not saved ({err.code}); stopped {server['id']}. Ask a person.")
                return "ask"
        self.say(f"{task.name}: launched {server.get('id', '(under review)')}; rules: max {task.max_runtime_hours} h, "
                 f"idle {IDLE_MINUTES} min under {IDLE_THRESHOLD_PCT}%, cap {usd(cost)}. Stop it with: apidly stop SERVER_ID")
        return "launched"

    def run(self, tasks: Sequence[Task]) -> List[Tuple[str, str]]:
        outcomes: List[Tuple[str, str]] = []
        for task in tasks:
            outcome = self.step(task)
            outcomes.append((task.name, outcome))
            if outcome == "stop":  # the next task would hit the same limit
                break
        return outcomes


def parse_task(text: str) -> Task:
    name, _, hours = text.partition(":")
    return Task(name or "task", float(hours or 1))


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="An agent loop that reads its budget before it launches")
    parser.add_argument("--launch", action="store_true", help="start servers that fit (default: read and quote only)")
    parser.add_argument("--task", action="append", default=[], metavar="NAME:HOURS", help="a task and its maximum runtime in hours")
    args = parser.parse_args(argv)
    if not os.environ.get("APIDLY_API_KEY"):
        print("Set APIDLY_API_KEY.", file=sys.stderr)
        return 1
    tasks = [parse_task(t) for t in args.task] or [Task("demo", 1)]
    outcomes = BudgetAgent(Client(), launch=args.launch).run(tasks)
    return 2 if any(o in ("ask", "stop") for _, o in outcomes) else 0


if __name__ == "__main__":
    raise SystemExit(main())
