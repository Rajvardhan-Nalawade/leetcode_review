---
trigger: model_decision
description: "Apply whenever reviewing, auditing or approving code changes in this repository (a diff, a PR, a branch, or the whole project), and when checking your own changes before saying a task is done."
---

# Review standards for LeetCode Review

This is a multi-user web app: a Cloudflare Worker (`src/`) with a D1 SQLite database (`schema.sql`) and a static frontend (`public/`). Every user's data sits in the same database, and a cron job writes to it in the background while users click around. So most real bugs here are **data-integrity, isolation or time-zone bugs**, not style issues. Review for those first.

To run the review, use the `code-review` skill (`.agents/skills/code-review/SKILL.md`). The invariants below are what it checks against.

## Invariants: a change that breaks one is a blocking finding

### 1. Every row a user touches is scoped to that user
- Every query on `problems`, `reviews`, `seen` or `sessions` that runs for a request has `user_id = ?`, bound to the id of the user who is signed in (`currentUser`). That user id never comes from the request body, the URL or a cookie value.
- New `/api/*` routes go **after** the `currentUser` check in `api()`, unless they are deliberately public (signup, login, logout).
- `questions` is the only table shared between users. It holds public LeetCode metadata only, never user data.

### 2. No whole-state read-modify-write
- Changes are single-row `UPDATE`/`INSERT`/`DELETE` statements. Never load a user's problems, change them in JavaScript and write them all back. The cron and the user's clicks run at the same time, so that pattern loses data (it was the bug in this project's first version).
- Writes that move the review schedule are guarded by the old value (`... AND due = ?`), and their `reviews` row is inserted in the same `DB.batch` with `WHERE changes() > 0`. A new write path that changes `due` or `stage` must do the same, or explain why it can't race.
- Statements that belong together go in one `env.DB.batch([...])`, which runs as a single transaction.

### 3. Sync is idempotent and resumable
- A LeetCode submission is claimed with `INSERT OR IGNORE INTO seen`, and only processed when that insert changed a row. If processing then fails, the `seen` row is deleted so the next sync retries. Any change to `syncUser` must keep both halves.
- Every outgoing `fetch` (LeetCode or Resend) goes through a `Budget` (`budget.take()`). Cloudflare's free plan allows 50 outgoing requests per invocation, and the cron uses 45. A new outgoing call with no budget is a finding.
- `BudgetExhausted` must never be swallowed as if it were a LeetCode error (see `questionMeta`).
- Slugs from LeetCode or from users are checked against `SLUG_RE` before they're used as keys or put in URLs.

### 4. Dates are the user's local calendar dates
- `solved_on`, `due` and `reviews.day` are `YYYY-MM-DD` in **the user's** time zone, made with `localDate(ts, user.tz)`. On the server, `new Date().toISOString().slice(0, 10)`, `toLocaleDateString()` without a time zone, or comparing against UTC midnight are all bugs. They're off by one day for users in India (UTC+5:30) and the US.
- Date arithmetic uses `addDays()` from `src/schedule.js` (UTC-based, safe across DST). Don't add `86400000` to a Date.
- Scheduling rules (intervals, what Got it, Struggled and re-solves do) live only in `src/schedule.js`, so they stay unit-testable. Copying that logic into `worker.js` or `app.js` is a finding. The one known exception is the frontend's `INTERVALS` constant, which is display-only.

### 5. Security baseline
- SQL values are always bound with `?`. The only SQL built from strings uses fixed column and table names (`sets` in `/api/settings`, and the table list in account deletion). Flag anything that puts request data into SQL text.
- Requests that change data must keep the CSRF checks in `api()`: JSON content type and a same-origin `Origin`.
- Frontend: every value from the API goes through `esc()` before it's put into HTML, or is set with `textContent`. That includes slugs, titles, notes, numbers and error messages. Links to LeetCode are built from a validated slug, never from a URL the user typed.
- The session cookie keeps `HttpOnly; Secure; SameSite=Lax`. Tokens are stored only as SHA-256 hashes. Password hashing stays PBKDF2-SHA256 at 100k iterations, the maximum Workers supports, so don't "fix" it upward. Password checks use `safeEqual`.
- No secrets in `wrangler.toml`, the code or the tests. Real keys go in `wrangler secret put`, and `.dev.vars` is gitignored.
- Error responses to clients never include stack traces or internal messages. Unexpected errors become a generic 500 and a `console.error`.

### 6. Cron and e-mail
- `scheduled()` awaits its work directly; don't wrap it in fire-and-forget promises.
- A reminder is marked sent (`last_reminded`) **before** sending, so a retry or a slow send never e-mails someone twice in a day. Keep that order.
- New background work must be bounded: a `LIMIT` on how many rows it picks up, and the shared `Budget`.

### 7. Schema changes
- `schema.sql` only creates tables for a **new** database. A change to an existing table (a new column, a new index) needs a migration file (`migrations/NNNN_name.sql`, applied with `wrangler d1 migrations apply`) and a README note. Editing `schema.sql` alone leaves deployed databases out of date, and is a blocking finding.
- New tables holding per-user data need `user_id ... REFERENCES users(id) ON DELETE CASCADE`. They must also be added to the explicit table list deleted in `DELETE /api/account`.

### 8. Tests are part of the change
- `npm test` (unit) and `npm run test:e2e` (end-to-end: local worker, local D1, fake LeetCode, fake Resend) must both pass. Both are plain Node and run the same on Windows, macOS and Linux.
- If a test couldn't be *run* (for example, the agent's terminal isn't permitted to start processes), that's a gap in the review, not a defect in the code. Say so in the report's **Checks** line, and don't list it as a finding.
- Changes to scheduling logic need a unit test in `test/schedule.test.js`. A new API route or behaviour needs an `expect` case in `test/e2e.mjs`. A new LeetCode query needs a matching branch in `test/mock-leetcode.mjs`.
- A test weakened or deleted so that it passes is a blocking finding.

## Frontend checks (should fix, rarely blocking)
- Re-rendering must not wipe a note someone is typing, or close an open `<details>` (see the `typing` and `open` handling in `render()`).
- New tables use `class="stack"` so they stack into rows on phones. Controls stay at least 42–44px tall. The layout must not scroll sideways at 360px wide.
- Each user action calls the API and then `refresh()`. Don't keep a second copy of the state on the client that can drift from the server.

## Known, accepted limitations: don't report these as findings
- LeetCode has no official API. The unofficial GraphQL endpoint may change or block Cloudflare. That's handled by showing a sync status, and isn't a bug by itself.
- Only a user's last 20 accepted submissions are visible to the sync.
- E-mail addresses aren't verified, and there's no password reset yet.
- Login throttling is per IP and per e-mail address, so someone can lock out an e-mail address for 15 minutes.
- Reminders go out at 9 AM local time, give or take one cron interval (10 minutes).

Do flag a change that makes one of these worse (for example, reducing the 20-submission window or making lockouts longer).
