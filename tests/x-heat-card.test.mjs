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
