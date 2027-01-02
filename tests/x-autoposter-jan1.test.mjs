// X auto-poster changes, Jan 1 2027: no routine NHL goal posts on X, the first
// basket sheet every NBA day, one all-sport receipts post graded on time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../scripts/x/posts.mjs';
import { choosePost, DAILY_LIMIT } from '../scripts/x/run.mjs';
import { updateTracking } from '../scripts/nba/build_nba_results_calibration.mjs';

const fx = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/x/${name}`, import.meta.url), 'utf8'));
const nba = fx('nba_page.json'), nhl = fx('nhl_board.json');
const at = iso => Date.parse(iso);

test('X: no NHL goal-scorer post; Discord still gets it', () => {
  let t = at(`${nhl.date}T12:00:00Z`), post = null;
  for (; t < at(`${nhl.date}T12:00:00Z`) + 86_400_000 && !post; t += 15 * 60_000) post = P.nhlTonight(nhl, t);
  assert.ok(post, 'fixture has a goal-scorer window');
  t -= 15 * 60_000;
  assert.equal(choosePost({ ledger: { posts: [] }, data: { nhlBoard: nhl }, now: t, channel: 'Discord' })?.id, post.id);
  assert.notEqual(choosePost({ ledger: { posts: [] }, data: { nhlBoard: nhl }, now: t, channel: 'X' })?.id, post.id);
});

test('X: the first basket sheet posts even when the daily limit is used up', () => {
  const games = (nba.games || []).slice(0, 1);
  assert.ok(games.length, 'fixture has games');
  const fb = { date: nba.date, generatedAt: nba.generatedAt || nba.projectionsAt, validation: { beatsUniformBaseline: true },
    games: (nba.games || []).map(g => ({ matchup: `${g.away?.abbreviation || 'AAA'} @ ${g.home?.abbreviation || 'BBB'}`, gameTimeUTC: g.start || g.gameTimeUTC, lineupStatus: 'PROJECTED',
      players: Array.from({ length: 10 }, (_, i) => ({ player: `Starter ${i}`, team: i % 2 ? 'BBB' : 'AAA', probabilityPct: 16 - i, factors: { openingPossessionRate: 0.5 } })) })) };
  let t = at(`${nba.date}T10:00:00Z`), sheet = null;
  for (; t < at(`${nba.date}T10:00:00Z`) + 86_400_000 && !sheet; t += 15 * 60_000) sheet = choosePost({ ledger: { posts: [] }, data: { nbaPage: nba, nbaFirstBasket: { ...fb, generatedAt: new Date(t).toISOString() } }, now: t });
  t -= 15 * 60_000;
  assert.ok(sheet, 'sheet is due at some point');
  const data = { nbaPage: nba, nbaFirstBasket: { ...fb, generatedAt: new Date(t).toISOString() } };
  const full = { posts: Array.from({ length: DAILY_LIMIT }, (_, i) => ({ id: `x${i}`, postedAt: new Date(t - 60_000).toISOString() })) };
  assert.equal(choosePost({ ledger: full, data, now: t })?.id, `nba-first-basket:${nba.date}`);
  const done = { posts: [...full.posts, { id: `nba-first-basket:${nba.date}`, postedAt: new Date(t).toISOString() }] };
  assert.equal(choosePost({ ledger: done, data, now: t }), null, 'once a day');
});

test('receipts wait for last night\'s picks until noon, and include Discord-only picks', () => {
  const night = '2027-01-05', morning = d => at(`2027-01-06T${d}`);
  const nbaPick = { id: `nba-tonight:${night}`, sport: 'NBA', kind: 'tonight', date: night, postedAt: `${night}T22:00:00Z`, tweetId: '1',
    picks: [1, 2, 3].map(i => ({ playerId: `p${i}`, name: `P${i}`, projection: 20 })) };
  const nhlPick = { id: `nhl-tonight:${night}`, sport: 'NHL', kind: 'tonight', date: night, postedAt: `${night}T22:30:00Z`, discordId: '9',
    picks: [1, 2, 3].map(i => ({ gameId: 1, playerId: `h${i}`, name: `H${i}`, chance: 30, team: 'MIN', opponent: 'WPG' })) };
  const graded = { snapshots: [1, 2, 3].map(i => ({ date: night, playerId: `p${i}`, status: 'graded', actual: { points: 18 } })) };
  const nhlResults = { snapshots: [1, 2, 3].map(i => ({ gameId: 1, playerId: `h${i}`, status: 'graded', actual: { scored: i === 1 ? 1 : 0 } })) };
  const ledger = { posts: [nbaPick] };
  const data = { nbaHistory: graded, pickPosts: [nbaPick, nhlPick] };
  // NHL not graded yet at 10:30: wait.
  assert.equal(choosePost({ ledger, data, now: morning('15:35:00Z') }), null);
  const r = choosePost({ ledger, data: { ...data, nhlResults }, now: morning('15:35:00Z') });
  assert.deepEqual(r.covers, [`nba-recap:${night}`, `nhl-recap:${night}`]);
  assert.match(r.text, /NHL top 5 goal picks: 1 of 3 scored/);
  // Still not graded at noon: posts what is ready.
  assert.deepEqual(choosePost({ ledger, data, now: morning('17:05:00Z') }).covers, [`nba-recap:${night}`]);
});

test('receipts keep every sport, even on a busy morning', () => {
  const now = at('2027-01-06T16:00:00Z');
  const img = t => ({ title: t, subtitle: 'x', rows: [{ name: 'A', values: ['30%', 'Scored'], mark: true }, { name: 'B', values: ['25%', 'No goal'], mark: false }] });
  const recaps = [
    { id: 'nba-recap:2027-01-04', sport: 'NBA', date: '2027-01-04', text: 'Average miss: 8.2 points.', image: img('a') },
    { id: 'nba-recap:2027-01-05', sport: 'NBA', date: '2027-01-05', text: 'Average miss: 6.1 points.', image: img('b') },
    { id: 'nhl-recap:2027-01-05', sport: 'NHL', date: '2027-01-05', text: '', image: img('2 of 5 scored') },
    { id: 'nfl-recap:2027-01-05', sport: 'NFL', date: '2027-01-05', text: '', image: img('1 of 3 scored') },
    { id: 'ncaam-recap:2027-01-05', sport: 'NCAAM', date: '2027-01-05', text: '', image: img('4 of 5 right') },
    { id: 'cfb-recap:2027-01-05', sport: 'CFB', date: '2027-01-05', text: '', image: img('2 of 3 winners right') },
    { id: 'nba-parlay-recap:2027-01-05', sport: 'NBA', date: '2027-01-05', text: 'Ticket #1 (6 legs, +1360): 5 of 6 hit', image: [{ kind: 'ticket' }] }
  ];
  const r = P.dailyReceipts(recaps, now);
  assert.ok(P.xLength(r.text) <= 280, `${P.xLength(r.text)} chars`);
  assert.equal(r.text.split('\n').filter(l => /^(🏀|🏒|🏈|🎟️)/u.test(l)).length, 7, r.text);
  assert.match(r.text, /Misses included/);
  assert.equal(r.image.length, 4);
  const sheet = r.image[3];
  assert.equal(sheet.kind, 'sheet');
  assert.ok(sheet.sections.length >= 4);
  assert.ok(sheet.sections.flatMap(s => s.lines).some(l => l.text.startsWith('❌')), 'misses shown');
});

test('NBA picks grade the next morning from the box scores', () => {
  const player = { gameId: 'g1', gameTimeUTC: '2027-01-06T00:30:00Z', playerId: 'nba1', player: 'Luka Dončić', team: 'LAL', opponent: 'DAL', publicationEligible: true, expectedMinutes: 36, minutesConfidence: 90 };
  const boards = { points: { players: [{ ...player, pointsLean: 30 }] }, rebounds: { players: [{ ...player, reboundsLean: 8 }] }, assists: { players: [{ ...player, assistsLean: 9 }] }, threes: { players: [{ ...player, threesLean: 3 }] } };
  const pre = updateTracking({ games: { date: '2027-01-05', games: [{ gameId: 'g1', gameStatus: 1, gameTimeUTC: player.gameTimeUTC }] }, pool: { players: [] }, ...boards, lines: { lines: [] }, history: { snapshots: [] } }, at('2027-01-05T22:00:00Z'));
  const nextDay = { date: '2027-01-06', games: [] };
  const boxScores = { games: { e1: { date: '2027-01-05', p: [['3945274', 'Luka Doncic', 'LAL', 37, 34, 9, 11, 4, 1]] } } };
  const without = updateTracking({ games: nextDay, pool: { players: [] }, ...boards, lines: { lines: [] }, history: pre }, at('2027-01-06T11:10:00Z'));
  assert.equal(without.snapshots[0].status, 'pending', 'game logs not in yet');
  const graded = updateTracking({ games: nextDay, pool: { players: [] }, ...boards, lines: { lines: [] }, history: pre, boxScores }, at('2027-01-06T11:10:00Z'));
  assert.equal(graded.snapshots[0].status, 'graded');
  assert.equal(graded.snapshots[0].actual.points, 34);
  assert.equal(graded.snapshots[0].actual.threes, 4);
});
