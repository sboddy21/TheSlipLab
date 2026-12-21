// How far a model's win probability is from what the betting line implies.
// Used to flag games where the two strongly disagree (usually a data problem
// for one of the teams), on the sport page and in the accuracy checker.
function normalCdf(z) {
  const x = Math.abs(z), t = 1 / (1 + 0.2316419 * x);
  const tail = 0.3989422804014327 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z < 0 ? tail : 1 - tail;
}

// homeLine: the home team's spread (−13.5 = home favored by 13.5).
export function homeWinChanceFromSpread(homeLine, sd = 11) {
  if (!Number.isFinite(homeLine) || !(sd > 0)) return null;
  return normalCdf(-homeLine / sd);
}

export const DISAGREEMENT_THRESHOLD = 0.25;

// Returns null when there's nothing to compare, else the gap for the model's side.
export function modelLineGap(prediction, homeLine) {
  if (!prediction || !Number.isFinite(prediction.homeProbability)) return null;
  const sd = Number.isFinite(prediction.score?.margin?.sd) && prediction.score.margin.sd > 0 ? prediction.score.margin.sd : 11;
  const marketHome = homeWinChanceFromSpread(homeLine, sd);
  if (marketHome === null) return null;
  const side = prediction.side === 'away' ? 'away' : 'home';
  const model = side === 'home' ? prediction.homeProbability : 1 - prediction.homeProbability;
  const market = side === 'home' ? marketHome : 1 - marketHome;
  return { side, model, market, gap: model - market, disagrees: Math.abs(model - market) >= DISAGREEMENT_THRESHOLD };
}
