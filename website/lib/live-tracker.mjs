// Live tracking for today's free picks and Beat the Model questions: where
// each one stands during its game ("2nd 10:12 · 1 goal, 4 shots") and whether
// it has already hit. Pure functions over the live feeds /api/live reads:
//   NHL   the live board (loadNhlLiveBoard): games + live.leaders
//   NBA   NBA.com live box scores, by game id
//   NFL   ESPN game summaries (box score), found by team
//   NCAAM the live scoreboard (loadNcaamLiveBoard)
//
// Each status: { state: 'pre'|'live'|'final', detail, progress, settled, leading }
//   settled  the option that has already won ('yes', 'over', 'home'...), or null
//   leading  for winner questions, the side ahead right now
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function nhlStatus(t, board) {
  const game = (board?.games || []).find(g => String(g.gameId) === String(t.gameId));
  if (!game) return null;
  const state = ['LIVE', 'CRIT'].includes(game.state) ? 'live' : ['FINAL', 'OFF'].includes(game.state) ? 'final' : 'pre';
  if (state === 'pre') return { state, detail: null, progress: null, settled: null, leading: null };
  const row = (board.live?.leaders || []).find(r => String(r.gameId) === String(t.gameId) && String(r.playerId) === String(t.playerId));
  const goals = row?.goals || 0, shots = row?.shots || 0;
  const score = `${game.away?.abbreviation || ''} ${game.away?.score ?? ''}–${game.home?.score ?? ''} ${game.home?.abbreviation || ''}`.trim();
  const detail = state === 'final' ? `Final · ${score}` : `${game.period ? `P${game.period}` : 'Live'}${game.clock ? ` ${game.clock}` : ''} · ${score}`;
  return { state, detail, progress: `${plural(goals, 'goal')}, ${plural(shots, 'shot')}`, settled: goals > 0 ? 'yes' : state === 'final' && row ? 'no' : null, leading: null };
}

const NBA_STAT = { points: 'points', rebounds: 'reboundsTotal', assists: 'assists', threes: 'threePointersMade' };
export function nbaStatus(t, box) {
  const game = box?.game;
  if (!game) return null;
  const state = game.gameStatus === 2 ? 'live' : game.gameStatus === 3 ? 'final' : 'pre';
  if (state === 'pre') return { state, detail: null, progress: null, settled: null, leading: null };
  const player = [...(game.homeTeam?.players || []), ...(game.awayTeam?.players || [])].find(p => String(p.personId) === String(t.playerId));
  const value = num(player?.statistics?.[NBA_STAT[t.stat]]) ?? 0;
  const score = `${game.awayTeam?.teamTricode || ''} ${game.awayTeam?.score ?? ''}–${game.homeTeam?.score ?? ''} ${game.homeTeam?.teamTricode || ''}`.trim();
  const detail = `${state === 'final' ? 'Final' : (game.gameStatusText || 'Live').trim()} · ${score}`;
  let settled = null;
  if (t.line !== null && t.line !== undefined) {
    if (value > t.line) settled = 'over';
    else if (state === 'final' && player && player.played !== '0') settled = value < t.line ? 'under' : null;
  }
  const need = t.line !== null && t.line !== undefined && value <= t.line && state === 'live' ? ` · needs ${Math.floor(t.line) + 1 - value} more for the over` : '';
  return { state, detail, progress: `${value} ${t.stat} so far${need}`, settled, leading: null };
}

// Touchdowns for one player from an ESPN NFL game summary (same reading as
// the NFL results tracker).
export function nflTouchdowns(summary, playerId) {
  let tds = 0, found = false;
  for (const teamBox of summary?.boxscore?.players || []) for (const category of teamBox.statistics || []) {
    if (!['rushing', 'receiving'].includes(category.name)) continue;
    for (const item of category.athletes || []) {
      if (String(item.athlete?.id || '') !== String(playerId)) continue;
      found = true;
      const stats = Object.fromEntries((category.labels || []).map((label, i) => [label, item.stats?.[i]]));
      tds += num(stats.TD) || 0;
    }
  }
  return { tds, found };
}

export function nflStatus(t, game, summary) {
  if (!game) return null;
  const state = game.state === 'in' ? 'live' : game.state === 'post' || game.completed ? 'final' : 'pre';
  if (state === 'pre') return { state, detail: null, progress: null, settled: null, leading: null };
  const { tds, found } = nflTouchdowns(summary, t.playerId);
  const detail = `${state === 'final' ? 'Final' : (game.statusDetail || game.status || 'Live')}`;
  return { state, detail, progress: `${plural(tds, 'touchdown')}`, settled: tds > 0 ? 'yes' : state === 'final' && found ? 'no' : state === 'final' ? null : null, leading: null };
}

