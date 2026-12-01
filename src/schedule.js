// Pure scheduling logic, shared by the server and the tests.

export const INTERVALS = [1, 3, 7, 14, 30, 60];
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

// Local calendar date (YYYY-MM-DD) for a unix-seconds time in a time zone.
export function localDate(tsSeconds, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(tsSeconds * 1000));
}

export function localHour(tsSeconds, tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' })
    .format(new Date(tsSeconds * 1000)));
}

export function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export const intervalFor = stage => INTERVALS[Math.max(0, Math.min(stage, INTERVALS.length - 1))];

// A fresh solve: due tomorrow.
export function newProblem(day) {
  return { solved_on: day, due: addDays(day, 1), stage: 0 };
}

// A review. "Got it" moves one interval further out; "Struggled" steps back one
// interval (not all the way to the start) and comes back tomorrow.
export function applyReview(p, day, ok) {
  const stage = ok ? Math.min(p.stage + 1, INTERVALS.length - 1) : Math.max(p.stage - 1, 0);
  return { stage, due: addDays(day, ok ? intervalFor(stage) : 1) };
}

// What a LeetCode Accepted on `day` means for an already-tracked problem.
// Only a re-solve on or after the due date counts as a review; earlier re-solves
// don't move the schedule.
export function solveIsReview(p, day, reviewedToday) {
  return day >= p.due && day > p.solved_on && !reviewedToday;
}

// Turn what someone typed into a LeetCode slug guess: accepts a URL, a slug, or a title.
export function slugFromInput(raw) {
  raw = String(raw || '').trim();
  const m = raw.match(/leetcode\.(?:com|cn)\/problems\/([a-z0-9-]+)/i);
  if (m) return m[1].toLowerCase();
  const title = raw.replace(/^\s*#?\d+[.)]\s*/, '').trim();
  return title.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
