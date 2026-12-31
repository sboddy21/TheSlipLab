import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID, decodeHeat, heatPixels, courtOverlay, courtHeight } from '../website/lib/nba-heat.mjs';
import { buildHeat, profiles, density, MIN_SHOTS } from '../scripts/nba/heat.mjs';
import { nbaHeatImage, nbaPlayerCards } from '../scripts/x/sheets.mjs';

// Shooter "a" lives in the right corner (x 47, y 2); "b" at the rim; "c" a few threes and twos.
const spots = (x, y, n, made = 0) => Array.from({ length: n }, (_, i) => [x + (i % 3) - 1, y + (i % 2), i < made ? 1 : 0]);
const store = { games: {} };
for (let k = 0; k < 16; k++) store.games[k] = {
  players: { a: { team: 'BOS', s: spots(47, 2, 8, 3) }, b: { team: 'BOS', s: spots(25, 1, 8, 5) }, c: { team: 'NYK', s: spots(25, 24, 3, 1) } },
  box: { a: ['BOS', 'G', 34, 22, 4, 5, 3], b: ['BOS', 'C', 30, 14, 11, 2, 0], c: ['NYK', 'F', 24, 9, 5, 1, 1] } };

test('NBA shot charts: hot where he shoots more than the league, percentiles among regulars', () => {
  assert.ok(Math.abs(density([[25, 0]]).values.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const prof = profiles(store);
  assert.equal(prof.pool, 3);
  assert.equal(prof.players.get('a').ppg, 22);
  assert.equal(prof.players.get('a').pct.ppg, 67, 'two of three score less');
  const out = buildHeat({ cards: { date: '2026-12-30', players: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }, shots: store });
  assert.deepEqual(Object.keys(out.players), ['a', 'b'], `only players with ${MIN_SHOTS}+ shots`);
  const a = out.players.a, heat = decodeHeat(a.heat), cell = (x, y) => heat[(y - GRID.y0) * GRID.nx + (x - GRID.x0)];
  assert.equal(heat.length, GRID.nx * GRID.ny);
  assert.ok(cell(47, 2) > 0.8, 'hot in his corner');
  assert.ok(cell(25, 1) < 0, 'cold at the rim, where the league shoots more than he does');
  assert.deepEqual(a.season, { gp: 16, pts: 22, reb: 4, ast: 5 });
  assert.equal(a.values.fgpct, 37.5);
  assert.equal(a.made, 48);
});

test('NBA court drawing: basket at the top, ESPN x left to right, three-point corners straight', () => {
  const v = new Float32Array(GRID.nx * GRID.ny);
  for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) v[j * GRID.nx + i] = GRID.x0 + i > 25 ? 1 : -1;
  const w = 50, h = Math.round(courtHeight(w)), px = heatPixels(v, w, h), red = (c, r) => px[(r * w + c) * 4] > px[(r * w + c) * 4 + 2];
  assert.ok(red(45, 20) && !red(5, 20), 'ESPN x=50 on the right');
  const svg = courtOverlay(500, courtHeight(500)).svg;
  assert.match(svg, /<circle cx="250" cy="52.5"/, 'rim at the top center, 5.25 ft below the baseline');
  assert.match(svg, /M30 0 V141\.9\d+ A 237\.5 237\.5 0 0 0 470 141\.9/, 'corners run straight up to the arc');
});

test('X: NBA shot-chart card when tonight\'s charts are in; the old card otherwise', () => {
  const heat = buildHeat({ cards: { date: '2026-12-30', players: [{ id: 'a' }] }, shots: store });
  const player = { id: 'a', name: 'Jaylen Brown', team: 'BOS', opponent: 'NYK', home: false, position: 'G', start: '2026-12-31T00:30:00Z',
    zones: { corner3: { share: 44, oppPct: 41.2, rank: 3, of: 30 }, rim: { share: 10, oppPct: 60, rank: 20, of: 30 } },
    stats: { points: { last10: [20, 25, 19, 30].map(v => ({ v })) } } };
  const img = nbaHeatImage({ player, stat: 'points', side: 'over', line: 21.5, pct: 61, projection: 23.4 }, heat);
  assert.equal(img.kind, 'heat'); assert.equal(img.sport, 'NBA');
  assert.deepEqual(img.box, { label: 'Over 21.5 points', value: '61%', sub: 'Our chance · projection 23' });
  assert.deepEqual(img.hits, [false, true, false, true]);
  assert.equal(img.note, 'Tonight vs NYK: 44% of his shots come from the corners. Teams make 41.2% there against NYK, 3rd highest in the league.');
  assert.deepEqual(img.tiles.map(t => t.label), ['Points', 'Rebounds', 'Assists', 'Threes made', 'Field goal %', 'Minutes']);
  assert.equal(nbaHeatImage({ player: { ...player, id: 'zz' }, stat: 'points', side: 'over', line: 21.5, pct: 61, projection: 23.4 }, heat), null);
  assert.equal(nbaPlayerCards(null, null, null, Date.now(), heat), null, 'no slate, no post');
});
