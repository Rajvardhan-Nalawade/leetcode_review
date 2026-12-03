from re import search
import math
from langchain_ollama import OllamaEmbeddings

emb = OllamaEmbeddings(model="nomic-embed-text")

def cosine(a, b):
    dot = sum(x * y for x, y in zip(a, b))
    return dot / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)))

phrases = [
    "search_query: find two numbers that add up to a target",
    "search_query: pair of values whose sum equals k",
    "search_query: count islands in a grid of land and water",
]
vectors = [emb.embed_query(p) for p in phrases]

print("vector length:", len(vectors[0]))
print("first 5 numbers:", [round(x, 3) for x in vectors[0][:5]])
print()
for i in range(len(phrases)):
    for j in range(i + 1, len(phrases)):
        print(f"{cosine(vectors[i], vectors[j]):.3f}  {phrases[i]!r}  vs  {phrases[j]!r}")