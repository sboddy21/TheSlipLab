import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { buildWnbaChangeFeed } from "./wnba_change_feed_core.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "website/data");
const GAMES_FILE = path.join(DATA, "wnba_games_today.json");
const PLAYERS_FILE = path.join(DATA, "wnba_player_baselines.json");
const TEAMS_FILE = path.join(DATA, "wnba_team_baselines.json");
const BOARD_FILE = path.join(DATA, "wnba_projection_board.json");
const HISTORY_FILE = path.join(DATA, "wnba_projection_history.json");
const CALIBRATION_FILE = path.join(DATA, "wnba_calibration.json");
const LIVE_SNAPSHOT_FILE = path.join(DATA, "wnba_live_snapshot.json");
const CHANGE_FEED_FILE = path.join(DATA, "wnba_change_feed.json");

const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const readOr = (file, fallback) => fs.existsSync(file) ? read(file) : fallback;
const round = value => Number(value.toFixed(1));
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function latestActual(player, eventId) {
  return player.recent?.gameLog?.find(game => String(game.eventId) === String(eventId)) || null;
}

const MARKETS = ["points", "rebounds", "assists", "threes"];
const SEASON_KEY = { points: "points", rebounds: "rebounds", assists: "assists", threes: "threesMade" };
const DAY = 86_400_000;

