export const NHL_API = 'https://api-web.nhle.com/v1';
export const NHL_STATS = 'https://api.nhle.com/stats/rest/en';

export function easternDate(value = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(value);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

export function perGame(value, games) {
  return games > 0 ? Number(value || 0) / games : 0;
}

// Goals per game is shrunk toward what the player's shots would score at the
// league shooting rate, worth GOAL_PRIOR_GAMES games. A skater with 1 goal in
// 1 game no longer shows 41% (Noah Gregor, Jason Polin, Dec 2026). Tested on
// 19,387 skater-games this season: Brier 0.1259 -> 0.1238 (Jan 1 2027).
export const GOAL_RAW_MODEL = 'shrink20', GOAL_PRIOR_GAMES = 20, LEAGUE_SHOOTING = 0.114;
export function goalsPerGame(goals, shots, games) {
  return games > 0 ? (Number(goals || 0) + GOAL_PRIOR_GAMES * perGame(shots, games) * LEAGUE_SHOOTING) / (games + GOAL_PRIOR_GAMES) : 0;
}

export function projectionFor(player) {
  const games = Number(player.gamesPlayed || 0);
  const shots = perGame(player.shots, games);
  const goals = goalsPerGame(player.goals, player.shots, games);
  const assists = perGame(player.assists, games);
  const toi = Number(player.timeOnIcePerGame || 0) / 60;
  const roleFactor = clamp(0.88 + (toi - 15) * 0.012, 0.82, 1.12);
  const shotsProjection = clamp(shots * roleFactor, 0, 7.5);
  const goalExpectation = clamp(goals * roleFactor, 0, 1.05);
  const assistProjection = clamp(assists * roleFactor, 0, 1.35);
  const goalProbability = clamp(1 - Math.exp(-goalExpectation), 0.02, 0.65);
  const confidence = clamp(42 + Math.min(games, 82) * 0.55, 42, 87);
  return {
    shotsProjection: +shotsProjection.toFixed(2),
    goalProbability: +(goalProbability * 100).toFixed(1),
    assistsProjection: +assistProjection.toFixed(2),
    pointsProjection: +(goalExpectation + assistProjection).toFixed(2),
    season: { games, shotsPerGame: +shots.toFixed(2), goals: Number(player.goals || 0), assists: Number(player.assists || 0), points: Number(player.points || 0), toi: +toi.toFixed(1) },
    confidence: +confidence.toFixed(0)
  };
}

export function projectGameTotal(players, game, market = null) {
  const gamePlayers = players.filter(player => String(player.gameId) === String(game.gameId));
  const scoringBaseline = gamePlayers.reduce((sum, player) => {
    const probability = clamp(Number(player.goalProbability || 0) / 100, 0, 0.95);
    return sum - Math.log(1 - probability);
  }, 0);
  const shotTotal = Number(game.awayProjectedShots || 0) + Number(game.homeProjectedShots || 0);
  const shotBaseline = shotTotal * 0.098;
  const projection = clamp(scoringBaseline * 0.72 + shotBaseline * 0.28 + (game.neutralSite ? 0 : 0.08), 4.5, 8.5);
  const line = market?.line === null || market?.line === undefined ? null : Number(market.line);
  const edge = Number.isFinite(line) ? projection - line : null;
  const absEdge = Math.abs(edge || 0);
  const direction = edge === null || absEdge < 0.25 ? 'PASS' : edge > 0 ? 'OVER' : 'UNDER';
  // This roster baseline has no out-of-sample calibration, goalie or lineup inputs.
  // A projection gap alone cannot qualify a wager.
  const lean = 'PASS';
  const strength = 'Unvalidated baseline';
  const pace = shotTotal >= 62 ? 'High shot environment' : shotTotal <= 56 ? 'Low shot environment' : 'Neutral shot environment';
  return {
    marketTotal: Number.isFinite(line) ? line : null,
    overPrice: market?.overPrice || null,
    underPrice: market?.underPrice || null,
    marketProvider: market?.provider || null,
    projectedTotal: +projection.toFixed(2),
    totalEdge: edge === null ? null : +edge.toFixed(2),
    totalLean: lean,
    totalStrength: strength,
    totalConfidence: null,
    totalModelDirection: direction,
    totalRecommendationEligible: false,
    totalBlockers: ['No out-of-sample totals validation', 'Starting goalies and active lineups unverified', 'Opponent defense and current-season form missing'],
    totalReasons: [pace, `${shotTotal.toFixed(1)} projected combined shots`, `${scoringBaseline.toFixed(2)} baseline expected goals`]
  };
}

export function normalizeGame(game) {
  const team = side => ({
    id: game[`${side}Team`]?.id,
    name: `${game[`${side}Team`]?.placeName?.default || ''} ${game[`${side}Team`]?.commonName?.default || ''}`.trim(),
    abbreviation: game[`${side}Team`]?.abbrev,
    logo: game[`${side}Team`]?.logo,
    score: game[`${side}Team`]?.score ?? null,
    odds: game[`${side}Team`]?.odds?.[0]?.value || null
  });
  return {
    gameId: game.id, gameType: game.gameType, season: game.season,
    startTimeUTC: game.startTimeUTC, state: game.gameState,
    venue: game.venue?.default || '', neutralSite: Boolean(game.neutralSite),
    away: team('away'), home: team('home'),
    period: game.periodDescriptor?.number || 0,
    clock: game.clock?.timeRemaining || null,
    gameCenterLink: game.gameCenterLink || ''
  };
}

export function isLive(state) { return ['LIVE', 'CRIT'].includes(state); }
export function isFinal(state) { return ['FINAL', 'OFF'].includes(state); }
