// End-to-end test: local worker + local D1 + fake LeetCode + fake e-mail.
// Works on Windows, macOS and Linux:  npm run test:e2e
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startMock } from './mock-leetcode.mjs';
import { localDate, localHour, addDays } from '../src/schedule.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8787, MOCK_PORT = 8799, B = `http://127.0.0.1:${PORT}`;
const WIN = process.platform === 'win32';
process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1,localhost';

let pass = 0, fail = 0;
function expect(name, got, test) {
  const text = typeof got === 'string' ? got : JSON.stringify(got);
  const ok = test instanceof RegExp ? test.test(text) : typeof test === 'function' ? test(got) : text.includes(test);
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + '\n       got: ' + text.slice(0, 600)); }
}
const section = s => console.log(s);

// On Windows npx is a .cmd file, which needs a shell; quote arguments so SQL with spaces stays one argument.
const winQuote = a => /[\s"]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a;
function wrangler(args, opts = {}) {
  const full = ['wrangler', ...args];
  return spawnSync('npx', WIN ? full.map(winQuote) : full, { cwd: ROOT, shell: WIN, encoding: 'utf8', ...opts });
}
const sql = cmd => {
  const r = wrangler(['d1', 'execute', 'leetcode-review', '--local', '--command', cmd]);
  if (r.status !== 0) throw new Error('SQL failed: ' + cmd + '\n' + r.stderr);
};

async function call(method, p, body, cookie = '', extra = {}) {
  const headers = { 'Content-Type': 'application/json', ...extra };
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(B + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, json, text, headers: r.headers };
}
const cookieFrom = r => (r.headers.get('set-cookie') || '').split(';')[0];
const runCron = () => fetch(`${B}/cdn-cgi/local/explorer/api/local/scheduled?worker=leetcode-review`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cron: '*/10 * * * *' })
}).then(r => r.text());

/* ---------- setup ---------- */
const TZ = 'Asia/Kolkata';
const NOW = Math.floor(Date.now() / 1000);
const TODAY = localDate(NOW, TZ);

rmSync(path.join(ROOT, '.wrangler', 'state'), { recursive: true, force: true });
const init = wrangler(['d1', 'execute', 'leetcode-review', '--local', '--file=schema.sql']);
if (init.status !== 0) { console.error('Could not create the local database:\n' + init.stderr); process.exit(1); }

writeFileSync(path.join(ROOT, '.dev.vars'), [
  `LEETCODE_GRAPHQL="http://127.0.0.1:${MOCK_PORT}/graphql"`,
  `RESEND_API_URL="http://127.0.0.1:${MOCK_PORT}/emails"`,
  'RESEND_API_KEY="test"',
  'REMINDER_FROM="Test <t@example.com>"',
  'APP_URL="https://example.com"'
].join('\n'));