// Grade each frozen projection against the player's box score. A player whose
// game log has moved past that game without it did not play: the projection
// is voided (not counted), the same way a sportsbook voids the prop.
export function gradeHistory(history, playersById, today = todayET()) {
  for (const slate of history.slates || []) {
    if (slate.status === "graded" || slate.date > today) continue;
    let graded = 0, voided = 0;
    for (const projection of slate.projections || []) {
      if (projection.actual) { graded++; continue; }
      if (projection.void) { voided++; continue; }
      const player = playersById.get(String(projection.playerId));
      const actual = player ? latestActual(player, projection.gameId) : null;
      if (actual) {
        projection.actual = { points: actual.points, rebounds: actual.rebounds, assists: actual.assists, threes: actual.threes, minutes: actual.minutes };
        projection.errors = Object.fromEntries(MARKETS.map(market => [market, round(Math.abs(projection.projections[market].value - actual[market]))]));
        graded++;
        continue;
      }
      const gameTime = Date.parse(projection.gameTimeUTC);
      const later = (player?.recent?.gameLog || []).some(game => Date.parse(game.date) > gameTime + DAY / 2);
      if (player && later) { projection.void = "did_not_play"; voided++; }
    }
    slate.gradedCount = graded;
    slate.voidedCount = voided;
    const total = slate.projections?.length || 0;
    slate.status = total && graded + voided === total ? "graded" : "partial";
    slate.gradedAt = new Date().toISOString();
  }
  return history;
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

// Typical miss per stat, and, where the projection saved the player's season
// average at the time, how far that simple average missed on the same games.
export function calibration(history) {
  const graded = (history.slates || []).flatMap(slate => slate.projections || []).filter(row => row.actual);
  const markets = {};
  const targets = { points: 5.5, rebounds: 2.5, assists: 2.0, threes: 1.1 };
  for (const market of Object.keys(targets)) {
    const errors = graded.map(row => row.errors[market]);
    const paired = graded.filter(row => row.seasonAverage?.[market] != null);
    markets[market] = {
      samples: errors.length,
      mae: errors.length ? round(mean(errors)) : null,
      targetMae: targets[market],
      passing: errors.length >= 150 && mean(errors) <= targets[market],
      ...(paired.length >= 150 ? {
        comparedGames: paired.length,
        modelMaeOnCompared: Number(mean(paired.map(row => Math.abs(row.projections[market].value - row.actual[market]))).toFixed(2)),
        seasonAverageMae: Number(mean(paired.map(row => Math.abs(row.seasonAverage[market] - row.actual[market]))).toFixed(2))
      } : {})
    };
  }
  const verified = Object.values(markets).every(market => market.passing);
  return {
    sport: "WNBA", mode: "shadow", generatedAt: new Date().toISOString(), gradedProjections: graded.length,
    voidedProjections: (history.slates || []).flatMap(slate => slate.projections || []).filter(row => row.void).length,
    minimumSamples: 150, markets, verified, releaseStatus: verified ? "eligible_for_review" : "collecting",
    notes: ["MAE is measured against frozen pregame projections.", "Players who did not play are voided, not graded.", "Passing thresholds make the board eligible for review; they do not automatically publish betting recommendations."]
  };
}

function marketProjection(player, expectedMinutes, paceFactor, defenseFactor, market) {
  const season = player.season[market === "threes" ? "threesMade" : market];
  const recent = market === "threes" ? season : (player.recent?.[market] ?? season);
  const seasonRate = player.season.minutes ? season / player.season.minutes : 0;
  const recentMinutes = player.recent?.minutes || player.season.minutes;
  const recentRate = recentMinutes ? recent / recentMinutes : seasonRate;
  const rate = seasonRate * .65 + recentRate * .35;
  const adjustment = paceFactor * (market === "points" ? defenseFactor : 1);
  const value = Math.max(0, rate * expectedMinutes * adjustment);
  const spread = market === "points" ? 5.5 : market === "rebounds" ? 2.7 : market === "assists" ? 2.1 : 1.2;
  return { value: round(value), floor: round(Math.max(0, value - spread)), ceiling: round(value + spread) };
}

function main() {
  const gamesData = read(GAMES_FILE);
  const playersData = read(PLAYERS_FILE);
  const teamsData = read(TEAMS_FILE);
  const playersById = new Map(playersData.players.map(player => [String(player.playerId), player]));
  const teamsByAbbreviation = new Map(teamsData.teams.map(team => [team.abbreviation, team]));
  let history = gradeHistory(readOr(HISTORY_FILE, { sport: "WNBA", version: 1, slates: [] }), playersById);
  const now = Date.now();
  const leaguePace = teamsData.teams.reduce((sum, team) => sum + team.environment.estimatedPace, 0) / teamsData.teams.length;
  const leagueDefense = teamsData.teams.reduce((sum, team) => sum + team.environment.pointsAgainst, 0) / teamsData.teams.length;
  const projections = [];
  const excludedGames = [];

  for (const game of gamesData.games || []) {
    const gameTime = Date.parse(game.gameTimeUTC);
    if (game.state !== "pre" || !Number.isFinite(gameTime) || now >= gameTime) {
      excludedGames.push({ gameId: game.gameId, reason: "Projection window closed before snapshot" });
      continue;
    }
    for (const [team, opponent] of [[game.awayTeam, game.homeTeam], [game.homeTeam, game.awayTeam]]) {
      const teamEnvironment = teamsByAbbreviation.get(team.abbreviation)?.environment;
      const opponentEnvironment = teamsByAbbreviation.get(opponent.abbreviation)?.environment;
      if (!teamEnvironment || !opponentEnvironment) continue;
      const paceFactor = clamp(((teamEnvironment.estimatedPace + opponentEnvironment.estimatedPace) / 2) / leaguePace, .92, 1.08);
      const defenseFactor = clamp(opponentEnvironment.pointsAgainst / leagueDefense, .92, 1.08);
      const candidates = playersData.players.filter(player => player.teamAbbreviation === team.abbreviation && player.season.minutes >= 15 && !/out|doubtful/i.test(player.injury?.status || ""));
      for (const player of candidates) {
        const expectedMinutes = round(clamp(player.season.minutes * .55 + (player.recent?.minutes || player.season.minutes) * .45, 10, 40));
        const projected = Object.fromEntries(["points", "rebounds", "assists", "threes"].map(market => [market, marketProjection(player, expectedMinutes, paceFactor, defenseFactor, market)]));
        const confidence = clamp(Math.round(45 + Math.min(25, player.season.games) + (player.recent?.games || 0) * 3 - (player.injury ? 15 : 0)), 40, 85);
        projections.push({
          gameId: game.gameId, gameTimeUTC: game.gameTimeUTC, playerId: player.playerId, player: player.player,
          team: team.abbreviation, opponent: opponent.abbreviation, expectedMinutes, confidence,
          role: player.role, roleScore: player.roleScore, injury: player.injury, projections: projected,
          seasonAverage: Object.fromEntries(MARKETS.map(market => [market, player.season[SEASON_KEY[market]]])),
          last5: Object.fromEntries(MARKETS.map(market => [market, player.recent?.[market] ?? null])),
          context: { paceFactor: round(paceFactor), opponentDefenseFactor: round(defenseFactor), opponentDefenseRank: opponentEnvironment.defenseRank }
        });
      }
    }
  }

  projections.sort((a, b) => b.confidence - a.confidence || b.roleScore - a.roleScore || a.player.localeCompare(b.player));
  const snapshot = {
    sport: "WNBA", date: gamesData.date, mode: "shadow", generatedAt: new Date().toISOString(), frozenPregame: true,
    dataAsOf: [gamesData.fetchedAt || gamesData.generatedAt, playersData.dataAsOf || playersData.generatedAt, teamsData.dataAsOf || teamsData.generatedAt].every(t => Number.isFinite(Date.parse(t)))
      ? new Date(Math.min(...[gamesData.fetchedAt || gamesData.generatedAt, playersData.dataAsOf || playersData.generatedAt, teamsData.dataAsOf || teamsData.generatedAt].map(t => Date.parse(t)))).toISOString() : null,
    stale: Boolean(playersData.stale || teamsData.stale),
    source: "WNBA independent baselines plus today’s schedule and opponent environment", count: projections.length,
    excludedGames, projections,
    disclaimer: "Experimental shadow projections for calibration. Not verified recommendations, sportsbook odds, or guarantees."
  };
  const liveSnapshot = structuredClone(snapshot);
  const previousLiveSnapshot = readOr(LIVE_SNAPSHOT_FILE, null);
  const changeFeed = buildWnbaChangeFeed(previousLiveSnapshot, liveSnapshot);

  const existingIndex = history.slates.findIndex(slate => slate.date === snapshot.date);
  if (existingIndex < 0 && projections.length) history.slates.push({ date: snapshot.date, createdAt: snapshot.generatedAt, status: "pending", projections: structuredClone(projections) });
  const frozenSlate = existingIndex >= 0 ? history.slates[existingIndex] : history.slates.find(slate => slate.date === snapshot.date);
  if (frozenSlate) {
    snapshot.projections = structuredClone(frozenSlate.projections || []);
    snapshot.count = snapshot.projections.length;
    snapshot.frozenAt = frozenSlate.createdAt;
  }
  history.slates.sort((a, b) => a.date.localeCompare(b.date));
  history.updatedAt = new Date().toISOString();
  const calibrationOutput = calibration(history);
  fs.writeFileSync(BOARD_FILE, `${JSON.stringify(snapshot, null, 2)}\n`);
  fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);
  fs.writeFileSync(CALIBRATION_FILE, `${JSON.stringify(calibrationOutput, null, 2)}\n`);
  const liveTemporary = `${LIVE_SNAPSHOT_FILE}.tmp`;
  const changesTemporary = `${CHANGE_FEED_FILE}.tmp`;
  fs.writeFileSync(liveTemporary, `${JSON.stringify(liveSnapshot, null, 2)}\n`);
  fs.writeFileSync(changesTemporary, `${JSON.stringify(changeFeed, null, 2)}\n`);
  fs.renameSync(liveTemporary, LIVE_SNAPSHOT_FILE);
  fs.renameSync(changesTemporary, CHANGE_FEED_FILE);
  console.log(`WNBA PROJECTION BOARD COMPLETE: ${projections.length} shadow projections, ${excludedGames.length} excluded games`);
  console.log(`WNBA CHANGE FEED COMPLETE: ${changeFeed.count} material change(s), status ${changeFeed.status}`);
  console.log(`Calibration: ${calibrationOutput.gradedProjections} graded, status ${calibrationOutput.releaseStatus}`);
}

if (process.argv[1] === __filename) try { main(); } catch (error) { console.error("WNBA PROJECTION BOARD FAILED"); console.error(error); process.exit(1); }
