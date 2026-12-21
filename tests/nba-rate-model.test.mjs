import test from 'node:test';
import assert from 'node:assert/strict';
import { RATE_MODEL, leagueRates, rateProjection, projectMarket, buildTeamAbsenceContext } from '../scripts/nba/projection_factors.mjs';
import { updateTracking, compareWithLine, byModel } from '../scripts/nba/build_nba_results_calibration.mjs';

const player = (games, minutes, points, last10Minutes, expected, extra = {}) => ({
  playerId: '1', teamAbbr: 'BOS', minutes: { expected }, history: { season: { games, minutes, points, rebounds: 5, assists: 4, threesMade: 2 }, last10: { minutes: last10Minutes } }, ...extra
});

test('the model settings are the tested ones, with their held-out results', () => {
  assert.equal(RATE_MODEL.version, 'nba-rate-v1');
  for (const market of ['points', 'rebounds', 'assists', 'threes']) {
    const p = RATE_MODEL.params[market], h = RATE_MODEL.heldOut[market];
    assert.ok(p.c > 0.8 && p.c <= 1 && p.a >= 0 && p.a <= 1 && p.k >= 0);
    assert.ok(h.newModelMae < h.previousModelMae, `${market} beat the previous model on held-out games`);
  }
});

test('projection = c x season per-minute rate (pulled toward league) x blended minutes', () => {
  const league = leagueRates([player(20, 30, 15, 30, 30), player(10, 20, 4, 20, 20)]);
  assert.equal(Math.round(league.points * 1000) / 1000, Math.round((300 + 40) / (600 + 200) * 1000) / 1000);
  const p = RATE_MODEL.params.points;
  const star = player(20, 35, 28, 36, 34);
  const rate = (20 * 28 + p.k * league.points) / (20 * 35 + p.k);
  const minutes = p.a * 34 + (1 - p.a) * 36;
  assert.ok(Math.abs(rateProjection({ market: 'points', player: star, league }) - p.c * rate * minutes) < 1e-9);
  assert.equal(rateProjection({ market: 'points', player: player(0, 0, 0, 0, 20), league }), null);
  // Without a league rate the season rate is used as is (never pulled toward zero).
  assert.ok(Math.abs(rateProjection({ market: 'points', player: star, league: null }) - p.c * (28 / 35) * minutes) < 1e-9);
});

test('boards get the rate model through the slate context; rookies keep the old blend', () => {
  const players = [player(20, 35, 28, 36, 34), player(10, 20, 4, 20, 20)];
  const context = buildTeamAbsenceContext(players);
  const rated = projectMarket({ market: 'points', base: 99, player: players[0], absenceContext: context });
  assert.equal(rated.model, 'nba-rate-v1');
  assert.equal(rated.projection, Math.round(rateProjection({ market: 'points', player: players[0], league: context.league }) * 10) / 10);
  const rookie = projectMarket({ market: 'points', base: 10, player: player(0, 0, 0, 0, 0), absenceContext: context });
  assert.equal(rookie.model, 'legacy-blend');
});

test('pending snapshots keep their frozen projection but pick up lines until tip-off', () => {
  const games = { date: '2026-12-20', games: [{ gameId: 'g1', gameStatus: 1, gameTimeUTC: '2026-12-21T00:00:00Z' }] };
  const history = { snapshots: [{ gameId: 'g1', playerId: '1', gameTimeUTC: '2026-12-21T00:00:00Z', status: 'pending', projections: { points: 20 }, lines: [] }] };
  const lines = { lines: [{ gameId: 'g1', playerId: '1', market: 'points', line: 21.5 }] };
  const empty = { players: [] };
  const out = updateTracking({ games, pool: {}, points: empty, rebounds: empty, assists: empty, threes: empty, lines, history }, Date.parse('2026-12-20T20:00:00Z'));
  assert.equal(out.snapshots[0].lines[0].line, 21.5); assert.equal(out.snapshots[0].projections.points, 20);
  const after = updateTracking({ games, pool: {}, points: empty, rebounds: empty, assists: empty, threes: empty, lines: { lines: [{ ...lines.lines[0], line: 30.5 }] }, history: out }, Date.parse('2026-12-21T00:30:00Z'));
  assert.equal(after.snapshots[0].lines[0].line, 21.5);   // after tip-off: unchanged
});

test('graded rows compare with the middle line, and by model version', () => {
  const rows = [
    { model: 'nba-rate-v1', projections: { points: 20 }, actual: { points: 24 }, errors: { points: 4 }, lines: [{ market: 'points', line: 21.5 }, { market: 'points', line: 22.5 }, { market: 'points', line: 23.5 }] },
    { projections: { points: 10 }, actual: { points: 12 }, errors: { points: 2 }, lines: [] }
  ];
  assert.deepEqual(compareWithLine(rows, 'points'), { samples: 1, projectionMae: 4, lineMae: 1.5 });
  assert.deepEqual(byModel(rows, 'points'), { 'nba-rate-v1': { samples: 1, mae: 4 }, 'before nba-rate-v1': { samples: 1, mae: 2 } });
});
