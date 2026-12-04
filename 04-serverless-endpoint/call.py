"""Call a serverless endpoint through its OpenAI-compatible base URL. Standard library only.

Run: APIDLY_API_KEY=... ENDPOINT_ID=epn_... MODEL=Qwen/Qwen2.5-7B-Instruct python call.py
"""
import json
import os
import sys
import urllib.error
import urllib.request

try:
    key, endpoint_id, model = os.environ["APIDLY_API_KEY"], os.environ["ENDPOINT_ID"], os.environ["MODEL"]
except KeyError as e:
    sys.exit(f"Set {e.args[0]} (APIDLY_API_KEY, ENDPOINT_ID and MODEL are needed).")

base = f"https://apidly.com/api/v1/endpoints/{endpoint_id}/openai/v1"
req = urllib.request.Request(
    f"{base}/chat/completions",
    data=json.dumps({"model": model, "messages": [{"role": "user", "content": "Say hello in five words."}]}).encode(),
    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    method="POST",
)
try:
    # The first call waits for a worker to start.
    with urllib.request.urlopen(req, timeout=600) as res:
        print(json.load(res)["choices"][0]["message"]["content"])
except urllib.error.HTTPError as e:
    sys.exit(f"{e.code}: {e.read().decode()}")
