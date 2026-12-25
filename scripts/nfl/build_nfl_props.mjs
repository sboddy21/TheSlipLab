// Builds website/data/nfl_props.json (scripts/nfl/props.mjs): this week's
// passing yards, rushing yards, receptions, passing TDs and receiving yards
// for every eligible player, with the sportsbook line (PropLine, via
// odds_nfl.json) and the chance of going over, plus the archive of numbers
// locked at kickoff and graded from the box scores. Runs in the NFL refresh
// and again after each odds refresh.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fetchGameStatus } from './game-status.mjs';
import { PROPS_MODEL, consensusLines, fitLineWeight, propRows, propsRecord, updateArchive } from './props.mjs';

const DATA = new URL('../../website/data/', import.meta.url);
const read = (name, fallback = null) => { try { return JSON.parse(fs.readFileSync(new URL(name, DATA), 'utf8')); } catch { return fallback; } };

export function buildProps({ roles, matchup, practice, odds, schedule, history, previous, now = Date.now(), status = { statuses: new Map(), played: new Map() } }) {
  const lines = consensusLines(odds, now);
  const games = (matchup?.games || []).map(g => ({ ...g, ...((schedule?.games || []).find(s => String(s.gameId) === String(g.gameId)) || {}) }));
  const fit = fitLineWeight(previous?.archive || []);
  const rows = propRows({ roles, assignments: matchup?.playerAssignments, practice, lines, games, now, lineWeight: fit.weight, statuses: status.statuses });
  const archive = updateArchive(previous?.archive || [], rows, history, now, 150, status.played);
  return {
    schemaVersion: 1, sport: 'NFL', week: matchup?.week ?? null, generatedAt: new Date(now).toISOString(),
    model: { ...PROPS_MODEL, lineWeight: fit.weight, lineWeightFit: fit }, linesFrom: odds?.generatedAt || odds?.fetchedAt || null,
    counts: { rows: rows.length, withLines: rows.filter(r => r.line !== null).length },
    rows: rows.filter(r => Date.parse(r.kickoff) > now), record: propsRecord(archive), archive
  };
}

// A problem here must never stop the rest of the NFL refresh: log it and
// keep the last good props file.
// Games to check with ESPN: kicking off in the next 36 hours (injury list),
// and finished games from the last 5 days with ungraded picks, or voids not
// yet checked against the game roster (who played).
export function statusTargets(schedule, previous, now = Date.now()) {
  const upcoming = (schedule?.games || []).filter(g => { const k = Date.parse(g.kickoffUTC || g.kickoff); return k > now && k - now < 36 * 36e5; }).map(g => String(g.gameId));
  const finished = [...new Set((previous?.archive || []).filter(r => (r.result === null || (r.result === 'void' && !r.rosterChecked)) && Date.parse(r.kickoff) < now - 3 * 36e5 && now - Date.parse(r.kickoff) < 5 * 864e5).map(r => String(r.gameId)))];
  return { upcoming: [...new Set(upcoming)], finished };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const roles = read('nfl_role_engine.json'), matchup = read('nfl_matchup_context.json');
    if (!roles?.roles || !matchup?.playerAssignments) { console.log('NFL props: role engine or matchup context missing, skipped'); process.exit(0); }
    let history = null;
    try { history = JSON.parse(fs.readFileSync(new URL('../../data/nfl/current_usage_games.json', import.meta.url), 'utf8')); } catch { /* none yet */ }
    const schedule = read('nfl_schedule.json'), previous = read('nfl_props.json');
    let status;
    try { status = await fetchGameStatus(statusTargets(schedule, previous)); } catch { status = undefined; }
    const out = buildProps({ roles, matchup, practice: read('nfl_practice_reports.json'), odds: read('odds_nfl.json'), schedule, history, previous, status });
    if (status) console.log(`NFL props: ESPN status for ${status.statuses.size} listed players, ${status.played.size} finished games checked`);
    fs.writeFileSync(new URL('nfl_props.json', DATA), `${JSON.stringify(out)}\n`);
    const rec = Object.entries(out.record).map(([m, r]) => `${m} ${r.hits}/${r.graded}`).join(', ');
    console.log(`NFL props: week ${out.week}, ${out.counts.rows} rows (${out.counts.withLines} with lines); line weight ${out.model.lineWeight} (${out.model.lineWeightFit.fitted ? 'fitted' : 'default'}, ${out.model.lineWeightFit.rows} graded); record ${rec}`);
  } catch (error) {
    console.error(`NFL props skipped this run: ${error.stack || error.message}`);
  }
}
