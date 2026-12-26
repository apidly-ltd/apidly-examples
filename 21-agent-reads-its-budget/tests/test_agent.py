"""Offline tests: the Apidly API is a fake transport. Nothing is started or billed.

Run: python -m unittest discover -s tests -v
"""
import json
import sys
import unittest
import urllib.parse
from pathlib import Path

from apidly import Client

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent  # noqa: E402

QUOTE = {"hourlyPriceUsd": "0.400000", "storageHourlyUsd": "0.010000", "totalHourlyUsd": "0.410000", "balanceUsd": "20.000000",
         "blockers": [], "hourlyPriceMicros": "400000", "storageHourlyMicros": "10000", "totalHourlyMicros": "410000"}


def me(limit="1000000", used="0", member=None):
    key = {"id": "key_1", "monthlyLimitMicros": limit, "monthToDateMicros": used}
    return {"key": key, **({"member": member} if member else {})}


class FakeApi:
    def __init__(self, me_answer, quote=None, create=None):
        self.me_answer, self.quote = me_answer, quote or QUOTE
        self.create = create or (200, {"deployment": {"id": "dep_1"}, "server": {"id": "ins_1"}, "automation": {"saved": True}})
        self.automation = (200, {"rules": {}, "nextStopAt": None})
        self.calls = []

    def client(self):
        return Client(api_key="apk_test", base_url="https://api.test", transport=self, max_retries=2, sleep=lambda s: None)

    def count(self, method, path, dry=None):
        return [1 for m, p, q, b in self.calls if (m, p) == (method, path) and (dry is None or (q.get("dryRun") == "1") == dry)]

    def __call__(self, method, url, headers, body, timeout):
        u = urllib.parse.urlsplit(url)
        path, query = u.path[len("/api/v1"):], dict(urllib.parse.parse_qsl(u.query))
        data = json.loads(body) if body else None
        self.calls.append((method, path, query, data))
        status, payload = self.route(method, path, query)
        return status, {"content-type": "application/json"}, json.dumps(payload).encode()

    def route(self, method, path, query):
        if (method, path) == ("GET", "/me"):
            return 200, self.me_answer
        if (method, path) == ("GET", "/plans"):
            return 200, {"plans": [{"id": "pln_1", "slug": "rtx-4090-1x"}], "nextCursor": None}
        if (method, path) == ("GET", "/templates"):
            return 200, {"templates": [{"id": "tpl_pt", "slug": "pytorch"}]}
        if (method, path) == ("GET", "/ssh-keys"):
            return 200, {"keys": [{"id": "key_1"}]}
        if (method, path) == ("POST", "/servers"):
            return (200, {"dryRun": True, "quote": self.quote}) if query.get("dryRun") == "1" else self.create
        if (method, path) == ("PUT", "/servers/ins_1/automation"):
            return self.automation
        if (method, path) == ("POST", "/servers/ins_1/stop"):
            return 200, {"server": {"id": "ins_1", "status": "stopping"}}
        return 404, {"error": {"code": "not_found", "message": f"{method} {path}"}}


def run(api, tasks, launch=True):
    said = []
    outcomes = agent.BudgetAgent(api.client(), launch=launch, say=said.append).run(tasks)
    return outcomes, said


class Budget(unittest.TestCase):
    def test_remaining_is_the_smaller_of_key_and_member(self):
        self.assertEqual(agent.remaining_micros(me("5000000", "1000000")), 4_000_000)
        self.assertEqual(agent.remaining_micros(me("5000000", "1000000", {"monthlyLimitMicros": "2000000", "monthToDateMicros": "1500000"})), 500_000)
        self.assertEqual(agent.remaining_micros(me("5000000", "9000000")), 0)
        self.assertIsNone(agent.remaining_micros(me(None)))

    def test_rules_cover_runtime_idle_and_cap(self):
        rules = agent.automation_rules(820_000, 2)
        self.assertEqual(rules, {"maxRuntimeHours": 2, "idle": {"thresholdPct": 5, "minutes": 20}, "spendCapCents": 82})


