import { SLUG_RE, isValidTz, localDate, localHour, applyReview, newProblem, solveIsReview, slugFromInput } from './schedule.js';
import { client, Budget, BudgetExhausted } from './leetcode.js';
import { hashPassword, safeEqual, sha256, newToken, readCookie, sessionCookie, SESSION_COOKIE, SESSION_DAYS } from './auth.js';

const now = () => Math.floor(Date.now() / 1000);
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const LC_USER_RE = /^[A-Za-z0-9_.-]{1,40}$/;
const MANUAL_SYNC_COOLDOWN = 60;      // seconds between user-triggered syncs
const AUTO_SYNC_EVERY = 50 * 60;      // background sync each user about hourly
const REMIND_HOUR = 9;                // local time

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function body(req) {
  try { return await req.json(); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

/* ---------------- sessions ---------------- */

async function currentUser(req, env) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(await sha256(token), now()).first();
  return row || null;
}

async function startSession(env, userId) {
  const token = newToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), userId, now() + SESSION_DAYS * 86400).run();
  return sessionCookie(token, SESSION_DAYS * 86400);
}

// 10 attempts per 15 minutes per key
async function throttle(env, key) {
  const t = now(), win = 900;
  const row = await env.DB.prepare('SELECT n, window_start FROM login_attempts WHERE key = ?').bind(key).first();
  if (row && t - row.window_start < win) {
    if (row.n >= 10) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    await env.DB.prepare('UPDATE login_attempts SET n = n + 1 WHERE key = ?').bind(key).run();
  } else {
    await env.DB.prepare('INSERT OR REPLACE INTO login_attempts (key, n, window_start) VALUES (?, 1, ?)').bind(key, t).run();
  }
}

/* ---------------- LeetCode sync ---------------- */

async function questionMeta(env, lc, slug, fallbackTitle) {
  const cached = await env.DB.prepare('SELECT * FROM questions WHERE slug = ?').bind(slug).first();
  if (cached) return cached;
  let q = null;
  try { q = await lc.question(slug); } catch (e) { if (e instanceof BudgetExhausted) throw e; }
  if (q) {
    await env.DB.prepare('INSERT OR REPLACE INTO questions (slug, title, num, diff) VALUES (?, ?, ?, ?)')
      .bind(q.slug, q.title, q.num, q.diff).run();
    return q;
  }
  return { slug, title: fallbackTitle || slug, num: '', diff: '' };
}

async function syncUser(env, user, budget, { all = false } = {}) {
  const lc = client(env, budget);
  const tz = user.tz;
  let added = 0, reviewed = 0, msg, ok = true;
  try {
    const subs = (await lc.recentAccepted(user.lc_username))
      .filter(s => SLUG_RE.test(s.slug) && Number.isFinite(s.ts) && (all || s.ts >= user.sync_floor))
      .sort((a, b) => a.ts - b.ts);

    for (const s of subs) {
      const fresh = await env.DB.prepare('INSERT OR IGNORE INTO seen (user_id, sub_id) VALUES (?, ?)').bind(user.id, s.id).run();
      if (!fresh.meta.changes) continue;
      try {
        const day = localDate(s.ts, tz);
        const p = await env.DB.prepare('SELECT * FROM problems WHERE user_id = ? AND slug = ?').bind(user.id, s.slug).first();
        if (!p) {
          const q = await questionMeta(env, lc, s.slug, s.title);
          const n = newProblem(day);
          const r = await env.DB.prepare(
            'INSERT OR IGNORE INTO problems (user_id, slug, title, num, diff, solved_on, due, stage) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
          ).bind(user.id, s.slug, q.title, q.num, q.diff, n.solved_on, n.due, n.stage).run();
          added += r.meta.changes;
        } else {
          const doneToday = await env.DB.prepare('SELECT 1 FROM reviews WHERE user_id = ? AND slug = ? AND day = ?')
            .bind(user.id, s.slug, day).first();
          if (solveIsReview(p, day, !!doneToday)) {
            const next = applyReview(p, day, true);
            // Guard on the old due date so a concurrent manual review isn't double-applied.
            const [upd] = await env.DB.batch([
              env.DB.prepare('UPDATE problems SET stage = ?, due = ? WHERE user_id = ? AND slug = ? AND due = ?')
                .bind(next.stage, next.due, user.id, s.slug, p.due),
              env.DB.prepare('INSERT INTO reviews (user_id, slug, day, ok, auto, at) SELECT ?, ?, ?, 1, 1, ? WHERE changes() > 0')
                .bind(user.id, s.slug, day, now())
            ]);
            reviewed += upd.meta.changes;
          }
        }
      } catch (e) {
        // Not processed: forget we saw it so the next sync retries.
        await env.DB.prepare('DELETE FROM seen WHERE user_id = ? AND sub_id = ?').bind(user.id, s.id).run();
        throw e;
      }
    }
    const parts = [];
    if (added) parts.push(`${added} new problem${added > 1 ? 's' : ''}`);
    if (reviewed) parts.push(`${reviewed} review${reviewed > 1 ? 's' : ''}`);
    msg = parts.length ? 'Logged ' + parts.join(' and ') : 'Up to date';
  } catch (e) {
    if (e instanceof BudgetExhausted) msg = 'Partly synced; the rest follows shortly';
    else { ok = false; msg = 'Could not reach LeetCode: ' + e.message; }
  }
  await env.DB.prepare('UPDATE users SET last_sync_at = ?, last_sync_ok = ?, last_sync_msg = ? WHERE id = ?')
    .bind(now(), ok ? 1 : 0, msg, user.id).run();
  return { ok, msg, added, reviewed };
}

