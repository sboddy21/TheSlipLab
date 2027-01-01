import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { easternDate, normalizeGame, scoreboardQuotes, updateArchive, mergeGameQuotes } from './core.mjs';
import { modelForSlate, archivePicks, NOT_PLAYED } from './live-model.mjs';
const NOT_PLAYED_STATUSES = new Set(Object.keys(NOT_PLAYED));
const directory = new URL('../../website/data/', import.meta.url);
async function read(name, fallback) { try { return JSON.parse(await fs.readFile(new URL(name, directory), 'utf8')); } catch { return fallback; } }
async function write(name, data) { const target = new URL(name, directory); await fs.writeFile(new URL(target.href + '.tmp'), JSON.stringify(data, null, 2) + '\n'); await fs.rename(new URL(target.href + '.tmp'), target); }
import { fetchScoreboard } from './scoreboard.mjs';
import { teamLogs } from './boxscores.mjs';
import { missingPlayers } from '../../website/lib/missing-players.mjs';

// "Missing lately" on each game (Jan 1 2027): regulars out of the team's last 2+
// games, from saved box scores. Information only: tested on 1,232 games, it
// didn't improve the winner chances, so it never changes them.
export const MISSING_SHOWN = { minMissed: 2, minPointsShare: 0.08, perTeam: 3 };
export function missingLately(logs, game, date) {
  const side = team => missingPlayers(logs, String(team.id), date).missing
    .filter(p => p.missed >= MISSING_SHOWN.minMissed && p.pointsShare >= MISSING_SHOWN.minPointsShare)
    .slice(0, MISSING_SHOWN.perTeam).map(p => ({ name: p.name, missed: p.missed, pointsShare: p.pointsShare }));
  const away = side(game.away), home = side(game.home);
  return away.length || home.length ? { away, home } : null;
}
async function boxLogs() {
  try { return teamLogs(JSON.parse(await fs.readFile(new URL('../../data/ncaam/boxscores.json', import.meta.url), 'utf8'))); } catch { return []; }
}
export async function refresh(date = easternDate()) {
  const now = Date.now(), generatedAt = new Date(now).toISOString();
  const previous = await read('ncaam_results.json', { games: [] });
  const events = await fetchScoreboard(date); // Never replace a valid board on source failure.
  const games = events.map(normalizeGame).filter(Boolean);
  // Game lines come from ESPN's scoreboard, attributed as such (ESPN doesn't
  // publish bookmaker timestamps, so none are claimed).
  const catalog = { schemaVersion: 1, sport: 'NCAAM', retrievedAt: generatedAt, events: [], quotes: [], errors: [], coverage: {}, maxQuoteAgeMinutes: 20 };
  const lines = events.flatMap(e => scoreboardQuotes(e, generatedAt, now));
  const joined = games.map(g => ({ ...g, quotes: mergeGameQuotes(g, lines.filter(q => q.providerEventId === g.id)) }));
  let model = { status: 'unavailable', reason: 'Model could not be verified' };
  try {
    const result = await modelForSlate(joined, date, fetchScoreboard, now);
    model = result.model;
    for (const game of joined) game.prediction = result.forecasts.get(game.id);
  } catch (error) { model.reason = error.message; }
  const logs = await boxLogs();
  for (const game of joined) { const missing = missingLately(logs, game, date); if (missing) game.missing = missing; }
  const canonical = { events: games.map(g => ({ id: g.id, home: g.home.name, away: g.away.name, kickoff: g.kickoff })), quotes: joined.flatMap(g => g.quotes.map(q => ({ ...q, providerEventId: g.id }))) };
  const errors = [...catalog.errors];
  // Re-check unfinished games from the past week only; postponed or cancelled
  // games are final as far as grading goes and would otherwise be re-read forever.
  const weekAgo = new Date(now - 7 * 24 * 3600_000).toISOString();
  const unfinished = previous.games.filter(g => !g.completed && !NOT_PLAYED_STATUSES.has(g.statusName) && g.kickoff < `${date}T00:00:00Z` && g.kickoff >= weekAgo);
  const dates = [...new Set(unfinished.map(g => easternDate(new Date(g.kickoff))))].sort().reverse().slice(0, 7);
  const historical = [];
  for (const day of dates) { try { historical.push(...(await fetchScoreboard(day)).map(normalizeGame).filter(Boolean)); } catch (error) { errors.push({ provider: 'ESPN scoreboard', message: error.message }); } }
  const archive = updateArchive(previous, [...historical, ...games], canonical, now);
  catalog.events = canonical.events; catalog.quotes = canonical.quotes;
  catalog.coverage = { events: catalog.events.length, gameQuotes: catalog.quotes.length, propQuotes: 0 };
  catalog.status = catalog.quotes.length ? 'available' : 'no_upcoming_markets';
  const board = { schemaVersion: 1, sport: 'NCAAM', date, generatedAt, status: games.length ? 'available' : 'no_games', source: 'ESPN men’s college basketball scoreboard', modelStatus: model.status, model, games: joined, errors: [], warnings: errors };
  await fs.mkdir(directory, { recursive: true });
  const picks = archivePicks(await read('ncaam_picks.json', { picks: [] }), [...historical, ...joined], now);
  await write('ncaam_picks.json', picks);
  await write('odds_ncaam.json', catalog); await write('ncaam_results.json', archive); await write('ncaam_board.json', board);
  return { date, games: games.length, quotes: catalog.quotes.length, archivedGames: archive.games.length, errors };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const date = process.argv[2] || easternDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Expected YYYY-MM-DD');
  try { console.log(JSON.stringify(await refresh(date))); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
