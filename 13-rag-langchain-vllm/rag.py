"""Answer questions about your own documents with LangChain and an LLM served by vLLM on an Apidly GPU server.

The vLLM template (`vllm-openai`) serves an OpenAI-compatible API on port 8000 with a key generated for the server. This
script reads that address and key from the Apidly API (or from VLLM_BASE_URL and VLLM_API_KEY), retrieves the most relevant
passages from ./knowledge with a small keyword retriever, and asks the model to answer from them only, citing the files.

Run: APIDLY_API_KEY=... SERVER_ID=ins_... python rag.py "How long do refunds take?"
It starts nothing and costs nothing beyond the server you already run.
"""
from __future__ import annotations

import math
import os
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.retrievers import BaseRetriever
from langchain_core.runnables import Runnable, RunnableLambda, RunnableParallel, RunnablePassthrough

VLLM_PORT = 8000  # the port the vllm-openai template serves the API on
HERE = Path(__file__).resolve().parent


class EndpointError(RuntimeError):
    """The server cannot be used as an LLM endpoint yet (not running, port not open, no key)."""


def resolve_endpoint(client: Any, server_id: str, port: int = VLLM_PORT) -> Tuple[str, str]:
    """The OpenAI-compatible base URL (ending in /v1) and the bearer key of a running vLLM server.

    ``connection`` is only present while the server runs. A port behind the gateway has an https ``gatewayUrl``; otherwise
    the direct address is ``host:external`` over plain http (prefer an SSH tunnel for private prompts, see the README).
    """
    server = client.servers.get(server_id)["server"]
    if server["status"] != "running":
        raise EndpointError(f"Server {server_id} is {server['status']}; start it with: apidly start {server_id}")
    connection = server.get("connection") or {}
    mapped = next((p for p in connection.get("ports") or [] if p.get("internal") == port), None)
    if mapped is None:
        raise EndpointError(f"Server {server_id} has no port {port} open yet. vLLM may still be loading; try again shortly.")
    if mapped.get("gatewayUrl"):
        base = mapped["gatewayUrl"].rstrip("/")
    else:
        base = f"http://{mapped['host']}:{mapped['external']}"
    login = connection.get("login") or {}
    if login.get("kind") != "apikey" or not login.get("key"):
        raise EndpointError(f"Server {server_id} reports no API key. Read it with: apidly servers show {server_id}")
    return f"{base}/v1", login["key"]


def load_chunks(folder: Path) -> List[Document]:
    """Split every .md and .txt file into paragraphs; each chunk remembers its file for the citation."""
    chunks: List[Document] = []
    for path in sorted(folder.glob("*")):
        if path.suffix not in (".md", ".txt") or not path.is_file():
            continue
        for i, para in enumerate(p.strip() for p in re.split(r"\n\s*\n", path.read_text(encoding="utf-8"))):
            if para and not para.startswith("#"):
                chunks.append(Document(page_content=para, metadata={"source": path.name, "chunk": i}))
    return chunks


_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset("a an and are as at be by can do for from how i in is it my of on or the to what when with you your".split())


def _terms(text: str) -> List[str]:
    """Lower-case words without stop words; a trailing "s" is dropped so "refunds" matches "refund"."""
    words = (w for w in _WORD.findall(text.lower()) if w not in _STOP)
    return [w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in words]


