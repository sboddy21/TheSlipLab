import test from 'node:test';
import assert from 'node:assert/strict';
import { badgeList, BADGES, earnedBadges, mergeBadges, streaks } from '../website/lib/badges.mjs';
import { loadProgress } from '../website/api/progress.mjs';
import { streakText } from '../website/assets/tsl/badges.js';

test('streaks: days in a row, alive until today is over', () => {
  assert.deepEqual(streaks(['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'], '2026-12-24'), { current: 4, best: 4, playedToday: false });
  assert.deepEqual(streaks(['2026-12-22', '2026-12-23', '2026-12-24'], '2026-12-24'), { current: 3, best: 3, playedToday: true });
  assert.equal(streaks(['2026-12-20', '2026-12-21', '2026-12-22'], '2026-12-24').current, 0, 'missed yesterday');
  assert.equal(streaks(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-12-23'], '2026-12-24').best, 4);
  assert.equal(streakText({ current: 3, best: 5, playedToday: false }), 'Play today to keep it going. Best: 5.');
});

const q = (id, kind, result, model) => ({ id, kind, result, model: { pick: model } });

test('badges from answers, weeks, wins and slips', () => {
  const slates = new Map([
    ['2026-12-14', [q('a', 'nhl_goal', 'yes', 'no'), q('b', 'nhl_goal', 'yes', 'no'), q('c', 'nba_prop', 'over', 'over'), q('d', 'ncaam_winner', 'home', 'home')]],
    ['2026-12-15', [q('e', 'nhl_goal', 'yes', 'no'), q('f', 'nfl_td', 'yes', 'no'), q('g', 'nhl_goal', 'no', 'no')]],
    ['2026-12-16', [q('h', 'nhl_goal', 'yes', 'no'), q('i', 'nhl_goal', 'yes', 'no')]],
    ['2026-12-17', [q('j', 'nba_prop', 'under', 'over')]]
  ]);
  const entries = [
    { date: '2026-12-14', answers: { a: 'yes', b: 'yes', c: 'over', d: 'home' } },
    { date: '2026-12-15', answers: { e: 'yes', f: 'yes', g: 'yes' } },
    { date: '2026-12-16', answers: { h: 'yes', i: 'yes' } },
    { date: '2026-12-17', answers: { j: 'under' } }
  ];
  const earned = earnedBadges({ entries, slates, today: '2026-12-24',
    slips: [{ chance: 0.1, result: 'hit', legs: [{ chance: 0.5, result: 'hit' }, { chance: 0.4, result: 'hit' }, { chance: 0.5, result: 'hit' }] }] });
  for (const id of ['first_pick', 'streak_3', 'beat_model_day', 'perfect_day', 'beat_model_week', 'goal_caller', 'slip_hit', 'long_shot']) assert.ok(earned.has(id), id);
  for (const id of ['streak_7', 'td_caller', 'weekly_winner', 'sharp']) assert.ok(!earned.has(id), id);
  assert.equal(earned.get('first_pick'), '2026-12-14');
  assert.equal(earned.get('perfect_day'), '2026-12-14');
});

test('earned badges are kept and listed earned-first', () => {
  const stored = { first_pick: '2026-12-01' };
  assert.equal(mergeBadges(stored, new Map([['first_pick', '2026-12-14']])), null, 'nothing new');
  const merged = mergeBadges(stored, new Map([['streak_3', '2026-12-24']]));
  assert.deepEqual(merged, { first_pick: '2026-12-01', streak_3: '2026-12-24' });
  const list = badgeList(merged);
  assert.equal(list.length, BADGES.length);
  assert.deepEqual(list.slice(0, 2).map(b => b.id), ['first_pick', 'streak_3']);
});

test('progress: saves new badges to the account once', async () => {
  const puts = [];
  const db = async (path, init = {}) => {
    if (init.method === 'PUT') { puts.push(init.body); return null; }
    if (path.includes('pickem_entries')) return [{ date: '2026-12-23', answers: { x: 'yes' } }, { date: '2026-12-24', answers: { y: 'yes' } }];
    if (path.includes('pickem_slates')) return [];
    if (path.includes('/auth/v1/admin/users/')) return { app_metadata: { referral_credits: ['a'] } };
    return [];
  };
  const p = await loadProgress({ db, userId: 'u', today: '2026-12-24' });
  assert.equal(p.current, 2);
  assert.deepEqual(p.newBadges, ['first_pick']);
  assert.deepEqual(puts[0].app_metadata.referral_credits, ['a'], 'other account data kept');
  assert.ok(puts[0].app_metadata.badges.first_pick);
});
