import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildNflPage, gradeTouchdowns, gradeReceiving, touchdownRecord, PROBABILITY_SINCE_WEEK, MIN_CORRECTED_GRADED } from '../scripts/nfl/build_nfl_page.mjs';
import { TD_CALIBRATION, correctTdProbability } from '../scripts/nfl/td-calibration.mjs';
import { boardIsCurrent, mergeLive, gameState, gameStatus, rankRows, weatherText } from '../website/assets/tsl/nfl.js';

const NOW = Date.parse('2026-12-20T20:40:00Z');
const team = (abbreviation, displayName) => ({ abbreviation, displayName });
const schedule = { season: 2026, games: [
  { gameId: 'g1', week: 15, seasonType: 2, kickoffUTC: '2026-12-21T01:20Z', state: 'pre', status: 'Scheduled', indoor: false, awayTeam: team('DET', 'Detroit Lions'), homeTeam: team('MIN', 'Minnesota Vikings') },
  { gameId: 'g2', week: 15, seasonType: 2, kickoffUTC: '2026-12-20T18:00Z', state: 'in', status: 'In Progress', indoor: true, awayTeam: team('MIA', 'Miami Dolphins'), homeTeam: team('GB', 'Green Bay Packers') },
  { gameId: 'g0', week: 14, seasonType: 2, kickoffUTC: '2026-12-14T18:00Z', state: 'post', awayTeam: team('A', 'A'), homeTeam: team('B', 'B') }
] };
const td = { week: 15, rows: [
  { playerId: '1', playerName: 'Jahmyr Gibbs', team: 'DET', opponent: 'MIN', gameId: 'g1', kickoffUTC: '2026-12-21T01:20Z', homeAway: 'away', position: 'RB', roleLabel: 'Lead back', readiness: 'active_no_roster_injury', touchdownProbability: 74, probabilityInputs: { currentSeasonTdPerGame: 1.58, currentSeasonGames: 12 }, launchEligible: true, fairAmericanOdds: -285 },
  { playerId: '2', playerName: 'Withheld Guy', team: 'MIN', opponent: 'DET', gameId: 'g1', touchdownProbability: 60, launchEligible: false },
  { playerId: '3', playerName: 'Live Guy', team: 'GB', opponent: 'MIA', gameId: 'g2', homeAway: 'home', position: 'WR', readiness: 'limited', touchdownProbability: 40, probabilityInputs: {}, launchEligible: true }
] };
const receiving = { rows: [{ playerId: '4', playerName: 'Amon-Ra St. Brown', team: 'DET', opponent: 'MIN', gameId: 'g1', homeAway: 'away', position: 'WR', receivingYardsProjection: 88.4, projectionRange: { floor20: 50, ceiling80: 120 }, currentSeason: { receivingYardsPerGame: 88.4, last3ReceivingYardsPerGame: 70, targetsPerGame: 9 }, launchEligible: true }] };
const weather = { games: [{ gameId: 'g1', forecast: { temperatureF: 21.4, windMph: 12.2, precipitationProbability: 40 } }] };
const page = buildNflPage({ td, receiving, schedule, weather, results: { snapshots: [] }, history: { games: [] }, now: NOW });

test('page file: this week only, eligible players only, no fair odds', () => {
  assert.deepEqual(page.games.map(g => g.id), ['g1', 'g2']);
  assert.deepEqual(page.touchdowns.map(r => r.name), ['Jahmyr Gibbs', 'Live Guy']);
  assert.ok(!JSON.stringify(page).includes('fairAmericanOdds') && !JSON.stringify(page).includes('-285'));
  assert.equal(page.touchdowns[1].limited, true);
  assert.equal(page.receiving[0].kickoff, '2026-12-21T01:20Z');
  assert.equal(page.games[1].weather, null); // indoors
});

test('touchdown grading starts when the shown number became a probability', () => {
  const snap = (week, gameId, picks) => ({ week, gameId, anytimeTouchdown: picks });
  const games = [{ gameId: 'a', players: [{ playerId: '1', rushingTds: 1, receivingTds: 0 }, { playerId: '2', rushingTds: 0, receivingTds: 0 }] }];
  const snapshots = [snap(PROBABILITY_SINCE_WEEK - 1, 'a', [{ playerId: '1', score: 90 }]), ...Array.from({ length: 15 }, () => snap(PROBABILITY_SINCE_WEEK, 'a', [{ playerId: '1', score: 62 }, { playerId: '2', score: 61 }]))];
  const graded = gradeTouchdowns(snapshots, games);
  assert.equal(graded.graded, 30);
  assert.deepEqual(graded.calibration, [{ range: '60–70%', count: 30, shown: 61.5, scored: 50 }]);
  assert.deepEqual(gradeReceiving([{ gameId: 'a', receivingYards: [{ playerId: '2', projection: 50 }] }], [{ gameId: 'a', players: [{ playerId: '2', receivingYards: 30 }] }]), { graded: 1, typicalMiss: 20 });
});

