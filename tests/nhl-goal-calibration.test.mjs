import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCalibration } from '../scripts/ncaam/calibration.mjs';
import { correctGoalProbability, fitGoalCalibration, gradedGoalRows, TEST_NIGHTS } from '../scripts/nhl/goal-calibration.mjs';
import { updateNhlResults } from '../scripts/nhl/results.mjs';
import { GOAL_RAW_MODEL, projectionFor } from '../scripts/nhl/core.mjs';

// Synthetic season: raw chances that run too far from the middle, like the real board.
function season(nights = 20, perNight = 250, truth = { a: 0.67, b: -0.49 }) {
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows = [];
  for (let n = 0; n < nights; n++) {
    const date = `2026-11-${String(n + 1).padStart(2, '0')}`;
    for (let i = 0; i < perNight; i++) {
      const p = 0.02 + rand() * 0.6;
      rows.push({ date, status: 'graded', projections: { goalProbability: p, rawModel: GOAL_RAW_MODEL }, actual: { scored: rand() < applyCalibration(p, truth) ? 1 : 0 } });
    }
  }
  return rows;
}

test('recovers the correction, tests it on the last week it never saw, and accepts it', () => {
  const fit = fitGoalCalibration(gradedGoalRows(season()), '2026-12-22T21:00:00Z');
  assert.equal(fit.accepted, true);
  assert.ok(Math.abs(fit.a - 0.67) < 0.15 && Math.abs(fit.b + 0.49) < 0.2, JSON.stringify(fit));
  assert.equal(fit.testedOn.skaters, TEST_NIGHTS * 250);
  assert.ok(fit.fittedOn.nights[1] < fit.testedOn.nights[0]);
  assert.ok(fit.heldOut.brierCorrected < fit.heldOut.brierRaw);
  // Top chances come down, bottom ones go up, order never changes.
  assert.ok(correctGoalProbability(0.45, fit) < 0.4);
  assert.ok(correctGoalProbability(0.05, fit) > 0.05);
  const raw = [0.02, 0.1, 0.25, 0.4, 0.65];
  const shown = raw.map(p => correctGoalProbability(p, fit));
  assert.deepEqual(shown, [...shown].sort((a, b) => a - b));
});

test('keeps the raw chance when the data is thin or the correction does not help', () => {
  const thin = fitGoalCalibration(gradedGoalRows(season(5, 100)));
  assert.equal(thin.accepted, false);
  assert.match(thin.reason, /Not enough/);
  assert.equal(correctGoalProbability(0.4, thin), 0.4);
  const honest = fitGoalCalibration(gradedGoalRows(season(20, 250, { a: 1, b: 0 })));
  assert.ok(!honest.accepted || Math.abs(correctGoalProbability(0.3, honest) - 0.3) < 0.03, 'an already-accurate model is left close to alone');
});

test('fits on raw chances only: corrected snapshots carry their raw value', () => {
  const m = GOAL_RAW_MODEL;
  const rows = gradedGoalRows([
    { date: 'd', status: 'graded', projections: { goalProbability: 0.3, rawModel: m }, actual: { scored: 1 } },
    { date: 'd', status: 'graded', projections: { goalProbability: 0.25, goalProbabilityRaw: 0.33, goalModel: 'nhl-goal-platt2', rawModel: m }, actual: { scored: 0 } },
    { date: 'd', status: 'graded', projections: { goalProbability: 0.25, goalModel: 'nhl-goal-platt2', rawModel: m }, actual: { scored: 0 } },
    // Before the shrinkage (no rawModel): a different raw model, left out.
    { date: 'd', status: 'graded', projections: { goalProbability: 0.41 }, actual: { scored: 0 } },
    { date: 'd', status: 'pending', projections: { goalProbability: 0.5, rawModel: m } }
  ]);
  assert.deepEqual(rows.map(r => r.p), [0.3, 0.33]);
});

test('results snapshots save the raw chance next to the shown one', () => {
  const board = { date: '2026-12-22', goalModel: 'nhl-goal-platt1', games: [{ gameId: 1, state: 'FUT', startTimeUTC: '2026-12-23T00:00:00Z' }],
    players: [{ gameId: 1, playerId: 9, playerName: 'A', team: 'CAR', shotsProjection: 3, pointsProjection: 1, assistsProjection: 0.5, goalProbability: 31.8, goalProbabilityRaw: 40 }] };
  const out = updateNhlResults({ snapshots: [] }, board, [], Date.parse('2026-12-22T21:00:00Z'));
  assert.deepEqual(out.snapshots[0].projections, { shots: 3, points: 1, assists: 0.5, goalProbability: 0.318, rawModel: GOAL_RAW_MODEL, goalProbabilityRaw: 0.4, goalModel: 'nhl-goal-platt1' });
});

test('an old correction, fitted before the shrinkage, is not applied', () => {
  assert.equal(correctGoalProbability(0.3, { accepted: true, a: 0.62, b: -0.5, version: 'nhl-goal-platt1' }), 0.3);
});

test('one goal in one game no longer reads as a top scorer (Gregor and Polin, Dec 2026)', () => {
  const fluke = projectionFor({ gamesPlayed: 1, goals: 1, shots: 2, timeOnIcePerGame: 8.7 * 60 });
  const star = projectionFor({ gamesPlayed: 39, goals: 29, shots: 137, timeOnIcePerGame: 22.5 * 60 });
  assert.ok(fluke.goalProbability < 20, `fluke ${fluke.goalProbability}`);
  assert.ok(star.goalProbability > 40, `star ${star.goalProbability}`);
  // A full season barely moves: the prior is worth 20 games.
  const regular = projectionFor({ gamesPlayed: 80, goals: 40, shots: 280, timeOnIcePerGame: 20 * 60 });
  assert.ok(regular.goalProbability > 35 && regular.goalProbability < 42, `regular ${regular.goalProbability}`);
});
