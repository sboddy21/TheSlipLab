// Free daily picks for signed-in accounts: the single strongest pick per sport
// for today's games that haven't started, taken straight from the member
// boards. Used by /api/free-picks (the Free picks page) and the opt-in daily
// email. Nothing here is computed differently from the paid pages.
import { half } from './player-number.mjs';

export const SITE = 'https://www.thesliplab.com';
const HOUR = 3600e3;
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

export function easternDate(time) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
}
export function easternTime(iso) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET';
}
const fresh = (time, now, hours) => { const t = Date.parse(time); return Number.isFinite(t) && t <= now + 5 * 60e3 && now - t <= hours * HOUR; };

export function nbaPick(page, now) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now) || !fresh(page.projectionsAt || page.generatedAt, now, 6)) return null;
  const open = new Map((page.games || []).filter(g => Date.parse(g.start) > now).map(g => [String(g.id), g]));
  const best = (page.players || []).filter(p => open.has(String(p.gameId)) && !p.injury && num(p.stats?.points?.projection) !== null)
    .sort((a, b) => b.stats.points.projection - a.stats.points.projection)[0];
  if (!best) return null;
  const line = num(best.stats.points.line), season = num(best.stats.points.season);
  return {
    sport: 'NBA', page: '/nba.html', start: open.get(String(best.gameId)).start,
    track: { kind: 'nba_stat', gameId: String(best.gameId), playerId: String(best.id), stat: 'points', line, side: line !== null ? 'over' : null },
    headline: best.name, matchup: `${best.team} vs ${best.opponent}`,
    stat: `${half(best.stats.points.projection)} points`, statLabel: 'Projected',
    detail: [line !== null ? `Sportsbook line ${line}` : null, season !== null ? `Season average ${half(season)}` : null].filter(Boolean).join(' · ')
  };
}

export function nhlPick(board, now) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return null;
  const open = new Map((board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now).map(g => [String(g.gameId), g]));
  const best = (board.players || []).filter(p => open.has(String(p.gameId)) && num(p.goalProbability) !== null).sort((a, b) => b.goalProbability - a.goalProbability)[0];
  if (!best) return null;
  return {
    sport: 'NHL', page: '/nhl.html', start: open.get(String(best.gameId)).startTimeUTC,
    track: { kind: 'nhl_goal', gameId: String(best.gameId), playerId: String(best.playerId), side: 'yes' },
    headline: best.playerName, matchup: `${best.team} vs ${best.opponent}`,
    stat: `${Math.round(best.goalProbability)}%`, statLabel: 'Chance to score',
    detail: best.season ? `${best.season.goals} goals in ${best.season.games} games` : ''
  };
}

export function nflPick(tdai, now) {
  if (tdai?.sport !== 'NFL' || !fresh(tdai.generatedAt, now, 12)) return null;
  const today = easternDate(now);
  const best = (tdai.players || []).filter(p => Date.parse(p.kickoff) > now && easternDate(Date.parse(p.kickoff)) === today && num(p.chance) !== null).sort((a, b) => b.chance - a.chance)[0];
  if (!best) return null;
  return {
    sport: 'NFL', page: '/nfl-touchdown-ai.html', start: best.kickoff,
    track: { kind: 'nfl_td', playerId: String(best.id), team: best.team, side: 'yes' },
    headline: best.name, matchup: `${best.team} vs ${best.opponent}`,
    stat: `${Math.round(best.chance)}%`, statLabel: 'Touchdown chance',
    detail: best.headline || ''
  };
}

export function ncaamPick(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return null;
  const name = team => String(team?.shortName || team?.name || '');
  const best = (board.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now && g.prediction?.eligible && num(g.prediction.probability) > 0.5 && g[g.prediction.side])
    .sort((a, b) => b.prediction.probability - a.prediction.probability)[0];
  if (!best) return null;
  return {
    sport: 'College basketball', page: '/ncaam.html', start: best.kickoff,
    track: { kind: 'ncaam_winner', gameId: String(best.id), side: best.prediction.side },
    headline: `${name(best[best.prediction.side])} to win`, matchup: `${name(best.away)} at ${name(best.home)}`,
    stat: `${Math.round(best.prediction.probability * 100)}%`, statLabel: 'Win chance', detail: ''
  };
}

// Season headlines from the public track record, so every free pick sits next to how the model has done.
export function recordLines(track) {
  return (track?.sports || []).filter(s => s.headline?.value).map(s => ({ sport: s.sport, value: s.headline.value, label: s.headline.label }));
}

export async function buildFreePicks({ read, readNhl, readNcaam, now = Date.now() }) {
  const safe = promise => promise.catch(() => null);
  const [nbaPage, nhlBoard, tdai, ncaamBoard, track] = await Promise.all([
    safe(read('nba_page.json')), safe(readNhl()), safe(read('nfl_touchdown_ai.json')), safe(readNcaam()), safe(read('track_record.json'))
  ]);
  const picks = [nflPick(tdai, now), nbaPick(nbaPage, now), nhlPick(nhlBoard, now), ncaamPick(ncaamBoard, now)].filter(Boolean)
    .map(p => ({ ...p, id: `free:${p.track.kind}:${p.track.gameId || p.track.playerId}:${p.track.playerId || p.track.side}`, startLabel: easternTime(p.start) }));
  return { date: easternDate(now), generatedAt: new Date(now).toISOString(), picks, record: recordLines(track) };
}
