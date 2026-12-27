import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLegs, combine, pctText, FREE_PER_SPORT } from '../website/lib/slip.mjs';
import { createSlipLegsHandler } from '../website/api/slip-legs.mjs';
import { shareText } from '../website/assets/tsl/share.js';

const now = Date.parse('2026-12-24T16:00:00Z');
const later = h => new Date(now + h * 3600e3).toISOString();
const nhlBoard = { sport: 'NHL', date: '2026-12-24', generatedAt: later(-0.5), games: [{ gameId: 900, state: 'FUT', startTimeUTC: later(8) }, { gameId: 901, state: 'LIVE', startTimeUTC: later(-1) }],
  players: [1, 2, 3, 4, 5].map(i => ({ playerId: i, playerName: `Skater ${i}`, team: 'COL', opponent: 'VGK', gameId: i === 5 ? 901 : 900, goalProbability: 10 * i }))
};
const nbaPage = { sport: 'NBA', date: '2026-12-24', projectionsAt: later(-1), games: [{ id: 'g1', start: later(3) }],
  players: [{ id: '11', name: 'Jalen Brunson', team: 'NYK', opponent: 'SAS', gameId: 'g1', stats: { assists: { line: 6.5, projection: 8.4 }, rebounds: { line: 3.5, projection: 5.6 } } }] };

test('legs: open games only, most likely first, top few for non-members', () => {
  const free = buildLegs({ nhlBoard, nbaPage, now });
  const nhl = free.filter(l => l.sport === 'NHL');
  assert.equal(nhl.length, FREE_PER_SPORT);
  assert.deepEqual(nhl.map(l => l.title), ['Skater 4 to score', 'Skater 3 to score', 'Skater 2 to score'], 'skater 5 is in a started game');
  assert.equal(buildLegs({ nhlBoard, now, full: true }).length, 4);
  const nba = free.find(l => l.sport === 'NBA');
  assert.equal(Math.round((nba.sides[0].chance + nba.sides[1].chance) * 1000), 1000);
  assert.ok(nba.sides[0].chance > 0.5);
});

test('combined chance: multiply, show each step, flag same-game legs', () => {
  const r = combine([{ chance: 0.6, game: 'a' }, { chance: 0.6, game: 'b' }, { chance: 0.6, game: 'c' }]);
  assert.equal(Math.round(r.chance * 1000), 216);
  assert.equal(r.oneIn, 5);
  assert.deepEqual(r.steps.map(x => Math.round(x * 100)), [60, 36, 22]);
  assert.equal(r.sameGame, false);
  assert.equal(combine([{ chance: 0.5, game: 'a' }, { chance: 0.5, game: 'a' }]).sameGame, true);
  assert.equal(combine([]).chance, null);
  assert.equal(pctText(0.216), '22%');
  assert.equal(pctText(0.042), '4.2%');
  assert.equal(pctText(0.0004), 'under 0.1%');
});

test('API: members get every leg', async () => {
  const reader = () => async file => (file === 'nba_page.json' ? nbaPage : null);
  const call = async member => {
    const handler = createSlipLegsHandler({ readerFactory: reader, nowFn: () => now, userFn: async () => ({ id: 'u' }), memberFn: async () => member });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(d) { this.body = d; return this; } };
    await handler({ headers: {} }, res);
    return res;
  };
  const free = await call(false), paid = await call(true);
  assert.equal(free.code, 200);
  assert.equal(free.body.member, false);
  assert.equal(paid.body.member, true);
  assert.ok(paid.body.legs.length >= free.body.legs.length);
});

test('share text for a slip', () => {
  assert.equal(shareText({ kind: 'slip', legs: ['a', 'b', 'c'], stat: '22%' }), 'My 3-leg slip: 22% chance all hit, per the model. Build yours at thesliplab.com via @TheSlip_Lab');
});
