from langchain_ollama import OllamaEmbeddings
from langchain_chroma import Chroma

TESTS = [
    ("sorted array, find two numbers that sum to a target", "two-sum-ii-input-array-is-sorted"),
    ("count connected regions of land in a grid", "number-of-islands"),
    ("smallest substring containing every character of another string", "minimum-window-substring"),
    ("fewest coins needed to make an amount", "coin-change"),
    ("combine many sorted linked lists into one", "merge-k-sorted-lists"),
    ("number of ways to climb n steps taking 1 or 2 at a time", "climbing-stairs"),
]

emb = OllamaEmbeddings(model="nomic-embed-text")

for variant in ["title", "human", "model"]:
    db = Chroma(collection_name=f"p471_{variant}", embedding_function=emb,
                persist_directory="./chroma_db", collection_metadata={"hnsw:space": "cosine"})
    top1 = top10 = 0
    ranks = []
    for query, want in TESTS:
        slugs = [d.metadata["slug"] for d in db.similarity_search("search_query: " + query, k=10)]
        rank = slugs.index(want) + 1 if want in slugs else None
        ranks.append(rank or "-")
        top1 += rank == 1
        top10 += rank is not None
    print(f"{variant:<6}  ranks {ranks}   1st: {top1}/6   top-10: {top10}/6")