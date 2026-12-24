import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calibrationPoints, isProbabilityTable } from '../website/assets/tsl/calibration.js';

test('chart points come straight from the track-record tables', () => {
  const nhl = { columns: ['Shown', 'Skaters', 'Scored'], rows: [['0–10%', '2,573', '8%'], ['30–40%', '398', '28%']] };
  assert.deepEqual(calibrationPoints(nhl), [{ shown: 5, actual: 8, count: 2573, label: '0–10%' }, { shown: 35, actual: 28, count: 398, label: '30–40%' }]);
  assert.equal(isProbabilityTable(nhl), true);
  assert.equal(isProbabilityTable({ columns: ['Stat', 'Projection', 'Season average'], rows: [['Points', '4.42', '4.42']] }), false, 'NBA miss table is not a chance table');
});

test('every chance table in the live track record can be charted', () => {
  const record = JSON.parse(fs.readFileSync(new URL('../website/data/track_record.json', import.meta.url), 'utf8'));
  for (const sport of record.sports.filter(s => /^Shown$/i.test(s.table?.columns?.[0] || ''))) {
    const points = calibrationPoints(sport.table);
    assert.equal(points.length, sport.table.rows.length, sport.sport);
    assert.ok(points.every(p => p.shown > 0 && p.shown < 100 && p.actual >= 0 && p.actual <= 100 && p.count > 0), sport.sport);
  }
});
