// Live NFL touchdowns (Dec 27 2026): every touchdown in this week's games from
// ESPN's live game summaries, with the details for a screenshot to post on X:
// the play, the score after it, the scorer's game so far, his season count and
// the chance we gave him before kickoff (members only).
import { extractTouchdownEvents } from '../../scripts/nfl/touchdown_events.mjs';
import { teamColor } from '../../scripts/x/teams.mjs';

const n = v => Number(String(v ?? '').replaceAll(',', '')) || 0;
const ordinal = k => `${k}${[, 'st', 'nd', 'rd'][k % 100 > 10 && k % 100 < 14 ? 0 : k % 10] || 'th'}`;

// The scorer's line so far in this game, from the live box score.
export function gameLine(summary, playerId) {
  const line = {};
  for (const team of summary?.boxscore?.players || []) for (const cat of team.statistics || []) {
    if (!['passing', 'rushing', 'receiving'].includes(cat.name)) continue;
    const row = (cat.athletes || []).find(a => String(a.athlete?.id) === String(playerId));
    if (!row) continue;
    const s = Object.fromEntries((cat.labels || []).map((label, i) => [label, row.stats?.[i]]));
    if (cat.name === 'rushing') line.rushing = { carries: n(s.CAR), yards: n(s.YDS), tds: n(s.TD) };
    if (cat.name === 'receiving') line.receiving = { receptions: n(s.REC), yards: n(s.YDS), tds: n(s.TD) };
    if (cat.name === 'passing') line.passing = { yards: n(s.YDS), tds: n(s.TD) };
  }
  return line;
}

export function lineText(line, kind) {
  const parts = [];
  const rec = line.receiving, rush = line.rushing;
  const recFirst = kind === 'receiving';
  const recText = rec && `${rec.receptions} rec · ${rec.yards} yds`, rushText = rush && `${rush.carries} car · ${rush.yards} yds`;
  for (const t of recFirst ? [recText, rushText] : [rushText, recText]) if (t) parts.push(t);
  return parts.join(' · ');
}

export function playText(e) {
  const y = e.yards != null ? `${e.yards}-yd ` : '';
  if (e.scoringType === 'receiving') return `${y}catch${e.passerName ? ` from ${e.passerName}` : ''}`;
  if (e.scoringType === 'rushing') return `${y}run`;
  return `${y}${e.scoringLabel.replace(/ TD$/, '').toLowerCase()}`;
}

const quarter = p => (p > 4 ? (p === 5 ? 'OT' : `${p - 4}OT`) : `Q${p}`);
// ESPN's scoring plays carry no wall-clock time; estimate one for ordering.
const whenScored = (e) => Date.parse(e.kickoffUTC || 0) + ((e.period || 1) - 1) * 45 * 60_000
  + (15 * 60 - (([m, s]) => m * 60 + s)((e.clock || '15:00').split(':').map(Number))) * 3000;

// games: workspace games ({ gameId, week, kickoffUTC, awayTeam, homeTeam, state, status, completed })
// summaries: Map(gameId -> ESPN summary). snapshots: pregame TD snapshots.
// history: finished games (data/nfl/current_usage_games.json games).
export function buildTdFeed({ games = [], summaries = new Map(), snapshots = [], history = [], members = false, now = Date.now() } = {}) {
  const chance = new Map();
  for (const s of snapshots) (s.anytimeTouchdown || []).forEach(p => chance.set(`${s.gameId}:${p.playerId}`, { chance: Number(p.score), rank: Number(p.rank) || null }));
  const seasonBefore = new Map();
  for (const g of history) for (const p of g.players || []) {
    const k = String(p.playerId), tds = (Number(p.rushingTds) || 0) + (Number(p.receivingTds) || 0);
    const by = seasonBefore.get(k) || new Map(); by.set(String(g.gameId), tds); seasonBefore.set(k, by);
  }
  const touchdowns = [];
  for (const game of games) {
    const summary = summaries.get(String(game.gameId));
    if (!summary) continue;
    const events = extractTouchdownEvents(summary, game);
    const inGame = new Map();
    for (const e of events) {
      const k = e.scorerId || e.scorerName;
      inGame.set(k, (inGame.get(k) || 0) + 1);
      const line = e.scorerId ? gameLine(summary, e.scorerId) : {};
      const priorGames = e.scorerId ? [...(seasonBefore.get(String(e.scorerId)) || new Map())].filter(([gid]) => gid !== String(game.gameId)) : [];
      const offensive = ['receiving', 'rushing'].includes(e.scoringType);
      const seasonTd = e.scorerId && offensive ? priorGames.reduce((s, [, t]) => s + t, 0) + inGame.get(k) : null;
      const pre = members && e.scorerId ? chance.get(`${game.gameId}:${e.scorerId}`) : null;
      const color = teamColor('NFL', e.team) || { fill: '#151A26', ink: '#FFFFFF' };
      touchdowns.push({
        id: e.eventId, gameId: String(game.gameId), week: e.week, team: e.team, opponent: e.opponent, color,
        scorer: { id: e.scorerId, name: e.scorerName }, passer: e.passerName, kind: e.scoringType, label: e.scoringLabel,
        yards: e.yards, play: playText(e), period: e.period, clock: e.clock, when: quarter(e.period || 1) + (e.clock ? ` · ${e.clock}` : ''),
        score: { away: e.awayTeam, home: e.homeTeam, awayScore: e.awayScore, homeScore: e.homeScore },
        tdInGame: inGame.get(k), gameLine: lineText(line, e.scoringType), seasonTd,
        seasonText: seasonTd ? `${ordinal(seasonTd)} TD this season` : null,
        board: members ? (pre ? { chance: Math.round(pre.chance), rank: pre.rank } : { chance: null }) : null,
        description: e.description, estimatedAt: new Date(whenScored(e)).toISOString()
      });
    }
  }
  touchdowns.sort((a, b) => Date.parse(b.estimatedAt) - Date.parse(a.estimatedAt));
  const scoreboard = games.map(g => ({ gameId: String(g.gameId), kickoff: g.kickoffUTC, state: g.state, status: g.status,
    away: g.awayTeam?.abbreviation, home: g.homeTeam?.abbreviation, awayScore: g.awayTeam?.score ?? null, homeScore: g.homeTeam?.score ?? null,
    tds: touchdowns.filter(t => t.gameId === String(g.gameId)).length }));
  return { schemaVersion: 1, sport: 'NFL', generatedAt: new Date(now).toISOString(), members, week: games[0]?.week ?? null,
    live: games.some(g => g.state === 'in'), games: scoreboard, touchdowns };
}
