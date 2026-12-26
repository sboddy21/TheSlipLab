// How player numbers are shown everywhere (owner, Dec 26 2026): a whole
// number or a half. Tenths .1-.4 round down, .5 stays .5, .6-.9 round up:
// 27.7 → 28, 24.5 → 24.5, 23.4 → 23. Only the display changes; every
// projection, chance and grade still uses the full number.
// For counting stats people bet on (points, rebounds, assists, threes,
// shots, yards, receptions). Rates and small per-game numbers (goals or
// points a game in hockey, TDs a game, ERA, OPS, minutes, percentages)
// keep their decimals: rounded, most of them would read 0 or 1.
export function halfValue(v) {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return null;
  const tenths = Math.round(n * 10), whole = Math.floor(tenths / 10), d = tenths - whole * 10;
  return d === 5 ? whole + 0.5 : d >= 6 ? whole + 1 : whole;
}
export const half = v => { const h = halfValue(v); return h === null ? '—' : Number.isInteger(h) ? String(h) : h.toFixed(1); };
