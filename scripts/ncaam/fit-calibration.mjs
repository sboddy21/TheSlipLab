// Fits the NCAAM probability correction on the training season only, then
// tests it on the held-out season it never saw. Writes calibration.json.
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { newState, enterSeason, forecast, update, hash } from './model.mjs';
import { applyCalibration, brier, fitPlatt, pickTable } from './calibration.mjs';

export async function fitCalibration() {
  const config = JSON.parse(await fs.readFile(new URL('./model-config.json', import.meta.url), 'utf8'));
  const games = JSON.parse(await fs.readFile(new URL('../../data/ncaam/history.json', import.meta.url), 'utf8'));
  const boundary = Date.parse(config.holdoutWindow[0] + 'T00:00:00Z');
  const state = newState(), training = [], holdout = [];
  for (const game of games) {
    enterSeason(state, game.season, config);
    const f = forecast(game, state, config); // saved before this game updates ratings
    if (f.hasTeamHistory) {
      const row = { p: f.homeProbability, y: game.home.score > game.away.score ? 1 : 0, side: f.side, rawProbability: f.probability, eligible: f.eligible };
      (Date.parse(game.kickoff) < boundary ? training : holdout).push(row);
    }
    update(game, state, config);
  }
  const { a, b } = fitPlatt(training);
  const corrected = p => applyCalibration(p, { a, b });
  const picks = transform => holdout.filter(r => r.eligible).map(r => {
    const home = transform(r.p);
    return { probability: r.side === 'home' ? home : 1 - home, won: (r.side === 'home') === (r.y === 1) ? 1 : 0 };
  });
  const before = pickTable(picks(p => p)), after = pickTable(picks(corrected));
  const maxGap = table => Math.max(...table.filter(row => row.count >= 30).map(row => Math.abs(row.shown - row.won)));
  const holdoutBrier = { raw: +brier(holdout).toFixed(4), corrected: +brier(holdout, corrected).toFixed(4) };
  // Adopt only if it is better on data it never saw.
  const accepted = holdoutBrier.corrected < holdoutBrier.raw && maxGap(after) < maxGap(before) && maxGap(after) <= 5;
  return {
    schemaVersion: 1, version: 'platt1', method: 'Platt scaling on logit(home win probability)',
    a: +a.toFixed(6), b: +b.toFixed(6), accepted,
    fittedOn: { window: config.trainingWindow, games: training.length },
    testedOn: { window: config.holdoutWindow, games: holdout.length, picks: before.reduce((s, r) => s + r.count, 0) },
    holdoutBrier, holdoutPicksBefore: before, holdoutPicksAfter: after,
    eloConfigHash: hash(config), datasetHash: hash(games)
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await fitCalibration();
  await fs.writeFile(new URL('./calibration.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}
