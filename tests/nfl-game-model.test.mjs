import test from 'node:test';
import assert from 'node:assert/strict';
import { espnOdds, ratingGames, gameProjections, walkForward, testSummary, sideRecord, homeWinChance, MARGIN_SD } from '../scripts/nfl/game_model.mjs';
import { buildNflPage } from '../scripts/nfl/build_nfl_page.mjs';
import { gameDetails, lineText, testText } from '../website/assets/tsl/nfl.js';
import { createNflGameAiHandler, matchupFacts } from '../website/api/nfl-game-ai.mjs';

const NOW = Date.parse('2026-12-27T15:00:00Z');
const TEAMS = ['KC', 'BUF', 'DET', 'PHI', 'DAL', 'NYG', 'MIA', 'NE'];
// Team strength: KC best ... NE worst. 12 weeks played, week 13 upcoming.
const strength = Object.fromEntries(TEAMS.map((t, i) => [t, 10 - i * 3]));
function schedule() {
  const games = [];
  for (let week = 1; week <= 13; week++) {
    const order = TEAMS.map((t, i) => TEAMS[(i + week) % TEAMS.length]);
    for (let k = 0; k < 4; k++) {
      const home = order[k], away = order[7 - k];
      const kickoff = new Date(Date.parse('2026-09-10T17:00:00Z') + (week - 1) * 7 * 86_400_000).toISOString();
      const done = week <= 12;
      const margin = strength[home] - strength[away] + 2 + ((week * 7 + k * 3) % 11) - 5;
      const total = 44 + ((week + k) % 9);
      games.push({ gameId: `${week}${k}`, seasonType: 2, week, kickoffUTC: done ? kickoff : '2026-12-28T18:00:00Z', completed: done, state: done ? 'post' : 'pre', neutralSite: false,
        homeTeam: { abbreviation: home, displayName: `${home} Team` }, awayTeam: { abbreviation: away, displayName: `${away} Team` },
        homeScore: done ? Math.round((total + margin) / 2) : null, awayScore: done ? Math.round((total - margin) / 2) : null,
        odds: { homeSpread: -(strength[home] - strength[away] + 2), total: 47.5, homeMoneyline: -150, awayMoneyline: 130 } });
    }
  }
  return { season: 2026, games };
}

test('ESPN odds: "KC -3.5" becomes the home spread, from either side', () => {
  assert.deepEqual(espnOdds([{ details: 'KC -3.5', overUnder: 47.5, homeTeamOdds: { moneyLine: -170 }, awayTeamOdds: { moneyLine: 145 }, provider: { name: 'ESPN BET' } }], 'KC', 'BUF'),
    { homeSpread: -3.5, total: 47.5, homeMoneyline: -170, awayMoneyline: 145, provider: 'ESPN BET' });
  assert.equal(espnOdds([{ details: 'BUF -2', overUnder: 44 }], 'KC', 'BUF').homeSpread, 2);
  assert.equal(espnOdds([{ details: 'EVEN', overUnder: 41 }], 'KC', 'BUF').homeSpread, 0);
  assert.equal(espnOdds([{ moneyline: { home: { close: { odds: '-120' } }, away: { close: { odds: '+100' } } }, details: 'KC -1.5' }], 'KC', 'BUF').homeMoneyline, -120);
  assert.equal(espnOdds([], 'KC', 'BUF'), null);
  assert.equal(espnOdds([{ details: '' }], 'KC', 'BUF'), null);
});

test('projections: better team favored, home edge learned, win chance from a 13.5-point spread', () => {
  assert.equal(MARGIN_SD, 13.5);
  assert.ok(Math.abs(homeWinChance(13.5) - 0.841) < 0.002);
  const s = schedule();
  const week13 = new Set(s.games.filter(g => g.week === 13).map(g => g.gameId));
  const { byId, test: t, homeEdge } = gameProjections(s, week13, NOW);
  assert.equal(byId.size, 4);
  for (const [id, { projection: p, line }] of byId) {
    const g = s.games.find(x => x.gameId === id);
    assert.ok(p && line);
    assert.equal(Math.sign(p.margin), Math.sign(strength[g.homeTeam.abbreviation] - strength[g.awayTeam.abbreviation] + 2) || Math.sign(p.margin));
    assert.ok(Math.abs(p.homeScore + p.awayScore - p.total) < 0.2);
    assert.ok(p.homeWinChance > 0 && p.homeWinChance < 1);
    assert.equal(p.homeWinChance > 0.5, p.margin > 0);
  }
  assert.ok(homeEdge > 0);
  assert.ok(t.games > 30 && t.modelWinnerRate > 50, JSON.stringify(t));
  assert.ok(t.spread && t.total, 'ESPN kept lines on past games: graded');
});

test('walk-forward test never uses the week it projects', () => {
  const s = schedule();
  const games = ratingGames(s);
  const rows = walkForward(games);
  assert.ok(rows.every(r => r.week >= 4));
  // Changing week 8's results can't change week 8's projections.
  const changed = ratingGames({ ...s, games: s.games.map(g => (g.week === 8 ? { ...g, homeScore: 0, awayScore: 60 } : g)) });
  const a = rows.filter(r => r.week === 8).map(r => r.predictedMargin), b = walkForward(changed).filter(r => r.week === 8).map(r => r.predictedMargin);
  assert.deepEqual(a, b);
  assert.deepEqual(sideRecord([{ predictedMargin: 5, actualMargin: 7, market: { homeSpread: -3 } }, { predictedMargin: 5, actualMargin: 2, market: { homeSpread: -3 } }, { predictedMargin: 1, actualMargin: 3, market: { homeSpread: -3 } }], 'spread'), { wins: 1, losses: 1, rate: 50 });
  assert.equal(testSummary([], 2026), null);
});

