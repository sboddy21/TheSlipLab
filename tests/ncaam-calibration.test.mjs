import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { applyCalibration, calibratePrediction, fitPlatt } from '../scripts/ncaam/calibration.mjs';
import { hash } from '../scripts/ncaam/model.mjs';

const calibration = JSON.parse(await fs.readFile(new URL('../scripts/ncaam/calibration.json', import.meta.url), 'utf8'));
const config = JSON.parse(await fs.readFile(new URL('../scripts/ncaam/model-config.json', import.meta.url), 'utf8'));

test('the stored correction belongs to this exact Elo configuration and passed its held-out test', () => {
  assert.equal(calibration.accepted, true);
  assert.equal(calibration.eloConfigHash, hash(config));
  assert.ok(calibration.holdoutBrier.corrected < calibration.holdoutBrier.raw);
  for (const row of calibration.holdoutPicksAfter) assert.ok(Math.abs(row.shown - row.won) <= 5, row.range);
  assert.equal(calibration.holdoutPicksAfter.reduce((s, r) => s + r.count, 0), calibration.testedOn.picks, 'same picks before and after');
});

test('correction is monotonic, keeps 50% near 50%, and pushes favorites further from a coin flip', () => {
  let previous = 0;
  for (let p = 0.01; p < 1; p += 0.01) { const q = applyCalibration(p, calibration); assert.ok(q > previous); previous = q; }
  assert.ok(Math.abs(applyCalibration(0.5, calibration) - 0.5) < 0.03);
  assert.ok(applyCalibration(0.7, calibration) > 0.7);
});

test('a pick never changes side or eligibility; only the shown percentage changes', () => {
  const raw = { modelVersion: 'ncaam-elo-v1', homeProbability: 0.35, awayProbability: 0.65, side: 'away', probability: 0.65, eligible: true };
  const out = calibratePrediction(raw, calibration);
  assert.equal(out.side, 'away'); assert.equal(out.eligible, true);
  assert.ok(out.probability > 0.65); assert.equal(out.rawProbability, 0.65);
  assert.ok(Math.abs(out.homeProbability + out.awayProbability - 1) < 1e-12);
  assert.equal(out.modelVersion, 'ncaam-elo-v1+platt1');
  assert.deepEqual(calibratePrediction(raw, { ...calibration, accepted: false }), raw, 'a rejected correction is never applied');
  assert.deepEqual(calibratePrediction(raw, null), raw);
});

test('the fitter recovers a known distortion', () => {
  const rows = [];
  for (let i = 0; i < 4000; i++) {
    const p = 0.05 + 0.9 * ((i * 7919) % 4000) / 4000;
    const truth = 1 / (1 + Math.exp(-2 * Math.log(p / (1 - p))));
    rows.push({ p, y: ((i * 104729) % 1000) / 1000 < truth ? 1 : 0 });
  }
  const { a, b } = fitPlatt(rows);
  assert.ok(Math.abs(a - 2) < 0.25, `a=${a}`); assert.ok(Math.abs(b) < 0.15, `b=${b}`);
});
