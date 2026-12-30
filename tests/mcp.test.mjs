import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, board, lookupPlayer, trackRecord, vulnerableDefense } from '../website/lib/mcp-tools.mjs';
import { createMcpHandler, keyOk } from '../website/api/mcp.mjs';

const NOW = Date.parse('2026-12-29T20:00:00Z'), LATER = '2026-12-30T00:30:00Z', EARLIER = '2026-12-29T18:00:00Z';
const KEY = 'k'.repeat(32);

function res() {
  const r = { statusCode: 200, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  return r;
}
const req = (body, key = KEY, method = 'POST') => ({ method, url: `/api/mcp${key ? `?key=${key}` : ''}`, headers: {}, body });

test('every tool has a name, description and object schema', () => {
  assert.deepEqual(TOOLS.map(t => t.name), ['get_board', 'lookup_player', 'get_track_record', 'get_vulnerable_defense']);
  for (const t of TOOLS) { assert.ok(t.description.length > 40); assert.equal(t.inputSchema.type, 'object'); }
  assert.doesNotMatch(JSON.stringify(TOOLS), /\block\b|edge|beats the price/i);
});

test('the key must match and be long enough', () => {
  assert.equal(keyOk(req({}), { MCP_TEST_KEY: KEY }), true);
  assert.equal(keyOk(req({}, 'nope'), { MCP_TEST_KEY: KEY }), false);
  assert.equal(keyOk(req({}, null), { MCP_TEST_KEY: KEY }), false);
  assert.equal(keyOk(req({}, 'short'), { MCP_TEST_KEY: 'short' }), false);
  assert.equal(keyOk({ ...req({}, null), headers: { authorization: `Bearer ${KEY}` } }, { MCP_TEST_KEY: KEY }), true);
});

test('NHL board: upcoming goal chances, highest first', () => {
  const cards = { generatedAt: EARLIER, players: [
    { name: 'A', team: 'TOR', opponent: 'BOS', start: LATER, stats: { goals: { chance: 31 }, shots: { projection: 3.42 } } },
    { name: 'B', team: 'BOS', opponent: 'TOR', start: LATER, stats: { goals: { chance: 40 }, shots: { projection: 4 } } },
    { name: 'C', team: 'NYR', opponent: 'NJD', start: EARLIER, stats: { goals: { chance: 50 } } }] };
  const out = board('NHL', { 'nhl_cards.json': cards }, { now: NOW });
  assert.deepEqual(out.plays.map(p => p.player), ['B', 'A']);
  assert.equal(out.plays[1].goalChance, '31%');
  assert.equal(out.plays[1].shotsProjection, 3.4);
});

test('NCAAM and CFB boards', () => {
  const n = board('NCAAM', { 'ncaam_board.json': { games: [
    { state: 'pre', kickoff: LATER, prediction: { eligible: true, side: 'home', probability: 0.81 }, home: { shortName: 'Duke' }, away: { shortName: 'UNC' } },
    { state: 'post', kickoff: EARLIER, prediction: { eligible: true, side: 'home', probability: 0.9 }, home: { shortName: 'X' }, away: { shortName: 'Y' } }] } }, { now: NOW });
  assert.deepEqual(n.picks, [{ pick: 'Duke', opponent: 'UNC', tipoff: n.picks[0].tipoff, winChance: '81%' }]);
  const c = board('CFB', { 'cfb_board.json': { games: [{ state: 'pre', date: LATER, projection: { homeScore: 27.4, awayScore: 20.6 }, home: { location: 'Ohio State' }, away: { location: 'Texas' } }] } }, { now: NOW });
  assert.equal(c.games[0].projected, 'Texas 21, Ohio State 27');
});

test('NFL board uses calibrated TD chances only, plus props', () => {
  const td = { generatedAt: EARLIER, probabilityModel: 'raw', rows: [{ launchEligible: true, touchdownProbability: 50, kickoffUTC: LATER, playerId: 1, playerName: 'Raw Guy' }] };
  const props = { rows: [{ name: 'Q', team: 'KC', opponent: 'LV', kickoff: LATER, pick: 'over', pickChance: 0.612, line: 245.5, market: 'passingYards', projection: 262.3 }] };
  const out = board('NFL', { 'nfl_td_decision_center.json': td, 'nfl_props.json': props }, { now: NOW });
  assert.equal(out.touchdowns.length, 0);
  assert.equal(out.props[0].bet, 'Over 245.5 passingYards');
  assert.equal(out.props[0].chance, '61%');
});

test('player lookup: partial name, accents, reasons, too many matches', () => {
  const nba = { players: [{ name: 'Nikola Jokić', team: 'DEN', opponent: 'LAL', start: LATER, stats: { rebounds: { projection: 12.34, line: 11.5, chance: { side: 'over', pct: 58.2 }, last10: [{ v: 13 }, { v: 9 }], last10Over: 6, case: { over: [{ text: 'Up' }], under: [{ text: 'Down' }] } } } }] };
  const out = lookupPlayer('jokic', { 'nba_cards.json': nba }, { sport: 'NBA' });
  assert.equal(out.found, true);
  const m = out.players[0].markets[0];
  assert.equal(m.projection, '12'); assert.equal(m.chance, 'over 58%'); assert.deepEqual(m.lastTen, [13, 9]); assert.deepEqual(m.reasonsOver, ['Up']);
  assert.equal(lookupPlayer('nobody', { 'nba_cards.json': nba }, { sport: 'NBA' }).found, false);
  const many = { players: Array.from({ length: 6 }, (_, i) => ({ name: `Smith ${i}`, team: 'X', stats: {} })) };
  assert.equal(lookupPlayer('smith', { 'nba_cards.json': many }, { sport: 'NBA' }).matches.length, 6);
});

test('track record keeps the misses and filters by sport', () => {
  const rec = { generatedAt: EARLIER, sports: [{ sport: 'NCAAM', headline: { value: '82%', label: 'right' }, detail: '1,069 right, 227 wrong', table: { title: 't', columns: ['a'], rows: [['1']] } }, { sport: 'NBA', detail: 'x' }], comingBack: [] };
  const out = trackRecord(rec, { sport: 'ncaam' });
  assert.equal(out.sports.length, 1);
  assert.match(out.sports[0].detail, /wrong/);
});

test('vulnerable defense passes along the matchup and players', () => {
  const out = vulnerableDefense('NBA', { vulnerable: [{ defense: 'WAS', offense: 'BOS', start: LATER, headline: 'WAS allow the most rebounds to centers', value: '20 per 48 min', rank: 1, of: 30, props: [{ name: 'P', label: 'Over 9.5 reb', projection: 11, chance: 57 }] }] }, { now: NOW });
  assert.equal(out.defenses[0].rank, '1 of 30');
  assert.equal(out.defenses[0].players[0].chance, '57%');
});

test('handler: initialize, list, call, notification, errors', async () => {
  const fetcher = async url => ({ ok: true, status: 200, json: async () => (String(url).includes('track_record') ? { sports: [{ sport: 'NBA', detail: 'd' }] } : null), text: async () => '' });
  const h = createMcpHandler({ fetcher, env: { MCP_TEST_KEY: KEY }, now: () => NOW });
  let r = res(); await h(req({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }), r);
  assert.equal(r.body.result.protocolVersion, '2025-06-18'); assert.equal(r.body.result.serverInfo.name, 'the-slip-lab'); assert.ok(r.body.result.capabilities.tools);
  r = res(); await h(req({ jsonrpc: '2.0', method: 'notifications/initialized' }), r); assert.equal(r.statusCode, 202);
  r = res(); await h(req({ jsonrpc: '2.0', id: 2, method: 'tools/list' }), r); assert.equal(r.body.result.tools.length, 4);
  r = res(); await h(req({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_board', arguments: { sport: 'MLB' } } }), r); assert.equal(r.body.result.isError, true);
  r = res(); await h(req({ jsonrpc: '2.0', id: 4, method: 'nope' }), r); assert.equal(r.body.error.code, -32601);
  r = res(); await h(req({}, 'wrong'), r); assert.equal(r.statusCode, 401); assert.match(r.headers['www-authenticate'], /resource_metadata/);
  r = res(); await h(req({}, KEY, 'GET'), r); assert.equal(r.statusCode, 405);
  r = res(); await createMcpHandler({ env: {} })(req({}), r); assert.equal(r.statusCode, 401);
});

test('NBA board: posted stats only, best price for the side, started games left out', () => {
  const cards = { players: [
    { id: '1', gameId: 'g', name: 'Big', team: 'DEN', opponent: 'LAL', start: LATER, stats: {
      rebounds: { line: 11.5, projection: 12.6, chance: { side: 'over', pct: 61 }, last10Over: 7 },
      assists: { line: 9.5, projection: 11, chance: { side: 'over', pct: 70 } } } },
    { id: '2', gameId: 'h', name: 'Early', start: EARLIER, stats: { rebounds: { line: 5.5, projection: 7, chance: { side: 'over', pct: 66 } } } }] };
  const lines = { fetchedAt: EARLIER, lines: [
    { gameId: 'g', playerId: '1', market: 'rebounds', line: 11.5, book: 'DraftKings', overOdds: -120, overDecimalOdds: 1.83 },
    { gameId: 'g', playerId: '1', market: 'rebounds', line: 11.5, book: 'FanDuel', overOdds: 105, overDecimalOdds: 2.05 },
    { gameId: 'g', playerId: '1', market: 'assists', line: 9.5, book: 'FanDuel', overOdds: 100, overDecimalOdds: 2 }] };
  const out = board('NBA', { 'nba_cards.json': cards, 'nba_market_lines.json': lines }, { now: NOW });
  assert.equal(out.plays.length, 1);
  assert.equal(out.plays[0].bet, 'Over 11.5 rebounds');
  assert.equal(out.plays[0].bestPrice, '+105 at FanDuel');
  assert.equal(out.plays[0].chance, '61%');
});

test('NBA board gives the price time and break-even; NBA record adds the by-stat misses', async () => {
  const { breakEven, nbaByStat } = await import('../website/lib/mcp-tools.mjs');
  assert.equal(breakEven(-110), 52.4); assert.equal(breakEven(150), 40);
  const cards = { players: [{ id: '1', gameId: 'g', name: 'Big', start: LATER, stats: { rebounds: { line: 11.5, projection: 12.6, chance: { side: 'over', pct: 61 }, last10Over: 7 } } }] };
  const lines = { lines: [{ gameId: 'g', playerId: '1', market: 'rebounds', line: 11.5, book: 'FanDuel', overOdds: -110, overDecimalOdds: 1.91, fetchedAt: '2026-12-29T23:55:00Z' }] };
  const p = board('NBA', { 'nba_cards.json': cards, 'nba_market_lines.json': lines }, { now: NOW }).plays[0];
  assert.equal(p.breakEven, '52.4%'); assert.match(p.priceAsOf, /6:55/);
  const by = nbaByStat({ markets: { rebounds: { samples: 900, mae: 1.8, vsLine: { samples: 300, projectionMae: 2, lineMae: 2 } } } });
  assert.deepEqual(by[0].vsSportsbookLine, { games: 300, ourMiss: 2, lineMiss: 2 });
  const rec = trackRecord({ sports: [{ sport: 'NBA' }] }, { calibration: { markets: { rebounds: { samples: 1, mae: 1 } } } });
  assert.equal(rec.sports[0].byStat[0].stat, 'rebounds');
});

test('get_board CFB: a warning on games far from the betting line (Dec 30 2026)', async () => {
  const { board } = await import('../website/lib/mcp-tools.mjs');
  const now = Date.parse('2026-12-30T12:00:00Z');
  const g = (id, home, away, margin, homeSpread) => ({ id, date: '2026-12-30T16:30:00Z', state: 'pre', home: { location: home }, away: { location: away }, projection: { homeScore: 27, awayScore: 27 - margin, margin }, market: { homeSpread } });
  const out = board('CFB', { 'cfb_board.json': { generatedAt: '2026-12-30T11:00:00Z', games: [g(1, 'Auburn', 'Louisville', -2, -14.5), g(2, 'Kentucky', 'Penn State', -1, 1.5)] } }, { now });
  assert.match(out.games[0].warning, /Far from the betting line/);
  assert.equal(out.games[1].warning, undefined);
});