test('page: each game gets the line and the projection; finished games none', () => {
  const s = schedule();
  const page = buildNflPage({ td: { week: 13, rows: [] }, receiving: { rows: [] }, schedule: s, weather: {}, results: { snapshots: [] }, history: { games: [] }, now: NOW });
  assert.equal(page.games.length, 4);
  assert.ok(page.games.every(g => g.projection && g.line?.total === 47.5));
  assert.ok(page.gameTest.games > 30);
  const past = buildNflPage({ td: { week: 5, rows: [] }, receiving: { rows: [] }, schedule: s, weather: {}, results: { snapshots: [] }, history: { games: [] }, now: NOW });
  assert.ok(past.games.every(g => g.projection === null && g.score));
});

test('Games tab: model vs line for winner, spread and total, with why', () => {
  const game = { id: '1', indoor: false, weather: { tempF: 30, windMph: 22, rainChance: 10 }, home: { abbreviation: 'KC', name: 'Kansas City Chiefs' }, away: { abbreviation: 'BUF', name: 'Buffalo Bills' },
    line: { homeSpread: -1.5, total: 47.5, homeMoneyline: -125, awayMoneyline: 105 },
    projection: { homeScore: 26.4, awayScore: 21.2, margin: 5.2, total: 47.6, homeWinChance: 0.65, limited: false, ratings: { home: { offense: 3.1, defense: 2.2 }, away: { offense: 1.5, defense: -0.4 } } } };
  assert.deepEqual(lineText(game), ['KC −1.5', 'O/U 47.5']);
  const d = gameDetails(game);
  assert.equal(d.moneyline.text, 'KC 65% to win');
  assert.match(d.moneyline.line, /^Line: KC −125 · BUF \+105$/);
  assert.equal(d.spread.model, 'KC −5');
  assert.equal(d.spread.side, 'Model side: KC −1.5 (by 3.7)');
  assert.equal(d.total.side, 'Model matches the line');
  assert.match(d.why[0], /^Projected BUF 21, KC 26, with KC at home\.$/);
  assert.ok(d.why.some(w => /22 mph/.test(w)), 'wind the model does not use');
  const flip = gameDetails({ ...game, line: { homeSpread: 3, total: 41 } });
  assert.equal(flip.spread.side, 'Model side: KC +3 (by 8.2)');
  assert.equal(flip.total.side, 'Model side: Over 41 (by 6.6)');
  assert.ok(flip.why.includes('The model and the line disagree on who should win.'));
  assert.equal(gameDetails({ ...game, projection: null }), null);
  assert.match(testText({ games: 150, modelWinnerRate: 64.1, lineWinnerRate: 66.2, typicalMarginMiss: 10.8, spread: { wins: 70, losses: 74, rate: 48.6 } }), /went 70–74 \(48\.6%\)/);
  assert.match(testText({ games: 150, modelWinnerRate: 64.1, typicalMarginMiss: 10.8 }), /didn’t keep enough past lines/);
});

test('AI says: members only, facts from the page, fresh upcoming games only', async () => {
  const now = NOW;
  const game = { id: '501', kickoff: '2026-12-28T18:00:00Z', state: 'pre', indoor: false, weather: { tempF: 30, windMph: 5, rainChance: 0 },
    home: { abbreviation: 'KC', name: 'Kansas City Chiefs' }, away: { abbreviation: 'BUF', name: 'Buffalo Bills' }, line: { homeSpread: -1.5, total: 47.5 },
    projection: { homeScore: 26.4, awayScore: 21.2, margin: 5.2, total: 47.6, homeWinChance: 0.65, ratings: { home: { offense: 3, defense: 2, games: 16 }, away: { offense: 1, defense: 0, games: 16 } } } };
  const page = { sport: 'NFL', generatedAt: new Date(now - 10 * 60_000).toISOString(), games: [game], gameTest: { games: 150, modelWinnerRate: 64, spread: { rate: 48.6 } }, homeEdge: 1.7 };
  const read = { headline: 'h', overview: 'o', moneyline: 'm', spread: 's', total: 't', risks: ['r'] };
  const reply = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const seen = [];
  const make = access => createNflGameAiHandler({ checkAccess: async () => access, readPage: async () => page, writeRead: async facts => { seen.push(facts); return read; }, apiKey: () => 'k', now: () => now });
  let res = reply(); await make({ allowed: false, status: 401 })({ method: 'POST', body: { gameId: '501' } }, res);
  assert.equal(res.code, 401);
  res = reply(); await make({ allowed: true })({ method: 'POST', body: { gameId: '501', projection: { homeScore: 99 } } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(seen[0].projectedScore, { away: 21, home: 26 }, 'facts come from the page, not the request');
  assert.equal(seen[0].seasonTest.spreadSideRate, 48.6);
  assert.equal(seen[0].homeFieldPoints, 1.7);
  res = reply(); await make({ allowed: true })({ method: 'POST', body: { gameId: '999' } }, res);
  assert.equal(res.code, 409);
  const stale = createNflGameAiHandler({ checkAccess: async () => ({ allowed: true }), readPage: async () => ({ ...page, generatedAt: new Date(now - 2 * 3600_000).toISOString() }), writeRead: async () => read, apiKey: () => 'k', now: () => now });
  res = reply(); await stale({ method: 'POST', body: { gameId: '501' } }, res);
  assert.equal(res.code, 503);
  assert.equal(matchupFacts({ ...game, indoor: true }, null, null).weather, 'indoors');
});
