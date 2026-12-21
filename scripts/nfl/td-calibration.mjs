// NFL anytime-touchdown probability correction.
//
// Raw chances ran too far from the middle (players shown at 70-80% scored about
// 55% of the time; players shown near 0% still scored about 14%). A two-number
// correction fitted on weeks 9-12 and tested on later weeks it never saw
// (scripts/nfl/fit-td-calibration.mjs) maps each raw chance to an accurate one.
// It never reorders players: a higher raw chance stays higher.
import fs from 'node:fs';

export const TD_CALIBRATION = JSON.parse(fs.readFileSync(new URL('./td-calibration.json', import.meta.url), 'utf8'));
const logit = p => Math.log(p / (1 - p));

export function correctTdProbability(raw, calibration = TD_CALIBRATION) {
  if (!calibration?.accepted) return raw;
  const p = Math.min(0.95, Math.max(0.01, raw));
  return 1 / (1 + Math.exp(-(calibration.a * logit(p) + calibration.b)));
}
