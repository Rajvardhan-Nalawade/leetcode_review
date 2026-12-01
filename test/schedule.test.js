import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, localDate, localHour, applyReview, newProblem, solveIsReview, slugFromInput, SLUG_RE, isValidTz } from '../src/schedule.js';

test('addDays crosses months and years', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('localDate respects the user time zone', () => {
  const ts = Date.UTC(2026, 10, 30, 20, 0) / 1000; // 20:00 UTC = 01:30 next day in India
  assert.equal(localDate(ts, 'UTC'), '2026-11-30');
  assert.equal(localDate(ts, 'Asia/Kolkata'), '2026-12-01');
  assert.equal(localDate(ts, 'America/Los_Angeles'), '2026-11-30');
  assert.equal(localHour(ts, 'Asia/Kolkata'), 1);
});

test('new solve is due tomorrow', () => {
  assert.deepEqual(newProblem('2026-11-30'), { solved_on: '2026-11-30', due: '2026-12-01', stage: 0 });
});

test('Got it walks up the intervals and caps at 60 days', () => {
  let p = { stage: 0 };
  const dues = [];
  for (let i = 0; i < 7; i++) { p = applyReview(p, '2026-01-01', true); dues.push(p.due); }
  assert.deepEqual(dues, ['2026-01-04', '2026-01-08', '2026-01-15', '2026-01-31', '2026-03-02', '2026-03-02', '2026-03-02']);
});

test('Struggled steps back one interval and returns tomorrow', () => {
  assert.deepEqual(applyReview({ stage: 3 }, '2026-01-01', false), { stage: 2, due: '2026-01-02' });
  assert.deepEqual(applyReview({ stage: 0 }, '2026-01-01', false), { stage: 0, due: '2026-01-02' });
});

test('re-solve counts as a review only when due, after the first solve day, once a day', () => {
  const p = { solved_on: '2026-01-01', due: '2026-01-02', stage: 0 };
  assert.equal(solveIsReview(p, '2026-01-01', false), false); // same day as first solve
  assert.equal(solveIsReview({ ...p, due: '2026-01-05' }, '2026-01-03', false), false); // early
  assert.equal(solveIsReview(p, '2026-01-02', false), true);
  assert.equal(solveIsReview(p, '2026-01-09', false), true); // overdue still counts
  assert.equal(solveIsReview(p, '2026-01-02', true), false); // already reviewed today
});

test('slugFromInput handles links, numbers and titles', () => {
  assert.equal(slugFromInput('https://leetcode.com/problems/two-sum/description/'), 'two-sum');
  assert.equal(slugFromInput('1. Two Sum'), 'two-sum');
  assert.equal(slugFromInput("Best Time to Buy and Sell Stock II"), 'best-time-to-buy-and-sell-stock-ii');
  assert.equal(slugFromInput('3Sum'), '3sum');
});

test('slug validation rejects junk', () => {
  for (const bad of ['__proto__', '../x', 'Two Sum', '', 'a--b', '-a']) assert.equal(SLUG_RE.test(bad), false, bad);
  assert.ok(SLUG_RE.test('two-sum'));
});

test('time zone validation', () => {
  assert.ok(isValidTz('Asia/Kolkata'));
  assert.equal(isValidTz('Mars/Olympus'), false);
});
