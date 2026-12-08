#!/usr/bin/env python3
"""Rebuild the Postman v2.1 collection, Postman environment template and Bruno collection
from the live Apidly OpenAPI document.

Usage: python3 generate.py --spec PATH   (a saved copy of https://apidly.com/api/v1/openapi.json)
No network access: the script only reads the file you give it. Standard library only. Request bodies use ONLY `example` values found in the schema.
No secrets are written: the API key is the variable {{APIDLY_API_KEY}}.
"""
import json, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "Apidly API"
INTRO = ("Apidly REST API. Set the environment variable APIDLY_API_KEY to your own key; start with a key whose scope is `read`. "
         "The folder 'Servers' begins with dry-run requests: they run every check and return a price quote without creating or charging anything. "
         "Limits are checked about every minute; once a limit is reached, new launches are refused.")


def _p(name, value, where="query", required=False, desc=""):
    return {"in": where, "name": name, "required": required, "description": desc, "schema": {"example": value}}


_DRY = _p("dryRun", "1", required=True, desc="1 or true: run every check and answer with a price quote. Nothing is created, charged or recorded.")
DRY_RUNS = [
    dict(tag="Servers", method="POST", path="/servers", params=[_DRY],
         op={"summary": "Dry run: check a server launch and get a quote",
             "description": "Safe to try first: `dryRun=1` creates nothing and charges nothing. The answer has `quote` (the hourly price) and `blockers` (for example `insufficient_balance`) that would refuse the launch today. Set `planId` and `templateId` in your environment (see `GET /plans` and `GET /templates`).",
             "x-required-scope": "servers"},
         body={"planId": "{{planId}}", "templateId": "{{templateId}}", "label": "dry-run-check"}),
    dict(tag="Servers", method="POST", path="/servers/{id}/clone", params=[_p("id", "{{serverId}}", "path", True, "Server id"), _DRY],
         op={"summary": "Dry run: check a clone of a server and get a quote",
             "description": "`dryRun=1` creates nothing and charges nothing; the answer has `quote`. Set `serverId` in your environment.",
             "x-required-scope": "servers"},
         body={}),
]
HTTP = ["get", "post", "put", "patch", "delete"]


def load(src):
    with open(src) as f:
        return json.load(f)


# Sentences that mention these are left out of the generated descriptions (wording rules, internals).
DROP = re.compile(r"resell|\brent|rental|supplier|machine|marketplace|reserv|\block|lock\b|horizon|forecast|provider|vetted|partner", re.I)
SKIP_PATH = re.compile(r"machine", re.I)


def clean(text):
    if not text:
        return ""
    out = []
    for para in text.split("\n\n"):
        sents = re.split(r"(?<=[.!?])\s+(?=[A-Z`0-9])", para)
        keep = [x for x in sents if not DROP.search(x)]
        if keep:
            out.append(" ".join(keep))
    return "\n\n".join(out)


def resolve(spec, node, depth=0):
    while isinstance(node, dict) and "$ref" in node and depth < 12:
        cur = spec
        for part in node["$ref"].lstrip("#/").split("/"):
            cur = cur[part.replace("~1", "/").replace("~0", "~")]
        node, depth = cur, depth + 1
    return node


def example_of(spec, schema, depth=0):
    """Build a value from `example` fields only. Returns (found, value)."""
    schema = resolve(spec, schema)
    if not isinstance(schema, dict) or depth > 6:
        return False, None
    if "example" in schema:
        return True, schema["example"]
    t = schema.get("type")
    if t == "object" or "properties" in schema:
        out = {}
        for k, sub in (schema.get("properties") or {}).items():
            ok, v = example_of(spec, sub, depth + 1)
            if ok:
                out[k] = v
        return (True, out) if out else (False, None)
    if t == "array" and "items" in schema:
        ok, v = example_of(spec, schema["items"], depth + 1)
        return (True, [v]) if ok else (False, None)
    return False, None


def body_example(spec, op):
    rb = resolve(spec, op.get("requestBody") or {})
    content = (rb.get("content") or {}).get("application/json")
    if not content:
        return None
    ok, v = example_of(spec, content.get("schema", {}))
    return v if ok else {}


def params(spec, path_item, op):
    seen, out = set(), []
    for p in (op.get("parameters") or []) + (path_item.get("parameters") or []):
        p = resolve(spec, p)
        key = (p.get("in"), p.get("name"))
        if key in seen:
            continue
        seen.add(key)
        out.append(p)
    return out


