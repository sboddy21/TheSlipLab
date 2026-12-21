import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkCalibration, checkModelLineAgreement, checkNbaMatchupInputs, checkFreshness, checkGameLines, checkNcaamPickGrading, checkNhlBoardIntegrity,
  checkPropLineQuota, checkSchedule, checkUngraded, overallStatus, teamKey
} from '../scripts/quality/checks.mjs';
import { espnGames, publicSummary, runChecks } from '../scripts/quality/run.mjs';

const now = Date.parse('2026-12-20T21:20:00Z'); // 4:20 PM Eastern

test('freshness fails on a board from an earlier day or one that stopped refreshing', () => {
  assert.equal(checkFreshness('NHL', { date: '2026-12-17', generatedAt: '2026-12-17T08:35:00Z' }, { now, maxAgeMinutes: 120 }).status, 'fail');
  assert.equal(checkFreshness('NHL', { date: '2026-12-20', generatedAt: '2026-12-20T18:00:00Z' }, { now, maxAgeMinutes: 120 }).status, 'fail');
  assert.equal(checkFreshness('NHL', { date: '2026-12-20', generatedAt: '2026-12-20T21:00:00Z' }, { now, maxAgeMinutes: 120 }).status, 'pass');
  assert.equal(checkFreshness('NHL', null, { now, maxAgeMinutes: 120 }).status, 'fail');
  assert.equal(checkFreshness('NHL', { date: '2026-12-20' }, { now, maxAgeMinutes: 120 }).status, 'fail', 'no timestamp is not trusted');
});

test('schedule matching ignores accents and punctuation but catches missing, extra and moved games', () => {
  assert.equal(teamKey('Montréal Canadiens'), teamKey('Montreal Canadiens'));
  assert.equal(teamKey('St. Louis Blues'), teamKey('St Louis Blues'));
  const board = [
    { away: 'Montréal Canadiens', home: 'Boston Bruins', start: '2026-12-21T00:00:00Z' },
    { away: 'St. Louis Blues', home: 'Utah Mammoth', start: '2026-12-21T02:00:00Z' }
  ];
  const same = [
    { away: 'Montreal Canadiens', home: 'Boston Bruins', start: '2026-12-21T00:00Z' },
    { away: 'St Louis Blues', home: 'Utah Mammoth', start: '2026-12-21T02:05Z' }
  ];
  assert.equal(checkSchedule('NHL', board, same, { source: 'ESPN', independent: true }).status, 'pass');
  const missing = checkSchedule('NHL', board.slice(0, 1), same, { source: 'ESPN', independent: true });
  assert.equal(missing.status, 'fail'); assert.deepEqual(missing.details.missing, ['St Louis Blues at Utah Mammoth']);
  const moved = checkSchedule('NHL', board, [same[0], { ...same[1], start: '2026-12-21T03:30Z' }], { source: 'ESPN', independent: true });
  assert.equal(moved.status, 'warn');
  assert.equal(checkSchedule('NHL', board, null, { source: 'ESPN', independent: true }).status, 'unknown');
  assert.match(checkSchedule('NCAAM', board, same, { source: 'ESPN', independent: false }).summary, /same source/);
});

test('ESPN scoreboard events are read by full team name', () => {
  const games = espnGames({ events: [{ date: '2026-12-21T00:00Z', competitions: [{ competitors: [
    { homeAway: 'home', team: { displayName: 'Boston Bruins', abbreviation: 'BOS' } },
    { homeAway: 'away', team: { displayName: 'Los Angeles Kings', abbreviation: 'LA' } }
  ] }] }] });
  assert.deepEqual(games, [{ away: 'Los Angeles Kings', home: 'Boston Bruins', start: '2026-12-21T00:00Z' }]);
});

test('NHL integrity catches players attached to the wrong game, duplicates and impossible numbers', () => {
  const games = [{ gameId: 1, away: { abbreviation: 'BOS' }, home: { abbreviation: 'TOR' } }];
  const good = { playerId: 1, playerName: 'A', team: 'BOS', opponent: 'TOR', gameId: 1, goalProbability: 30, shotsProjection: 3 };
  const goodHome = { ...good, playerId: 2, team: 'TOR', opponent: 'BOS' };
  assert.equal(checkNhlBoardIntegrity({ games, players: [good, goodHome] }).status, 'pass');
  const bad = checkNhlBoardIntegrity({ games, players: [good, good, { ...goodHome, team: 'MTL' }, { ...goodHome, playerId: 3, goalProbability: 140 }] });
  assert.equal(bad.status, 'fail');
  assert.equal(bad.details.problems.length, 3);
  assert.match(checkNhlBoardIntegrity({ games, players: [good] }).details.problems[0], /No players listed for: TOR/);
});

