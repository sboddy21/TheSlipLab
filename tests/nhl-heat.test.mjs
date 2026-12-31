import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID, encodeHeat, decodeHeat, heatColor, heatPixels, rinkOverlay, rinkHeight } from '../website/lib/nhl-heat.mjs';
import { density, heatFor, buildHeat, MIN_SHOTS } from '../scripts/nhl/heat.mjs';

const spotsAt = (x, y, n, g = 0) => Array.from({ length: n }, (_, i) => [x + (i % 3) - 1, y + (i % 2), i < g ? 1 : 0]);
const store = { games: {} };
// Ten games: a shooter who lives at the left circle (x 69, y -22), a net-front player, and a point shooter.
for (let k = 0; k < 16; k++) store.games[k] = { date: `2026-11-${String(k + 1).padStart(2, '0')}`, players: {
  '1': { team: 'EDM', g: k % 2, a: 1, sog: 4, toi: 21, ppg: k % 4 === 0 ? 1 : 0, z: { crease: [0, 0], slot: [2, k % 2], wide: [3, 0], point: [0, 0] }, s: spotsAt(69, -22, 5, k % 2) },
  '2': { team: 'EDM', g: 0, a: 0, sog: 2, toi: 15, ppg: 0, z: { crease: [3, 0], slot: [0, 0], wide: [0, 0], point: [0, 0] }, s: spotsAt(85, 0, 2) },
  '3': { team: 'BOS', g: 0, a: 1, sog: 2, toi: 23, ppg: 0, z: { crease: [0, 0], slot: [0, 0], wide: [0, 0], point: [3, 0] }, s: spotsAt(35, 10, 2) } } };

test('heat maps: stored as signed bytes, red where he shoots more than the league', () => {
  const v = [-1, -0.5, 0, 0.5, 1];
  assert.deepEqual(Array.from(decodeHeat(encodeHeat(v)), x => Math.round(x * 100) / 100), [-1, -0.5, 0, 0.5, 1]);
  assert.deepEqual(heatColor(1), [128, 8, 36]);
  assert.deepEqual(heatColor(-1), [33, 82, 160]);
  const d = density([[69, -22]]);
  assert.ok(Math.abs(d.values.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const out = buildHeat({ board: { date: '2026-12-30', players: [{ playerId: 1 }, { playerId: 2 }, { playerId: 3 }] }, shots: store, now: Date.parse('2026-12-30T18:00:00Z') });
  assert.deepEqual(Object.keys(out.players), ['1'], `only skaters with ${MIN_SHOTS}+ shots`);
  const p = out.players['1'], heat = decodeHeat(p.heat);
  assert.equal(heat.length, GRID.nx * GRID.ny);
  const cell = (x, y) => heat[((y - GRID.y0) / GRID.step) * GRID.nx + (x - GRID.x0) / GRID.step];
  assert.ok(cell(69, -22) > 0.8, 'hot at his circle');
  assert.ok(cell(85, 0) < 0, 'cold at the net front, where the league shoots more than he does');
  assert.equal(p.goals.length, 8);
  assert.deepEqual(p.season, { gp: 16, g: 8, a: 16, sog: 64 });
  assert.equal(out.pool, 3);
  assert.equal(p.pct.toipg, 33, 'percentile = share of the pool below him: 1 of 3 plays less');
  const px = heatPixels(heat, 40, Math.round(rinkHeight(40)));
  assert.equal(px.length, 40 * Math.round(rinkHeight(40)) * 4);
  assert.match(rinkOverlay(400, rinkHeight(400), p.goals).svg, /circle[^>]+fill="#FFE29A"/);
});

// The image render itself is checked in x-heat-card.test.mjs: it needs sharp, which the NHL job doesn't install.
test('X: shot-map card when tonight\'s maps are in, the old card otherwise', async () => {
  const S = await import('../scripts/x/sheets.mjs');
  const heat = buildHeat({ board: { date: '2026-12-30', players: [{ playerId: 1 }] }, shots: store });
  const p = { id: '1', name: 'Leon Draisaitl', team: 'EDM', opponent: 'BOS', home: false, position: 'C', start: '2026-12-31T00:30:00Z',
    zones: { slot: { share: 48.8, pct: 10, rank: 25, of: 32 }, wide: { share: 23.2, pct: 3.4, rank: 14, of: 32 } }, stats: { goals: { chance: 39, last10: [1, 0, 2].map(v => ({ v })) } } };
  const img = S.nhlHeatImage(p, heat, 1, heat.pool);
  assert.equal(img.kind, 'heat');
  assert.equal(img.note, 'Tonight vs BOS: BOS allows a goal on 10.0% of slot shots, 8th fewest in the league. 49% of his shots come from there.');
  assert.deepEqual(img.tiles.map(t => t.label), ['Goals / 60', 'Shots / 60', 'Shooting %', 'PP goals / game', 'Ice time', 'Slot + net front']);
  assert.equal(S.nhlHeatImage({ ...p, id: '2' }, heat, 1, 3), null, 'no map for him: old card');
});

test('heat maps face the right way: the attacker\'s left (NHL +y) is drawn on the left', () => {
  const v = new Float32Array(GRID.nx * GRID.ny);
  for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) v[j * GRID.nx + i] = GRID.y0 + j * GRID.step > 0 ? 1 : -1;
  const w = 40, h = Math.round(rinkHeight(w)), px = heatPixels(v, w, h), row = Math.round(h / 2);
  const red = c => px[(row * w + c) * 4] > px[(row * w + c) * 4 + 2];
  assert.ok(red(3) && !red(w - 4), 'left side hot');
  const svg = rinkOverlay(400, rinkHeight(400), [[69, 22]]).svg;
  const cx = Number(svg.match(/<circle cx="([\d.]+)"[^>]+fill="#FFE29A"/)[1]);
  assert.ok(cx < 200, 'a goal from the left circle sits on the left');
});
