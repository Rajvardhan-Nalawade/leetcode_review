{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const INTERVALS = [1, 3, 7, 14, 30, 60];
const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

let me = null, problems = [], today = '', signup = false;

async function api(path, method = 'GET', data) {
  const opt = { method, headers: {} };
  if (data !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(data); }
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login' && path !== '/api/account') { showAuth(); throw new Error(j.error || 'Signed out'); }
  if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
  return j;
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 3500);
}

/* ---------- dates ---------- */
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
function nice(s) {
  if (!s) return '';
  if (s === today) return 'today';
  if (s === addDays(today, 1)) return 'tomorrow';
  if (s === addDays(today, -1)) return 'yesterday';
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
function ago(t) {
  if (!t) return 'never';
  const m = Math.round((Date.now() / 1000 - t) / 60);
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
}

/* ---------- auth ---------- */
function showAuth() { $('app').hidden = true; $('auth').hidden = false; $('aEmail').focus(); }
function setMode(isSignup) {
  signup = isSignup;
  $('aSubmit').textContent = signup ? 'Create account' : 'Sign in';
  $('aSwitchText').textContent = signup ? 'Already have an account?' : 'New here?';
  $('aSwitch').textContent = signup ? 'Sign in' : 'Create an account';
  $('aPass').autocomplete = signup ? 'new-password' : 'current-password';
  $('aErr').textContent = '';
}
$('aSwitch').addEventListener('click', () => setMode(!signup));
$('authForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('aErr').textContent = ''; $('aSubmit').disabled = true;
  try {
    await api(signup ? '/api/signup' : '/api/login', 'POST', { email: $('aEmail').value, password: $('aPass').value, tz: deviceTz });
    $('aPass').value = '';
    await boot();
  } catch (err) { $('aErr').textContent = err.message; }
  $('aSubmit').disabled = false;
});
$('logout').addEventListener('click', async () => { await api('/api/logout', 'POST', {}).catch(() => {}); me = null; showAuth(); });

/* ---------- data ---------- */
async function refresh() {
  const [u, p] = await Promise.all([api('/api/me'), api('/api/problems')]);
  me = u; problems = p.problems; today = p.today;
  render();
}

async function boot() {
  try { await refresh(); } catch { return; }
  $('auth').hidden = true; $('app').hidden = false;
  // Keep the stored time zone in step with the device on first use.
  if (me.tz === 'UTC' && deviceTz !== 'UTC') { me = await api('/api/settings', 'PUT', { tz: deviceTz }); render(); }
}

/* ---------- actions ---------- */
async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg); }
  catch (e) { toast(e.message); }
  await refresh().catch(() => {});
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const slug = b.dataset.slug, p = problems.find(x => x.slug === slug);
  b.disabled = true;
  if (b.dataset.act === 'ok') act(() => api(`/api/problems/${encodeURIComponent(slug)}/review`, 'POST', { ok: true }), r => `Next review ${nice(r.due)}`);
  if (b.dataset.act === 'bad') act(() => api(`/api/problems/${encodeURIComponent(slug)}/review`, 'POST', { ok: false }), 'Back tomorrow');
  if (b.dataset.act === 'del') act(() => api(`/api/problems/${encodeURIComponent(slug)}`, 'DELETE', {}), `Removed ${p ? p.title : ''}`);
});

document.addEventListener('change', e => {
  const t = e.target.closest('textarea[data-note]'); if (!t) return;
  api(`/api/problems/${encodeURIComponent(t.dataset.note)}`, 'PATCH', { notes: t.value })
    .then(() => { const p = problems.find(x => x.slug === t.dataset.note); if (p) p.notes = t.value; toast('Note saved'); })
    .catch(err => toast(err.message));
});

$('add').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('fTitle').value, notes = $('fNote').value;
  act(async () => { const r = await api('/api/problems', 'POST', { input, notes }); $('fTitle').value = ''; $('fNote').value = ''; return r; },
    r => `Added ${r.title} — due tomorrow`);
});

async function saveUsername(value, errEl) {
  if (errEl) errEl.textContent = '';
  try {
    toast('Checking LeetCode…');
    me = await api('/api/settings', 'PUT', { lc_username: value.trim() });
    toast(me.sync.msg || 'Connected');
  } catch (e) { if (errEl) errEl.textContent = e.message; else toast(e.message); }
  await refresh().catch(() => {});
}
$('setupSave').addEventListener('click', () => saveUsername($('setupUser').value, $('setupErr')));
$('sUserSave').addEventListener('click', () => saveUsername($('sUser').value));

$('syncNow').addEventListener('click', () => act(() => api('/api/sync', 'POST', {}), r => r.cooldown ? 'Checked under a minute ago' : r.msg));
$('importAll').addEventListener('click', () => act(() => api('/api/sync', 'POST', { all: true }), r => r.msg));
$('sRemind').addEventListener('change', () => act(() => api('/api/settings', 'PUT', { remind: $('sRemind').checked }), 'Saved'));
$('sTzFix').addEventListener('click', () => act(() => api('/api/settings', 'PUT', { tz: deviceTz }), 'Time zone updated'));
$('search').addEventListener('input', render);

