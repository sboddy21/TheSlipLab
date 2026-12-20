// Probability correction for the NCAAM Elo model.
//
// The Elo forecasts rank games well but understate how likely favorites are to
// win (holdout 2025-26: games shown at 83% won 92%). A two-number Platt
// correction, fitted on the 2024-25 training season only, maps each raw
// probability to an accurate one. Which games become picks is unchanged: pick
// eligibility still uses the raw model, so published track records stay
// comparable. Only the percentage members see is corrected.
//
// Refit with: node scripts/ncaam/fit-calibration.mjs
const logit = p => Math.log(p / (1 - p));
const sigmoid = z => 1 / (1 + Math.exp(-z));
const clip = p => Math.min(1 - 1e-6, Math.max(1e-6, p));

export function applyCalibration(homeProbability, calibration) {
  return sigmoid(calibration.a * logit(clip(homeProbability)) + calibration.b);
}

export function calibratePrediction(prediction, calibration) {
  if (!prediction || !calibration?.accepted) return prediction;
  const homeProbability = applyCalibration(prediction.homeProbability, calibration);
  // Keep the raw model's side so a pick never flips; for any eligible pick the
  // correction only moves the probability further from 50%.
  const probability = prediction.side === 'home' ? homeProbability : 1 - homeProbability;
  return {
    ...prediction,
    rawHomeProbability: prediction.homeProbability,
    rawProbability: prediction.probability,
    homeProbability,
    awayProbability: 1 - homeProbability,
    probability,
    modelVersion: `${prediction.modelVersion}+${calibration.version}`,
    calibrated: true
  };
}

// Newton's method for logistic regression of outcome on logit(probability).
export function fitPlatt(rows, iterations = 50) {
  let a = 1, b = 0;
  for (let i = 0; i < iterations; i++) {
    let ga = 0, gb = 0, haa = 0, hab = 0, hbb = 0;
    for (const { p, y } of rows) {
      const x = logit(clip(p)), q = sigmoid(a * x + b), r = q - y, w = q * (1 - q);
      ga += r * x; gb += r; haa += w * x * x; hab += w * x; hbb += w;
    }
    const det = haa * hbb - hab * hab;
    if (!Number.isFinite(det) || det === 0) throw Error('Calibration fit did not converge');
    a -= (hbb * ga - hab * gb) / det;
    b -= (haa * gb - hab * ga) / det;
  }
  return { a, b };
}

export function brier(rows, transform = p => p) {
  return rows.reduce((sum, row) => sum + (transform(row.p) - row.y) ** 2, 0) / rows.length;
}

// Calibration table for picks: rows of { probability shown, won }.
export function pickTable(rows) {
  const buckets = new Map();
  for (const { probability, won } of rows) {
    const key = Math.min(Math.floor(probability * 10), 9);
    const entry = buckets.get(key) || { count: 0, wins: 0, sum: 0 };
    entry.count++; entry.wins += won; entry.sum += probability;
    buckets.set(key, entry);
  }
  return [...buckets.entries()].sort((x, y) => x[0] - y[0]).map(([key, e]) => ({
    range: `${key * 10}-${key * 10 + 10}%`, count: e.count,
    shown: +(e.sum / e.count * 100).toFixed(1), won: +(e.wins / e.count * 100).toFixed(1)
  }));
}
