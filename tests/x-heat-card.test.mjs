import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCard, altText } from '../scripts/x/render.mjs';
import { nhlHeatImage } from '../scripts/x/sheets.mjs';
import { buildHeat } from '../scripts/nhl/heat.mjs';
import sharp from 'sharp';

test('X: the NHL shot-map card renders at 1600x900 with alt text', async () => {
  const s = Array.from({ length: 50 }, (_, i) => [68 + (i % 3), -22 + (i % 2), i % 6 === 0 ? 1 : 0]);
  const shots = { games: Object.fromEntries(Array.from({ length: 16 }, (_, k) => [k, { date: `2026-11-${String(k + 1).padStart(2, '0')}`,
    players: { '1': { team: 'EDM', g: 1, a: 1, sog: 4, toi: 21, ppg: 0, z: { crease: [0, 0], slot: [2, 1], wide: [2, 0], point: [0, 0] }, s: s.slice(k * 3, k * 3 + 4) } } }])) };
  const heat = buildHeat({ board: { date: '2026-12-30', players: [{ playerId: 1 }] }, shots });
  const p = { id: '1', name: 'Leon Draisaitl', team: 'EDM', opponent: 'BOS', home: false, position: 'C', start: '2026-12-31T00:30:00Z',
    zones: { slot: { share: 48.8, pct: 10, rank: 25, of: 32 } }, stats: { goals: { chance: 39, last10: [{ v: 1 }, { v: 0 }] } } };
  const img = nhlHeatImage(p, heat, 1, heat.pool);
  assert.equal(img.kind, 'heat');
  const meta = await sharp(await renderCard(img)).metadata();
  assert.deepEqual([meta.width, meta.height], [1600, 900]);
  assert.match(altText(img), /39% chance to score tonight/);
});

test('X: the NBA shot-chart card renders at 1600x900', async () => {
  const { buildHeat } = await import('../scripts/nba/heat.mjs');
  const { nbaHeatImage } = await import('../scripts/x/sheets.mjs');
  const s = Array.from({ length: 120 }, (_, i) => [10 + (i % 30), 2 + (i % 20), i % 2]);
  const heat = buildHeat({ cards: { date: '2026-12-30', players: [{ id: '1' }] }, shots: { games: { g: { players: { '1': { team: 'LAL', s } }, box: { '1': ['LAL', 'G', 36, 33, 8, 9, 4] } } } } });
  const player = { id: '1', name: 'Luka Doncic', team: 'LAL', opponent: 'MEM', home: true, start: '2026-12-31T03:30:00Z', stats: { points: { last10: [{ v: 31 }, { v: 38 }] } } };
  const img = nbaHeatImage({ player, stat: 'points', side: 'over', line: 33.5, pct: 58, projection: 35.2 }, heat);
  const meta = await sharp(await renderCard(img)).metadata();
  assert.deepEqual([meta.width, meta.height], [1600, 900]);
  assert.match(altText(img), /Over 33\.5 points: 58% chance/);
});
