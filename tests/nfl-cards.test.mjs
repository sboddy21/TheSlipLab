import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePlay, gameZones, aggregate, rosterIndex, findId, PASS_ZONES, RUN_GAPS } from '../scripts/nfl/play_zones.mjs';
import { buildCards, caseFacts, playerLogs, passMap, runMap, level } from '../scripts/nfl/build_nfl_cards.mjs';
import { chartFor, cardTiles } from '../website/assets/tsl/nfl.js';

// The Dec 21 2026 Patriots at Chiefs game, from ESPN (trimmed).
const real = JSON.parse(fs.readFileSync(new URL('./fixtures/nfl/summary-kc-ne-dec21.json', import.meta.url), 'utf8'));

test('play text: where each pass and run went', () => {
  assert.deepEqual(parsePlay('(Shotgun) P.Mahomes pass short right to T.Kelce to KC 43 for 6 yards (R.Spillane; C.Davis).'),
    { kind: 'pass', passer: 'P.Mahomes', target: 'T.Kelce', zone: 'shortRight', caught: true, yards: 6 });
  assert.deepEqual(parsePlay('(Shotgun) P.Mahomes pass incomplete short right to J.Downs.'),
    { kind: 'pass', passer: 'P.Mahomes', target: 'J.Downs', zone: 'shortRight', caught: false, yards: 0 });
  assert.equal(parsePlay('(Shotgun) T.DeVito pass incomplete deep left to R.Stevenson.').zone, 'deepLeft');
  assert.deepEqual(parsePlay('K.Walker left end to KC 37 for -3 yards (M.Williams).'), { kind: 'run', runner: 'K.Walker', gap: 'leftEnd', yards: -3 });
  assert.deepEqual(parsePlay('B.Brown reported in as eligible.  R.Stevenson up the middle to KC 49 for no gain (N.Bolton).'), { kind: 'run', runner: 'R.Stevenson', gap: 'middle', yards: 0 });
  assert.equal(parsePlay('(Shotgun) K.Walker right guard to NE 2 for 3 yards (M.Jones; C.Davis).').gap, 'rightGuard');
  assert.equal(parsePlay('(Shotgun) P.Mahomes scrambles up the middle to NE 37 for 3 yards (Dr.Jones).'), null, 'scrambles are left out');
  assert.equal(parsePlay('K.Walker left tackle to KC 40 for 5 yards. PENALTY on KC-T.Smith, Holding, 10 yards, enforced at KC 35 - No Play.'), null);
  assert.equal(parsePlay('M.Araiza punts 57 yards to end zone, Center-J.Winchester, Touchback.'), null);
});

test('a real game: every play placed, names matched to ESPN IDs', () => {
  const g = gameZones(real);
  assert.equal(g.home, 'KC');
  assert.ok(g.plays >= 100);
  assert.ok(g.matched / g.plays > 0.9, `${g.matched} of ${g.plays} matched`);
  const index = rosterIndex(real);
  const kelce = findId(index, 'KC', 'T.Kelce');
  assert.ok(kelce);
  assert.ok(g.players[kelce].targets.shortRight[0] >= 2);
  const def = g.defense.NE;
  assert.ok(PASS_ZONES.some(z => def.pass[z][0] > 0) && RUN_GAPS.some(k => def.run[k][0] > 0), 'New England defended the Chiefs plays');
});

const blank = n => Object.fromEntries((n === 'pass' ? PASS_ZONES : RUN_GAPS).map(k => [k, n === 'pass' ? [0, 0, 0] : [0, 0]]));
test('season areas: defenses ranked 1st = allows the most', () => {
  const games = {};
  ['AAA', 'BBB', 'CCC'].forEach((t, i) => {
    const pass = blank('pass'); pass.shortMiddle = [30, 20, 150 + i * 60];
    const run = blank('run'); run.leftTackle = [20, 60 + i * 20];
    games[t] = { date: '2026-12-01', teams: [t, 'ZZZ'], home: t, players: {}, defense: { [t]: { pass, run } } };
  });
  const out = aggregate({ games });
  assert.equal(out.passDefense.CCC.shortMiddle.rank, 1);
  assert.equal(out.passDefense.CCC.shortMiddle.rate, 9, '270 yards on 30 targets');
  assert.equal(out.runDefense.AAA.leftTackle.rank, 3);
  assert.equal(level(1, 32), 'soft');
  assert.equal(level(32, 32), 'tough');
});

