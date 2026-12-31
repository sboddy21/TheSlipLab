// Runs the accuracy checks against the saved boards and an outside source,
// then writes website/data/quality_report.json (stored encrypted, like other
// member data). Report-only: it never changes what members see.
//
//   node scripts/quality/run.mjs [--now=ISO] [--offline]
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  checkCalibration, checkFreshness, checkModelLineAgreement, checkGameLines, checkNcaamPickGrading, checkNhlBoardIntegrity,
  checkPropLineQuota, checkSchedule, checkUngraded, easternDate, overallStatus
} from './checks.mjs';
import { currentNcaamQuotes, ncaamReferenceLine } from '../../website/assets/ncaam-markets.mjs';
import { modelLineGap } from '../../website/lib/model-line.mjs';
import { buildTrackRecord } from './track-record.mjs';

const DATA = new URL('../../website/data/', import.meta.url);

async function readBoard(file) {
  try { return JSON.parse(await fs.readFile(new URL(file, DATA), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function getJson(url, fetcher) {
  const response = await fetcher(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  return response.json();
}

// ESPN scoreboard events -> [{ away, home, start }] by full team name.
export function espnGames(payload) {
  return (payload?.events || []).flatMap(event => {
    const competitors = event.competitions?.[0]?.competitors || [];
    const side = homeAway => competitors.find(c => c.homeAway === homeAway)?.team;
    const away = side('away'), home = side('home');
    return away && home ? [{ away: away.displayName, home: home.displayName, start: event.date }] : [];
  });
}

export async function runChecks({ now = Date.now(), fetcher = fetch, offline = false, load = readBoard } = {}) {
  const today = easternDate(now);
  const compact = today.replaceAll('-', '');
  const reference = async url => offline ? null : getJson(url, fetcher).then(espnGames).catch(() => null);
  const findings = [];

  // NHL: built from the NHL's own feeds, so ESPN is an independent comparison.
  const nhl = await load('nhl_board.json');
  findings.push(checkFreshness('NHL', nhl, { now, maxAgeMinutes: 120, label: 'NHL board' }));
  if (nhl?.date === today) {
    findings.push(checkSchedule('NHL',
      (nhl.games || []).map(game => ({ away: game.away?.name, home: game.home?.name, start: game.startTimeUTC })),
      await reference(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${compact}&limit=100`),
      { source: 'ESPN', independent: true }));
    findings.push(checkNhlBoardIntegrity(nhl));
  }
  const nhlResults = await load('nhl_results.json');
  if (nhlResults) {
    const snapshots = nhlResults.snapshots || [];
    findings.push(checkUngraded('NHL', snapshots, { now, isPending: s => s.status === 'pending', kickoffOf: s => s.kickoff }));
    // Since Dec 26 2026 the shown goal chances are corrected (goal-calibration.mjs);
    // those snapshots carry goalModel. Grade those, like NCAAM's corrected picks,
    // so chances shown before the correction don't keep failing the check.
    const gradedGoals = snapshots.filter(s => s.status === 'graded' && Number.isFinite(s.projections?.goalProbability));
    const correctedGoals = gradedGoals.filter(s => s.projections.goalModel);
    findings.push(checkCalibration('NHL', correctedGoals.length ? 'goal predictions (corrected)' : 'goal predictions', (correctedGoals.length ? correctedGoals : gradedGoals)
      .map(s => ({ probability: s.projections.goalProbability, hit: Number(s.actual?.scored) > 0 }))));
  }

  // NCAAM: built from ESPN. No free independent feed is confirmed yet, so the
  // schedule check re-reads ESPN and says so in the report.
  const ncaam = await load('ncaam_board.json');
  findings.push(checkFreshness('NCAAM', ncaam, { now, maxAgeMinutes: 60, label: 'college basketball board' }));
  if (ncaam?.date === today) {
    findings.push(checkSchedule('NCAAM',
      (ncaam.games || []).map(game => ({ away: game.away?.name, home: game.home?.name, start: game.kickoff })),
      await reference(`https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${compact}&groups=50&limit=1000`),
      { source: 'ESPN', independent: false }));
    findings.push(checkGameLines('NCAAM', ncaam.games || [], { now }));
    findings.push(checkModelLineAgreement('NCAAM', (ncaam.games || [])
      .filter(game => game.state === 'pre' && Date.parse(game.kickoff) > now && game.prediction)
      .map(game => ({
        label: `${game.away?.name} at ${game.home?.name}`, eligible: Boolean(game.prediction.eligible),
        gap: modelLineGap(game.prediction, ncaamReferenceLine(currentNcaamQuotes(game, now), 'spread')?.line ?? null)
      }))));
  }
  const picks = (await load('ncaam_picks.json'))?.picks;
  if (picks) {
    findings.push(checkNcaamPickGrading(picks));
    findings.push(checkUngraded('NCAAM', picks, { now, isPending: p => p.result === 'pending', kickoffOf: p => p.kickoff }));
    // Once corrected probabilities are published, judge only those; earlier
    // picks keep the raw numbers they were published with.
    const graded = picks.filter(p => ['win', 'loss'].includes(p.result) && Number.isFinite(p.probability));
    const corrected = graded.filter(p => String(p.modelVersion || '').includes('+'));
    findings.push(checkCalibration('NCAAM', corrected.length ? 'winner picks (corrected)' : 'winner picks', (corrected.length ? corrected : graded)
      .map(p => ({ probability: p.probability, hit: p.result === 'win' }))));
  }


  findings.push(checkPropLineQuota(await load('odds_nba.json')));

  return { schemaVersion: 1, generatedAt: new Date(now).toISOString(), date: today, mode: 'report-only', overall: overallStatus(findings), findings };
}

// Public Actions logs: statuses and one-line summaries only. Summaries hold
// counts, dates and percentages, never player names or board contents (those
// live in details, which stay in the encrypted report).
export function publicSummary(report) {
  const icon = { pass: '✅', warn: '⚠️', fail: '❌', unknown: '❔' };
  const cell = text => String(text).replace(/\|/g, '/');
  return [`## Accuracy check: ${report.overall.toUpperCase()}`, '', '| Sport | Check | Result | What it found |', '| --- | --- | --- | --- |',
    ...report.findings.map(f => `| ${f.sport} | ${f.check} | ${icon[f.status]} ${f.status} | ${cell(f.summary)} |`), '',
    'Per-row details are in the encrypted quality report.'].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
    const now = arg('now') ? Date.parse(arg('now')) : Date.now();
    const report = await runChecks({ now, offline: process.argv.includes('--offline') });
    await fs.writeFile(new URL('quality_report.json', DATA), JSON.stringify(report, null, 2) + '\n');
    // The public scoreboard is a side output: a problem here never blocks the report.
    try {
      const record = buildTrackRecord({ ncaamPicks: await readBoard('ncaam_picks.json'), nhl: await readBoard('nhl_record.json'), nbaPage: await readBoard('nba_page.json'), nflPage: await readBoard('nfl_page.json'), cfbPage: await readBoard('cfb_page.json'), now });
      await fs.writeFile(new URL('track_record.json', DATA), JSON.stringify(record, null, 2) + '\n');
    } catch (error) { console.error(`Track record not updated: ${error.message}`); }
    if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, publicSummary(report) + '\n');
    if (process.argv.includes('--print')) {
      for (const f of report.findings) console.log(`${f.status.toUpperCase().padEnd(7)} ${f.sport} ${f.check}: ${f.summary}`);
    } else {
      console.log(`Accuracy check ${report.overall}: ${report.findings.map(f => f.status).join(', ')}`);
    }
  } catch (error) {
    console.error(`Accuracy check could not run: ${error.message}`);
    process.exitCode = 1;
  }
}
