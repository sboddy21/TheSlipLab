// Fits the NFL anytime-touchdown probability correction and tests it on later
// weeks it never saw. Writes scripts/nfl/td-calibration.json.
//
//   node scripts/nfl/fit-td-calibration.mjs [lastTrainWeek=12]
//
// Inputs: pregame snapshots (website/data/nfl_results_tracking.json, unlocked)
// and per-game results (data/nfl/current_usage_games.json). Only weeks from
// PROBABILITY_SINCE_WEEK count: before that the saved number wasn't a probability.
// The correction is accepted only if it improves both Brier score and log loss
// on the held-out weeks.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fitPlatt, applyCalibration } from '../ncaam/calibration.mjs';
import { PROBABILITY_SINCE_WEEK } from './build_nfl_page.mjs';

export const clampProbability = p => Math.min(0.95, Math.max(0.01, p));

export function gradedRows(snapshots, games) {
  const scored = new Map();
  for (const game of games || []) for (const p of game.players || []) scored.set(`${game.gameId}:${p.playerId}`, (Number(p.rushingTds) || 0) + (Number(p.receivingTds) || 0) > 0 ? 1 : 0);
  const rows = [];
  for (const snap of snapshots || []) {
    if (!(Number(snap.week) >= PROBABILITY_SINCE_WEEK) || (snap.tdModel && snap.tdModel !== 'raw')) continue;
    for (const pick of snap.anytimeTouchdown || []) {
      const y = scored.get(`${snap.gameId}:${pick.playerId}`);
      if (y !== undefined && Number.isFinite(Number(pick.score))) rows.push({ week: Number(snap.week), p: clampProbability(Number(pick.score) / 100), y });
    }
  }
  return rows;
}

const brier = (rows, f) => rows.reduce((s, r) => s + (f(r.p) - r.y) ** 2, 0) / rows.length;
const logLoss = (rows, f) => -rows.reduce((s, r) => { const q = Math.min(1 - 1e-6, Math.max(1e-6, f(r.p))); return s + (r.y ? Math.log(q) : Math.log(1 - q)); }, 0) / rows.length;

export function fitTdCalibration(rows, lastTrainWeek) {
  const train = rows.filter(r => r.week <= lastTrainWeek), test = rows.filter(r => r.week > lastTrainWeek);
  const { a, b } = fitPlatt(train);
  const corrected = p => applyCalibration(p, { a, b });
  const metrics = { brierRaw: brier(test, p => p), brierCorrected: brier(test, corrected), logLossRaw: logLoss(test, p => p), logLossCorrected: logLoss(test, corrected) };
  const round = x => Math.round(x * 10000) / 10000;
  return {
    version: 'nfl-td-platt1', a, b,
    fittedOn: { weeks: [PROBABILITY_SINCE_WEEK, lastTrainWeek], picks: train.length },
    testedOn: { weeks: [lastTrainWeek + 1, Math.max(...test.map(r => r.week))], picks: test.length },
    heldOut: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, round(v)])),
    accepted: metrics.brierCorrected < metrics.brierRaw && metrics.logLossCorrected < metrics.logLossRaw
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = url => JSON.parse(fs.readFileSync(url, 'utf8'));
  const lastTrainWeek = Number(process.argv[2] || 12);
  const rows = gradedRows(read(new URL('../../website/data/nfl_results_tracking.json', import.meta.url)).snapshots, read(new URL('../../data/nfl/current_usage_games.json', import.meta.url)).games);
  const result = fitTdCalibration(rows, lastTrainWeek);
  fs.writeFileSync(new URL('./td-calibration.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}
