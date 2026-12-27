// Chance a player's stat goes over a line, for a count with this mean and
// variance = d x mean (negative binomial; Poisson when d is about 1). The same
// math as the Discord props picks (scripts/x/markets.mjs), kept here so site
// functions don't reach into scripts/.
export function chanceOver(line, mean, d) {
  const k = Math.floor(line);
  if (k < 0) return 1;
  mean = Math.max(mean, 0.05);
  let cdf = 0;
  if (d <= 1.02) { let t = Math.exp(-mean); for (let i = 0; i <= k; i++) { if (i) t *= mean / i; cdf += t; } }
  else { const r = mean / (d - 1), p = r / (r + mean); let t = Math.pow(p, r); for (let i = 0; i <= k; i++) { if (i) t *= ((r + i - 1) / i) * (1 - p); cdf += t; } }
  return Math.min(1, Math.max(0, 1 - cdf));
}

// How much to trust the chance above, per stat (owner, Dec 27 2026). On graded
// games with a book line (Dec 2026, scripts/analysis/over-under-test.mjs), the
// raw chances were overconfident: plays rated 70%+ hit 42-57%. Shown chances
// are pulled toward 50%: shown = 50% + weight x (raw - 50%), with the weight
// fitted on those games (least squares on hit rate by chance level):
//   rebounds 0.45 · threes 0.26 · assists 0 (no skill on that sample).
// So a raw 75% rebounds under shows as 61%. Refit at the Jan 20 review
// ("fit" in data/analysis/nba-over-under.json).
export const NBA_CHANCE_WEIGHT = { rebounds: 0.45, threes: 0.26, assists: 0 };
export const calibratedOver = (stat, rawOver) => 0.5 + (NBA_CHANCE_WEIGHT[stat] ?? 1) * (rawOver - 0.5);
// Which NBA prop stats the bot posts as picks, standouts and lotto legs. On
// the same games, the posted unders went: rebounds 59% (about +11% a bet at
// the best price), assists 49% (-15%), threes 53% (-7%). Assists and threes
// are paused until they prove out.
export const NBA_POSTING = { rebounds: true, assists: false, threes: false };
