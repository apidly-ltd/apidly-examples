"""A LangChain agent on an Apidly serverless endpoint, running under a key that has its own spend limit.

The agent can read the Apidly budget (read-only tool) and answer from it. What bounds the bill is not this script but the key:
create the key in the console with a monthly spending limit, and once the limit is reached the endpoint answers
403 key_limit_reached. The agent stops on that answer and says so, instead of retrying. It also caps its own steps and
tokens, so one run cannot loop.

Run: APIDLY_API_KEY=... APIDLY_ENDPOINT_ID=... MODEL=Qwen/Qwen2.5-7B-Instruct python agent.py "How much of my budget is used?"
"""
from __future__ import annotations

import os
import sys
from typing import Any, List, Optional

import openai
from langchain_apidly import ApidlyToolkit, ChatApidly
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage

MAX_STEPS = 6  # model calls per question; a stuck agent stops here
MAX_TOKENS = 512  # per model call
SYSTEM = "You answer questions about the user's Apidly account. Use the tools; do not guess numbers."

EXIT_OK, EXIT_ERROR, EXIT_LIMIT = 0, 1, 3


class KeyLimitReached(RuntimeError):
    """The key's own spending limit is used up (HTTP 403 key_limit_reached)."""


def is_key_limit(e: Exception) -> bool:
    """True for HTTP 403 with the code key_limit_reached (the openai client keeps the error object as `body`)."""
    if getattr(e, "status_code", None) != 403:
        return False
    body = getattr(e, "body", None)
    if isinstance(body, dict):
        body = body.get("error", body)
        if isinstance(body, dict):
            return body.get("code") == "key_limit_reached"
    return "key_limit_reached" in str(e)


def build_model(model: str, endpoint_id: str, **kwargs: Any) -> ChatApidly:
    # max_retries=0: a refused request must not be repeated against a key that has reached its limit.
    return ChatApidly(model=model, endpoint_id=endpoint_id, temperature=0, max_tokens=MAX_TOKENS, max_retries=0, **kwargs)


def run_agent(question: str, llm: Any, tools: List[Any], max_steps: int = MAX_STEPS) -> str:
    """A small tool-calling loop. Read-only tools only: this agent cannot start, stop or delete anything."""
    by_name = {t.name: t for t in tools}
    bound = llm.bind_tools(tools)
    messages: List[BaseMessage] = [SystemMessage(SYSTEM), HumanMessage(question)]
    for _ in range(max_steps):
        try:
            reply: AIMessage = bound.invoke(messages)
        except openai.OpenAIError as e:
            if is_key_limit(e):
                raise KeyLimitReached("This API key has reached its spending limit. Raise the limit in the console, or use another key.") from e
            raise
        messages.append(reply)
        if not reply.tool_calls:
            return str(reply.content)
        for call in reply.tool_calls:
            tool = by_name.get(call["name"])
            result = tool.invoke(call["args"]) if tool else f"Unknown tool {call['name']}"
            messages.append(ToolMessage(content=str(result), tool_call_id=call["id"]))
    return f"Stopped after {max_steps} model calls without a final answer."


def main(argv: Optional[List[str]] = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    try:
        endpoint_id, model = os.environ["APIDLY_ENDPOINT_ID"], os.environ["MODEL"]
        os.environ["APIDLY_API_KEY"]
    except KeyError as e:
        print(f"Set {e.args[0]} (APIDLY_API_KEY, APIDLY_ENDPOINT_ID and MODEL are needed).", file=sys.stderr)
        return EXIT_ERROR
    question = " ".join(argv) or "How much of my monthly Apidly budget is used?"
    tools = ApidlyToolkit(allow_stop=False).get_tools()  # read-only: plans, templates, servers, budget
    try:
        print(run_agent(question, build_model(model, endpoint_id), tools))
    except KeyLimitReached as e:
        print(f"Stopped: {e}", file=sys.stderr)
        return EXIT_LIMIT
    except Exception as e:  # report any API or network failure once, with a non-zero exit code
        print(f"Failed: {e}", file=sys.stderr)
        return EXIT_ERROR
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