def pex(p):
    s = resolve(None, p.get("schema", {})) if False else p.get("schema", {})
    if "example" in p:
        return str(p["example"])
    if isinstance(s, dict) and "example" in s:
        return str(s["example"])
    return ""


def body_fields(spec, op):
    rb = resolve(spec, op.get("requestBody") or {})
    c = (rb.get("content") or {}).get("application/json")
    if not c:
        return ""
    sc = resolve(spec, c.get("schema", {}))
    props = list((sc.get("properties") or {}).keys()) if isinstance(sc, dict) else []
    req = sc.get("required", []) if isinstance(sc, dict) else []
    if not props:
        return ""
    return "Body fields: %s. Required: %s." % (", ".join("`%s`" % p for p in props[:40]), ", ".join("`%s`" % r for r in req) or "none")


SPEC = None


def desc(op):
    parts = []
    if op.get("description"):
        parts.append(clean(op["description"]))
    bf = body_fields(SPEC, op)
    if bf:
        parts.append(bf)
    if op.get("x-required-scope"):
        parts.append("Minimum key scope: `%s`." % op["x-required-scope"])
    return "\n\n".join(parts)


def collect(spec):
    ops = []
    for path, item in spec["paths"].items():
        for m in HTTP:
            op = item.get(m)
            if not op:
                continue
            tag = (op.get("tags") or ["Other"])[0]
            if SKIP_PATH.search(path):
                continue
            ops.append(dict(tag=tag, method=m.upper(), path=path, op=op,
                            params=params(spec, item, op), body=body_example(spec, op)))
    return ops


def tag_order(spec, ops):
    order = [t["name"] for t in spec.get("tags", [])]
    for o in ops:
        if o["tag"] not in order:
            order.append(o["tag"])
    return order


def pm_path(path):
    return re.sub(r"\{([^}]+)\}", r":\1", path)


# ---------- Postman ----------
def postman(spec, ops):
    folders = {}
    for o in ops:
        segs = [s for s in pm_path(o["path"]).split("/") if s]
        q = [p for p in o["params"] if p.get("in") == "query"]
        pv = [p for p in o["params"] if p.get("in") == "path"]
        hd = [p for p in o["params"] if p.get("in") == "header"]
        url = {
            "raw": "{{baseUrl}}" + pm_path(o["path"]) + ("?" + "&".join(p["name"] + "=" + pex(p) for p in q if p.get("required")) if any(p.get("required") for p in q) else ""),
            "host": ["{{baseUrl}}"], "path": segs,
        }
        if q:
            url["query"] = [dict(key=p["name"], value=pex(p), disabled=not p.get("required"),
                                 description=clean(p.get("description", ""))) for p in q]
        if pv:
            url["variable"] = [dict(key=p["name"], value=pex(p), description=clean(p.get("description", ""))) for p in pv]
        headers = [dict(key=p["name"], value=pex(p), disabled=True, description=clean(p.get("description", ""))) for p in hd]
        req = {"method": o["method"], "header": headers, "url": url, "description": desc(o["op"])}
        if o["body"] is not None:
            headers.append({"key": "Content-Type", "value": "application/json"})
            req["body"] = {"mode": "raw", "raw": json.dumps(o["body"], indent=2),
                           "options": {"raw": {"language": "json"}}}
        folders.setdefault(o["tag"], []).append({
            "name": o["op"].get("summary") or "%s %s" % (o["method"], o["path"]),
            "request": req, "response": []})
    tagdesc = {t["name"]: clean(t.get("description", "")) for t in spec.get("tags", [])}
    items = [{"name": t, "description": tagdesc.get(t, ""), "item": folders[t]}
             for t in tag_order(spec, ops) if t in folders]
    return {
        "info": {"name": NAME, "description": INTRO,
                 "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
                 "version": spec["info"].get("version", "")},
        "auth": {"type": "bearer", "bearer": [{"key": "token", "value": "{{APIDLY_API_KEY}}", "type": "string"}]},
        "variable": [{"key": "baseUrl", "value": spec["servers"][0]["url"], "type": "string"}],
        "item": items,
    }


