// Refits the NHL goal-chance correction (see goal-calibration.mjs) from the
// unlocked website/data/nhl_results.json. Runs before each NHL refresh but
// refits only once per Eastern day, so the shown chances don't wobble.
//   node scripts/nhl/fit-goal-calibration.mjs [--force]
import fs from 'node:fs';
import { CALIBRATION_FILE, fitGoalCalibration, gradedGoalRows, loadGoalCalibration } from './goal-calibration.mjs';
import { easternDate } from './core.mjs';

const current = loadGoalCalibration();
if (!process.argv.includes('--force') && current?.fittedAt && easternDate(new Date(current.fittedAt)) === easternDate()) {
  console.log(`NHL goal calibration already fitted today (accepted: ${current.accepted})`);
} else {
  let results;
  try { results = JSON.parse(fs.readFileSync(new URL('../../website/data/nhl_results.json', import.meta.url), 'utf8')); }
  catch { console.log('No NHL results to fit; keeping the current correction'); process.exit(0); }
  const fit = fitGoalCalibration(gradedGoalRows(results.snapshots));
  fs.writeFileSync(CALIBRATION_FILE, `${JSON.stringify(fit, null, 2)}\n`);
  console.log(JSON.stringify(fit, null, 2));
}
