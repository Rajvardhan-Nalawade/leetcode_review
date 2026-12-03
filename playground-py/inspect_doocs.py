from datasets import load_dataset, concatenate_datasets

# 1. Load ALL splits (no split=), so nothing is left out
both = load_dataset("olegshulyakov/doocs-leetcode-solutions")
print(both)

# 2. Where is Number of Islands?
for split_name, split in both.items():
    hits = split.filter(lambda r: r["slug"] == "number-of-islands")
    print(f"{split_name}: {len(hits)} rows for number-of-islands")

# 3. Combine train + test into one dataset (we're building a search corpus, not training a model)
ds = concatenate_datasets(list(both.values()))
print("\ncombined rows:", len(ds))

# 4. One Python solution per problem (the first approach)
py = ds.filter(lambda r: r["language"] == "Python" and r["approach"] == 1)
print("Python, first approach only:", len(py))

first500 = py.filter(lambda r: r["id"] <= 500)
print("of those, problems 1-500:", len(first500))
print("with a non-empty explanation:", sum(1 for r in first500 if r["explanation"]))

# 5. Are all six test problems there now?
TARGETS = ["two-sum-ii-input-array-is-sorted", "number-of-islands", "minimum-window-substring",
           "coin-change", "merge-k-sorted-lists", "climbing-stairs"]
by_slug = {r["slug"]: r for r in first500}
print("\nyour 6 test problems present:", [t in by_slug for t in TARGETS])

# 6. Look at one example, only if it's there
r = by_slug.get("number-of-islands")
if r is None:
    print("\nNumber of Islands still missing; see the per-split counts above")
else:
    print("\n--- example: Number of Islands ---")
    print("approach_name:", r["approach_name"])
    print("explanation:", (r["explanation"] or "(empty)")[:300], "...")
    print("solution:\n" + r["solution"][:400])