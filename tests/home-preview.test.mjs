import test from 'node:test';
import assert from 'node:assert/strict';
import { createHomePreviewHandler, seasonRecord, topPick } from '../website/api/home-preview.mjs';

const now = Date.parse('2026-12-20T22:00:00Z'); // 5:00 PM ET
const game = (id, probability, extra = {}) => ({
  id, state: 'pre', kickoff: '2026-12-21T00:30:00Z',
  home: { name: 'Missouri Tigers', shortName: 'Missouri', rank: null }, away: { name: 'Illinois Fighting Illini', shortName: 'Illinois', rank: 1 },
  quotes: [{ price: -1000 }],
  prediction: { side: 'away', probability, eligible: true, homeProbability: 1 - probability, rawProbability: 0.8 }, ...extra
});
const board = games => ({ sport: 'NCAAM', date: '2026-12-20', generatedAt: '2026-12-20T21:50:00Z', games });

test('the preview is the single strongest eligible pick that has not started', () => {
  const pick = topPick(board([game('a', 0.72), game('b', 0.85), game('c', 0.95, { state: 'in' }), game('d', 0.9, { prediction: { side: 'home', probability: 0.9, eligible: false } })]), now);
  assert.equal(pick.probability, 85);
  assert.equal(pick.selection, 'Illinois');
  assert.equal(pick.awayRank, 1);
});

test('only the fields the home page shows leave the server', () => {
  const pick = topPick(board([game('b', 0.85)]), now);
  assert.deepEqual(Object.keys(pick).sort(), ['away', 'awayRank', 'boardUpdatedAt', 'home', 'homeRank', 'kickoff', 'probability', 'selection', 'sport']);
  assert.ok(!JSON.stringify(pick).includes('-1000'), 'no prices or other board data');
});

test('a stale, future-dated, wrong-day or empty board shows no pick rather than an old one', () => {
  assert.equal(topPick({ ...board([game('b', 0.85)]), generatedAt: '2026-12-20T19:00:00Z' }, now), null);
  assert.equal(topPick({ ...board([game('b', 0.85)]), generatedAt: '2026-12-20T23:00:00Z' }, now), null);
  assert.equal(topPick({ ...board([game('b', 0.85)]), date: '2026-12-19' }, now), null);
  assert.equal(topPick(board([]), now), null);
  assert.equal(topPick(null, now), null);
});

test('season record counts graded picks only and needs a real sample', () => {
  const picks = n => ({ picks: Array.from({ length: n }, (_, i) => ({ result: i % 5 === 0 ? 'loss' : 'win', kickoff: `2026-12-${String(1 + (i % 19)).padStart(2, '0')}T20:00:00Z` })).concat([{ result: 'pending', kickoff: '2026-12-21T00:00:00Z' }]) });
  const record = seasonRecord(picks(100));
  assert.deepEqual([record.wins, record.losses, record.graded, record.accuracy, record.through], [80, 20, 100, 80, '2026-12-19']);
  assert.equal(seasonRecord(picks(10)), null);
});

test('handler answers with a short shared cache and never fails the home page', async () => {
  const headers = {}; let status, body;
  const response = { setHeader: (k, v) => { headers[k] = v; }, status: code => { status = code; return { json: payload => { body = payload; } }; } };
  const handler = createHomePreviewHandler({ now: () => now, readerFactory: () => async () => { throw Error('offline'); } });
  await handler({ method: 'GET' }, response);
  assert.equal(status, 200);
  assert.deepEqual([body.topPick, body.record], [null, null]);
  assert.match(headers['Cache-Control'], /public, s-maxage=120/);
});
