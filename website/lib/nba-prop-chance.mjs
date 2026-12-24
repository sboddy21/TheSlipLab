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
