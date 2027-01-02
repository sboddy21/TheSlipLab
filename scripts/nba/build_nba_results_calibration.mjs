import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(__dirname, "../../website/data");
const MARKETS = ["points", "rebounds", "assists", "threes"];
const TARGET_MAE = { points: 5.5, rebounds: 2.5, assists: 2.0, threes: 1.1 };
const MINIMUM_SAMPLES = 150;

const read = name => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), "utf8"));
const readOr = (name, fallback) => {
  const file = path.join(DATA, `${name}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
};
const round = value => Math.round(Number(value) * 10) / 10;
const finite = value => Number.isFinite(Number(value));

function projectionRows(payloads) {
  const maps = Object.fromEntries(MARKETS.map(market => [market, new Map((payloads[market]?.players || []).map(row => [String(row.playerId), row]))]));
  return (payloads.points?.players || []).filter(player => player.publicationEligible).map(player => ({
    gameId: player.gameId,
    gameTimeUTC: player.gameTimeUTC,
    playerId: player.playerId,
    player: player.player,
    team: player.team,
    opponent: player.opponent,
    expectedMinutes: player.expectedMinutes,
    model: player.projectionModel || null,
    minutesConfidence: player.minutesConfidence,
    availabilityStatus: player.availabilityStatus,
    projections: Object.fromEntries(MARKETS.map(market => [market, maps[market].get(String(player.playerId))?.[`${market}Lean`] ?? null])),
    scores: Object.fromEntries(MARKETS.map(market => [market, maps[market].get(String(player.playerId))?.[`${market}Score`] ?? null]))
  })).filter(row => MARKETS.every(market => finite(row.projections[market])));
}

export function updateTracking({ games, pool, points, rebounds, assists, threes, lines, history, playerHistory = { players: [] }, backfill = null, boxScores = null }, now = Date.now()) {
  const output = structuredClone(history || { sport: "NBA", version: "1.0", snapshots: [] });
  if (!Array.isArray(output.snapshots)) output.snapshots = [];
  const projections = projectionRows({ points, rebounds, assists, threes });
  const gamesById = new Map((games.games || []).map(game => [String(game.gameId), game]));
  // The schedule feed switches between NBA.com and ESPN game IDs, so one game
  // can arrive under two IDs. A player-game is the player plus the tip-off
  // time: keep only the first snapshot frozen for it, and never add a second.
  output.snapshots = firstSnapshotPerPlayerGame(output.snapshots);
  const existing = new Set(output.snapshots.map(row => playerGameKey(row)));
  const lineRows = Array.isArray(lines.lines) ? lines.lines : [];

  // Projections stay frozen at first capture, but sportsbook lines usually
  // post later in the day: keep attaching the latest lines until tip-off so
  // graded rows can be compared with the line.
  for (const snapshot of output.snapshots) {
    if (snapshot.status !== "pending" || !(Date.parse(snapshot.gameTimeUTC) > now)) continue;
    const latest = lineRows.filter(line => String(line.gameId) === String(snapshot.gameId) && String(line.playerId) === String(snapshot.playerId));
    if (latest.length) { snapshot.lines = latest; snapshot.linesCapturedAt = new Date(now).toISOString(); }
  }

  for (const projection of projections) {
    const game = gamesById.get(String(projection.gameId));
    const key = playerGameKey(projection);
    if (existing.has(key) || !game || Number(game.gameStatus) !== 1 || Date.parse(game.gameTimeUTC) <= now) continue;
    const playerLines = lineRows.filter(line => String(line.gameId) === String(projection.gameId) && String(line.playerId) === String(projection.playerId));
    output.snapshots.push({
      ...projection,
      date: games.date,
      capturedAt: new Date(now).toISOString(),
      frozenPregame: true,
      lines: playerLines,
      status: "pending"
    });
    existing.add(key);
  }

  // Completed game logs settle snapshots after their game leaves today's slate.
  // Logs use ESPN game IDs and snapshots use NBA.com's, so match on the player
  // and the tip-off time (within 6 hours) instead of the game ID.
  const logsByPlayer = new Map();
  for (const row of playerHistory.players || []) for (const log of row.recentGames || []) {
    if (!Number.isFinite(Date.parse(log.gameDate)) || Date.parse(log.gameDate) >= now - 6 * 3600_000) continue;
    const values = [log.points, log.rebounds, log.assists, log.threesMade, log.minutes];
    if (values.some(value => value == null || value === "" || !Number.isFinite(Number(value)))) continue;
    const list = logsByPlayer.get(String(row.playerId)) || [];
    list.push(log);
    logsByPlayer.set(String(row.playerId), list);
  }
  const boxIndex = boxLogs(boxScores);
  const SAME_GAME_MS = 6 * 3600_000;
  const poolByKey = new Map((pool.players || []).map(player => [`${player.gameId}:${player.playerId}`, player]));
  for (const snapshot of output.snapshots) {
    if (snapshot.status === "graded" || snapshot.status === "dnp") continue;
    const recovered = backfill?.get(`${snapshot.gameId}:${snapshot.playerId}`);
    if (recovered && snapshot.frozenPregame && Date.parse(snapshot.capturedAt) < Date.parse(snapshot.gameTimeUTC)) {
      settle(snapshot, recovered, now, "recovered");
      continue;
    }
    const game = gamesById.get(String(snapshot.gameId));
    const key = `${snapshot.gameId}:${snapshot.playerId}`;
    const tip = Date.parse(snapshot.gameTimeUTC);
    const logs = logsByPlayer.get(String(snapshot.playerId)) || [];
    const log = logs.find(row => Math.abs(Date.parse(row.gameDate) - tip) < SAME_GAME_MS);
    // Later games logged but not this one: the player did not play.
    const laterOnly = !log && logs.some(row => Date.parse(row.gameDate) > tip + 2 * SAME_GAME_MS);
    // Box scores (data/nba/boxscores.json, collected 3 times a day) grade the
    // next morning; the player game logs can lag two days (Jan 1 2027).
    const box = !log ? boxIndex.get(`${boxName(snapshot.player || snapshot.playerName)}|${etDate(tip)}`) : null;
    const historicalPlayer = log ? { played: Number(log.minutes) > 0, boxScore: log } : box ? { played: true, boxScore: box } : laterOnly ? { played: false } : null;
    if ((!game || Number(game.gameStatus) !== 3) && !historicalPlayer) continue;
    if (!snapshot.frozenPregame || !Number.isFinite(Date.parse(snapshot.capturedAt)) || Date.parse(snapshot.capturedAt) >= Date.parse(snapshot.gameTimeUTC)) continue;
    const player = historicalPlayer || poolByKey.get(key);
    // A missing provider row is not evidence that the player did not participate.
    if (!player) continue;
    if (!player.played) {
      snapshot.status = "dnp";
      snapshot.settledAt = new Date(now).toISOString();
      continue;
    }
    if (["points", "rebounds", "assists", "threesMade"].some(key => player.boxScore?.[key] == null || !Number.isFinite(Number(player.boxScore[key])))) continue;
    settle(snapshot, {
      points: Number(player.boxScore?.points || 0),
      rebounds: Number(player.boxScore?.rebounds || 0),
      assists: Number(player.boxScore?.assists || 0),
      threes: Number(player.boxScore?.threesMade || 0),
      minutes: player.boxScore?.minutes || player.boxScore?.minutesCalculated || ""
    }, now);
  }

  output.snapshots.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.gameId).localeCompare(String(b.gameId)) || String(a.player).localeCompare(String(b.player)));
  output.date = games.date || "";
  output.updatedAt = new Date(now).toISOString();
  return output;
}

const middle = values => { const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2; };

// Graded rows with a pregame line: how far the projection and the middle line
// across books each landed from the result.
export function compareWithLine(rows, market) {
  const paired = rows.map(row => {
    const lines = (row.lines || []).filter(line => line.market === market && finite(line.line)).map(line => Number(line.line));
    return lines.length ? { projection: Number(row.projections[market]), line: middle(lines), actual: Number(row.actual[market]) } : null;
  }).filter(Boolean);
  if (!paired.length) return { samples: 0 };
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  return { samples: paired.length, projectionMae: round(mean(paired.map(r => Math.abs(r.projection - r.actual)))), lineMae: round(mean(paired.map(r => Math.abs(r.line - r.actual)))) };
}

// Typical miss for each projection model version.
export function byModel(rows, market) {
  const groups = {};
  for (const row of rows) (groups[row.model || "before nba-rate-v1"] ||= []).push(Math.abs(Number(row.errors[market])));
  return Object.fromEntries(Object.entries(groups).map(([model, errors]) => [model, { samples: errors.length, mae: round(errors.reduce((sum, value) => sum + value, 0) / errors.length) }]));
}

const TIP_BUCKET_MS = 6 * 3600_000;
export const playerGameKey = row => `${row.playerId}:${Math.round(Date.parse(row.gameTimeUTC) / TIP_BUCKET_MS)}`;
export function firstSnapshotPerPlayerGame(snapshots) {
  const first = new Map();
  for (const row of snapshots || []) {
    const key = playerGameKey(row);
    const kept = first.get(key);
    if (!kept || Date.parse(row.capturedAt) < Date.parse(kept.capturedAt)) first.set(key, row);
  }
  return [...first.values()];
}

// Grade one snapshot; actual null marks a player who did not play.
function settle(snapshot, actual, now, source = null) {
  snapshot.settledAt = new Date(now).toISOString();
  if (source) snapshot.settledFrom = source;
  if (actual === null || actual.didNotPlay) { snapshot.status = "dnp"; return; }
  snapshot.actual = actual;
  snapshot.errors = Object.fromEntries(MARKETS.map(market => [market, round(Math.abs(Number(snapshot.projections[market]) - actual[market]))]));
  snapshot.signedErrors = Object.fromEntries(MARKETS.map(market => [market, round(Number(snapshot.projections[market]) - actual[market])]));
  snapshot.status = "graded";
}

// One-time recovery file: box scores for snapshots the old ID matching missed.
export function loadBackfill(rows) {
  const map = new Map();
  for (const [gameId, playerId, points, rebounds, assists, threes, minutes] of rows || []) {
    map.set(`${gameId}:${playerId}`, points === null ? { didNotPlay: true } : { points, rebounds, assists, threes, minutes });
  }
  return map;
}

function validProjectionSnapshot(row) {
  return row?.status === "graded" && row.actual && Number(row.expectedMinutes) > 0 && Number(row.projections?.points) > 0;
}

export function buildCalibration(history, date, now = Date.now(), backtest = { markets: {} }) {
  const graded = (history.snapshots || []).filter(validProjectionSnapshot);
  const invalidProjectionPlayers = (history.snapshots || []).filter(row => row.status === "graded" && !validProjectionSnapshot(row)).length;
  const markets = {};
  for (const market of MARKETS) {
    const rows = graded.filter(row => finite(row.errors?.[market]) && finite(row.signedErrors?.[market]));
    const absolute = rows.map(row => Number(row.errors[market]));
    const signed = rows.map(row => Number(row.signedErrors[market]));
    const squared = signed.map(value => value * value);
    const mae = absolute.length ? absolute.reduce((sum, value) => sum + value, 0) / absolute.length : null;
    const walkForward = backtest?.markets?.[market] || {};
    const evaluatedMae = walkForward.correctionApplied ? walkForward.calibratedTestMae : walkForward.rawTestMae;
    const walkForwardPassing = walkForward.validatesLiveProjectionPipeline === true
      && Number(walkForward.testSamples) >= 40
      && evaluatedMae != null && Number.isFinite(Number(evaluatedMae))
      && walkForward.baselineTestMae != null && Number.isFinite(Number(walkForward.baselineTestMae))
      && Number(evaluatedMae) <= TARGET_MAE[market]
      && Number(evaluatedMae) < Number(walkForward.baselineTestMae);
    markets[market] = {
      samples: rows.length,
      mae: mae == null ? null : round(mae),
      bias: signed.length ? round(signed.reduce((sum, value) => sum + value, 0) / signed.length) : null,
      rmse: squared.length ? round(Math.sqrt(squared.reduce((sum, value) => sum + value, 0) / squared.length)) : null,
      targetMae: TARGET_MAE[market],
      minimumSamples: MINIMUM_SAMPLES,
      projectionPassing: rows.length >= MINIMUM_SAMPLES && mae <= TARGET_MAE[market] && walkForwardPassing,
      walkForward: {
        samples: Number(walkForward.samples) || 0,
        trainingSamples: Number(walkForward.trainingSamples) || 0,
        testSamples: Number(walkForward.testSamples) || 0,
        rawTestMae: walkForward.rawTestMae ?? null,
        calibratedTestMae: walkForward.calibratedTestMae ?? null,
        correction: Number(walkForward.correction) || 0,
        correctionApplied: Boolean(walkForward.correctionApplied),
        passing: walkForwardPassing
      },
      pricedStrategyValidated: false,
      vsLine: compareWithLine(rows, market),
      byModel: byModel(rows, market)
    };
  }
  return {
    sport: "NBA",
    version: "1.0",
    date,
    generatedAt: new Date(now).toISOString(),
    mode: "shadow",
    minimumSamples: MINIMUM_SAMPLES,
    gradedPlayers: graded.length,
    pendingPlayers: (history.snapshots || []).filter(row => row.status === "pending").length,
    dnpPlayers: (history.snapshots || []).filter(row => row.status === "dnp").length,
    invalidProjectionPlayers,
    markets,
    verified: false,
    releaseStatus: Object.values(markets).every(row => row.projectionPassing) ? "projection_review_eligible" : "collecting",
    pricedStrategyStatus: "locked_unvalidated",
    notes: [
      "Metrics use frozen pregame projections only.",
      "DNP records are excluded from projection-error metrics.",
      "All-zero or otherwise invalid frozen projection snapshots are excluded from accuracy claims.",
      "Walk-forward metrics use a chronological 70/30 train/test split with no future-game leakage.",
      "Projection accuracy does not validate a priced betting strategy."
    ]
  };
}

export function buildResults(history, calibration, date, now = Date.now()) {
  const graded = (history.snapshots || []).filter(row => row.status === "graded");
  const byDate = new Map();
  for (const row of graded) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  return {
    sport: "NBA",
    version: "1.0",
    date,
    generatedAt: new Date(now).toISOString(),
    gradedPlayers: graded.length,
    gradedSlates: byDate.size,
    marketMetrics: calibration.markets,
    slates: [...byDate.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([slateDate, rows]) => ({ date: slateDate, playerCount: rows.length, players: rows })),
    disclaimer: "Historical projection performance is descriptive and does not guarantee future results."
  };
}

function write(name, payload) {
  const target = path.join(DATA, `${name}.json`);
  const temporary = `${target}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`);
  fs.renameSync(temporary, target);
}

const boxName = name => String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
const etDate = ms => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
// ESPN box scores by "name|date". Only players who played are in them. Rows:
// [id, name, team, min, pts, reb, ast, fg3, starter]. A name twice on one date is left out.
export function boxLogs(boxScores) {
  const index = new Map(), seen = new Set();
  const games = Array.isArray(boxScores?.games) ? boxScores.games : Object.values(boxScores?.games || {});
  for (const g of games) for (const [, name, , min, pts, reb, ast, fg3] of g.p || []) {
    const key = `${boxName(name)}|${g.date}`;
    if (seen.has(key)) { index.delete(key); continue; }
    seen.add(key);
    index.set(key, { gameDate: g.date, minutes: min, points: pts, rebounds: reb, assists: ast, threesMade: fg3 });
  }
  return index;
}

// results-recovery.json: box scores (from the site's own saved ESPN game logs)
// for projections the old game-ID matching never graded. Used once; harmless after.
function recoveryRows() {
  try { return JSON.parse(fs.readFileSync(new URL("./results-recovery.json", import.meta.url), "utf8")).rows; } catch { return []; }
}

function main() {
  const games = read("nba_games_today");
  const history = updateTracking({
    games,
    playerHistory: readOr("nba_history", { players: [] }),
    pool: read("nba_player_pool"),
    points: read("nba_points"),
    rebounds: read("nba_rebounds"),
    assists: read("nba_assists"),
    threes: read("nba_threes"),
    lines: read("nba_market_lines"),
    history: readOr("nba_projection_history", { sport: "NBA", version: "1.0", snapshots: [] }),
    backfill: loadBackfill(recoveryRows()),
    boxScores: (() => { try { return JSON.parse(fs.readFileSync(new URL("../../data/nba/boxscores.json", import.meta.url), "utf8")); } catch { return null; } })()
  });
  const calibration = buildCalibration(history, games.date, Date.now(), readOr("nba_model_backtest", { markets: {} }));
  const results = buildResults(history, calibration, games.date);
  write("nba_projection_history", history);
  write("nba_calibration", calibration);
  write("nba_results", results);
  console.log(`NBA RESULTS: ${calibration.gradedPlayers} graded, ${calibration.pendingPlayers} pending, ${calibration.dnpPlayers} DNP`);
  console.log(`NBA CALIBRATION: ${calibration.releaseStatus}; priced strategy ${calibration.pricedStrategyStatus}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