test('live scoreboard overrides the saved state', () => {
  const merged = mergeLive(page.games, { games: [{ gameId: 'g2', state: 'post', status: 'Final', awayTeam: { score: 10 }, homeTeam: { score: 24 } }] });
  assert.equal(gameState(merged[1], NOW), 'post');
  assert.equal(gameStatus(merged[1], NOW), 'Final · MIA 10, GB 24');
  assert.equal(gameState(merged[0], NOW), 'pre');
});

test('rankings show only games that have not kicked off; team search', () => {
  assert.deepEqual(rankRows(page.touchdowns, page.games, { now: NOW }).map(r => r.name), ['Jahmyr Gibbs']);
  assert.deepEqual(rankRows(page.touchdowns, page.games, { now: NOW, query: 'gb' }).map(r => r.name), []);
  assert.deepEqual(rankRows(page.receiving, page.games, { now: NOW, query: 'det' }).map(r => r.name), ['Amon-Ra St. Brown']);
});

test('freshness and weather wording', () => {
  assert.equal(boardIsCurrent(page, NOW), true);
  assert.equal(boardIsCurrent(page, NOW + 80 * 60_000), false);
  assert.equal(weatherText(page.games[0].weather), '21°F · wind 12 mph · 40% rain');
  assert.equal(weatherText({ tempF: 70, windMph: 3, rainChance: 5 }), '70°F · wind 3 mph');
});

test('the NFL page is on the shared design', async () => {
  const html = await readFile(new URL('../website/nfl.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/tsl\/nfl\.js/);
  assert.doesNotMatch(html, /nfl-lab|sports-notebook|site-header|nfl-coming-soon/);
  const pages = JSON.parse(await readFile(new URL('../website/assets/tsl/pages.json', import.meta.url), 'utf8'));
  assert.ok(pages.pages.includes('nfl.html'));
});

test('TD correction: accepted only because it beat raw chances on held-out weeks, never reorders', () => {
  assert.equal(TD_CALIBRATION.accepted, true);
  assert.ok(TD_CALIBRATION.heldOut.brierCorrected < TD_CALIBRATION.heldOut.brierRaw);
  assert.ok(TD_CALIBRATION.heldOut.logLossCorrected < TD_CALIBRATION.heldOut.logLossRaw);
  assert.ok(TD_CALIBRATION.testedOn.weeks[0] > TD_CALIBRATION.fittedOn.weeks[1]);
  const points = [0, 0.05, 0.2, 0.4, 0.6, 0.81, 0.95].map(p => correctTdProbability(p));
  assert.ok(points.every((v, i) => !i || v >= points[i - 1]));
  assert.ok(Math.abs(correctTdProbability(0.81) - 0.56) < 0.02);
  assert.equal(correctTdProbability(0.4, { accepted: false }), 0.4);
});

test('TD record: raw table with a note until enough corrected picks are graded', () => {
  const games = [{ gameId: 'a', players: [{ playerId: '1', rushingTds: 1, receivingTds: 0 }, { playerId: '2', rushingTds: 0, receivingTds: 0 }] }];
  const snaps = (week, model, count) => Array.from({ length: count }, () => ({ week, gameId: 'a', ...(model ? { tdModel: model } : {}), anytimeTouchdown: [{ playerId: '1', score: 40 }, { playerId: '2', score: 30 }] }));
  const early = touchdownRecord([...snaps(10, null, 20), ...snaps(16, 'nfl-td-platt1', 5)], games, 'nfl-td-platt1');
  assert.equal(early.model, 'raw'); assert.equal(early.graded, 40); assert.match(early.note, /switches to them once/);
  const later = touchdownRecord([...snaps(10, null, 20), ...snaps(16, 'nfl-td-platt1', MIN_CORRECTED_GRADED / 2)], games, 'nfl-td-platt1');
  assert.equal(later.model, 'nfl-td-platt1'); assert.equal(later.graded, MIN_CORRECTED_GRADED); assert.equal(later.sinceWeek, 16);
  assert.match(later.note, /week 16 correction/);
  assert.equal(touchdownRecord(snaps(10, null, 20), games, 'raw').note, null);
});
