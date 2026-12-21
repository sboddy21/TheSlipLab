import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildNbaPage, referenceLines, injuryLabel, accuracyRows } from '../scripts/nba/build_nba_page.mjs';
import { boardIsCurrent, linesAreCurrent, gameState, lineGap, rankPlayers, accuracyNote } from '../website/assets/tsl/nba.js';

const NOW = Date.parse('2026-12-20T20:12:00Z'); // 3:12 PM ET
const statRow = (id, name, gameId, team, opp, values, extra = {}) => ({
  playerId: id, player: name, gameId, team, opponent: opp, homeAway: 'HOME', position: 'G', gameTimeUTC: '2026-12-21T00:00:00Z',
  publicationEligible: true, availabilityStatus: 'ROSTER_ACTIVE', injury: null, expectedMinutes: 33, ...values, ...extra
});
const games = { date: '2026-12-20', games: [
  { gameId: 'g1', gameStatus: 1, gameStatusText: '7:00 pm ET', gameTimeUTC: '2026-12-21T00:00:00Z', awayTeam: { abbreviation: 'GSW', city: 'Golden State', team: 'Warriors' }, homeTeam: { abbreviation: 'MIL', city: 'Milwaukee', team: 'Bucks' } },
  { gameId: 'g2', gameStatus: 2, gameStatusText: 'Q2', gameTimeUTC: '2026-12-20T20:00:00Z', awayTeam: { abbreviation: 'WAS' }, homeTeam: { abbreviation: 'BKN' } }
] };
const stats = {
  points: { fetchedAt: '2026-12-20T19:30:00Z', season: '2026-27', players: [
    statRow('1', 'Stephen Curry', 'g1', 'GSW', 'MIL', { pointsLean: 32.2, seasonPoints: 28.7, last5Points: 30.6 }, { injury: { shortComment: 'Curry (elbow) is questionable for Sunday.' } }),
    statRow('2', 'Bench Guy', 'g1', 'MIL', 'GSW', { pointsLean: 8, seasonPoints: 7, last5Points: 9 }),
    statRow('3', 'Not Eligible', 'g1', 'MIL', 'GSW', { pointsLean: 30 }, { publicationEligible: false }),
    statRow('4', 'Live Player', 'g2', 'WAS', 'BKN', { pointsLean: 20, seasonPoints: 19, last5Points: 18 })
  ] },
  rebounds: { players: [statRow('1', 'Stephen Curry', 'g1', 'GSW', 'MIL', { reboundsLean: 3.8, seasonRebounds: 3.7, last5Rebounds: 3.6 })] },
  assists: { players: [] }, threes: { players: [] }
};
const lines = { lines: [
  { gameId: 'g1', playerId: '1', market: 'points', line: 25.5, book: 'A', fetchedAt: '2026-12-20T20:05:00Z' },
  { gameId: 'g1', playerId: '1', market: 'points', line: 26.5, book: 'B', fetchedAt: '2026-12-20T20:04:00Z' },
  { gameId: 'g1', playerId: '1', market: 'points', line: 24.5, book: 'C', fetchedAt: '2026-12-20T20:03:00Z' },
  { gameId: 'other-night', playerId: '2', market: 'points', line: 15.5, book: 'A', fetchedAt: '2026-12-20T20:03:00Z' }
] };
const calibration = { generatedAt: '2026-12-20T19:30:00Z', markets: { points: { samples: 6197, mae: 4.6, byModel: { 'nba-rate-v1': { samples: 40, mae: 4.3 } } } } };
const rateModel = { version: 'nba-rate-v1', testedOn: { from: '2026-11-25', through: '2026-12-19', playerGames: 3041 },
  heldOut: { points: { newModelMae: 4.419, previousModelMae: 4.566, seasonAverageMae: 4.42 } } };
const page = buildNbaPage({ games, stats, lines, calibration, rateModel, now: NOW });

test('one reference line per player and stat: the middle line, no prices', () => {
  const ref = referenceLines(lines.lines).get('g1:1:points');
  assert.equal(ref.line, 25.5); assert.equal(ref.books, 3);
  assert.ok(!('price' in ref) && !('overOdds' in ref));
});

test('lines only attach to the same game', () => {
  assert.equal(page.players.find(p => p.name === 'Bench Guy').stats.points.line, null);
});

test('page file: eligible players only, injury labels, accuracy from the model\'s test until it has its own graded record', () => {
  assert.deepEqual(page.players.map(p => p.name).sort(), ['Bench Guy', 'Live Player', 'Stephen Curry']);
  const curry = page.players.find(p => p.name === 'Stephen Curry');
  assert.equal(curry.injury, 'Questionable · elbow');
  assert.deepEqual(curry.stats.points, { projection: 32.2, season: 28.7, last5: 30.6, line: 25.5, books: 3 });
  assert.deepEqual(page.accuracy, [{ stat: 'Points', source: 'test', samples: 3041, typicalMiss: 4.42, seasonAverageMiss: 4.42, previousModelMiss: 4.57, testedFrom: '2026-11-25', testedThrough: '2026-12-19' }]);
  assert.match(accuracyNote(page), /missed points by 4\.42, versus 4\.57 for the previous method and 4\.42 for each player's season average/);
  const graded = accuracyRows({ markets: { points: { byModel: { 'nba-rate-v1': { samples: 150, mae: 4.38 } } } } }, rateModel);
  assert.deepEqual(graded, [{ stat: 'Points', source: 'graded', samples: 150, typicalMiss: 4.38 }]);
  assert.equal(page.linesAt, '2026-12-20T20:05:00.000Z');
  assert.equal(injuryLabel({ shortComment: 'X (knee) is listed as doubtful.' }), 'Doubtful · knee');
  assert.equal(injuryLabel(null), null);
});

test('freshness: projections within 75 minutes, lines within 30', () => {
  assert.equal(boardIsCurrent(page, NOW), true);
  assert.equal(boardIsCurrent(page, Date.parse('2026-12-20T20:50:00Z')), false);
  assert.equal(linesAreCurrent(page, NOW), true);
  assert.equal(linesAreCurrent(page, Date.parse('2026-12-20T20:40:00Z')), false);
});

test('rankings: upcoming games only, sorted by projection, team search', () => {
  assert.equal(gameState(page.games[1], NOW), 'in');
  assert.deepEqual(rankPlayers(page, { now: NOW }).map(p => p.name), ['Stephen Curry', 'Bench Guy']);
  assert.deepEqual(rankPlayers(page, { now: NOW, query: 'mil' }).map(p => p.name), ['Bench Guy']);
  assert.deepEqual(rankPlayers(page, { now: NOW, stat: 'rebounds' }).map(p => p.name), ['Stephen Curry']);
});

test('a projection far from the line is flagged; hidden lines flag nothing', () => {
  assert.equal(lineGap({ projection: 32.2, line: 25.5 }).toFixed(1), '6.7');
  assert.equal(lineGap({ projection: 26, line: 25.5 }), null);
  assert.equal(lineGap({ projection: 1.9, line: 0.5 }).toFixed(1), '1.4');
  assert.equal(lineGap({ projection: 1.2, line: 0.5 }), null);
  assert.equal(rankPlayers(page, { now: NOW, showLines: false })[0].gap, null);
});

test('the NBA page is on the shared design', async () => {
  const html = await readFile(new URL('../website/nba.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/tsl\/nba\.js/);
  assert.doesNotMatch(html, /nba-lab|sports-notebook|site-header/);
  const pages = JSON.parse(await readFile(new URL('../website/assets/tsl/pages.json', import.meta.url), 'utf8'));
  assert.ok(pages.pages.includes('nba.html'));
});