test('ungraded results: many overdue fails, a few overdue warns, recent games are fine', () => {
  const record = (kickoff, status = 'pending') => ({ kickoff, status });
  const opts = { now, isPending: r => r.status === 'pending', kickoffOf: r => r.kickoff };
  assert.equal(checkUngraded('NHL', [record('2026-12-20T00:00:00Z')], opts).status, 'pass');
  assert.equal(checkUngraded('NHL', [record('2026-12-10T00:00:00Z')], opts).status, 'warn');
  const many = checkUngraded('NHL', Array.from({ length: 5 }, () => record('2026-12-04T00:00:00Z')), opts);
  assert.equal(many.status, 'fail'); assert.equal(many.details.oldest, '2026-12-03');
});

test('pick grading must agree with the final score', () => {
  const pick = { side: 'home', selection: 'Duke', home: 'Duke', away: 'UNC', homeScore: 80, awayScore: 70, result: 'win' };
  assert.equal(checkNcaamPickGrading([pick, { ...pick, side: 'away', result: 'loss' }]).status, 'pass');
  assert.equal(checkNcaamPickGrading([{ ...pick, result: 'loss' }]).status, 'fail');
});

test('calibration compares shown probabilities with what happened', () => {
  const rows = (p, rate, n) => Array.from({ length: n }, (_, i) => ({ probability: p, hit: i < Math.round(rate * n) }));
  assert.equal(checkCalibration('NHL', 'goals', rows(0.25, 0.25, 100)).status, 'pass');
  const high = checkCalibration('MLB', 'home runs', rows(0.23, 0.146, 400));
  assert.equal(high.status, 'warn'); assert.match(high.summary, /higher than reality/);
  assert.equal(checkCalibration('NHL', 'goals', rows(0.2, 0.2, 10)).status, 'unknown');
});

test('game lines: valid, current, on the right game and internally consistent', () => {
  const kickoff = '2026-12-20T23:00Z';
  const q = (market, side, price, line = null, extra = {}) => ({ providerEventId: '9', market, side, price, line, quotedAt: '2026-12-20T21:10:00Z', ...extra });
  const game = { id: '9', state: 'pre', kickoff, away: { name: 'A' }, home: { name: 'B' },
    quotes: [q('moneyline', 'home', -150), q('moneyline', 'away', 130), q('spread', 'home', -110, -3.5), q('spread', 'away', -110, 3.5), q('total', 'over', -110, 141.5), q('total', 'under', -110, 141.5)] };
  assert.equal(checkGameLines('NCAAM', [game], { now }).status, 'pass');
  const broken = { ...game, quotes: [q('moneyline', 'home', 50), q('spread', 'home', -110, -3.5), q('spread', 'away', -110, 2.5), q('total', 'over', -110, 141.5, { quotedAt: '2026-12-20T19:00:00Z' }), q('total', 'under', -110, 139.5), q('moneyline', 'away', 130, null, { providerEventId: '8' })] };
  const result = checkGameLines('NCAAM', [broken], { now });
  assert.equal(result.status, 'fail');
  for (const pattern of [/isn't a valid price/, /don't mirror/, /minutes old/, /different totals/, /different game/]) {
    assert.ok(result.details.problems.some(p => pattern.test(p)), String(pattern));
  }
  const started = { ...game, state: 'in', kickoff: '2026-12-20T20:00Z' };
  assert.match(checkGameLines('NCAAM', [started], { now }).details.problems[0], /after the game started/);
});

test('PropLine quota warns before the free plan runs out', () => {
  assert.equal(checkPropLineQuota({ quota: { limit: '1000', used: '157', remaining: '843' } }).status, 'pass');
  assert.equal(checkPropLineQuota({ quota: { limit: '1000', used: '900', remaining: '100' } }).status, 'warn');
  assert.equal(checkPropLineQuota(null).status, 'unknown');
});

