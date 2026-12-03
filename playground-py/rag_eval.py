import re
import time

from rag import run, NOT_FOUND, db

# Each case: question, what should happen, and how to recognise a good answer.
CASES = [
    # --- should ANSWER: (question, expected slug, keywords; the answer should contain at least one) ---
    ("answer", "How did I count islands in a grid?", "number-of-islands",
     ["dfs", "depth-first", "bfs", "breadth-first", "union"]),
    ("answer", "What's the trick for the smallest window containing all characters of another string?",
     "minimum-window-substring", ["sliding window", "window"]),
    ("answer", "How do I find the fewest coins to make an amount?", "coin-change",
     ["dynamic programming", "dp"]),
    ("answer", "How did I merge many sorted linked lists?", "merge-k-sorted-lists",
     ["heap", "priority queue", "divide", "merge"]),
    ("answer", "How do I count the ways to climb stairs taking 1 or 2 steps?", "climbing-stairs",
     ["dynamic programming", "dp", "fibonacci", "f[i-1]", "f[i - 1]", "recurrence"]),
    ("answer", "How do I detect a cycle in a linked list?", "linked-list-cycle",
     ["fast", "slow", "two pointers", "hash"]),
    ("answer", "How do I reverse a linked list?", "reverse-linked-list",
     ["pointer", "iterat", "recurs", "prev", "head"]),
    ("answer", "How do I check if a string of brackets is balanced?", "valid-parentheses",
     ["stack"]),
    ("answer", "How do I find the longest substring without repeating characters?",
     "longest-substring-without-repeating-characters", ["window", "hash", "two pointers"]),
    ("answer", "How do I search for a target in a rotated sorted array?", "search-in-rotated-sorted-array",
     ["binary search"]),
    ("answer", "How do I find the kth largest element in an array?", "kth-largest-element-in-an-array",
     ["heap", "quick", "partition", "sort"]),
    ("answer", "How do I get the maximum depth of a binary tree?", "maximum-depth-of-binary-tree",
     ["recurs", "dfs", "depth"]),
    # --- should REFUSE: nothing in the notes answers these ---
    ("refuse", "What's my favourite programming language?", None, []),
    ("refuse", "What is the capital of France?", None, []),
    ("refuse", "How do I train a neural network?", None, []),
    ("refuse", "How does Dijkstra's algorithm work?", None, []),
]
ALSO_OK = {
    "linked-list-cycle": {"linked-list-cycle-ii"},   # its note explains fast/slow pointers
}

CUTOFFS = [0.30]        # compare: no cut-off, your choice, a looser one

# ---------- 0. check the test set itself ----------
expected = [slug for kind, _, slug, _ in CASES if slug]
found = set(db.get(ids=expected)["ids"])
missing = [s for s in expected if s not in found]
if missing:
    raise SystemExit(f"These expected slugs aren't in the collection: {missing}")

CITE = re.compile(r"(?<![\w\]])\[(\d+)\]")

def sentences(text):
    return [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if s]

for cutoff in CUTOFFS:
    print(f"\n================ MAX_DIST = {cutoff} ================")
    tally = dict(retrieved=0, behaved=0, concept=0, cited_right=0,
                 bad_cites=0, uncited=0, model_calls=0)
    n_answer = sum(1 for c in CASES if c[0] == "answer")
    start = time.time()

    for kind, question, slug, keywords in CASES:
        out = run(question, max_dist=cutoff)
        answer, docs = out["answer"], out["docs"]
        tally["model_calls"] += out["called_model"]

        slugs = [d.metadata["slug"] for d in docs]
        refused = NOT_FOUND in answer
        behaved = refused if kind == "refuse" else not refused
        tally["behaved"] += behaved

        cites = {int(n) for n in CITE.findall(answer)}
        bad = {n for n in cites if not 1 <= n <= len(docs)}       # cites a note that doesn't exist
        tally["bad_cites"] += len(bad)
        uncited = [s for s in sentences(answer) if not CITE.search(s) and NOT_FOUND not in s]
        tally["uncited"] += len(uncited)

        if kind == "answer":
            got = slug in slugs
            pos = slugs.index(slug) + 1 if got else None
            concept = (not refused) and any(k in answer.lower() for k in keywords)
            ok_slugs = {slug} | ALSO_OK.get(slug, set())
            cited_right = any(slugs[n - 1] in ok_slugs for n in cites if 1 <= n <= len(docs))
            tally["retrieved"] += got
            tally["concept"] += concept
            tally["cited_right"] += cited_right
            m = lambda ok: "✓" if ok else "✗"
            print(f"{m(got)}ret {m(behaved)}beh {m(concept)}con {m(cited_right)}cite "
                  f"unc={len(uncited)} bad={len(bad)}  {question[:60]}")
            if bad or not concept or not cited_right:
                titles = ", ".join(f"[{i}] {d.metadata['title']}" for i, d in enumerate(docs, 1))
                print(f"      notes: {titles}")
                print(f"      answer: {answer}")
        else:
            print(f"{'✓' if behaved else '✗'} refuse (kept {len(docs)} notes, "
                  f"model {'called' if out['called_model'] else 'skipped'})  {question[:60]}")

    print(f"\nretrieved right note: {tally['retrieved']}/{n_answer}   "
          f"correct behaviour: {tally['behaved']}/{len(CASES)}   "
          f"concept present: {tally['concept']}/{n_answer}   "
          f"cited the right note: {tally['cited_right']}/{n_answer}")
    print(f"invalid citations: {tally['bad_cites']}   uncited sentences: {tally['uncited']}   "
          f"model calls: {tally['model_calls']}/{len(CASES)}   time: {time.time() - start:.0f}s")