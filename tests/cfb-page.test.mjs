import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { homeWinChance, updatePicks, buildCfbPage, backtestSummary, MARGIN_SD } from '../scripts/cfb/build_cfb_page.mjs';
import { boardIsCurrent, gameView, filterGames, gameState, gameDetails, testText } from '../website/assets/tsl/cfb.js';
import { sideRecord } from '../scripts/cfb/build_cfb_page.mjs';
import { createCfbAnalysisHandler, matchupFacts } from '../website/api/cfb-ai-analysis.mjs';

const NOW = Date.parse('2026-12-21T15:00:00Z');
const team = (id, name, short, extra = {}) => ({ id, name, short, rank: null, record: '9-3', score: null, ...extra });
const game = (id, kickoff, margin, extra = {}) => ({ id, date: kickoff, state: 'pre', completed: false, neutral: true, venue: 'Bowl Stadium', home: team(String(id) + '1', `Home ${id}`, `H${id}`), away: team(String(id) + '2', `Away ${id}`, `A${id}`), projection: { model: 'm', homeScore: 30, awayScore: 30 - margin, margin, total: 60 - margin, dataQuality: 'full' }, market: null, ...extra });

test('win chance from a projected margin uses the tested 16-point spread', () => {
  assert.equal(MARGIN_SD, 16);
  assert.ok(Math.abs(homeWinChance(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(homeWinChance(16) - 0.841) < 0.002);
  assert.ok(homeWinChance(-10) < 0.5);
});

test('picks freeze before kickoff, skip TBD teams, then grade from final scores', () => {
  const games = [game(1, '2026-12-22T22:30Z', 10), game(2, '2026-12-23T01:00Z', -4), game(3, '2026-12-21T12:00Z', 7), game(4, '2027-01-20T00:30Z', 3, { home: team('-1', 'TBD', 'TBD') })];
  const picks = updatePicks(null, games, [], NOW);
  assert.deepEqual(picks.picks.map(p => [p.gameId, p.side]).sort(), [['1', 'home'], ['2', 'away']]);
  const moved = updatePicks(picks, games.map(g => ({ ...g, projection: { ...g.projection, margin: -30 } })), [], NOW + 3600_000);
  assert.deepEqual(moved.picks.map(p => p.side).sort(), ['away', 'home']);
  const finals = [{ ...games[0], completed: true, home: { ...games[0].home, score: 21 }, away: { ...games[0].away, score: 24 } }];
  const graded = updatePicks(moved, [], finals, NOW + 86400_000);
  assert.equal(graded.picks.find(p => p.gameId === '1').result, 'loss');
  assert.equal(updatePicks(graded, [], [], NOW + 9 * 86400_000).picks.find(p => p.gameId === '2').result, 'void');
});

test('2025 test summary compares the model with the closing line', () => {
  const row = (predictedMargin, actualMargin, homeSpread) => ({ season: 2025, predictedMargin, actualMargin, market: { homeSpread } });
  assert.deepEqual(backtestSummary([row(5, 7, -3), row(-2, 3, -1), row(1, 0, -2), row(4, -6, 2)]), { season: 2025, games: 3, modelWinnerRate: 33.3, lineWinnerRate: 100, spread: { wins: 2, losses: 2, rate: 50 } });
});

test('page file: no sportsbook quotes or betting fields, real teams only', () => {
  const board = { season: 2026, weekStart: '2026-12-21', weekEnd: '2026-12-27', generatedAt: new Date(NOW).toISOString(),
    games: [game(1, '2026-12-22T22:30Z', 10, { market: { homeSpread: -9.5, total: 56.5, source: 'ESPN scoreboard' }, oddsRetrievedAt: new Date(NOW).toISOString(), sportsbookQuotes: [{ quotedAt: 'x', price: -110 }], leans: [{ edge: 5 }] }), game(9, '2027-01-20T00:30Z', 0, { away: team('-2', 'TBD', 'TBD') })] };
  const page = buildCfbPage({ board, picks: { picks: [] }, backtest: null, now: NOW });
  assert.equal(page.games.length, 1);
  const text = JSON.stringify(page);
  for (const word of ['sportsbookQuotes', 'leans', 'edge', 'price', 'quotedAt']) assert.ok(!text.includes(word), word);
  assert.equal(page.games[0].line.homeSpread, -9.5);
});

test('views: kickoff order, line shown only when recent, disagreement flagged', () => {
  const page = { sport: 'NCAAF', generatedAt: new Date(NOW).toISOString() };
  assert.equal(boardIsCurrent(page, NOW + 30 * 60_000), true);
  assert.equal(boardIsCurrent(page, NOW + 61 * 60_000), false);
  const fresh = new Date(NOW - 60_000).toISOString(), old = new Date(NOW - 7 * 3600_000).toISOString();
  const raw = [
    { id: 'b', kickoff: '2026-12-23T01:00Z', state: 'pre', neutral: true, away: team('2', 'Buffalo', 'BUFF'), home: team('1', 'North Texas', 'UNT'), projection: { homeScore: 34, awayScore: 27, margin: 7, homeWinChance: homeWinChance(7) }, line: { homeSpread: 10.5, total: 48, lineSeenAt: fresh } },
    { id: 'a', kickoff: '2026-12-22T22:30Z', state: 'pre', neutral: false, away: team('3', 'Kennesaw', 'KENN'), home: team('4', 'Tulsa', 'TLSA', { rank: 20 }), projection: { homeScore: 33, awayScore: 23, margin: 10, homeWinChance: homeWinChance(10) }, line: { homeSpread: -9.5, total: 56.5, lineSeenAt: old } }
  ];
  const views = filterGames(raw.map(g => gameView(g, NOW)), 'upcoming');
  assert.deepEqual(views.map(v => v.id), ['a', 'b']);
  assert.equal(views[0].matchup, 'Kennesaw at (20) Tulsa');
  assert.deepEqual(views[0].lines, []);
  assert.deepEqual(views[1].lines, ['BUFF −10.5', 'O/U 48']);
  assert.ok(views[1].disagreement);
  assert.equal(gameState({ kickoff: '2026-12-21T12:00Z', state: 'pre' }, NOW), 'in');
});

test('the college football page is on the shared design', async () => {
  const html = await readFile(new URL('../website/cfb.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/tsl\/cfb\.js/);
  assert.doesNotMatch(html, /assets\/cfb\.js|nba-lab|college-board|sports-notebook|site-header/);
});

test('model side against the closing spread and total, skipping pushes', () => {
  const r = (pm, am, hs, pt, at, t) => ({ predictedMargin: pm, actualMargin: am, predictedTotal: pt, actualTotal: at, market: { homeSpread: hs, total: t } });
  assert.deepEqual(sideRecord([r(5, 7, -3, 50, 55, 48), r(-2, 3, -1, 40, 45, 44), r(1, 2, -2, 60, 60, 60)], 'spread'), { wins: 1, losses: 1, rate: 50 });
  assert.deepEqual(sideRecord([r(5, 7, -3, 50, 55, 48), r(-2, 3, -1, 40, 45, 44), r(1, 2, -2, 60, 60, 60)], 'total'), { wins: 1, losses: 1, rate: 50 });
  assert.equal(sideRecord([], 'total'), null);
});

// Dec 26 2026, Virginia vs Northwestern at Yankee Stadium (NU -3, O/U 43.5).
const uva = { id: '501', kickoff: '2026-12-26T17:00:00Z', state: 'pre', neutral: true, venue: 'Yankee Stadium',
  away: team('77', 'Virginia Cavaliers', 'UVA'), home: team('78', 'Northwestern Wildcats', 'NU'),
  projection: { homeScore: 23.2, awayScore: 24.1, margin: -0.9, total: 47.3, homeWinChance: homeWinChance(-0.9), limited: false,
    ratings: { home: { offense: -1.4, defense: 2.2, games: 12 }, away: { offense: 1.8, defense: 0.6, games: 12 } } },
  line: { homeSpread: -3, total: 43.5, lineSeenAt: new Date(NOW - 60_000).toISOString() } };

test('details: model moneyline, spread and total next to the line, and why', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const game = { ...uva, line: { ...uva.line, lineSeenAt: new Date(now - 60_000).toISOString() } };
  const d = gameDetails(game, gameView(game, now));
  assert.equal(d.moneyline.text, 'UVA 52% to win');
  assert.match(d.moneyline.odds, /^Model odds: UVA −\d+ · NU \+\d+$/);
  assert.equal(d.spread.model, 'UVA −0.9');
  assert.equal(d.spread.line, 'NU −3');
  assert.equal(d.spread.side, 'Model side: UVA +3 (by 3.9)');
  assert.equal(d.total.model, '47.3');
  assert.equal(d.total.side, 'Model side: Over 43.5 (by 3.8)');
  assert.equal(d.why[0], 'Projected UVA 24, NU 23 on a neutral field.');
  assert.match(d.why.join(' '), /Northwestern Wildcats: offense −1\.4, defense \+2\.2/);
  assert.match(d.why.join(' '), /disagree on who should win/);
  assert.equal(gameDetails(game, { ...gameView(game, now), state: 'post' }), null);
  const noLine = gameDetails({ ...game, line: null }, gameView({ ...game, line: null }, now));
  assert.equal(noLine.spread.line, null);
  assert.equal(noLine.total.side, null);
});

test('accuracy card adds the spread and total records honestly', () => {
  const text = testText({ season: 2025, games: 811, modelWinnerRate: 71.9, lineWinnerRate: 73.7, spread: { wins: 395, losses: 402, rate: 49.6 }, total: { wins: 410, losses: 392, rate: 51.1 } });
  assert.match(text, /Against the spread, the model's side went 395–402 \(49\.6%\)\. On totals, the model's side went 410–392 \(51\.1%\)\. Close to a coin flip/);
  assert.doesNotMatch(text, /\b(edge|value bet|lock|guaranteed)\b/i);
});

const reply = () => { const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; return r; };
test('AI read: members only, server-side facts, current pregame games only', async () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const page = { sport: 'NCAAF', generatedAt: new Date(now - 5 * 60_000).toISOString(), test: { modelWinnerRate: 71.9, lineWinnerRate: 73.7, spread: { rate: 49.6 }, total: { rate: 51.1 } }, games: [uva] };
  const seen = [];
  const read = { headline: 'h', overview: 'o', moneyline: 'm', spread: 's', total: 't', risks: ['r'] };
  const make = access => createCfbAnalysisHandler({ checkAccess: async () => access, readPage: async () => page, writeRead: async facts => { seen.push(facts); return read; }, apiKey: () => 'k', now: () => now });
  let res = reply(); await make({ allowed: false, status: 401 })({ method: 'POST', body: { gameId: '501' } }, res);
  assert.equal(res.code, 401);
  res = reply(); await make({ allowed: false, status: 403 })({ method: 'POST', body: { gameId: '501' } }, res);
  assert.equal(res.code, 403);
  res = reply(); await make({ allowed: true })({ method: 'POST', body: { gameId: '501', games: [{ projection: { homeScore: 99 } }] } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(res.body, { ...read, gameId: '501' });
  assert.deepEqual(seen[0].projectedScore, { away: 24, home: 23 }, 'facts come from the page, not the request');
  assert.equal(seen[0].modelTest2025.spreadSideRate, 49.6);
  res = reply(); await make({ allowed: true })({ method: 'POST', body: { gameId: '999' } }, res);
  assert.equal(res.code, 409);
  const stale = createCfbAnalysisHandler({ checkAccess: async () => ({ allowed: true }), readPage: async () => ({ ...page, generatedAt: new Date(now - 2 * 3600_000).toISOString() }), writeRead: async () => read, apiKey: () => 'k', now: () => now });
  res = reply(); await stale({ method: 'POST', body: { gameId: '501' } }, res);
  assert.equal(res.code, 503);
  assert.equal(matchupFacts(uva, null).modelTest2025, null);
});

test('picks far from the line are flagged when saved and counted apart (Dec 30 2026)', async () => {
  const { updatePicks, buildCfbPage } = await import('../scripts/cfb/build_cfb_page.mjs');
  const { recordMeta, farText } = await import('../website/assets/tsl/cfb.js');
  const now = Date.parse('2026-12-30T12:00:00Z');
  const team = (id, name) => ({ id, name, short: name });
  const games = [
    { id: 1, date: '2026-12-30T16:30:00Z', state: 'pre', home: team(2, 'Auburn'), away: team(3, 'Louisville'), projection: { margin: -2 }, market: { homeSpread: -14.5 } },
    { id: 4, date: '2026-12-30T20:00:00Z', state: 'pre', home: team(5, 'Kentucky'), away: team(6, 'Penn State'), projection: { margin: -1 }, market: { homeSpread: 1.5 } }
  ];
  const picks = updatePicks(null, games, [], now);
  const byId = Object.fromEntries(picks.picks.map(p => [p.gameId, p]));
  assert.equal(byId['1'].flagged, true);
  assert.equal(byId['4'].flagged, undefined);
  const finals = [{ ...games[0], completed: true, home: { ...games[0].home, score: 61 }, away: { ...games[0].away, score: 17 } },
    { ...games[1], completed: true, home: { ...games[1].home, score: 20 }, away: { ...games[1].away, score: 24 } }];
  const graded = updatePicks(picks, [], finals, now + 86400_000);
  const page = buildCfbPage({ board: { games: [] }, picks: graded, now: now + 86400_000 });
  assert.deepEqual([page.record.wins, page.record.losses, page.record.graded], [1, 0, 1]);
  assert.deepEqual(page.record.flagged, { wins: 0, losses: 1 });
  assert.match(recordMeta({ ...page.record, pending: 0 }), /Not counted: 1 game flagged far from the line before kickoff \(0–1\)\./);
  assert.match(farText({ favorite: 'Louisville', disagreement: { market: 0.18 } }), /^Far from the betting line: the line gives Louisville 18%\. Usually opt-outs/);
});
