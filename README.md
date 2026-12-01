# LeetCode Review

A small web app for spaced review of LeetCode problems. Anyone can sign up. Each user adds their LeetCode username, and from then on:

- **Every problem they get Accepted on is logged automatically.** A server job checks LeetCode's public data about once an hour per user, so it keeps working with every computer off. It also covers phones and any browser.
- **Each problem comes back for review the next day**, then at 3, 7, 14, 30 and 60 days. **Got it** moves a problem to the next interval. **Struggled** moves it back one interval and brings it back tomorrow.
- **Re-solving a due problem on LeetCode counts as a review.** You don't need to click anything.
- **Optional 9 AM e-mail** when reviews are due, sent in each user's own time zone.
- **Data lives in a Cloudflare D1 (SQL) database.** Users can download their data or delete their account.

It runs on Cloudflare's free tier: Workers, D1 and Cron Triggers. No server to manage.

## Deploy (about 10 minutes)

You need Node 18+ and a free Cloudflare account.

```bash
npm install
npx wrangler login                          # opens the browser once
npx wrangler d1 create leetcode-review      # prints a database_id
```

Paste that `database_id` into `wrangler.toml`, then:

```bash
npm run db:init      # creates the tables
npm run deploy       # prints your URL, e.g. https://leetcode-review.<you>.workers.dev
```

Open the URL, create an account and enter your LeetCode username. The cron job starts on its own.

### Optional: daily e-mail reminders

1. Create a free [Resend](https://resend.com) account and verify a domain you own.
2. `npx wrangler secret put RESEND_API_KEY`
3. In `wrangler.toml`, uncomment the `[vars]` block, then set `REMINDER_FROM` (an address on that domain) and `APP_URL` (your workers.dev URL).
4. `npm run deploy`

Without this, everything else works. The reminder checkbox just explains that e-mail isn't set up yet.

### Custom domain

In the Cloudflare dashboard, open Workers & Pages → leetcode-review → Settings → Domains & Routes.

## How it works

| Part | File |
|---|---|
| Web app (sign in, review queue, settings) | `public/` |
| API, auth, LeetCode sync, cron, e-mails | `src/worker.js` |
| Review intervals and date maths (pure, unit-tested) | `src/schedule.js` |
| LeetCode GraphQL client and request budget | `src/leetcode.js` |
| Password hashing and sessions | `src/auth.js` |
| Database tables | `schema.sql` |

- **Logging.** Every 10 minutes the cron picks the users who were synced longest ago and reads each one's last 20 accepted submissions from LeetCode. Each submission ID is recorded once, so nothing is ever logged twice. Problem titles, numbers and difficulty are cached in a shared table, so each problem is looked up only once, not once per user.
- **New users** only get solves from the day before sign-up onward. A button in Settings imports the last 20.
- **Every change is a single-row update**, guarded by the problem's current due date. A background sync and a click in the app can't overwrite each other.
- **Security.** Passwords use PBKDF2-SHA256 with 100k iterations, the most Workers allows. Session tokens are random and stored only as hashes. The session cookie is HttpOnly, Secure and SameSite=Lax. Requests that change data must be JSON from the app's own origin. Logins are rate-limited per IP and per e-mail address. Problem IDs from LeetCode are validated before use.

## Limits to know about

- **LeetCode has no official API.** This uses the public GraphQL endpoint its own website uses. If LeetCode changes it, or starts blocking Cloudflare's servers, syncing stops. The app then shows "Could not reach LeetCode" and adding by hand still works. Only public data is read, so profiles must be public (the default).
- **Only the last 20 accepted submissions are visible.** Someone solving more than 20 problems within about an hour could have a few missed.
- **The free plan allows 50 outgoing requests per cron run.** At one run every 10 minutes, everyone is synced about hourly up to roughly 1,000 active users. Past that, the paid Workers plan ($5/month) raises the limit a lot.
- **E-mail addresses aren't verified.** Fine for friends and classmates. For a public launch, add e-mail verification and password reset (both easy with Resend).

## Development

```bash
npm test                 # scheduling unit tests
npm run test:e2e         # full end-to-end run: local worker + local D1 + fake LeetCode + fake e-mail (Windows, macOS, Linux)
```

`test/e2e.mjs` starts everything locally and covers sign-up and login, CSRF refusal, auto-logging, de-duplication, reviews, auto-review on re-solve via the cron, reminder e-mails (and that only one goes out per day), manual add with real problem-ID lookup, per-user isolation, account deletion and login throttling, and malformed input.

If Gemini in Antigravity says it couldn't run the end-to-end tests, it usually wasn't allowed to start processes. Allow terminal commands for the workspace, or run `npm run test:e2e` yourself.

## Code review with Gemini in Antigravity

The repo includes review instructions for Antigravity's agent:

| File | What it does |
|---|---|
| `.agents/rules/review-standards.md` | The project's review standards: the invariants that must hold (per-user scoping, no whole-state writes, idempotent sync, local-date handling, security, migrations, tests), plus the known limitations it shouldn't report. Loaded automatically whenever the agent is reviewing. |
| `.agents/skills/code-review/SKILL.md` | The review procedure: work out the scope, run `npm test` and `npm run test:e2e`, check each invariant, prove each finding with a failure scenario, and report in a fixed format, ranked Blocking / Should fix / Minor. |
| `.agents/workflows/review.md` | `/review` slash command that runs the skill. Add a branch, PR or file names to narrow it, e.g. `/review src/worker.js`. |

Open the project folder in Antigravity and type `/review`, or just ask "review my changes". The agent only reports; it changes code only if you then ask it to apply the fixes.
