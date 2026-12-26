import test from 'node:test';
import assert from 'node:assert/strict';
import { overUnderTest, sideRows } from '../scripts/analysis/over-under-test.mjs';

test('over/under test: model chance per side, real hit rate and return at the best price', () => {
  const snap = (i, proj, actual) => ({ playerId: `p${i}`, gameId: 'g', date: '2026-12-20', capturedAt: '2026-12-20T15:00:00Z', status: 'graded',
    projections: { threes: proj }, actual: { threes: actual },
    lines: [{ market: 'threes', line: 2.5, overDecimalOdds: 1.9, underDecimalOdds: 1.95 }, { market: 'threes', line: 2.5, overDecimalOdds: 2.0, underDecimalOdds: 1.8 }] });
  const history = { snapshots: [snap(1, 1.2, 1), snap(2, 1.2, 4), snap(3, 4.5, 5), snap(4, 4.5, 6), { ...snap(5, 1, 1), status: 'pending' }] };
  const rows = sideRows(history);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].overPrice, 2.0, 'best over price');
  assert.equal(rows[0].underPrice, 1.95, 'best under price');
  const m = overUnderTest(history).markets.threes;
  assert.equal(m.overRate, 0.75);
  const unders = m.under.filter(b => b.n), overs = m.over.filter(b => b.n);
  assert.equal(unders.reduce((n, b) => n + b.n, 0), 2);
  assert.equal(overs.reduce((n, b) => n + b.n, 0), 2);
  assert.equal(overs.find(b => b.n === 2).returnPerUnit, 1, 'two overs at 2.0 both hit');
  assert.equal(unders.find(b => b.n === 2).hitRate, 0.5);
});
