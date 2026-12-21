// MLB home-run chance correction (see hr-calibration.json for how it was
// fitted and tested). It keeps each hitter's order and maps raw chances to ones
// that match how often hitters actually homered: raw 24% becomes about 13.5%.
import fs from 'node:fs';

export const HR_CALIBRATION = JSON.parse(fs.readFileSync(new URL('./hr-calibration.json', import.meta.url), 'utf8'));
const logit = p => Math.log(p / (1 - p));

// Takes and returns a percentage (0-100). Zero (not in the lineup) stays zero.
export function correctHrChance(rawPercent, calibration = HR_CALIBRATION) {
  if (!calibration?.accepted || !(rawPercent > 0)) return rawPercent;
  const p = Math.min(0.6, Math.max(0.005, rawPercent / 100));
  return 100 / (1 + Math.exp(-(calibration.a * logit(p) + calibration.b)));
}