/* ---------------- reminders ---------------- */

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function sendReminders(env, budget) {
  if (!env.RESEND_API_KEY || !env.REMINDER_FROM) return 0;
  const t = now();
  const { results: users } = await env.DB.prepare('SELECT id, email, tz, last_reminded FROM users WHERE remind = 1').all();
  let sent = 0;
  for (const u of users) {
    if (budget.left < 1) break;
    const day = localDate(t, u.tz);
    if (u.last_reminded === day || localHour(t, u.tz) < REMIND_HOUR) continue;
    const { results: due } = await env.DB.prepare(
      'SELECT slug, title, diff, due FROM problems WHERE user_id = ? AND due <= ? ORDER BY due LIMIT 50'
    ).bind(u.id, day).all();
    // Mark first so a failed or slow send never e-mails twice in one day.
    await env.DB.prepare('UPDATE users SET last_reminded = ? WHERE id = ?').bind(day, u.id).run();
    if (!due.length) continue;
    const list = due.map(p => `<li><a href="https://leetcode.com/problems/${escHtml(p.slug)}/">${escHtml(p.title)}</a>${p.diff ? ' · ' + escHtml(p.diff) : ''}</li>`).join('');
    const appLink = env.APP_URL ? `<p><a href="${escHtml(env.APP_URL)}">Open your review list</a> to mark them.</p>` : '';
    budget.take();
    try {
      const r = await fetch(env.RESEND_API_URL || 'https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: env.REMINDER_FROM, to: u.email,
          subject: `${due.length} LeetCode problem${due.length > 1 ? 's' : ''} to review today`,
          html: `<p>Due for review today:</p><ul>${list}</ul>${appLink}<p style="color:#888;font-size:12px">Turn reminders off in the app's settings.</p>`
        })
      });
      if (r.ok) sent++;
    } catch { /* skip; tomorrow's reminder still goes out */ }
  }
  return sent;
}

/* ---------------- API ---------------- */

function publicUser(u, env) {
  return {
    email: u.email, lc_username: u.lc_username || '', tz: u.tz, remind: !!u.remind,
    emailReminders: !!(env.RESEND_API_KEY && env.REMINDER_FROM),
    sync: { at: u.last_sync_at, ok: !!u.last_sync_ok, msg: u.last_sync_msg },
    today: localDate(now(), u.tz)
  };
}

async function listProblems(env, user) {
  const today = localDate(now(), user.tz);
  const { results } = await env.DB.prepare(`
    SELECT p.slug, p.title, p.num, p.diff, p.notes, p.solved_on, p.due, p.stage,
      (SELECT COUNT(*) FROM reviews r WHERE r.user_id = p.user_id AND r.slug = p.slug) AS reviews,
      (SELECT COUNT(*) FROM reviews r WHERE r.user_id = p.user_id AND r.slug = p.slug AND r.ok = 1) AS reviews_ok,
      EXISTS (SELECT 1 FROM reviews r WHERE r.user_id = p.user_id AND r.slug = p.slug AND r.day = ?) AS reviewed_today
    FROM problems p WHERE p.user_id = ? ORDER BY p.due, p.title`).bind(today, user.id).all();
  return { today, problems: results };
}

async function getProblem(env, user, slug) {
  if (!SLUG_RE.test(slug)) throw new HttpError(400, 'Bad problem id');
  const p = await env.DB.prepare('SELECT * FROM problems WHERE user_id = ? AND slug = ?').bind(user.id, slug).first();
  if (!p) throw new HttpError(404, 'Not found');
  return p;
}

