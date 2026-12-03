from langchain_ollama import OllamaEmbeddings
from langchain_chroma import Chroma

PREFIX = True
COLLECTION = "problems_pfx" if PREFIX else "problems"

db = Chroma(
    collection_name=COLLECTION,
    embedding_function=OllamaEmbeddings(model="nomic-embed-text"),
    persist_directory="./chroma_db",
    collection_metadata={"hnsw:space": "cosine"},
)

# (query, the slug that SHOULD come back)
TESTS = [
    ("sorted array, find two numbers that sum to a target", "two-sum-ii-input-array-is-sorted"),
    ("count connected regions of land in a grid", "number-of-islands"),
    ("smallest substring containing every character of another string", "minimum-window-substring"),
    ("fewest coins needed to make an amount", "coin-change"),
    ("combine many sorted linked lists into one", "merge-k-sorted-lists"),
    ("number of ways to climb n steps taking 1 or 2 at a time", "climbing-stairs"),
]

found_top1 = found_top10 = 0
for query, want in TESTS:
    results = db.similarity_search_with_score(("search_query: " if PREFIX else "") + query, k=10)
    slugs = [doc.metadata["slug"] for doc, _ in results]
    rank = slugs.index(want) + 1 if want in slugs else None

    found_top1 += rank == 1
    found_top10 += rank is not None
    print(f"\nQ: {query}\n   wanted {want}: {'rank ' + str(rank) if rank else 'NOT in top 10'}")
    for doc, dist in results[:3]:
        print(f"   {dist:.3f}  {doc.metadata['title']}  [{doc.metadata['tags']}]")

print(f"\nright answer ranked 1st: {found_top1}/{len(TESTS)}   in top 10: {found_top10}/{len(TESTS)}")