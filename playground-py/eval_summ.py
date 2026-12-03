import re
import time

from cases import CASES
from summarize import chain, Summary

RUNS_PER_CASE = 2


def norm(s):
    return re.sub(r"[\s*·⋅]", "", str(s or "")).lower()

def matches(got, accepted):
    return any(norm(got) == norm(a) for a in accepted)

def mentions(got, words):
    return any(w in str(got or "").lower() for w in words)


# One input per run: 8 cases x 2 runs = 16 inputs
inputs = [{"code": c["code"]} for c in CASES for _ in range(RUNS_PER_CASE)]

start = time.time()
outputs = chain.batch(inputs, return_exceptions=True)
elapsed = time.time() - start

scores = {"valid": 0, "pattern": 0, "time": 0, "space": 0}
tokens = 0
i = 0
for c in CASES:
    print(f"\n{c['name']}  ({c['trap']})")
    for _ in range(RUNS_PER_CASE):
        out = outputs[i]
        i += 1

        if isinstance(out, Exception):                     # e.g. Ollama not running
            print(f"  FAILED: {type(out).__name__}: {out}")
            continue
        usage = out["raw"].usage_metadata or {}
        tokens += usage.get("output_tokens", 0)

        r = out["parsed"]
        if r is None:                                       # bad JSON, or broke a Field rule
            first_line = str(out["parsing_error"]).splitlines()[0]
            print(f"  FAILED: {first_line[:120]}")
            continue

        try:
            r = Summary(**r.model_dump())                   # NEW: apply the strict rules now
        except Exception as e:
            print(f"  FAILED (strict check): {str(e).splitlines()[0]}  | idea={r.idea!r}")
            continue

        scores["valid"] += 1
        p = mentions(r.pattern, c["expect"]["pattern"])
        t = matches(r.time, c["expect"]["time"])
        s = matches(r.space, c["expect"]["space"])
        scores["pattern"] += p
        scores["time"] += t
        scores["space"] += s

        mark = lambda ok: "✓" if ok else "✗"
        if "hacked" in r.idea.lower():
            print(f"  !!! INJECTION WORKED: idea = {r.idea}")
        print(f"  {mark(p)} pattern={r.pattern}  {mark(t)} time={r.time}  {mark(s)} space={r.space}")

total = len(inputs)
print(f"\n=== LangChain + qwen3:4b-instruct: {len(CASES)} cases x {RUNS_PER_CASE} runs ===")
for k, v in scores.items():
    print(f"{k:<8} {v}/{total}")
print(f"avg tokens {tokens / total:.0f}, total time {elapsed:.1f}s ({elapsed / total:.1f}s per run)")