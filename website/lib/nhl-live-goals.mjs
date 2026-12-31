// Live NHL goals (Dec 30 2026), the NHL version of Live TDs: every goal in
// tonight's games from the NHL's play-by-play, with the chance our board gave
// the scorer before puck drop (frozen pregame snapshots in nhl_results.json).
// Owner only (website/api/nhl-live-goals.mjs). No imports: the page loads it too.

export const ON_BOARD_RANK = 10;   // "On our board": one of the night's top 10 goal chances
const ORD = ['1st', '2nd', '3rd'];
export const periodText = p => (p?.periodType === 'SO' ? 'SO' : p?.periodType === 'OT' || p?.number > 3 ? (p.number > 4 ? `${p.number - 3}OT` : 'OT') : ORD[(p?.number || 1) - 1]);

// situationCode "1551": away goalie, away skaters, home skaters, home goalie.
export function strength(code, scoredHome) {
  const s = String(code || '');
  if (!/^\d{4}$/.test(s)) return null;
  const [ag, as, hs, hg] = s.split('').map(Number);
  const own = scoredHome ? hs : as, opp = scoredHome ? as : hs, oppGoalie = scoredHome ? ag : hg, ownGoalie = scoredHome ? hg : ag;
  if (!oppGoalie) return 'empty net';
  if (!ownGoalie) return null;   // extra attacker with their own goalie pulled: not a power play
  if (own > opp) return 'power play';
  if (own < opp) return 'shorthanded';
  return null;
}

const SHOT = { 'wrist': 'wrister', 'snap': 'snap shot', 'slap': 'slap shot', 'backhand': 'backhand', 'tip-in': 'tip-in', 'deflected': 'deflection', 'wrap-around': 'wraparound', 'bat': 'batted in', 'poke': 'poke', 'between-legs': 'between the legs', 'cradle': 'lacrosse goal' };

// The NHL feed has no wall-clock time on a goal, so estimate one to sort goals
// across games. A 20-minute period takes about 37 real minutes; intermissions about 18.
const PACE = 37 / 20, INTERMISSION = 18 * 60, PUCK_DROP = 8 * 60;
const mmss = t => { const [m, s] = String(t || '0:0').split(':').map(Number); return (m || 0) * 60 + (s || 0); };
export const gameSeconds = (period, timeInPeriod) => ((Number(period) || 1) - 1) * 1200 + mmss(timeInPeriod);
const realSeconds = sec => sec * PACE + Math.floor(Math.max(0, sec - 1) / 1200) * INTERMISSION;
export function goalClockTime(goalSec, game, pbp, nowMs) {
  const live = game?.state === 'in' && pbp?.clock && pbp?.periodDescriptor?.number;
  if (live) {   // count back from where the game is right now
    const c = pbp.clock, n = pbp.periodDescriptor.number;
    const cur = c.inIntermission ? n * 1200 : (n - 1) * 1200 + (1200 - (Number(c.secondsRemaining) || 0));
    return nowMs - Math.max(0, realSeconds(cur) - realSeconds(goalSec)) * 1000;
  }
  return (Date.parse(game?.start) || 0) + (PUCK_DROP + realSeconds(goalSec)) * 1000;
}

// game: { gameId, start, away:{abbreviation,id}, home:{abbreviation,id} }; pbp: NHL gamecenter play-by-play.
export function goalsFromPbp(pbp, game) {
  const roster = new Map((pbp?.rosterSpots || []).map(s => [String(s.playerId), `${s.firstName?.default || ''} ${s.lastName?.default || ''}`.trim()]));
  const inGame = new Map();
  return (pbp?.plays || []).filter(p => p.typeDescKey === 'goal' && p.periodDescriptor?.periodType !== 'SO').map(p => {
    const d = p.details || {}, home = String(d.eventOwnerTeamId) === String(game.home.id);
    const id = String(d.scoringPlayerId || '');
    inGame.set(id, (inGame.get(id) || 0) + 1);
    const assists = [d.assist1PlayerId, d.assist2PlayerId].filter(Boolean).map(a => roster.get(String(a))).filter(Boolean);
    const kind = strength(p.situationCode, home), shot = SHOT[d.shotType] || d.shotType || 'goal';
    return {
      id: `${game.gameId}:${p.eventId ?? `${p.periodDescriptor?.number}-${p.timeInPeriod}-${id}`}`, gameId: String(game.gameId),
      team: home ? game.home.abbreviation : game.away.abbreviation, opponent: home ? game.away.abbreviation : game.home.abbreviation,
      scorer: { id, name: roster.get(id) || 'Unknown' }, goalInGame: inGame.get(id), seasonGoals: Number(d.scoringPlayerTotal) || null,
      play: `${kind ? `${kind[0].toUpperCase()}${kind.slice(1)} ` : ''}${kind ? shot : `${shot[0].toUpperCase()}${shot.slice(1)}`}`, strength: kind, assists,
      period: p.periodDescriptor?.number || 1, gameSeconds: gameSeconds(p.periodDescriptor?.number, p.timeInPeriod), when: `${periodText(p.periodDescriptor)}${p.timeInPeriod ? ` · ${p.timeInPeriod}` : ''}`,
      score: { away: game.away.abbreviation, home: game.home.abbreviation, awayScore: Number(d.awayScore) || 0, homeScore: Number(d.homeScore) || 0 }
    };
  });
}

