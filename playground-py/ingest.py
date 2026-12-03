import ast
import csv
import time
from langchain_core.documents import Document
from langchain_ollama import OllamaEmbeddings
from langchain_chroma import Chroma


PREFIX = True
COLLECTION = "problems_pfx" if PREFIX else "problems"

db = Chroma(
    collection_name=COLLECTION,                      # new collection, separate from "notes"
    embedding_function=OllamaEmbeddings(model="nomic-embed-text"),
    persist_directory="./chroma_db",
    collection_metadata={"hnsw:space": "cosine"},
)

with open("problems.csv", encoding="utf-8") as f:
    rows = list(csv.DictReader(f))

docs, ids, skipped = [], [], 0
for r in rows:
    tags = ast.literal_eval(r["topicTags"])
    if not tags:                                     # JS-language exercises: no algorithm content
        skipped += 1
        continue
    docs.append(Document(
        page_content=("search_document: " if PREFIX else "") + f"{r['title']}. Topics: {', '.join(tags)}.",
        metadata={
            "slug": r["titleSlug"],
            "title": r["title"],
            "num": int(r["frontendQuestionId"]),
            "diff": r["difficulty"],
            "paid": r["paidOnly"] == "True",          # compare the TEXT; 'False' is truthy
            "tags": ", ".join(tags),                  # Chroma metadata must be str/int/float/bool
        },
    ))
    ids.append(r["titleSlug"])

print(f"{len(docs)} documents to embed ({skipped} skipped)")

BATCH = 200
start = time.time()
for i in range(0, len(docs), BATCH):
    db.add_documents(documents=docs[i:i + BATCH], ids=ids[i:i + BATCH])
    print(f"  {min(i + BATCH, len(docs))}/{len(docs)}  ({time.time() - start:.0f}s)")

print("collection size:", db._collection.count())
print("collection:", COLLECTION)
print("sample:", db.get(ids=["two-sum"])["documents"][0])