// Refuse to run against a server that's already there (e.g. one left over from an aborted run).
if (await fetch(B + '/').then(() => true, () => false)) {
  console.error(`Port ${PORT} is already in use. Stop the other \`wrangler dev\` and run again.`);
  process.exit(1);
}
const { server: mockServer, state: mock } = await startMock(MOCK_PORT);
// Own process group (non-Windows) so cleanup stops wrangler and workerd, not just npx.
const dev = spawn('npx', ['wrangler', 'dev', '--ip', '127.0.0.1', '--port', String(PORT)],
  { cwd: ROOT, shell: WIN, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
let devLog = '';
dev.stdout.on('data', d => devLog += d); dev.stderr.on('data', d => devLog += d);

function cleanup() {
  try { if (WIN) spawnSync('taskkill', ['/pid', String(dev.pid), '/T', '/F']); else process.kill(-dev.pid, 'SIGTERM'); } catch {}
  mockServer.close();
  rmSync(path.join(ROOT, '.dev.vars'), { force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

let up = false;
for (let i = 0; i < 90 && !up; i++) {
  try { await fetch(B + '/'); up = true; } catch { await new Promise(r => setTimeout(r, 1000)); }
}
if (!up) { console.error('Local worker did not start. Log:\n' + devLog); process.exit(1); }

/* ---------- tests ---------- */
section('auth');
expect('frontend served', (await fetch(B + '/').then(r => r.text())), 'LeetCode review');
expect('api needs login', (await call('GET', '/api/me')).text, 'Sign in first');
expect('short password refused', (await call('POST', '/api/signup', { email: 'a@x.com', password: 'short' })).text, 'at least 8');
const su = await call('POST', '/api/signup', { email: 'a@x.com', password: 'hunter2hunter2', tz: TZ });
expect('signup sets secure httponly cookie', su.headers.get('set-cookie') || '', 'HttpOnly; Secure; SameSite=Lax');
const C = cookieFrom(su);
expect('duplicate signup refused (case-insensitive)', (await call('POST', '/api/signup', { email: 'A@x.com', password: 'hunter2hunter2' })).text, 'already exists');
expect('signup without tz falls back to UTC', (await call('POST', '/api/signup', { email: 'notz@x.com', password: 'hunter2hunter2' })).status, s => s === 200);
expect('me works', (await call('GET', '/api/me', undefined, C)).text, `"tz":"${TZ}"`);
expect('wrong password refused', (await call('POST', '/api/login', { email: 'a@x.com', password: 'nope-nope-nope' })).text, 'Wrong e-mail or password');
expect('login with padded e-mail works', (await call('POST', '/api/login', { email: '  a@x.com ', password: 'hunter2hunter2' })).status, s => s === 200);
expect('cross-site POST refused', (await call('POST', '/api/sync', {}, C, { Origin: 'https://evil.example' })).text, 'Cross-site');
expect('form-encoded POST refused', await fetch(B + '/api/sync', { method: 'POST', headers: { Cookie: C, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=1' }).then(r => r.text()), 'Expected JSON');
expect('malformed URL encoding is a 400, not a 500', (await call('DELETE', '/api/problems/%E0%A4%A', {}, C)).status, s => s === 400);

section('leetcode connect + auto logging');
expect('unknown LeetCode user refused', (await call('PUT', '/api/settings', { lc_username: 'nobody' }, C)).text, 'No LeetCode user');
mock.subs = [
  { id: '100', title: 'Old One', titleSlug: 'old-one', timestamp: String(NOW - 10 * 86400) },
  { id: '101', title: 'Two Sum', titleSlug: 'two-sum', timestamp: String(NOW - 600) },
  { id: '102', title: 'Evil', titleSlug: '__proto__', timestamp: String(NOW - 500) }
];
expect('connect syncs recent solve only', (await call('PUT', '/api/settings', { lc_username: 'alice' }, C)).text, 'Logged 1 new problem');
let P = (await call('GET', '/api/problems', undefined, C)).json;
const find = slug => P.problems.find(p => p.slug === slug);
expect('two-sum logged with metadata', find('two-sum'), p => p && p.title === 'Two Sum' && p.num === '1' && p.diff === 'Easy');
expect('due tomorrow in the user’s time zone', find('two-sum')?.due, d => d === addDays(TODAY, 1));
expect('old + invalid slugs skipped', P.problems.map(p => p.slug), s => s.length === 1);
expect('manual sync cooldown', (await call('POST', '/api/sync', {}, C)).text, '"cooldown":true');
expect('import last 20 pulls older solve', (await call('POST', '/api/sync', { all: true }, C)).text, 'Logged 1 new problem');
sql('UPDATE users SET last_sync_at = 0');
expect('re-sync logs nothing twice', (await call('POST', '/api/sync', {}, C)).text, 'Up to date');

section('reviews');
expect('review on unknown problem refused', (await call('POST', '/api/problems/nope/review', { ok: true }, C)).text, 'Not found');
sql(`UPDATE problems SET due = '${TODAY}', solved_on = '2026-01-01' WHERE slug = 'two-sum'`);
expect('Got it -> 3 days', (await call('POST', '/api/problems/two-sum/review', { ok: true }, C)).json?.due, d => d === addDays(TODAY, 3));
expect('notes saved', (await call('PATCH', '/api/problems/two-sum', { notes: 'hashmap <b>x</b>' }, C)).text, '"ok":true');
expect('notes returned raw for client-side escaping', (await call('GET', '/api/problems', undefined, C)).text, 'hashmap <b>x</b>');

section('re-solve on LeetCode counts as a review (background cron)');
sql(`UPDATE problems SET due = '${TODAY}' WHERE slug = 'old-one'`);
sql('UPDATE users SET last_sync_at = 0');
mock.subs = [{ id: '200', title: 'Old One', titleSlug: 'old-one', timestamp: String(NOW) }];
expect('cron handler ran ok', await runCron(), '"outcome":"ok"');
P = (await call('GET', '/api/problems', undefined, C)).json;
expect('cron auto-reviewed old-one', find('old-one'), p => p && p.stage === 1 && p.due === addDays(TODAY, 3));
const exp = (await call('GET', '/api/export', undefined, C)).json;
expect('auto review recorded', exp.reviews, r => r.some(x => x.slug === 'old-one' && x.day === TODAY && x.ok === 1 && x.auto === 1));

section('reminder e-mails');
sql(`UPDATE users SET last_reminded = '', tz = '${TZ}'`);
sql(`UPDATE problems SET due = '${TODAY}' WHERE slug = 'two-sum'`);
mock.emails.length = 0;
await runCron(); await runCron();
const mine = mock.emails.filter(e => e.to === 'a@x.com');
if (localHour(NOW, TZ) >= 9) {
  expect('one reminder sent, not two', mine.length, n => n === 1);
  expect('reminder lists due problem', mine[0]?.html || '', 'two-sum');
} else {
  expect('no reminder before 9 AM', mine.length, n => n === 0);
}
expect('me reports e-mail enabled', (await call('GET', '/api/me', undefined, C)).text, '"emailReminders":true');

section('manual add resolves the real problem id');
expect('title search finds powx-n', (await call('POST', '/api/problems', { input: 'Pow(x, n)' }, C)).text, '"slug":"powx-n"');
expect('unknown problem refused', (await call('POST', '/api/problems', { input: 'Definitely Not A Problem' }, C)).text, 'Couldn');

section('isolation + delete');
const C2 = cookieFrom(await call('POST', '/api/signup', { email: 'b@x.com', password: 'hunter2hunter2' }));
expect('other user sees nothing', (await call('GET', '/api/problems', undefined, C2)).json?.problems, p => Array.isArray(p) && p.length === 0);
expect('other user can’t touch my problem', (await call('DELETE', '/api/problems/two-sum', {}, C2)).text, 'Not found');
expect('delete needs password', (await call('DELETE', '/api/account', { password: 'x' }, C)).text, 'Wrong password');
expect('delete account', (await call('DELETE', '/api/account', { password: 'hunter2hunter2' }, C)).text, '"ok":true');
expect('session gone after delete', (await call('GET', '/api/me', undefined, C)).text, 'Sign in first');

section('login throttling');
// Each attempt comes from a different IP, so only the per-e-mail limit can trip.
const ip = i => ({ 'CF-Connecting-IP': '10.0.0.' + i });
for (let i = 0; i < 10; i++) await call('POST', '/api/login', { email: 'z@x.com', password: 'wrongwrong' }, '', ip(i));
expect('11th attempt on one e-mail throttled', (await call('POST', '/api/login', { email: 'z@x.com', password: 'wrongwrong' }, '', ip(50))).text, 'Too many attempts');
expect('padded / capitalised e-mail shares that throttle', (await call('POST', '/api/login', { email: ' Z@x.com ', password: 'wrongwrong' }, '', ip(51))).text, 'Too many attempts');
expect('a different e-mail from a fresh IP is not throttled', (await call('POST', '/api/login', { email: 'y@x.com', password: 'wrongwrong' }, '', ip(52))).text, 'Wrong e-mail or password');

console.log(`\npassed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
