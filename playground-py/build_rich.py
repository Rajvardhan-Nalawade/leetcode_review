import json
import os
import time
from datasets import load_dataset, concatenate_datasets
from langchain_core.documents import Document
from langchain_ollama import OllamaEmbeddings
from langchain_chroma import Chroma

from summarize import chain        # your summarizer, for the "model" variant

# ---------- 1. the same 471 problems as before ----------
both = load_dataset("olegshulyakov/doocs-leetcode-solutions")
ds = concatenate_datasets(list(both.values()))
rows = [r for r in ds if r["language"] == "Python" and r["approach"] == 1 and r["id"] <= 500]
print("problems:", len(rows))

# ---------- 2. model-written notes, cached so we only generate them once ----------
CACHE = "summaries.json"
summaries = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}

todo = [r for r in rows if r["slug"] not in summaries]
print(f"summaries cached: {len(summaries)}, to generate: {len(todo)}")
start = time.time()
for n, r in enumerate(todo, 1):
    out = chain.invoke({"code": r["solution"]})
    p = out["parsed"]
    summaries[r["slug"]] = {"idea": p.idea, "pattern": p.pattern} if p else None
    if n % 25 == 0 or n == len(todo):
        json.dump(summaries, open(CACHE, "w", encoding="utf-8"), indent=1)   # save progress
        print(f"  {n}/{len(todo)}  ({time.time() - start:.0f}s)")

# ---------- 3. build the three text variants ----------
def text_for(r, variant):
    base = f"{r['title']}. Topics: {', '.join(r['tags'])}."
    if variant == "human":
        expl = (r["explanation"] or "").strip()[:400]
        return f"{base} Approach: {r['approach_name'] or ''}. {expl}"
    if variant == "model":
        s = summaries.get(r["slug"])
        return f"{base} Pattern: {s['pattern']}. {s['idea']}" if s else base
    return base

emb = OllamaEmbeddings(model="nomic-embed-text")
for variant in ["title", "human", "model"]:
    db = Chroma(collection_name=f"p471_{variant}", embedding_function=emb,
                persist_directory="./chroma_db", collection_metadata={"hnsw:space": "cosine"})
    docs = [Document(page_content="search_document: " + text_for(r, variant),
                     metadata={"slug": r["slug"], "title": r["title"], "num": r["id"]})
            for r in rows]
    db.add_documents(docs, ids=[r["slug"] for r in rows])
    print(f"\n{variant}: {db._collection.count()} docs")
    print("  sample:", db.get(ids=["number-of-islands"])["documents"][0][:250])