import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWnbaPage, injuryLabel, accuracyRows } from '../scripts/wnba/build_wnba_page.mjs';
import { gradeHistory, calibration } from '../scripts/wnba/build_wnba_projection_board.js';
import { gameLogRows, recentAverage } from '../scripts/wnba/build_wnba_baselines.js';
import { boardIsCurrent, rankPlayers, gameState, accuracyNote } from '../website/assets/tsl/wnba.js';

const now = Date.parse('2026-10-09T22:00:00Z');
const proj = (points, extra = {}) => ({ points: { value: points }, rebounds: { value: 5 }, assists: { value: 3 }, threes: { value: 1 }, ...extra });

test('game logs include playoff games, newest first, so playoffs get graded', () => {
  const log = {
    names: ['minutes', 'points', 'totalRebounds', 'assists', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted'],
    events: { a: { gameDate: '2026-09-25T02:00Z' }, b: { gameDate: '2026-10-05T23:00Z' }, c: { gameDate: '2026-05-01T23:00Z' } },
    seasonTypes: [
      { displayName: '2026 Regular Season', categories: [{ events: [{ eventId: 'a', stats: ['30', '20', '5', '4', '2-5'] }] }] },
      { displayName: '2026 Postseason', categories: [{ events: [{ eventId: 'b', stats: ['36', '30', '8', '2', '3-7'] }] }] },
      { displayName: '2026 Preseason', categories: [{ events: [{ eventId: 'c', stats: ['10', '2', '1', '0', '0-1'] }] }] }
    ]
  };
  assert.deepEqual(gameLogRows(log).map(r => r.eventId), ['b', 'a']);
  const recent = recentAverage(log, 5);
  assert.equal(recent.points, 25); assert.equal(recent.threes, 2.5);
  assert.deepEqual(recent.gameLog.map(g => g.eventId), ['b', 'a']);
});

test('grading scores played games and voids players who did not play', () => {
  const history = { slates: [{ date: '2026-10-01', projections: [
    { playerId: '1', gameId: 'g1', gameTimeUTC: '2026-10-01T23:00Z', projections: proj(20), seasonAverage: { points: 18, rebounds: 5, assists: 3, threes: 1 } },
    { playerId: '2', gameId: 'g1', gameTimeUTC: '2026-10-01T23:00Z', projections: proj(10) },
    { playerId: '3', gameId: 'g1', gameTimeUTC: '2026-10-01T23:00Z', projections: proj(8) }
  ] }] };
  const players = new Map([
    ['1', { recent: { gameLog: [{ eventId: 'g1', date: '2026-10-01T23:00Z', points: 24, rebounds: 6, assists: 3, threes: 2, minutes: 33 }] } }],
    ['2', { recent: { gameLog: [{ eventId: 'g2', date: '2026-10-04T23:00Z', points: 9 }] } }],  // played later, not in g1
    ['3', { recent: { gameLog: [] } }]                                                             // nothing yet: wait
  ]);
  gradeHistory(history, players, '2026-10-05');
  const [a, b, c] = history.slates[0].projections;
  assert.equal(a.errors.points, 4); assert.equal(b.void, 'did_not_play'); assert.equal(c.void, undefined);
  assert.equal(history.slates[0].status, 'partial');
  const cal = calibration({ slates: [{ projections: Array.from({ length: 150 }, () => structuredClone(a)) }] });
  assert.equal(cal.markets.points.mae, 4);
  assert.equal(cal.markets.points.seasonAverageMae, 6);
});

test('the page drops players now listed out and shows the middle sportsbook line', () => {
  const page = buildWnbaPage({
    games: { date: '2026-10-09', games: [{ gameId: 'g1', gameTimeUTC: '2026-10-09T23:30Z', state: 'pre', homeTeam: { abbreviation: 'NY', name: 'New York Liberty' }, awayTeam: { abbreviation: 'ATL', name: 'Atlanta Dream' } }] },
    snapshot: { generatedAt: '2026-10-09T21:00:00Z', projections: [
      { gameId: 'g1', playerId: '1', player: 'A', team: 'NY', opponent: 'ATL', gameTimeUTC: '2026-10-09T23:30Z', expectedMinutes: 30, projections: proj(20) },
      { gameId: 'g1', playerId: '2', player: 'B', team: 'ATL', opponent: 'NY', gameTimeUTC: '2026-10-09T23:30Z', expectedMinutes: 30, projections: proj(15) }
    ] },
    baselines: { season: 2026, players: [
      { playerId: '1', season: { points: 19 }, recent: { points: 21 }, injury: { status: 'Day-To-Day', detail: 'A (hand) is a game-time call.' } },
      { playerId: '2', season: { points: 14 }, recent: {}, injury: { status: 'Out', detail: '' } }
    ] },
    lines: { lines: [17.5, 19.5, 18.5].map(line => ({ gameId: 'g1', playerId: '1', market: 'points', line, fetchedAt: '2026-10-09T21:50:00Z' })) },
    calibration: { markets: { points: { samples: 900, mae: 4.5 } } },
    seasonCheck: { games: 1261, markets: { points: { model: 4.53, seasonAverage: 4.6 } } },
    now
  });
  assert.deepEqual(page.players.map(p => p.name), ['A']);
  assert.equal(page.players[0].injury, 'Day-to-day (hand)');
  assert.deepEqual(page.players[0].stats.points, { projection: 20, season: 19, last5: 21, line: 18.5, books: 3 });
  assert.equal(page.players[0].home, true);
  assert.match(accuracyNote(page), /season average missed points by 4\.60 \(projections: 4\.53\)/);
  assert.equal(boardIsCurrent(page, now), true);
  assert.equal(boardIsCurrent({ ...page, projectionsAt: '2026-10-09T20:00:00Z' }, now), true);
  assert.equal(boardIsCurrent({ ...page, projectionsAt: '2026-10-09T18:30:00Z' }, now), false);
  assert.equal(gameState({ state: 'post', start: '2026-10-09T23:30Z' }, now), 'post');
  assert.equal(rankPlayers({ ...page }, { stat: 'points', now }).length, 1);
});

test('injury labels and accuracy rows read plainly', () => {
  assert.equal(injuryLabel(null), null);
  assert.equal(injuryLabel({ status: 'Out', detail: 'Surgery' }), 'Out');
  assert.equal(accuracyRows({ markets: { points: { samples: 0 } } }, null).length, 0);
});

test('the WNBA page is on the shared design', () => {
  const html = fs.readFileSync('website/wnba.html', 'utf8');
  assert.match(html, /assets\/tsl\/wnba\.js/);
  assert.doesNotMatch(html, /sports-notebook|site-header|wnba-tools|energy\.css/);
});