def pm_env():
    return {"name": "Apidly", "values": [
        {"key": "baseUrl", "value": "https://apidly.com/api/v1", "type": "default", "enabled": True},
        {"key": "APIDLY_API_KEY", "value": "", "type": "secret", "enabled": True},
        {"key": "planId", "value": "", "type": "default", "enabled": True},
        {"key": "templateId", "value": "", "type": "default", "enabled": True},
        {"key": "serverId", "value": "", "type": "default", "enabled": True}],
        "_postman_variable_scope": "environment"}


# ---------- Bruno ----------
def safe(s):
    return re.sub(r'[\\/:*?"<>|]+', "-", s).strip() or "request"


def bruno(spec, ops, out):
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(os.path.join(out, "environments"))
    json.dump({"version": "1", "name": NAME, "type": "collection", "ignore": ["node_modules", ".git"]},
              open(os.path.join(out, "bruno.json"), "w"), indent=2)
    open(os.path.join(out, "collection.bru"), "w").write(
        "auth {\n  mode: bearer\n}\n\nauth:bearer {\n  token: {{APIDLY_API_KEY}}\n}\n")
    open(os.path.join(out, "environments", "Apidly.bru"), "w").write(
        "vars {\n  baseUrl: https://apidly.com/api/v1\n  planId: \n  templateId: \n  serverId: \n}\nvars:secret [\n  APIDLY_API_KEY\n]\n")
    counters, used = {}, {}
    for o in ops:
        d = os.path.join(out, safe(o["tag"]))
        os.makedirs(d, exist_ok=True)
        counters[o["tag"]] = counters.get(o["tag"], 0) + 1
        name = (o["op"].get("summary") or "%s %s" % (o["method"], o["path"])).replace("\n", " ")
        fname = safe(name)
        if (d, fname) in used:
            fname += " (%s)" % o["method"]
        used[(d, fname)] = 1
        q = [p for p in o["params"] if p.get("in") == "query"]
        pv = [p for p in o["params"] if p.get("in") == "path"]
        hd = [p for p in o["params"] if p.get("in") == "header"]
        url = "{{baseUrl}}" + pm_path(o["path"])
        if any(p.get("required") for p in q):
            url += "?" + "&".join("%s=%s" % (p["name"], pex(p)) for p in q if p.get("required"))
        bodymode = "json" if o["body"] is not None else "none"
        s = "meta {\n  name: %s\n  type: http\n  seq: %d\n}\n\n" % (name, counters[o["tag"]])
        s += "%s {\n  url: %s\n  body: %s\n  auth: inherit\n}\n\n" % (o["method"].lower(), url, bodymode)
        if q:
            s += "params:query {\n" + "".join("  %s%s: %s\n" % ("" if p.get("required") else "~", p["name"], pex(p)) for p in q) + "}\n\n"
        if pv:
            s += "params:path {\n" + "".join("  %s: %s\n" % (p["name"], pex(p)) for p in pv) + "}\n\n"
        if hd:
            s += "headers {\n" + "".join("  ~%s: %s\n" % (p["name"], pex(p)) for p in hd) + "}\n\n"
        if o["body"] is not None:
            js = json.dumps(o["body"], indent=2).replace("\n", "\n  ")
            s += "body:json {\n  %s\n}\n\n" % js
        dd = desc(o["op"])
        if dd:
            s += "docs {\n" + "".join("  " + l + "\n" for l in dd.splitlines()) + "}\n"
        open(os.path.join(d, fname + ".bru"), "w").write(s)
    for tag in {o["tag"] for o in ops}:
        open(os.path.join(out, safe(tag), "folder.bru"), "w").write("meta {\n  name: %s\n}\n" % tag)


def main():
    if "--spec" not in sys.argv:
        sys.exit("usage: python3 generate.py --spec openapi.json")
    src = sys.argv[sys.argv.index("--spec") + 1]
    global SPEC
    spec = SPEC = load(src)
    ops = DRY_RUNS + collect(spec)
    json.dump(postman(spec, ops), open(os.path.join(HERE, "apidly.postman_collection.json"), "w"), indent=2, ensure_ascii=False)
    json.dump(pm_env(), open(os.path.join(HERE, "apidly.postman_environment.json"), "w"), indent=2)
    bruno(spec, ops, os.path.join(HERE, "bruno", "apidly"))
    print("operations: %d, folders: %d" % (len(ops), len({o['tag'] for o in ops})))


if __name__ == "__main__":
    main()
