import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { reasoning, topScorers, lastWeek, buildTouchdownAi } from '../scripts/nfl/build_nfl_touchdown_ai.mjs';
import { isCurrent, upcoming, lastWeekLine } from '../website/assets/tsl/nfl-touchdown-ai.js';

const row = (id, chance, kickoff, extra = {}) => ({
  playerId: id, playerName: `Player ${id}`, team: 'CAR', opponent: 'CIN', homeAway: 'home', position: 'RB', kickoffUTC: kickoff,
  depthRank: 1, roleLabel: 'Lead-back candidate', readiness: 'active_no_roster_injury', launchEligible: true, touchdownProbability: chance,
  probabilityRange: { low: chance - 6, high: chance + 6 }, practiceReport: { gameStatus: 'monitored' },
  probabilityInputs: { currentSeasonGames: 13, currentSeasonTdPerGame: 1.31 },
  historicalPerGame: { inside10Carries: 2.8, inside10Targets: 0.2, redZoneCarries: 4, redZoneTargets: 0.9 },
  recentSixPerGame: { inside10Carries: 2.6, inside10Targets: 0.2, redZoneCarries: 5.8, redZoneTargets: 1 },
  components: { goalLineOpportunity: 92, redZoneOpportunity: 70, touchdownHistory: 100, roleCertainty: 94, scoringEnvironment: 70 },
  matchup: { defensiveVulnerabilityPercentile: 72, projectedTeamTouchdownsBaseline: 2.8, leagueTouchdownsPerGame: 2.5 },
  weather: { forecast: { windMph: 22, precipitationProbability: 10 } }, ...extra
});
const NOW = Date.parse('2026-12-20T15:00:00Z');

test('reasons come only from the board numbers, strongest first, with risks', () => {
  const r = reasoning(row('1', 52.8, '2026-12-20T18:00:00Z'));
  assert.equal(r.headline, '17 rushing and receiving touchdowns in 13 games this season (1.31 per game).');
  assert.match(r.reasons[0], /^Gets the ball near the goal line: 2\.8 carries inside the 10 per game/);   // 0.2 targets too small to mention
  assert.ok(r.reasons.includes("CIN's defense has been more generous than 72% of the league to touchdowns by running backs."));
  assert.ok(r.reasons.includes("The lead back on CAR's current depth chart."));
  assert.deepEqual(r.risks, ['No specific red flags this week, but a touchdown is never a sure thing.']);   // wind not a risk for a back
  const risky = reasoning(row('2', 30, '2026-12-20T18:00:00Z', { position: 'WR', roleLabel: 'Rotational receiver', readiness: 'limited', practiceReport: { gameStatus: 'questionable' },
    matchup: { defensiveVulnerabilityPercentile: 20 }, probabilityInputs: { currentSeasonGames: 3, currentSeasonTdPerGame: 0.33 } }));
  assert.ok(risky.risks.some(t => /Injury report: questionable/.test(t)));
  assert.ok(risky.risks.some(t => /Shares the work \(rotational receiver\)/.test(t)));
  assert.ok(risky.risks.some(t => /tougher defenses against wide receivers/.test(t)));
  assert.ok(risky.risks.some(t => /only 3 games/.test(t)));
  assert.ok(risky.risks.some(t => /Windy forecast \(22 mph\)/.test(t)));
});

test('top scorers: upcoming games only, out players dropped, best 10 by chance', () => {
  const rows = [row('a', 40, '2026-12-20T18:00:00Z'), row('b', 60, '2026-12-20T14:00:00Z'), row('c', 55, '2026-12-21T01:00:00Z'), row('d', 70, '2026-12-20T18:00:00Z', { practiceReport: { gameStatus: 'out' } }),
    ...Array.from({ length: 12 }, (_, i) => row(`x${i}`, 10 + i, '2026-12-20T21:00:00Z'))];
  const top = topScorers({ rows }, NOW);
  assert.equal(top.length, 10);
  assert.deepEqual(top.slice(0, 2).map(p => [p.rank, p.id]), [[1, 'c'], [2, 'a']]);
  assert.ok(!top.some(p => p.id === 'b' || p.id === 'd'));
});

test("last week's top 10 is the latest fully final week, graded from box scores", () => {
  const results = { snapshots: [
    { week: 14, gameId: 'g1', anytimeTouchdown: [{ playerId: '1', playerName: 'A', score: 70 }, { playerId: '2', playerName: 'B', score: 50 }] },
    { week: 15, gameId: 'g9', anytimeTouchdown: [{ playerId: '9', playerName: 'Z', score: 80 }] }
  ] };
  const history = { games: [{ gameId: 'g1', players: [{ playerId: '1', rushingTds: 1 }, { playerId: '2', receivingTds: 0 }] }] };
  const last = lastWeek(results, history);
  assert.equal(last.week, 14); assert.equal(last.scored, 1); assert.equal(last.graded, 2);
  assert.equal(lastWeekLine(last), '1 of 2 scored');
  const page = buildTouchdownAi({ td: { week: 15, rows: [row('a', 40, '2026-12-20T18:00:00Z')] }, results, history, now: NOW });
  assert.ok(isCurrent(page, NOW)); assert.ok(!isCurrent(page, NOW + 27 * 3600_000));
  assert.equal(upcoming(page, Date.parse('2026-12-20T19:00:00Z')).length, 0);
});

test('page is on the shared design and linked from the NFL page', () => {
  const html = fs.readFileSync('website/nfl-touchdown-ai.html', 'utf8');
  assert.match(html, /assets\/tsl\/nfl-touchdown-ai\.js/);
  assert.doesNotMatch(html, /site-header|nfl-editorial/);
  assert.match(fs.readFileSync('website/nfl.html', 'utf8'), /href="\/nfl-touchdown-ai\.html"/);
});
