// Builds website/data/nba_results_page.json: the small file the NBA results
// page reads, from the graded results (nba_results.json, about 8 MB) and the
// calibration summary. Every number is from frozen pregame projections
// graded against final box scores.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const STATS = ['points', 'rebounds', 'assists', 'threes'];
export const RECENT_DAYS = 7;
export const OLD_MODEL = 'previous';
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const r2 = value => (value === null ? null : Math.round(value * 100) / 100);
const mean = values => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const middle = values => { const s = [...values].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// A usable graded row: real projections, a final box score, minutes played.
export function gradedRow(row) {
  return row?.status === 'graded' && row.actual && Number(row.projections?.points) > 0 && STATS.every(s => num(row.projections?.[s]) !== null && num(row.actual?.[s]) !== null);
}

export function lineFor(row, stat) {
  const lines = (row.lines || []).filter(l => l.market === stat && num(l.line) !== null).map(l => Number(l.line));
  return lines.length ? middle(lines) : null;
}

function summarize(rows, stat) {
  const misses = rows.map(row => Math.abs(row.projections[stat] - row.actual[stat]));
  const signed = rows.map(row => row.projections[stat] - row.actual[stat]);
  const withLine = rows.map(row => ({ row, line: lineFor(row, stat) })).filter(x => x.line !== null);
  return {
    samples: rows.length,
    typicalMiss: r2(mean(misses)),
    bias: r2(mean(signed)),
    close: rows.length ? r2(misses.filter(m => m <= (stat === 'points' ? 3 : stat === 'threes' ? 1 : 2)).length / rows.length) : null,
    vsLine: withLine.length ? {
      samples: withLine.length,
      projectionMiss: r2(mean(withLine.map(x => Math.abs(x.row.projections[stat] - x.row.actual[stat])))),
      lineMiss: r2(mean(withLine.map(x => Math.abs(x.line - x.row.actual[stat]))))
    } : null
  };
}

export function buildResultsPage({ results, calibration, rateModel = null, now = Date.now() }) {
  const slates = (results?.slates || []).map(slate => ({ date: slate.date, rows: (slate.players || []).filter(gradedRow) })).filter(s => s.rows.length);
  const all = slates.flatMap(s => s.rows);
  const models = [...new Set(all.map(row => row.model || OLD_MODEL))];
  const byModel = Object.fromEntries(models.map(model => [model, Object.fromEntries(STATS.map(stat => [stat, summarize(all.filter(row => (row.model || OLD_MODEL) === model), stat)]))]));
  const days = slates.map(({ date, rows }) => ({
    date, graded: rows.length,
    model: [...new Set(rows.map(row => row.model || OLD_MODEL))].join(', '),
    miss: Object.fromEntries(STATS.map(stat => [stat, r2(mean(rows.map(row => Math.abs(row.projections[stat] - row.actual[stat]))))]))
  })).sort((a, b) => b.date.localeCompare(a.date));
  const recentDates = days.slice(0, RECENT_DAYS).map(d => d.date);
  const recent = slates.filter(s => recentDates.includes(s.date)).flatMap(({ date, rows }) => rows.map(row => ({
    date, player: row.player, team: row.team, opponent: row.opponent, model: row.model || OLD_MODEL,
    minutes: row.actual.minutes ?? null,
    stats: Object.fromEntries(STATS.map(stat => [stat, [r2(row.projections[stat]), lineFor(row, stat), num(row.actual[stat])]]))
  }))).sort((a, b) => b.date.localeCompare(a.date) || b.stats.points[2] - a.stats.points[2]);
  return {
    schemaVersion: 1, sport: 'NBA', generatedAt: new Date(now).toISOString(), gradedThrough: days[0]?.date || null,
    counts: { graded: all.length, pending: num(calibration?.pendingPlayers) ?? 0, didNotPlay: num(calibration?.dnpPlayers) ?? 0, excluded: num(calibration?.invalidProjectionPlayers) ?? 0, slates: days.length },
    overall: Object.fromEntries(STATS.map(stat => [stat, summarize(all, stat)])),
    byModel, days, recent,
    currentModel: rateModel ? { version: rateModel.version, testedOn: rateModel.testedOn, heldOut: rateModel.heldOut } : null
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (file, fallback) => { try { return JSON.parse(await fs.readFile(new URL(file, data), 'utf8')); } catch { return fallback; } };
  const page = buildResultsPage({ results: await read('nba_results.json', { slates: [] }), calibration: await read('nba_calibration.json', {}),
    rateModel: JSON.parse(await fs.readFile(new URL('./rate-model.json', import.meta.url), 'utf8')) });
  const target = new URL('nba_results_page.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(page)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NBA results page: ${page.counts.graded} graded player-games over ${page.counts.slates} days`);
}
