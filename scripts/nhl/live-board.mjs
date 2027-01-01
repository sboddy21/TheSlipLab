import { fetchNhlSeasonSkaters } from './stats.mjs';
import { currentSeasonStart } from '../../website/lib/current-season.mjs';
import { NHL_API, NHL_STATS, easternDate, normalizeGame, projectionFor, projectGameTotal, isLive, isFinal } from './core.mjs';
import { correctGoalProbability, loadGoalCalibration } from './goal-calibration.mjs';
import { adjustGoalChance } from './goalie-model.mjs';

// Tonight's goalie for each team (Jan 1 2027; scripts/nhl/goalies.mjs picks
// them), and each skater's goal chance against the goalie he faces. Only
// before puck drop. goaliesByTeam: Map(team abbreviation -> goalie).
export function applyGoalies({ matchups, players, goaliesByTeam }) {
  if (!goaliesByTeam?.size) return { matchups, players };
  const games = matchups.map(game => {
    if (isLive(game.state) || isFinal(game.state)) return game;
    const away = goaliesByTeam.get(game.away.abbreviation) || null, home = goaliesByTeam.get(game.home.abbreviation) || null;
    return away || home ? { ...game, goalies: { away, home } } : game;
  });
  const byId = new Map(games.map(g => [String(g.gameId), g]));
  const adjusted = players.map(player => {
    const g = byId.get(String(player.gameId));
    const facing = g?.goalies ? (g.home.abbreviation === player.team ? g.goalies.away : g.goalies.home) : null;
    if (!facing || !Number.isFinite(player.goalProbability) || !Number.isFinite(facing.factor)) return player;
    return { ...player, goalProbabilityBeforeGoalie: player.goalProbability, goalProbability: adjustGoalChance(player.goalProbability, facing.factor), facingGoalie: { name: facing.name, status: facing.status, factor: facing.factor }, goalProbabilityVsUsual: adjustGoalChance(player.goalProbability, facing.usualFactor ?? 1) };
  });
  return { matchups: games, players: adjusted };
}

// Scorer names come from the game's own roster list, so every scorer is named
// (not only skaters with a projection). Unknown scorers stay unnamed.
export function goalsFromPlay(play, game) {
  const roster = new Map((play.rosterSpots || []).map(spot => [String(spot.playerId), `${spot.firstName?.default || ''} ${spot.lastName?.default || ''}`.trim()]));
  return (play.plays || []).filter(item => item.typeDescKey === 'goal').map(item => {
    const home = item.details?.eventOwnerTeamId === game.home.id;
    return {
      eventId: item.eventId, gameId: game.gameId, period: item.periodDescriptor?.number,
      timeInPeriod: item.timeInPeriod, playerId: item.details?.scoringPlayerId,
      playerName: roster.get(String(item.details?.scoringPlayerId)) || null,
      team: home ? game.home.abbreviation : game.away.abbreviation,
      teamId: item.details?.eventOwnerTeamId, awayScore: item.details?.awayScore, homeScore: item.details?.homeScore
    };
  });
}

// Skaters who missed their team's previous game sat out the next one 79% of
// the time (1,334 graded or void picks, Dec 2026 model test) versus 5.5% for
// skaters who played. They are left off the board until they play again.
export function applyScratchRule(players, lastLineups) {
  const kept = [], leftOut = [];
  for (const player of players) {
    const lineup = lastLineups.get(player.team);
    if (lineup && !lineup.has(String(player.playerId))) leftOut.push({ playerId: player.playerId, playerName: player.playerName, team: player.team, gameId: player.gameId });
    else kept.push(player);
  }
  return { kept, leftOut };
}

export function lineupFromBox(box, team) {
  const side = box?.homeTeam?.abbrev === team ? 'homeTeam' : box?.awayTeam?.abbrev === team ? 'awayTeam' : null;
  if (!side) return null;
  const ids = ['forwards', 'defense'].flatMap(group => box.playerByGameStats?.[side]?.[group] || []).map(p => String(p.playerId));
  // An incomplete box score proves nothing about who sat out.
  return ids.length >= 16 ? new Set(ids) : null;
}