class KeywordRetriever(BaseRetriever):
    """BM25 over the chunks. No embedding model needed, so the GPU server only serves the chat model.

    Swap in any LangChain retriever (a vector store with embeddings, for example) without touching the chain."""

    docs: List[Document]
    k: int = 3
    k1: float = 1.5
    b: float = 0.75

    def _get_relevant_documents(self, query: str, *, run_manager: CallbackManagerForRetrieverRun) -> List[Document]:
        tokenized = [_terms(d.page_content) for d in self.docs]
        if not tokenized:
            return []
        avg = sum(len(t) for t in tokenized) / len(tokenized)
        df: Counter[str] = Counter(w for t in tokenized for w in set(t))
        n = len(tokenized)
        scored = []
        for doc, toks in zip(self.docs, tokenized):
            tf = Counter(toks)
            score = 0.0
            for w in set(_terms(query)):
                if w not in tf:
                    continue
                idf = math.log(1 + (n - df[w] + 0.5) / (df[w] + 0.5))
                score += idf * tf[w] * (self.k1 + 1) / (tf[w] + self.k1 * (1 - self.b + self.b * len(toks) / avg))
            if score > 0:
                scored.append((score, doc))
        scored.sort(key=lambda s: s[0], reverse=True)
        return [d for _, d in scored[: self.k]]


PROMPT = ChatPromptTemplate.from_messages(
    [
        (
            "system",
            "Answer the question using only the context below. Cite the file name in square brackets after each fact, "
            "for example [returns.md]. If the context does not contain the answer, say you do not know.\n\nContext:\n{context}",
        ),
        ("human", "{question}"),
    ]
)


def format_docs(docs: Sequence[Document]) -> str:
    return "\n\n".join(f"[{d.metadata['source']}] {d.page_content}" for d in docs)


def build_chain(llm: Runnable, retriever: BaseRetriever) -> Runnable:
    """question -> {"answer": str, "sources": [file names]}. ``llm`` is any chat model runnable."""
    retrieve = RunnableParallel(docs=retriever, question=RunnablePassthrough())
    answer = (
        RunnableLambda(lambda x: {"context": format_docs(x["docs"]) or "(nothing relevant found)", "question": x["question"]})
        | PROMPT
        | llm
        | StrOutputParser()
    )
    return retrieve | RunnableParallel(
        answer=answer,
        sources=RunnableLambda(lambda x: sorted({d.metadata["source"] for d in x["docs"]})),
    )


def make_llm(base_url: str, api_key: str, model: Optional[str] = None) -> Runnable:
    """A ChatOpenAI client pointed at the vLLM server. ``model`` defaults to the first one the server lists."""
    from langchain_openai import ChatOpenAI
    from openai import OpenAI

    if not model:
        model = OpenAI(base_url=base_url, api_key=api_key, timeout=30).models.list().data[0].id
    return ChatOpenAI(base_url=base_url, api_key=api_key, model=model, temperature=0, timeout=120, max_retries=2)


def endpoint_from_env(env: Dict[str, str]) -> Tuple[str, str]:
    if env.get("VLLM_BASE_URL"):
        if not env.get("VLLM_API_KEY"):
            raise EndpointError("Set VLLM_API_KEY with VLLM_BASE_URL (the key from: apidly servers show ins_ID).")
        return env["VLLM_BASE_URL"].rstrip("/"), env["VLLM_API_KEY"]
    if not env.get("SERVER_ID"):
        raise EndpointError("Set SERVER_ID (ins_...) and APIDLY_API_KEY, or VLLM_BASE_URL and VLLM_API_KEY.")
    from apidly import Client

    return resolve_endpoint(Client(api_key=env.get("APIDLY_API_KEY")), env["SERVER_ID"])


def main(argv: Sequence[str]) -> int:
    question = " ".join(argv) or "How long do refunds take, and can I return a gift card?"
    try:
        base_url, key = endpoint_from_env(dict(os.environ))
    except EndpointError as e:
        print(e, file=sys.stderr)
        return 2
    folder = Path(os.environ.get("KNOWLEDGE_DIR", HERE / "knowledge"))
    retriever = KeywordRetriever(docs=load_chunks(folder), k=int(os.environ.get("TOP_K", "3")))
    chain = build_chain(make_llm(base_url, key, os.environ.get("MODEL")), retriever)
    result = chain.invoke(question)
    print(result["answer"])
    print("\nSources:", ", ".join(result["sources"]) or "none")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