class Loop(unittest.TestCase):
    def test_fits_launches_with_rules_and_the_quoted_price(self):
        api = FakeApi(me())  # $1.00 left, 2 h x $0.41 = $0.82
        outcomes, _ = run(api, [agent.Task("a", 2)])
        self.assertEqual(outcomes, [("a", "launched")])
        body = [b for m, p, q, b in api.calls if (m, p) == ("POST", "/servers") and not q][0]
        self.assertEqual(body["automation"], {"maxRuntimeHours": 2, "idle": {"thresholdPct": 5, "minutes": 20}, "spendCapCents": 82})
        self.assertEqual(body["shownHourlyMicros"], "410000")
        self.assertEqual(len(api.count("POST", "/servers", dry=True)), 1)

    def test_too_big_asks_a_person_and_creates_nothing(self):
        api = FakeApi(me("1000000", "500000"))  # $0.50 left, 2 h costs $0.82
        outcomes, said = run(api, [agent.Task("a", 2)])
        self.assertEqual(outcomes, [("a", "ask")])
        self.assertEqual(api.count("POST", "/servers", dry=False), [])
        self.assertIn("only $0.50 is left", " ".join(said))

    def test_blockers_ask_a_person(self):
        api = FakeApi(me(None), quote={**QUOTE, "blockers": [{"code": "insufficient_balance", "message": "Add credit."}]})  # the real shape
        outcomes, said = run(api, [agent.Task("a", 1)])
        self.assertEqual(outcomes, [("a", "ask")])
        self.assertEqual(api.count("POST", "/servers", dry=False), [])
        self.assertIn("insufficient_balance", " ".join(said))

    def test_small_job_keeps_the_minimum_cap(self):
        self.assertEqual(agent.automation_rules(80_000, 0.25)["spendCapCents"], 10)  # the API refuses less than 10 cents

    def test_rules_not_saved_are_set_afterwards(self):
        api = FakeApi(me(), create=(201, {"deployment": {"id": "dep_1"}, "server": {"id": "ins_1"}, "automation": {"saved": False}}))
        outcomes, _ = run(api, [agent.Task("a", 2)])
        self.assertEqual(outcomes, [("a", "launched")])
        self.assertEqual(len(api.count("PUT", "/servers/ins_1/automation")), 1)

    def test_rules_that_cannot_be_set_stop_the_server(self):
        api = FakeApi(me(), create=(201, {"deployment": {"id": "dep_1"}, "server": {"id": "ins_1"}, "automation": {"saved": False}}))
        api.automation = (403, {"error": {"code": "forbidden", "message": "no", "requestId": "req_1"}})
        outcomes, _ = run(api, [agent.Task("a", 2)])
        self.assertEqual(outcomes, [("a", "ask")])
        self.assertEqual(len(api.count("POST", "/servers/ins_1/stop")), 1)

    def test_quote_only_by_default(self):
        api = FakeApi(me())
        outcomes, _ = run(api, [agent.Task("a", 1)], launch=False)
        self.assertEqual(outcomes, [("a", "quoted")])
        self.assertEqual(api.count("POST", "/servers", dry=False), [])

    def test_limit_refusal_stops_without_retry_or_next_task(self):
        refused = (409, {"error": {"code": "key_limit_reached", "message": "limit", "requestId": "req_1"}})
        api = FakeApi(me(), create=refused)
        outcomes, said = run(api, [agent.Task("a", 1), agent.Task("b", 1)])
        self.assertEqual(outcomes, [("a", "stop")])
        self.assertEqual(len(api.count("POST", "/servers", dry=False)), 1)  # one attempt, the SDK's retries did not repeat it
        self.assertIn("key limit reached", " ".join(said))

    def test_other_errors_are_not_swallowed(self):
        from apidly import ApiError
        api = FakeApi(me(), create=(400, {"error": {"code": "validation_error", "message": "bad"}}))
        with self.assertRaises(ApiError):
            run(api, [agent.Task("a", 1)])


if __name__ == "__main__":
    unittest.main()