// One player's stat from an ESPN NFL game summary, for the prop markets.
const NFL_STAT_PATH = { passingYards: ['passing', 'YDS'], passingTds: ['passing', 'TD'], rushingYards: ['rushing', 'YDS'], receptions: ['receiving', 'REC'], receivingYards: ['receiving', 'YDS'] };
const NFL_STAT_WORDS = { passingYards: 'passing yards', passingTds: 'passing TDs', rushingYards: 'rushing yards', receptions: 'receptions', receivingYards: 'receiving yards' };
export function nflStatValue(summary, playerId, market) {
  const [category, label] = NFL_STAT_PATH[market] || [];
  let value = 0, found = false;
  for (const teamBox of summary?.boxscore?.players || []) for (const c of teamBox.statistics || []) {
    if (c.name !== category) continue;
    const i = (c.labels || []).indexOf(label);
    for (const item of c.athletes || []) if (String(item.athlete?.id || '') === String(playerId)) { found = true; value += num(item.stats?.[i]) || 0; }
  }
  return { value, found };
}

export function nflPropStatus(t, game, summary) {
  if (!game) return null;
  const state = game.state === 'in' ? 'live' : game.state === 'post' || game.completed ? 'final' : 'pre';
  if (state === 'pre') return { state, detail: null, progress: null, settled: null, leading: null };
  const { value, found } = nflStatValue(summary, t.playerId, t.market);
  let settled = null;
  if (value > t.line) settled = 'over';
  else if (state === 'final' && found && value < t.line) settled = 'under';
  return { state, detail: state === 'final' ? 'Final' : (game.statusDetail || game.status || 'Live'), progress: `${value} ${NFL_STAT_WORDS[t.market]} so far`, settled, leading: null };
}

export function ncaamStatus(t, board) {
  const game = (board?.games || []).find(g => String(g.id) === String(t.gameId));
  if (!game || game.state === 'pre') return game ? { state: 'pre', detail: null, progress: null, settled: null, leading: null } : null;
  const home = num(game.home?.score), away = num(game.away?.score);
  const state = game.completed || game.state === 'post' ? 'final' : 'live';
  const leading = home === null || away === null || home === away ? null : home > away ? 'home' : 'away';
  const score = `${game.away?.shortName || ''} ${away ?? ''}, ${game.home?.shortName || ''} ${home ?? ''}`;
  return { state, detail: `${state === 'final' ? 'Final' : game.status || 'Live'}`, progress: score, settled: state === 'final' ? leading : null, leading };
}

// The tracking keys for a Beat the Model question.
export function questionTrack(q) {
  const g = q.grade || {};
  if (q.kind === 'nba_prop') return g.gameId ? { kind: 'nba_stat', gameId: g.gameId, playerId: g.playerId, stat: g.stat, line: g.line } : null;
  if (q.kind === 'nhl_goal') return { kind: 'nhl_goal', gameId: g.gameId, playerId: g.playerId };
  if (q.kind === 'nfl_td') return g.team ? { kind: 'nfl_td', playerId: g.playerId, team: g.team } : null;
  if (q.kind === 'ncaam_winner') return { kind: 'ncaam_winner', gameId: g.gameId };
  if (q.kind === 'nfl_prop') return g.team ? { kind: 'nfl_prop', playerId: g.playerId, team: g.team, market: g.market, line: g.line } : null;
  return null;
}

// feeds: { nhlBoard, nbaBoxes: Map(gameId -> box), nflGames: [...], nflSummaries: Map(gameId -> summary), ncaamBoard }
export function nflGameFor(t, nflGames = []) {
  return nflGames.find(g => g.homeTeam?.abbreviation === t.team || g.awayTeam?.abbreviation === t.team) || null;
}

export function trackStatus(t, feeds) {
  if (!t) return null;
  if (t.kind === 'nhl_goal') return nhlStatus(t, feeds.nhlBoard);
  if (t.kind === 'nba_stat') return nbaStatus(t, feeds.nbaBoxes?.get(String(t.gameId)));
  if (t.kind === 'nfl_td') { const game = nflGameFor(t, feeds.nflGames); return nflStatus(t, game, game ? feeds.nflSummaries?.get(game.gameId) : null); }
  if (t.kind === 'ncaam_winner') return ncaamStatus(t, feeds.ncaamBoard);
  if (t.kind === 'nfl_prop') { const game = nflGameFor(t, feeds.nflGames); return nflPropStatus(t, game, game ? feeds.nflSummaries?.get(game.gameId) : null); }
  return null;
}

// "It hit" alert for a free pick whose side has won. Null if not (yet).
export function hitAlert(pick, status) {
  const side = pick.track?.side;
  if (!side || !status?.settled || status.settled !== side) return null;
  const what = {
    nhl_goal: `${pick.headline} scored`,
    nfl_td: `${pick.headline} scored a touchdown`,
    nba_stat: `${pick.headline} went over ${pick.track.line} points`,
    ncaam_winner: `${pick.headline.replace(/ to win$/, '')} won`
  }[pick.track.kind];
  return { id: pick.id, title: `✅ It hit: ${what}`, body: `Today's free ${pick.sport} pick (${pick.matchup}). ${status.progress || ''}`.trim(), url: '/free-picks.html', tag: pick.id };
}
