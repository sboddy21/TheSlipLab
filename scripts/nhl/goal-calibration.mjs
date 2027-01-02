// NHL goal-chance correction.
//
// The raw goal chance (season goals per game, adjusted for ice time) runs too
// far from the middle: skaters shown at 30-40% scored about 27% of the time,
// each night's top 5 averaged 45% shown but 36% scored, and skaters shown near
// 5% scored about 8%. A two-number Platt correction maps each raw chance to an
// accurate one. It never reorders skaters: a higher raw chance stays higher.
//
// fit-goal-calibration.mjs refits it once a day from graded snapshots: fitted
// on every night but the last TEST_NIGHTS, tested on those. It is used only if
// it beats the raw chance on the held-out nights (Brier score and log loss);
// otherwise the raw chance is shown, as before.
import fs from 'node:fs';
import { fitPlatt, applyCalibration } from '../ncaam/calibration.mjs';
import { GOAL_RAW_MODEL } from './core.mjs';

export const CALIBRATION_FILE = new URL('./goal-calibration.json', import.meta.url);
export const TEST_NIGHTS = 7, MIN_TRAIN = 1000, MIN_TEST = 300;

export function loadGoalCalibration() {
  try { return JSON.parse(fs.readFileSync(CALIBRATION_FILE, 'utf8')); } catch { return null; }
}

// raw: 0-1. Returns the corrected chance, or raw if no accepted correction.
export function correctGoalProbability(raw, calibration) {
  // A correction fitted on another raw model's chances doesn't apply (Jan 1 2027: shrinkage).
  if (!calibration?.accepted || calibration.rawModel !== GOAL_RAW_MODEL || !Number.isFinite(raw)) return raw;
  return applyCalibration(Math.min(0.95, Math.max(0.01, raw)), calibration);
}

// Graded rows with the RAW chance. Snapshots taken after the correction went
// live carry goalProbabilityRaw; older ones only have the raw goalProbability.
export function gradedGoalRows(snapshots) {
  const rows = [];
  for (const s of snapshots || []) {
    if (s.status !== 'graded' || !s.actual || s.projections?.rawModel !== GOAL_RAW_MODEL) continue;
    const p = Number.isFinite(s.projections?.goalProbabilityRaw) ? s.projections.goalProbabilityRaw : s.projections?.goalModel ? null : s.projections?.goalProbability;
    if (Number.isFinite(p)) rows.push({ date: s.date, p, y: Number(s.actual.scored) > 0 ? 1 : 0 });
  }
  return rows;
}

const brier = (rows, f) => rows.reduce((s, r) => s + (f(r.p) - r.y) ** 2, 0) / rows.length;
const logLoss = (rows, f) => -rows.reduce((s, r) => { const q = Math.min(1 - 1e-6, Math.max(1e-6, f(r.p))); return s + (r.y ? Math.log(q) : Math.log(1 - q)); }, 0) / rows.length;
const round = x => Math.round(x * 10000) / 10000;

export function fitGoalCalibration(rows, fittedAt = new Date().toISOString()) {
  const nights = [...new Set(rows.map(r => r.date))].sort();
  const cut = nights.at(-TEST_NIGHTS - 1);
  const train = rows.filter(r => r.date <= cut), test = rows.filter(r => r.date > cut);
  const base = { version: 'nhl-goal-platt2', rawModel: GOAL_RAW_MODEL, fittedAt, accepted: false };
  if (!cut || train.length < MIN_TRAIN || test.length < MIN_TEST) return { ...base, reason: `Not enough graded skaters yet (train ${train.length}, test ${test.length})` };
  const { a, b } = fitPlatt(train.map(r => ({ p: Math.min(0.95, Math.max(0.01, r.p)), y: r.y })));
  const f = p => applyCalibration(Math.min(0.95, Math.max(0.01, p)), { a, b });
  const m = { brierRaw: brier(test, p => p), brierCorrected: brier(test, f), logLossRaw: logLoss(test, p => p), logLossCorrected: logLoss(test, f) };
  return {
    ...base, a, b,
    fittedOn: { nights: [nights[0], cut], skaters: train.length },
    testedOn: { nights: [nights.at(-TEST_NIGHTS), nights.at(-1)], skaters: test.length },
    heldOut: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, round(v)])),
    accepted: a > 0 && m.brierCorrected < m.brierRaw && m.logLossCorrected < m.logLossRaw
  };
}
