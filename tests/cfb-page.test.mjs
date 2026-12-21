import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { homeWinChance, updatePicks, buildCfbPage, backtestSummary, MARGIN_SD } from '../scripts/cfb/build_cfb_page.mjs';
import { boardIsCurrent, gameView, filterGames, gameState } from '../website/assets/tsl/cfb.js';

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
  assert.deepEqual(backtestSummary([row(5, 7, -3), row(-2, 3, -1), row(1, 0, -2), row(4, -6, 2)]), { season: 2025, games: 3, modelWinnerRate: 33.3, lineWinnerRate: 100 });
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
