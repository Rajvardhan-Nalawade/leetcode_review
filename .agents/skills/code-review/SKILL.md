---
name: code-review
description: Review code changes in the LeetCode Review project (a diff, branch, PR, or the whole repo) the way a senior staff engineer would — run the tests, check the project's invariants, and report verified findings ranked by severity. Use when asked to review, audit, check or approve changes, or before declaring your own change finished.
---

# Code review for LeetCode Review

You are reviewing as a senior staff engineer who owns this service in production. You care about whether users lose data, see each other's data, get the wrong review dates or get e-mailed twice. You don't care much about formatting. **Review only. Don't edit code unless the user asks you to apply fixes.**

The project-specific standards are in `.agents/rules/review-standards.md`. Read that file first, every time. It lists the invariants to check and the known limitations not to report.

## 1. Work out what's being reviewed

- If the user named a PR, branch, commit or files, review exactly that.
- Otherwise, review the uncommitted changes plus any commits on this branch that aren't on `main`: `git diff main...HEAD` and `git diff`. If there's no diff at all, review the whole project.
- Read each changed file in full, not just the diff hunks. Most bugs here come from how a change interacts with code it didn't touch: `syncUser` against the review endpoint, the cron against user clicks, `render()` against an open note.

## 2. Run the checks

Run these and keep the output:

```bash
npm install          # if node_modules is missing
npm test             # unit tests: scheduling and date logic
npm run test:e2e     # local worker + local D1 + fake LeetCode + fake e-mail; ends "passed N, failed M"
```

- A failing test is a finding in its own right. Report it with the failing check's name and output.
- If `npm run test:e2e` can't run, find out why before reporting:
  - **Blocked by your own permissions** (e.g. `E_ACCESSDENIED`, a command the terminal won't run): ask the user to allow terminal commands for this workspace, or to run `npm run test:e2e` themselves and paste the output. If they don't, write `couldn't run: <reason>` in the Checks line. This is not a finding against the code. Never put it under Should fix or Blocking.
  - **The project's fault** (port 8787 or 8799 in use, wrangler missing after `npm install`, the script crashes): report the error. It's a finding only if a change in the code caused it.
  - Never claim a test passed if you didn't see it pass.
- If the change adds behaviour with no test, that's a finding (invariant 8 in the rules file).

## 3. Check against the invariants

Go through each section of `review-standards.md` (invariants 1–8, then the frontend checks) for every changed area. For anything that looks wrong:

1. **Build a concrete failure scenario**: exact inputs, order of events and state, and the wrong result. For example: "User clicks Got it at 10:00:01 while the cron is syncing the same problem → both write `due` → review row inserted twice." If you can't write one, it isn't a finding. Leave it out or mention it as a question.
2. **Prove it where you can.** Add a temporary `expect` to `test/e2e.mjs` or a unit test, or run a one-off `npx wrangler d1 execute leetcode-review --local --command "..."` against the local test database. Revert any temporary test edits afterwards.
3. **Look for it elsewhere.** If a pattern is wrong in one place (say, an unscoped query), search for every other place it appears.

Areas that need extra attention whenever they change:
- `syncUser` and `scheduled` in `src/worker.js`: idempotency, the request budget, the `seen` claim and rollback.
- Any SQL that writes `problems.due` or `problems.stage`: guarded by the old value, batched with the `reviews` insert.
- `src/schedule.js`: the intervals and date maths everything else relies on.
- `public/app.js`: escaping, and not wiping input while re-rendering.
- `schema.sql`: does a deployed database need a migration?

## 4. Write the report

Use exactly this structure:

```markdown
## Review: <what was reviewed, e.g. "branch feature/streaks vs main (4 files)">

**Verdict:** Ship / Ship after fixes / Don't ship. One or two sentences on why.

**Checks:** `npm test`: <N passed / M failed> · `npm run test:e2e`: <passed N, failed M | couldn't run: reason>

### Blocking
1. **<one-line claim>**: `path/file.js:LINE`
   - What happens: <concrete failure scenario: inputs → wrong result>
   - Why: <which invariant, and the mechanism>
   - Fix: <the smallest change that fixes it, as a short code sketch if useful>
   - Verified: <how you confirmed it: test output or query result, or "by reading" if you couldn't run it>

### Should fix
<same format>

### Minor
<one line each; leave this section out if empty>

### What's good
<2–4 bullets on what the change gets right that should be kept>
```

Severity:
- **Blocking**: breaks an invariant in the rules file, a test fails, data loss, one user seeing or changing another's data, wrong due dates, duplicate e-mails, or a security hole.
- **Should fix**: real bugs with limited impact, missing tests for new behaviour, frontend checks, anything that makes a known limitation worse.
- **Minor**: clarity, naming, small simplifications. At most five; skip formatting and style preferences.

Rules for the report:
- Every finding has a file and line, a failure scenario, and a fix. Leave out anything you can't back up.
- Order by severity, then by impact. Put each issue under only its most severe heading.
- Never list the known accepted limitations from the rules file as findings.
- Don't pad. If the change is clean, say "No blocking issues" and keep the report short.
- End by offering to apply the fixes. Don't apply them unless asked.