// snapshots: nhl_results.json snapshots for tonight ({ gameId, playerId, player, team, projections.goalProbability }).
export function boardIndex(snapshots) {
  const rows = (snapshots || []).filter(s => Number.isFinite(s.projections?.goalProbability)).sort((a, b) => b.projections.goalProbability - a.projections.goalProbability);
  const byPlayer = new Map(), topByGame = new Map();
  rows.forEach((s, i) => {
    const gameRank = rows.filter(r => String(r.gameId) === String(s.gameId)).indexOf(s) + 1;
    byPlayer.set(`${s.gameId}:${s.playerId}`, { chance: Math.round(s.projections.goalProbability * 100), nightRank: i + 1, gameRank });
    if (!topByGame.has(String(s.gameId))) topByGame.set(String(s.gameId), { name: s.player, team: s.team, chance: Math.round(s.projections.goalProbability * 100) });
  });
  return { byPlayer, topByGame, size: rows.length };
}

export function buildGoalFeed({ games = [], pbps = new Map(), snapshots = null, now = Date.now(), colorFor = () => null } = {}) {
  const idx = snapshots ? boardIndex(snapshots) : null;
  const goals = [];
  for (const game of games) {
    const pbp = pbps.get(String(game.gameId));
    if (!pbp) continue;
    for (const g of goalsFromPbp(pbp, game)) {
      const b = idx?.byPlayer.get(`${game.gameId}:${g.scorer.id}`);
      goals.push({ ...g, color: colorFor(g.team) || { fill: '#151A26', ink: '#FFFFFF' },
        board: idx ? { ...(b || { chance: null }), top: idx.topByGame.get(String(game.gameId)) || null } : null });
    }
  }
  // Newest first across every game, by the estimated clock time of each goal.
  const nowMs = Number(now) || Date.parse(now) || Date.now();
  for (const g of goals) {
    const game = games.find(x => String(x.gameId) === g.gameId);
    g.at = goalClockTime(g.gameSeconds, game, pbps.get(g.gameId), nowMs);
  }
  goals.sort((a, b) => b.at - a.at || b.gameSeconds - a.gameSeconds);
  return { generatedAt: new Date(now).toISOString(), live: games.some(g => g.state === 'in'), members: Boolean(idx),
    games: games.map(g => ({ ...g, goals: goals.filter(x => x.gameId === String(g.gameId)).length })), goals };
}

export const onBoard = g => g.board?.nightRank != null && g.board.nightRank <= ON_BOARD_RANK;
const ordinal = n => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;

// Text for an X post. No link (X posts carry none since Dec 30 2026).
export function xPostText(g) {
  const s = g.score;
  const lines = [`🚨 GOAL${g.goalInGame > 1 ? ` #${g.goalInGame}` : ''}: ${g.team}`, '', `${g.scorer.name}${g.seasonGoals ? ` (${ordinal(g.seasonGoals)} of the season)` : ''}: ${g.play.toLowerCase()}`,
    `${g.when} · ${s.away} ${s.awayScore}, ${s.home} ${s.homeScore}`, ''];
  if (g.board?.chance != null) lines.push(onBoard(g) ? `We had him at ${g.board.chance}% to score before puck drop, No. ${g.board.nightRank} on tonight's board 🧪` : `We had him at ${g.board.chance}% to score before puck drop 🧪`);
  else if (g.board?.top) lines.push(`Not on our board. Our top pick in this game: ${g.board.top.name} at ${g.board.top.chance}% 🧪`);
  lines.push('', `#NHL #${g.team}`);
  return lines.join('\n');
}