$('export').addEventListener('click', async () => {
  try {
    const data = await api('/api/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'leetcode-review-export.json' });
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  } catch (e) { toast(e.message); }
});

$('delAcct').addEventListener('click', async () => {
  try { await api('/api/account', 'DELETE', { password: $('delPass').value }); me = null; showAuth(); toast('Account deleted'); }
  catch (e) { toast(e.message); }
});

/* ---------- render ---------- */
const link = p => `<a href="https://leetcode.com/problems/${esc(p.slug)}/" target="_blank" rel="noopener">${esc(p.title)}</a>`;
const tag = p => p.diff ? `<span class="tag ${esc(p.diff)}">${esc(p.diff)}</span>` : '';

function render() {
  if (!me) return;
  $('whoEmail').textContent = me.email;
  $('setup').hidden = !!me.lc_username;
  if (document.activeElement !== $('sUser')) $('sUser').value = me.lc_username;
  $('sRemind').checked = me.remind;
  $('sRemind').disabled = !me.emailReminders;
  $('sRemindText').textContent = me.emailReminders ? 'E-mail me at 9 AM when reviews are due' : 'E-mail reminders aren’t set up on this server yet';
  $('sTz').textContent = me.tz;
  $('sTzFix').hidden = me.tz === deviceTz;
  $('syncNow').hidden = !me.lc_username;
  $('status').textContent = me.lc_username ? `LeetCode (${me.lc_username}) checked ${ago(me.sync.at)}${me.sync.msg ? ' · ' + me.sync.msg : ''}` : '';
  $('status').className = 'status' + (me.sync.ok ? '' : ' bad');

  const due = problems.filter(p => p.due <= today);
  const up = problems.filter(p => p.due > today);
  const doneToday = problems.filter(p => p.reviewed_today).length;
  $('stats').innerHTML = `<span><b>${due.length}</b>due now</span><span><b>${doneToday}</b>reviewed today</span><span><b>${problems.length}</b>tracked</span>`;
  $('qh').textContent = due.length ? `Due for review (${due.length})` : 'Due for review';

  // Don't wipe a note someone is typing.
  const typing = document.activeElement && document.activeElement.matches('textarea[data-note]') ? document.activeElement.dataset.note : null;
  const open = new Set([...document.querySelectorAll('details[data-slug][open]')].map(d => d.dataset.slug));
  if (!typing) {
    $('queue').innerHTML = due.length ? due.map(p => `
      <article class="qc">
        <div>
          <h3>${p.num ? '<span class="mono">#' + esc(p.num) + '</span> ' : ''}${link(p)}</h3>
          <div class="meta">${tag(p)}<span>solved ${esc(nice(p.solved_on))}</span>
            <span>${p.reviews} review${p.reviews === 1 ? '' : 's'}</span>
            ${p.due < today ? `<span class="over">overdue since ${esc(nice(p.due))}</span>` : ''}</div>
          <details data-slug="${esc(p.slug)}"${open.has(p.slug) ? ' open' : ''}><summary>${p.notes ? 'Show my note' : 'Add a note'}</summary>
            <textarea data-note="${esc(p.slug)}" placeholder="Key idea, pattern, gotcha…">${esc(p.notes)}</textarea></details>
        </div>
        <div class="acts">
          <button class="ok" data-act="ok" data-slug="${esc(p.slug)}">Got it</button>
          <button data-act="bad" data-slug="${esc(p.slug)}">Struggled</button>
        </div>
      </article>`).join('') :
      `<div class="empty"><b>${problems.length ? 'All caught up' : 'Nothing to review yet'}</b>${
        problems.length ? 'Next review ' + esc(nice(up[0] && up[0].due)) + '.' : 'Solve something on leetcode.com — it shows up here tomorrow.'}</div>`;
  }

  $('upcoming').innerHTML = up.length ? `<table class="stack"><thead><tr><th>Problem</th><th>Difficulty</th><th>Next review</th><th>Interval</th></tr></thead><tbody>${
    up.slice(0, 15).map(p => { const iv = INTERVALS[p.stage] || 60;
      return `<tr><td>${link(p)}</td><td>${tag(p)}</td><td class="n">${esc(nice(p.due))}</td><td class="n">${iv} day${iv > 1 ? 's' : ''}</td></tr>`; }).join('')
  }</tbody></table>${up.length > 15 ? `<p class="hint">+ ${up.length - 15} more</p>` : ''}` : '<p class="sub">Nothing scheduled.</p>';

  const q = $('search').value.trim().toLowerCase();
  const all = problems.filter(p => !q || (p.title + ' ' + p.notes + ' ' + p.num).toLowerCase().includes(q))
    .slice().sort((a, b) => b.solved_on.localeCompare(a.solved_on));
  $('all').innerHTML = all.length ? `<table class="stack"><thead><tr><th>Problem</th><th>Difficulty</th><th>Solved</th><th>Reviews</th><th>Note</th><th></th></tr></thead><tbody>${
    all.map(p => `<tr><td>${link(p)}</td><td>${tag(p)}</td><td class="n">${esc(nice(p.solved_on))}</td><td class="n">${p.reviews ? p.reviews_ok + '/' + p.reviews + ' got it' : '—'}</td><td class="note">${esc(p.notes)}</td><td><button class="x" data-act="del" data-slug="${esc(p.slug)}" aria-label="Remove ${esc(p.title)}">Remove</button></td></tr>`).join('')
  }</tbody></table>` : `<p class="sub">${q ? 'No matches.' : 'Problems you solve will be listed here.'}</p>`;
}

// Label table cells so rows can stack on phones.
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    c.dataset.l = c.closest('table').rows[0].cells[c.cellIndex]?.textContent || '';
  }
}).observe(document.body, { childList: true, subtree: true });

// Pick up background syncs while the tab is open.
setInterval(() => { if (me && document.visibilityState === 'visible') refresh().catch(() => {}); }, 120000);
document.addEventListener('visibilitychange', () => { if (me && document.visibilityState === 'visible') refresh().catch(() => {}); });

setMode(false);
boot().then(() => { if (!me) showAuth(); });
}
