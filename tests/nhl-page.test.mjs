import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { boardIsCurrent, gameState, gameStatus, rankPlayers, gameCards, recordView, MIN_GAMES } from '../website/assets/tsl/nhl.js';
import { summarizeNhlRecord } from '../scripts/nhl/results.mjs';
import { goalsFromPlay } from '../scripts/nhl/live-board.mjs';
import { loadProblem } from '../website/assets/tsl/board.js';

const NOW = Date.parse('2026-12-20T23:00:00Z'); // 6 PM ET
const team = (abbreviation, name = abbreviation) => ({ abbreviation, name, score: null });
const game = (id, state, start, away = 'BOS', home = 'TOR') => ({ gameId: id, state, startTimeUTC: start, away: team(away, `${away} club`), home: team(home, `${home} club`), awayProjectedShots: 28, homeProjectedShots: 31 });
const player = (id, name, gameId, teamAbbr, opp, goal, games = 30) => ({ playerId: id, playerName: name, gameId, team: teamAbbr, opponent: opp, position: 'C', goalProbability: goal, shotsProjection: goal / 10, pointsProjection: goal / 40, assistsProjection: 0.3, season: { games, goals: 10, assists: 10, points: 20, shotsPerGame: 3, toi: 18 } });
const board = {
  sport: 'NHL', date: '2026-12-20', generatedAt: new Date(NOW - 10 * 60_000).toISOString(),
  games: [game(1, 'FUT', '2026-12-21T00:00:00Z'), game(2, 'LIVE', '2026-12-20T22:00:00Z', 'NYR', 'NJD'), game(3, 'OFF', '2026-12-20T19:00:00Z', 'CHI', 'DAL')],
  players: [
    player(1, 'Upcoming Star', 1, 'TOR', 'BOS', 40), player(2, 'Upcoming Depth', 1, 'BOS', 'TOR', 12),
    player(3, 'Call Up', 1, 'TOR', 'BOS', 60, MIN_GAMES - 1), player(4, 'Live Guy', 2, 'NJD', 'NYR', 50), player(5, 'Victor Torres', 1, 'BOS', 'TOR', 20)
  ],
  live: { goals: [{ eventId: 2, gameId: 2, period: 2, timeInPeriod: '05:00', playerName: null, team: 'NYR' }, { eventId: 1, gameId: 2, period: 1, timeInPeriod: '10:00', playerName: 'Jack Hughes', team: 'NJD' }] }
};

test('NHL board is current only for today and within 75 minutes', () => {
  assert.equal(boardIsCurrent(board, NOW), true);
  assert.equal(boardIsCurrent({ ...board, generatedAt: new Date(NOW - 80 * 60_000).toISOString() }, NOW), false);
  assert.equal(boardIsCurrent({ ...board, date: '2026-12-19' }, NOW), false);
});

test('a scheduled game past its start time counts as started', () => {
  assert.equal(gameState(game(9, 'FUT', '2026-12-20T22:30:00Z'), NOW), 'in');
  assert.equal(gameStatus(game(9, 'FUT', '2026-12-20T22:30:00Z'), NOW), 'Starting');
  assert.match(gameStatus({ ...board.games[1], period: 4, clock: '02:00' }, NOW), /OT 02:00/);
});

test('rankings: upcoming games only, enough games played, sorted by the view', () => {
  const names = rankPlayers(board, { now: NOW }).map(p => p.playerName);
  assert.deepEqual(names, ['Upcoming Star', 'Victor Torres', 'Upcoming Depth']);
  assert.equal(rankPlayers(board, { now: NOW, gameId: '2' }).length, 0);
});

test('a team abbreviation searches that team only, not names containing it', () => {
  assert.deepEqual(rankPlayers(board, { now: NOW, query: 'tor' }).map(p => p.playerName), ['Upcoming Star']);
  assert.deepEqual(rankPlayers(board, { now: NOW, query: 'torr' }).map(p => p.playerName), ['Victor Torres']);
});

test('game cards: live first, goals in order, unnamed scorers stay unnamed', () => {
  const cards = gameCards(board, NOW);
  assert.deepEqual(cards.map(c => c.state), ['in', 'pre', 'post']);
  assert.deepEqual(cards[0].goals, ['1st 10:00 · Jack Hughes (NJD)', '2nd 05:00 · Goal (NYR)']);
  assert.deepEqual(cards[1].likeliest.map(p => p.playerName), ['Victor Torres', 'Upcoming Depth', 'Upcoming Star']);
});

test('the record card needs a real sample before it shows', () => {
  assert.equal(recordView({ topPicks: { picks: 5, scored: 2, nights: 1, scoredRate: 40, expectedRate: 45 } }).top, null);
  assert.equal(recordView({ topPicks: { picks: 30, scored: 10, nights: 6, scoredRate: 33.3, expectedRate: 46.3 } }).top.rate, '33%');
});

test('record summary: calibration buckets and nightly top five', () => {
  const snap = (date, p, scored, status = 'graded') => ({ date, status, projections: { goalProbability: p }, ...(status === 'graded' ? { actual: { scored } } : {}) });
  const snapshots = [];
  for (let i = 0; i < 40; i++) snapshots.push(snap('2026-12-01', 0.25, i < 10 ? 1 : 0));
  snapshots.push(snap('2026-12-01', 0.45, 1), snap('2026-12-01', 0.44, 0), snap('2026-12-01', 0.43, 1), snap('2026-12-01', 0.42, 0), snap('2026-12-01', 0.41, 0), snap('2026-12-01', 0.6, 0, 'void'));
  snapshots.push(snap('2026-12-02', 0.5, 0, 'pending'), snap('2026-12-02', 0.3, 1));
  const record = summarizeNhlRecord({ snapshots, counts: { graded: 46 } });
  assert.deepEqual(record.calibration, [{ range: '20–30%', count: 40, shown: 25, scored: 25 }]);
  assert.equal(record.topPicks.nights, 1);
  assert.equal(record.topPicks.picks, 5);
  assert.equal(record.topPicks.scored, 2);
});

test('goal feed names scorers from the game roster', () => {
  const goals = goalsFromPlay({ rosterSpots: [{ playerId: 7, firstName: { default: 'Cole' }, lastName: { default: 'Caufield' } }], plays: [{ typeDescKey: 'goal', eventId: 1, details: { scoringPlayerId: 7, eventOwnerTeamId: 8 } }, { typeDescKey: 'shot-on-goal' }] }, { gameId: 1, home: { id: 8, abbreviation: 'MTL' }, away: { id: 9, abbreviation: 'OTT' } });
  assert.equal(goals.length, 1);
  assert.equal(goals[0].playerName, 'Cole Caufield');
  assert.equal(goals[0].team, 'MTL');
});

test('a held-back board explains itself instead of a generic error', () => {
  assert.match(loadProblem({ status: 503, code: 'current_data_unavailable' }, { page: '/nhl.html', sportName: 'NHL' }).title, /being refreshed/);
  assert.equal(loadProblem({ status: 401 }, { page: '/nhl.html', sportName: 'NHL' }).link.href, '/account.html?redirect=%2Fnhl.html');
});

test('the NHL page is on the shared design', async () => {
  const html = await readFile(new URL('../website/nhl.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/tsl\/nhl\.js/);
  assert.doesNotMatch(html, /nhl-lab|sports-notebook|site-header|vulnerability-boards/);
  const pages = JSON.parse(await readFile(new URL('../website/assets/tsl/pages.json', import.meta.url), 'utf8'));
  assert.ok(pages.pages.includes('nhl.html'));
});