async function api(req, env, url) {
  const path = url.pathname, method = req.method;

  // CSRF: state-changing calls must be JSON from our own origin.
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'Cross-site request refused');
    if (!(req.headers.get('Content-Type') || '').startsWith('application/json')) throw new HttpError(415, 'Expected JSON');
  }

  if (path === '/api/signup' && method === 'POST') {
    const { email, password, tz } = await body(req);
    if (!EMAIL_RE.test(email || '')) throw new HttpError(400, 'Enter a valid e-mail address.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, 'Password must be at least 8 characters.');
    await throttle(env, 'ip:' + (req.headers.get('CF-Connecting-IP') || 'local'));
    const { hash, salt } = await hashPassword(password);
    const t = now();
    const r = await env.DB.prepare(
      'INSERT OR IGNORE INTO users (email, pass_hash, pass_salt, tz, created_at, sync_floor) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(email.trim(), hash, salt, isValidTz(tz) ? tz : 'UTC', t, t - 86400).run();
    if (!r.meta.changes) throw new HttpError(409, 'An account with that e-mail already exists. Sign in instead.');
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, r.meta.last_row_id) });
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await body(req);
    const email = String(b.email || '').trim(), password = b.password;
    await throttle(env, 'ip:' + (req.headers.get('CF-Connecting-IP') || 'local'));
    await throttle(env, 'email:' + email.toLowerCase());
    const u = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
    const { hash } = await hashPassword(String(password || ''), u ? u.pass_salt : undefined);
    if (!u || !safeEqual(hash, u.pass_hash)) throw new HttpError(401, 'Wrong e-mail or password.');
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(env, u.id) });
  }

  if (path === '/api/logout' && method === 'POST') {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }

  const user = await currentUser(req, env);
  if (!user) throw new HttpError(401, 'Sign in first.');

  if (path === '/api/me' && method === 'GET') return json(publicUser(user, env));

  if (path === '/api/settings' && method === 'PUT') {
    const b = await body(req);
    const sets = [], vals = [];
    let resync = false;
    if ('tz' in b) {
      if (!isValidTz(b.tz)) throw new HttpError(400, 'Unknown time zone');
      sets.push('tz = ?'); vals.push(b.tz);
    }
    if ('remind' in b) { sets.push('remind = ?'); vals.push(b.remind ? 1 : 0); }
    if ('lc_username' in b) {
      const name = String(b.lc_username || '').trim();
      if (name && !LC_USER_RE.test(name)) throw new HttpError(400, 'That doesn’t look like a LeetCode username.');
      if (name && name !== user.lc_username) {
        let exists = true;
        try { exists = await client(env, new Budget(1)).userExists(name); } catch { /* LeetCode unreachable: accept and let sync report */ }
        if (!exists) throw new HttpError(400, `No LeetCode user called “${name}”.`);
        sets.push('lc_username = ?', 'sync_floor = ?', 'last_sync_at = 0'); vals.push(name, now() - 86400);
        resync = true;
      } else if (!name) { sets.push('lc_username = NULL'); }
    }
    if (sets.length) await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, user.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    if (resync) await syncUser(env, fresh, new Budget(40));
    return json(publicUser(await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first(), env));
  }

  if (path === '/api/sync' && method === 'POST') {
    const { all } = await body(req);
    if (!user.lc_username) throw new HttpError(400, 'Add your LeetCode username in Settings first.');
    if (!all && now() - user.last_sync_at < MANUAL_SYNC_COOLDOWN) return json({ ok: true, msg: user.last_sync_msg, cooldown: true });
    return json(await syncUser(env, user, new Budget(40), { all: !!all }));
  }

  if (path === '/api/problems' && method === 'GET') return json(await listProblems(env, user));

  if (path === '/api/problems' && method === 'POST') {
    const { input, notes } = await body(req);
    const guess = slugFromInput(input);
    if (!guess) throw new HttpError(400, 'Type a problem name or paste its LeetCode link.');
    const lc = client(env, new Budget(3));
    let q = null;
    try {
      if (SLUG_RE.test(guess)) q = (await env.DB.prepare('SELECT * FROM questions WHERE slug = ?').bind(guess).first()) || await lc.question(guess);
      if (!q) q = await lc.search(String(input).replace(/^\s*#?\d+[.)]\s*/, '').trim());
    } catch { /* fall through */ }
    if (!q || !SLUG_RE.test(q.slug)) throw new HttpError(404, 'Couldn’t find that problem on LeetCode. Paste its link instead.');
    await env.DB.prepare('INSERT OR REPLACE INTO questions (slug, title, num, diff) VALUES (?, ?, ?, ?)').bind(q.slug, q.title, q.num, q.diff).run();
    const n = newProblem(localDate(now(), user.tz));
    await env.DB.prepare(`
      INSERT INTO problems (user_id, slug, title, num, diff, notes, solved_on, due, stage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT (user_id, slug) DO UPDATE SET solved_on = excluded.solved_on, due = excluded.due, stage = 0,
        notes = CASE WHEN excluded.notes <> '' THEN excluded.notes ELSE problems.notes END`)
      .bind(user.id, q.slug, q.title, q.num, q.diff, String(notes || '').slice(0, 4000), n.solved_on, n.due).run();
    return json({ ok: true, slug: q.slug, title: q.title });
  }

  const m = path.match(/^\/api\/problems\/([^/]+)(\/review)?$/);
  if (m) {
    let slug;
    try { slug = decodeURIComponent(m[1]); } catch { throw new HttpError(400, 'Bad problem id'); }
    const p = await getProblem(env, user, slug);
    if (m[2] && method === 'POST') {
      const { ok } = await body(req);
      const day = localDate(now(), user.tz);
      const next = applyReview(p, day, !!ok);
      const [upd] = await env.DB.batch([
        env.DB.prepare('UPDATE problems SET stage = ?, due = ? WHERE user_id = ? AND slug = ? AND due = ?')
          .bind(next.stage, next.due, user.id, slug, p.due),
        env.DB.prepare('INSERT INTO reviews (user_id, slug, day, ok, auto, at) SELECT ?, ?, ?, ?, 0, ? WHERE changes() > 0')
          .bind(user.id, slug, day, ok ? 1 : 0, now())
      ]);
      if (!upd.meta.changes) throw new HttpError(409, 'This problem changed in the meantime. Refresh and try again.');
      return json({ ok: true, ...next });
    }
    if (!m[2] && method === 'PATCH') {
      const { notes } = await body(req);
      await env.DB.prepare('UPDATE problems SET notes = ? WHERE user_id = ? AND slug = ?').bind(String(notes || '').slice(0, 4000), user.id, slug).run();
      return json({ ok: true });
    }
    if (!m[2] && method === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM problems WHERE user_id = ? AND slug = ?').bind(user.id, slug),
        env.DB.prepare('DELETE FROM reviews WHERE user_id = ? AND slug = ?').bind(user.id, slug)
      ]);
      return json({ ok: true });
    }
  }

  if (path === '/api/export' && method === 'GET') {
    const { results: problems } = await env.DB.prepare('SELECT slug, title, num, diff, notes, solved_on, due, stage FROM problems WHERE user_id = ?').bind(user.id).all();
    const { results: reviews } = await env.DB.prepare('SELECT slug, day, ok, auto FROM reviews WHERE user_id = ? ORDER BY at').bind(user.id).all();
    return json({ exported_at: new Date().toISOString(), lc_username: user.lc_username, problems, reviews }, 200,
      { 'Content-Disposition': 'attachment; filename="leetcode-review-export.json"' });
  }

  if (path === '/api/account' && method === 'DELETE') {
    const { password } = await body(req);
    const { hash } = await hashPassword(String(password || ''), user.pass_salt);
    if (!safeEqual(hash, user.pass_hash)) throw new HttpError(401, 'Wrong password.');
    await env.DB.batch(['reviews', 'problems', 'seen', 'sessions'].map(t =>
      env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id)).concat([
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)]));
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }

  throw new HttpError(404, 'Not found');
}

/* ---------------- entry points ---------------- */

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    try {
      return await api(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong.' }, 500);
    }
  },

  async scheduled(_event, env) {
    {
      const budget = new Budget(45);
      const t = now();
      // Sync the users who've waited longest, as far as the request budget allows.
      const { results: users } = await env.DB.prepare(
        'SELECT * FROM users WHERE lc_username IS NOT NULL AND last_sync_at < ? ORDER BY last_sync_at LIMIT 40'
      ).bind(t - AUTO_SYNC_EVERY).all();
      for (const u of users) {
        if (budget.left < 12) break; // keep room for reminder e-mails
        await syncUser(env, u, budget);
      }
      await sendReminders(env, budget);
      // housekeeping
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(t),
        env.DB.prepare('DELETE FROM login_attempts WHERE window_start < ?').bind(t - 3600)
      ]);
    }
  }
};