test('full run works offline, and the public summary shows statuses only', async () => {
  const boards = {
    'ncaam_board.json': { date: '2026-12-20', generatedAt: '2026-12-20T21:12:00Z', games: [] },
    'ncaam_picks.json': { picks: [{ side: 'home', selection: 'Duke Blue Devils', home: 'Duke Blue Devils', away: 'X', homeScore: 70, awayScore: 60, result: 'win', probability: 0.7, kickoff: '2026-12-01T00:00Z' }] }
  };
  const report = await runChecks({ now, offline: true, load: async file => boards[file] ?? null });
  assert.equal(report.mode, 'report-only');
  assert.equal(report.overall, overallStatus(report.findings));
  assert.equal(report.findings.find(f => f.sport === 'NHL' && f.check === 'freshness').status, 'fail', 'a missing NHL board is a failure');
  const summary = publicSummary(report);
  assert.doesNotMatch(summary, /Duke/, 'no board contents in the public log');
});

test('public summary lines never include player names from failed checks', () => {
  const games = [{ gameId: 1, away: { abbreviation: 'BOS' }, home: { abbreviation: 'TOR' } }];
  const bad = checkNhlBoardIntegrity({ games, players: [{ playerId: 1, playerName: 'Secret Skater', team: 'MTL', gameId: 1, goalProbability: 10, shotsProjection: 2 }] });
  const summary = publicSummary({ overall: 'fail', findings: [bad] });
  assert.match(summary, /player listing problem/);
  assert.doesNotMatch(summary, /Secret Skater/);
});

test('calibration allows for chance in small samples but still catches real gaps', () => {
  const rows = (n, p, hits) => Array.from({ length: n }, (_, i) => ({ probability: p, hit: i < hits }));
  // 88 picks shown at 45%, 37 won (42%): within normal chance.
  assert.equal(checkCalibration('NHL', 'goals', rows(88, 0.45, 37)).status, 'pass');
  // 88 picks shown at 45%, 20 won (23%): too far to be chance.
  assert.equal(checkCalibration('NHL', 'goals', rows(88, 0.45, 20)).status, 'warn');
  // Large sample: an 8-point gap is real.
  assert.equal(checkCalibration('NCAAM', 'picks', rows(1000, 0.75, 830)).status, 'warn');
});

test('model-vs-line: one disagreement warns, many fail, none passes', () => {
  const gap = disagrees => ({ disagrees, model: 0.6, market: disagrees ? 0.2 : 0.58 });
  const games = (bad, total) => Array.from({ length: total }, (_, i) => ({ label: `G${i}`, eligible: i === 0, gap: gap(i < bad) }));
  assert.equal(checkModelLineAgreement('NCAAM', games(0, 9)).status, 'pass');
  const one = checkModelLineAgreement('NCAAM', games(1, 9));
  assert.equal(one.status, 'warn');
  assert.match(one.summary, /1 published pick/);
  assert.equal(checkModelLineAgreement('NCAAM', games(4, 9)).status, 'fail');
  assert.equal(checkModelLineAgreement('NCAAM', [{ label: 'x', gap: null }]).status, 'unknown');
});

test('NBA matchup inputs: gaps in defense or pace are reported, total loss fails', () => {
  const games = { games: [{ awayTeam: { abbreviation: 'GSW' }, homeTeam: { abbreviation: 'MIL' } }, { awayTeam: { abbreviation: 'SAS' }, homeTeam: { abbreviation: 'NOP' } }] };
  const teams = list => ({ teams: list.map(teamAbbr => ({ teamAbbr })) });
  const all = ['GSW', 'MIL', 'SAS', 'NOP'];
  assert.equal(checkNbaMatchupInputs(games, teams(all), teams(all)).status, 'pass');
  const espnCodes = checkNbaMatchupInputs(games, teams(['GS', 'MIL', 'SA', 'NO']), teams(all));
  assert.equal(espnCodes.status, 'warn');
  assert.match(espnCodes.summary, /defense data for 3 team\(s\) \(GSW, SAS, NOP\)/);
  assert.match(checkNbaMatchupInputs(games, teams(all), { teams: [] }).summary, /pace data for 4 of 4 teams/);
  assert.equal(checkNbaMatchupInputs(games, { teams: [] }, teams(all)).status, 'fail');
  assert.equal(checkNbaMatchupInputs({ games: [] }, null, null).status, 'unknown');
});
