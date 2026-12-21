import test from 'node:test';
import assert from 'node:assert/strict';
import { isBattedBall, isBarrel } from '../scripts/mlb/build_pitch_type_damage.js';
import { HR_CALIBRATION, correctHrChance } from '../scripts/mlb/hr-calibration.mjs';
import { readFile } from 'node:fs/promises';

test('only pitches put in play count as batted balls', () => {
  assert.equal(isBattedBall({ type: 'X', launch_speed: '101' }), true);
  assert.equal(isBattedBall({ type: 'S', launch_speed: '101', description: 'foul' }), false); // foul with exit velocity
  assert.equal(isBattedBall({ type: 'S', events: 'strikeout' }), false);
  assert.equal(isBattedBall({ type: 'B', events: 'walk' }), false);
});

test('barrels follow Statcast: its own code first, else the official windows', () => {
  assert.equal(isBarrel({ launch_speed_angle: '6', launch_speed: '90' }), true);
  assert.equal(isBarrel({ launch_speed_angle: '4', launch_speed: '105', launch_angle: '25' }), false);
  assert.equal(isBarrel({ launch_speed: '98', launch_angle: '28' }), true);
  assert.equal(isBarrel({ launch_speed: '98', launch_angle: '20' }), false);
  assert.equal(isBarrel({ launch_speed: '116', launch_angle: '9' }), true);
  assert.equal(isBarrel({ launch_speed: '97.9', launch_angle: '28' }), false);
});

test('HR chance correction: accepted on held-out games, keeps order, 0 stays 0', () => {
  assert.equal(HR_CALIBRATION.accepted, true);
  assert.ok(HR_CALIBRATION.heldOut.brierCorrected < HR_CALIBRATION.heldOut.brierRaw);
  assert.ok(HR_CALIBRATION.heldOut.brierCorrected < HR_CALIBRATION.heldOut.brierLeagueAverage);
  assert.ok(HR_CALIBRATION.testedOn.dates[0] > HR_CALIBRATION.fittedOn.dates[1]);
  const out = [0.5, 2, 5, 10, 15, 24].map(p => correctHrChance(p));
  assert.ok(out.every((v, i) => !i || v > out[i - 1]));
  assert.equal(correctHrChance(0), 0);
  assert.ok(Math.abs(correctHrChance(24) - 13.5) < 0.2);
});

test('the engine shows corrected chances and keeps the raw one', async () => {
  const source = await readFile(new URL('../scripts/mlb/build_real_hr_probability_engine.js', import.meta.url), 'utf8');
  assert.match(source, /realHrProbability: round\(probability, 1\)/);
  assert.match(source, /rawHrProbability: round\(rawProbability, 1\)/);
  assert.match(source, /const probability = correctHrChance\(rawProbability\)/);
});

test('the zone engine counts only balls in play', async () => {
  const source = await readFile(new URL('../scripts/statcast_zone_engine.js', import.meta.url), 'utf8');
  assert.match(source, /ev !== null && String\(row\.type \|\| ""\)\.trim\(\) === "X"/);
});