test('game logs: target and carry share of the team, home or road', () => {
  const history = { games: [{ gameId: '1', gameDate: '2026-12-21T18:00Z', players: [
    { playerId: '10', team: 'KC', opponent: 'NE', targets: 9, carries: 0, receptions: 7, receivingYards: 80 },
    { playerId: '11', team: 'KC', opponent: 'NE', targets: 3, carries: 15, receptions: 2, receivingYards: 10, rushingYards: 70 }] }] };
  const logs = playerLogs(history, { games: { '1': { home: 'KC' } } });
  assert.equal(logs.get('10')[0].targetShare, 0.75);
  assert.equal(logs.get('11')[0].carryShare, 1);
  assert.equal(logs.get('10')[0].home, true);
});

test('maps need enough plays; levels come from the defense ranks', () => {
  const targets = blank('pass'); targets.shortRight = [20, 15, 160]; targets.deepLeft = [5, 2, 70];
  const m = passMap(targets, { shortRight: { rate: 8.9, rank: 2, of: 32 } }, 'targets');
  assert.equal(m.total, 25);
  assert.equal(m.zones.shortRight.share, 80);
  assert.equal(m.zones.shortRight.perTarget, 8);
  assert.equal(m.zones.shortRight.level, 'soft');
  assert.equal(passMap(blank('pass'), {}, 'targets'), null);
  const runs = blank('run'); runs.middle = [30, 120];
  assert.equal(runMap(runs, {}).gaps.middle.perCarry, 4);
});

const games = vals => vals.map((v, i) => ({ d: `2026-12-${String(28 - i * 3).padStart(2, '0')}`, opp: 'NE', home: i % 2 === 0, receivingYards: v, receptions: Math.round(v / 10), targetShare: i < 3 ? 0.3 : 0.2, carryShare: 0 }));
test('case for and against, from the numbers only', () => {
  const pass = { zones: { shortRight: { share: 40, rank: 3, of: 32, level: 'soft', oppRate: 8.4 } } };
  const c = caseFacts({ market: 'receivingYards', row: { line: 52.5, projection: 61, pick: 'over', pickChance: 0.63 }, games: games([70, 80, 66, 40, 58, 61, 30, 55, 72, 20]), opponent: 'NE', home: true, pass });
  const titles = c.over.map(f => f.title);
  assert.ok(titles.includes('Bigger role lately'));
  assert.ok(c.over.length <= 3);
  const all = [...c.over, ...c.under].map(f => f.title + f.text).join(' ');
  assert.doesNotMatch(all, /\b(edge|value|lock|guarantee)/i);
  const zone = caseFacts({ market: 'receivingYards', row: { line: 52.5 }, games: games([50, 50, 50, 50, 50, 50]), opponent: 'NE', home: true, pass });
  assert.match(zone.over.find(f => f.title === 'His area is open tonight').text, /40% of his targets go short right\. NE allows 8\.4 yards per target there, 3rd most in the league\./);
});

test('cards: one per player, tabs for his props, the right chart', () => {
  const props = { week: 17, rows: [
    { market: 'receivingYards', playerId: '10', name: 'Travis Kelce', team: 'KC', opponent: 'NE', home: true, position: 'TE', gameId: '9', kickoff: '2026-12-28T18:00Z', projection: 61, line: 52.5, pick: 'over', pickChance: 0.63 },
    { market: 'receptions', playerId: '10', name: 'Travis Kelce', team: 'KC', opponent: 'NE', home: true, position: 'TE', gameId: '9', kickoff: '2026-12-28T18:00Z', projection: 6.1, line: 5.5 }] };
  const history = { games: games([70, 80, 66, 40, 58, 61, 30, 55, 72, 20, 45]).map((g, i) => ({ gameId: String(i), gameDate: g.d, players: [{ playerId: '10', team: 'KC', opponent: 'NE', targets: 8, receptions: g.receptions, receivingYards: g.receivingYards }, { playerId: '11', team: 'KC', opponent: 'NE', targets: 24 }] })) };
  const cards = buildCards({ props, history, zones: { games: { g: gameZones(real) } } });
  const c = cards.players[0];
  assert.equal(cards.sport, 'NFL');
  assert.deepEqual(Object.keys(c.markets), ['receptions', 'receivingYards']);
  assert.equal(c.usage.label, 'Target share');
  assert.equal(c.usage.season, 25);
  assert.equal(c.markets.receivingYards.last10.length, 10);
  assert.equal(c.markets.receivingYards.chance, 63);
  assert.equal(chartFor('receivingYards', { pass: {}, run: null }), 'pass');
  assert.equal(chartFor('rushingYards', { pass: {}, run: null }), null);
  assert.deepEqual(cardTiles(c.markets.receivingYards, c), [['Projection', '61.0'], ['Line', '52.5'], ['Model', 'Over 63%'], ['Target share', `${c.usage.last3}%`]]);
});
