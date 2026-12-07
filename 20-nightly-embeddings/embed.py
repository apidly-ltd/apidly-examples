"""Embed documents with the Infinity embeddings server running on the same machine; standard library only.

Runs ON the server. Reads /workspace/in.jsonl (one JSON object per line: an "id" and a "text") and writes /workspace/out.jsonl
(the "id" and its "embedding"). The API key is the one the template wrote to line 2 of /workspace/credentials.txt.
Use the same MODEL the server serves, and the one your search queries use: vectors from two models cannot be compared.
"""
import json
import os
import sys
import time
import urllib.request

URL = os.environ.get("EMBED_URL", "http://localhost:7997")
MODEL = os.environ.get("EMBED_MODEL", "BAAI/bge-small-en-v1.5")
BATCH = int(os.environ.get("EMBED_BATCH", "64"))  # the GPU embeds a batch in about the time of one text; lower it on memory errors
READY_TRIES = int(os.environ.get("EMBED_READY_TRIES", "120"))  # x 5 s = ten minutes for the model to load after a start
IN = os.environ.get("EMBED_IN", "/workspace/in.jsonl")
OUT = os.environ.get("EMBED_OUT", "/workspace/out.jsonl")
CREDENTIALS = os.environ.get("EMBED_CREDENTIALS", "/workspace/credentials.txt")


def call(path, key, body=None, url=None):
    request = urllib.request.Request(
        (url or URL) + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def wait_ready(key, tries=READY_TRIES, pause=5.0):
    """A request sent while the model is still loading gets a connection error: wait and ask again."""
    for _ in range(tries):
        try:
            call("/health", key)
            return
        except OSError:
            time.sleep(pause)
    raise SystemExit("the embeddings server did not become ready")


def embed(docs, key, batch=BATCH):
    for start in range(0, len(docs), batch):
        part = docs[start : start + batch]
        result = call("/embeddings", key, {"model": MODEL, "input": [d["text"] for d in part]})
        for doc, item in zip(part, result["data"]):
            yield {"id": doc["id"], "embedding": item["embedding"]}


def main():
    key = open(CREDENTIALS).read().splitlines()[1]
    wait_ready(key)
    with open(IN) as source:
        docs = [json.loads(line) for line in source if line.strip()]
    with open(OUT, "w") as out:
        for row in embed(docs, key):
            out.write(json.dumps(row) + "\n")
    print(f"embedded {len(docs)} documents")


if __name__ == "__main__":
    sys.exit(main())
