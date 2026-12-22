const canonicalTeam = value => ({ LA: "LAR", JAC: "JAX", WAS: "WSH" })[value] || value;

// A game keeps its week current until it is final. If the final never comes
// through, the week moves on 6 hours after kickoff. Rolling over at kickoff
// dropped Monday Night Football from the site while it was being played.
export const GAME_OPEN_HOURS = 6;
export function gameStillOpen(game, now = Date.now()) {
  const kickoff = Date.parse(game?.kickoffUTC);
  if (!Number.isFinite(kickoff)) return false;
  if (kickoff >= now) return true;
  return !game.completed && game.state !== "post" && now - kickoff < GAME_OPEN_HOURS * 3600e3;
}

export function currentScheduleWeek(schedule, now = Date.now()) {
  const weeks = [...new Set((schedule?.games || []).filter(game => game.seasonType === 2).map(game => game.week))]
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!weeks.length) throw new Error("Regular-season schedule has no weeks");
  return weeks.find(week => schedule.games.some(game => game.seasonType === 2 && game.week === week && gameStillOpen(game, now))) || weeks[weeks.length - 1];
}

export function selectWeekGames(schedule, week) {
  const games = (schedule?.games || []).filter(game => game.seasonType === 2 && game.week === week);
  const gameIds = new Set();
  const teams = new Set();

  for (const game of games) {
    const gameId = String(game.gameId || "");
    const home = canonicalTeam(game.homeTeam?.abbreviation);
    const away = canonicalTeam(game.awayTeam?.abbreviation);
    if (!gameId || !home || !away || home === away) throw new Error(`Week ${week} contains an invalid game assignment`);
    if (gameIds.has(gameId)) throw new Error(`Week ${week} contains duplicate game ${gameId}`);
    if (teams.has(home) || teams.has(away)) throw new Error(`Week ${week} assigns a team to multiple games`);
    gameIds.add(gameId);
    teams.add(home);
    teams.add(away);
  }

  if (!games.length) throw new Error(`Week ${week} has no regular-season games`);
  return games;
}