export async function buildBoard({ date = easternDate(), fetcher = fetch, goalies = null } = {}) {
async function json(url) {
  const response = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} HTTP ${response.status}`);
  return response.json();
}

async function schedule() {
  const data = await json(`${NHL_API}/schedule/${date}`);
  const day = (data.gameWeek || []).find(item => item.date === date);
  return (day?.games || []).map(normalizeGame);
}

async function marketTotals() {
  try {
    const compactDate = date.replaceAll('-', '');
    const data = await json(`https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=${compactDate}&limit=100`);
    const totals = new Map();
    for (const event of data.events || []) {
      const competition = event.competitions?.[0];
      const away = competition?.competitors?.find(team => team.homeAway === 'away')?.team?.abbreviation;
      const home = competition?.competitors?.find(team => team.homeAway === 'home')?.team?.abbreviation;
      const odds = competition?.odds?.[0];
      const line = Number(odds?.overUnder);
      if (!away || !home || !Number.isFinite(line)) continue;
      totals.set(`${away}@${home}`, {
        line,
        overPrice: odds?.total?.over?.close?.odds || null,
        underPrice: odds?.total?.under?.close?.odds || null,
        provider: odds?.provider?.name || odds?.provider?.displayName || 'Market feed'
      });
    }
    return totals;
  } catch {
    return new Map();
  }
}

async function currentSkaters() {
  const seasonId = `${currentSeasonStart('nhl', `${date}T12:00:00Z`)}${currentSeasonStart('nhl', `${date}T12:00:00Z`) + 1}`;
  return fetchNhlSeasonSkaters(seasonId, json);
}

async function roster(abbreviation) {
  try {
    const data = await json(`${NHL_API}/roster/${abbreviation}/current`);
    return [...(data.forwards || []), ...(data.defensemen || [])].map(player => ({
      playerId: player.id, playerName: `${player.firstName?.default || ''} ${player.lastName?.default || ''}`.trim(),
      position: player.positionCode, team: abbreviation
    }));
  } catch { return []; }
}


async function lastLineups(teams) {
  const out = new Map();
  await Promise.all(teams.map(async team => {
    try {
      const season = await json(`${NHL_API}/club-schedule-season/${team}/now`);
      const last = (season.games || []).filter(g => ['FINAL', 'OFF'].includes(g.gameState) && String(g.gameDate || '').slice(0, 10) < date)
        .sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)))[0];
      if (!last) return;
      const lineup = lineupFromBox(await json(`${NHL_API}/gamecenter/${last.id}/boxscore`), team);
      if (lineup) out.set(team, lineup);
    } catch { /* No lineup means nobody is left out for that team. */ }
  }));
  return out;
}

async function liveDetails(games) {
  const goals = [], leaders = [];
  await Promise.all(games.filter(game => isLive(game.state) || isFinal(game.state)).map(async game => {
    try {
      const [play, box] = await Promise.all([
        json(`${NHL_API}/gamecenter/${game.gameId}/play-by-play`),
        json(`${NHL_API}/gamecenter/${game.gameId}/boxscore`)
      ]);
      goals.push(...goalsFromPlay(play, game));
      for (const side of ['awayTeam', 'homeTeam']) {
        const team = box.playerByGameStats?.[side];
        for (const group of ['forwards', 'defense']) for (const player of team?.[group] || []) {
          leaders.push({ gameId: game.gameId, playerId: player.playerId, playerName: player.name?.default, team: team.abbrev, goals: player.goals || 0, shots: player.sog || 0, assists: player.assists || 0 });
        }
      }
    } catch { /* One game must not invalidate the slate. */ }
  }));
  return { goals: goals.sort((a, b) => b.eventId - a.eventId), leaders: leaders.sort((a, b) => b.shots - a.shots) };
}


  const generatedAt = new Date().toISOString();
  const games = await schedule();
  const teams = [...new Set(games.flatMap(game => [game.away.abbreviation, game.home.abbreviation]).filter(Boolean))];
  const [history, rosters, live, totals, lineups] = await Promise.all([
    games.length ? currentSkaters() : Promise.resolve({seasonId:Number(`${currentSeasonStart('nhl', `${date}T12:00:00Z`)}${currentSeasonStart('nhl', `${date}T12:00:00Z`)+1}`),rows:[]}), Promise.all(teams.map(roster)), liveDetails(games), games.length ? marketTotals() : Promise.resolve(new Map()), lastLineups(teams)
  ]);
  const current = new Map(rosters.flat().map(player => [String(player.playerId), player]));
  const allPlayers = history.rows.filter(player => Number(player.gamesPlayed) >= 1 && current.has(String(player.playerId))).map(player => {
    const assignment = current.get(String(player.playerId));
    const game = games.find(item => item.home.abbreviation === assignment.team || item.away.abbreviation === assignment.team);
    const opponent = game?.home.abbreviation === assignment.team ? game.away.abbreviation : game?.home.abbreviation;
    return { playerId: player.playerId, playerName: assignment.playerName || player.skaterFullName, position: assignment.position || player.positionCode, team: assignment.team, opponent, gameId: game?.gameId, ...projectionFor(player) };
  }).sort((a, b) => b.shotsProjection - a.shotsProjection);
  const { kept: players, leftOut } = applyScratchRule(allPlayers, lineups);
  const matchups = games.map(game => {
    const aggregate = abbreviation => players.filter(player => player.team === abbreviation).reduce((sum, player) => sum + player.shotsProjection, 0);
    const matchup = { ...game, awayProjectedShots: +aggregate(game.away.abbreviation).toFixed(1), homeProjectedShots: +aggregate(game.home.abbreviation).toFixed(1) };
    return { ...matchup, ...projectGameTotal(players, matchup, totals.get(`${game.away.abbreviation}@${game.home.abbreviation}`)) };
  });
  // Game totals keep the raw chances they were built on; members see corrected chances.
  const calibration = loadGoalCalibration();
  const goalModel = calibration?.accepted ? calibration.version : 'raw';
  const shown = calibration?.accepted ? players.map(player => ({ ...player, goalProbabilityRaw: player.goalProbability, goalProbability: +(correctGoalProbability(player.goalProbability / 100, calibration) * 100).toFixed(1) })) : players;
  // goalies(games): Map(team -> tonight's goalie), or nothing. Never stops the board.
  const picked = games.length && goalies ? await Promise.resolve(goalies(games)).catch(error => ({ byTeam: new Map(), note: error.message })) : { byTeam: new Map(), note: null };
  const withGoalies = applyGoalies({ matchups, players: shown, goaliesByTeam: picked.byTeam });
  const names = new Map(players.map(player => [String(player.playerId), player.playerName]));
  live.goals = live.goals.map(goal => ({ ...goal, playerName: goal.playerName || names.get(String(goal.playerId)) || null }));
  return {
    schemaVersion: 2, sport: 'NHL', date, generatedAt, goalModel, source: 'NHL public schedule, roster, gamecenter and stats feeds; ESPN market totals; starting goalies from Daily Faceoff or our rotation guess',
    status: games.length ? 'available' : 'no_games', historySeason: history.seasonId, season: history.seasonId, baselineMode: 'current_season',
    freshness: { maxAgeHours: 1, refreshCadenceMinutes: 60, liveRefreshCadenceMinutes: 15, schedule: generatedAt, projections: generatedAt, live: generatedAt },
    counts: { sourceSkaters: history.rows.length, rosterSkaters: current.size, games: games.length, players: players.length, leftOut: leftOut.length, lineupsChecked: lineups.size, liveGames: games.filter(game => isLive(game.state)).length },
    goalieSource: picked.note || null,
    games: withGoalies.matchups, players: withGoalies.players, leftOut, live, errors: []
  };
}
