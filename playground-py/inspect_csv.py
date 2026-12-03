import ast
import csv
from collections import Counter

with open("problems.csv", encoding="utf-8") as f:
    rows = list(csv.DictReader(f))

print("rows:", len(rows))
print("columns:", list(rows[0].keys()))
print("\nfirst row:")
for k, v in rows[0].items():
    print(f"  {k}: {v!r}")

print("\ndifficulty:", Counter(r["difficulty"] for r in rows))
print("paidOnly:", Counter(r["paidOnly"] for r in rows))

empty_tags = [r["title"] for r in rows if ast.literal_eval(r["topicTags"]) == []]
print(f"\nproblems with no tags: {len(empty_tags)}  e.g. {empty_tags[:5]}")

tags = Counter(t for r in rows for t in ast.literal_eval(r["topicTags"]))
print("\nmost common tags:", tags.most_common(12))