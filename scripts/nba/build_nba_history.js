import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, "../..");
const CORE_FILE = path.join(ROOT, "website/data/nba_player_pool.json");
const CACHED_CORE_FILE = path.join(ROOT, "website/data/nba_core.json");
const OUT = path.join(ROOT, "website/data/nba_history.json");

const FETCH_TIMEOUT_MS = 7000;
const RETRY_WAIT_MS = 500;
const ESPN_CONCURRENCY = 24;

function readJSON(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function avg(values) {
  const arr = values.map(num).filter(v => Number.isFinite(v));
  if (!arr.length) return 0;
  return Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10;
}

function safeName(player) {
  return String(player || "").trim();
}

function seasonYear() {
  const now = new Date();

  const year = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric"
  }).format(now));

  const month = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "numeric"
  }).format(now));

  const start = month >= 10 ? year : year - 1;
  const end = String(start + 1).slice(-2);

  return `${start}-${end}`;
}

function previousSeason(season) {
  const start = Number(String(season).slice(0, 4)) - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

function seasonEndYear(season) {
  return Number(String(season).slice(0, 4)) + 1;
}

function isPreseasonSlate(players) {
  return players.length > 0 && players.every(player => String(player.gameId || "").startsWith("001"));
}

function summarize(games) {
  return {
    games: games.length,
    minutes: avg(games.map(g => g.minutes)),
    points: avg(games.map(g => g.points)),
    rebounds: avg(games.map(g => g.rebounds)),
    assists: avg(games.map(g => g.assists)),
    threesMade: avg(games.map(g => g.threesMade)),
    threesAttempted: avg(games.map(g => g.threesAttempted)),
    fieldGoalAttempts: avg(games.map(g => g.fieldGoalAttempts)),
    freeThrowAttempts: avg(games.map(g => g.freeThrowAttempts)),
    steals: avg(games.map(g => g.steals)),
    blocks: avg(games.map(g => g.blocks)),
    turnovers: avg(games.map(g => g.turnovers))
  };
}

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Origin": "https://www.nba.com",
        "Referer": "https://www.nba.com/",
        "x-nba-stats-origin": "stats",
        "x-nba-stats-token": "true"
      }
    });

    if (!res.ok) {
      throw new Error(`Fetch failed ${res.status}`);
    }

    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parsePlayerGameLog(data) {
  const set = data?.resultSets?.[0] || data?.resultSet || {};
  const headers = Array.isArray(set.headers) ? set.headers : [];
  const rows = Array.isArray(set.rowSet) ? set.rowSet : [];

  const idx = Object.fromEntries(headers.map((h, i) => [h, i]));

  return rows.map(row => ({
    playerId: String(row[idx.PLAYER_ID] || row[idx.Player_ID] || ""),
    player: safeName(row[idx.PLAYER_NAME] || row[idx.PLAYER_NAME_LAST_FIRST]),
    gameId: String(row[idx.Game_ID] || row[idx.GAME_ID] || ""),
    gameDate: row[idx.GAME_DATE] || "",
    matchup: row[idx.MATCHUP] || "",
    minutes: num(row[idx.MIN]),
    points: num(row[idx.PTS]),
    rebounds: num(row[idx.REB]),
    assists: num(row[idx.AST]),
    threesMade: num(row[idx.FG3M]),
    threesAttempted: num(row[idx.FG3A]),
    fieldGoalAttempts: num(row[idx.FGA]),
    freeThrowAttempts: num(row[idx.FTA]),
    steals: num(row[idx.STL]),
    blocks: num(row[idx.BLK]),
    turnovers: num(row[idx.TOV])
  }));
}

async function fetchLeagueHistory(season) {
  const params = new URLSearchParams({
    Counter: "0",
    DateFrom: "",
    DateTo: "",
    Direction: "DESC",
    LeagueID: "00",
    PlayerOrTeam: "P",
    Season: season,
    SeasonType: "Regular Season",
    Sorter: "DATE"
  });
  const url = `https://stats.nba.com/stats/leaguegamelog?${params.toString()}`;
  try {
    return parsePlayerGameLog(await fetchJson(url, 10000));
  } catch (error) {
    await sleep(RETRY_WAIT_MS);
    return parsePlayerGameLog(await fetchJson(url, 10000));
  }
}

async function fetchPlayerHistory(playerId, season) {
  const params = new URLSearchParams({
    DateFrom: "",
    DateTo: "",
    GameSegment: "",
    LastNGames: "0",
    LeagueID: "00",
    Location: "",
    MeasureType: "Base",
    Month: "0",
    OpponentTeamID: "0",
    Outcome: "",
    PORound: "0",
    PaceAdjust: "N",
    PerMode: "Totals",
    Period: "0",
    PlayerID: String(playerId),
    PlusMinus: "N",
    Rank: "N",
    Season: season,
    SeasonSegment: "",
    SeasonType: "Regular Season",
    ShotClockRange: "",
    VsConference: "",
    VsDivision: ""
  });

  const url = `https://stats.nba.com/stats/playergamelog?${params.toString()}`;

  try {
    const data = await fetchJson(url);
    return parsePlayerGameLog(data);
  } catch (err) {
    await sleep(RETRY_WAIT_MS);
    const data = await fetchJson(url);
    return parsePlayerGameLog(data);
  }
}

function parseMadeAttempted(value) {
  const [made, attempted] = String(value || "").split("-").map(num);
  return { made, attempted };
}

async function fetchEspnSeasonSummary(playerId, year) {
  const url = `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${playerId}/stats?region=us&lang=en&season=${year}`;
  const data = await fetchJson(url, 10000);
  const category = (data?.categories || []).find(item => item?.name === "averages");
  const names = Array.isArray(category?.names) ? category.names : [];
  const index = Object.fromEntries(names.map((name, position) => [name, position]));
  const row = (category?.statistics || []).find(item => Number(item?.season?.year) === year);
  if (!row) return null;
  const stats = row.stats || [];
  const threes = parseMadeAttempted(stats[index["avgThreePointFieldGoalsMade-avgThreePointFieldGoalsAttempted"]]);
  const fieldGoals = parseMadeAttempted(stats[index["avgFieldGoalsMade-avgFieldGoalsAttempted"]]);
  const freeThrows = parseMadeAttempted(stats[index["avgFreeThrowsMade-avgFreeThrowsAttempted"]]);
  return {
    games: num(stats[index.gamesPlayed]),
    minutes: num(stats[index.avgMinutes]),
    points: num(stats[index.avgPoints]),
    rebounds: num(stats[index.avgRebounds]),
    assists: num(stats[index.avgAssists]),
    threesMade: threes.made,
    threesAttempted: threes.attempted,
    fieldGoalAttempts: fieldGoals.attempted,
    freeThrowAttempts: freeThrows.attempted,
    steals: num(stats[index.avgSteals]),
    blocks: num(stats[index.avgBlocks]),
    turnovers: num(stats[index.avgTurnovers])
  };
}

export function parseEspnGameLog(data) {
  const names = Array.isArray(data?.names) ? data.names : [];
  const index = Object.fromEntries(names.map((name, position) => [name, position]));
  const seasonType = (data?.seasonTypes || []).find(item => /regular season/i.test(String(item?.displayName || "")));
  const eventMap = data?.events && !Array.isArray(data.events) ? data.events : {};
  const rows = [];
  for (const category of seasonType?.categories || []) {
    for (const event of category?.events || []) {
      const details = eventMap[String(event.eventId)] || {};
      const stats = event.stats || [];
      const fieldGoals = parseMadeAttempted(stats[index["fieldGoalsMade-fieldGoalsAttempted"]]);
      const threes = parseMadeAttempted(stats[index["threePointFieldGoalsMade-threePointFieldGoalsAttempted"]]);
      const freeThrows = parseMadeAttempted(stats[index["freeThrowsMade-freeThrowsAttempted"]]);
      rows.push({
        gameId: String(event.eventId || ""),
        gameDate: details.gameDate || "",
        matchup: `${details.atVs || "vs"} ${details.opponent?.abbreviation || ""}`.trim(),
        minutes: num(stats[index.minutes]),
        points: num(stats[index.points]),
        rebounds: num(stats[index.totalRebounds]),
        assists: num(stats[index.assists]),
        threesMade: threes.made,
        threesAttempted: threes.attempted,
        fieldGoalAttempts: fieldGoals.attempted,
        freeThrowAttempts: freeThrows.attempted,
        steals: num(stats[index.steals]),
        blocks: num(stats[index.blocks]),
        turnovers: num(stats[index.turnovers])
      });
    }
  }
  return rows.filter(row => row.gameId && row.gameDate && row.minutes > 0);
}

async function fetchEspnGameLog(playerId, year) {
  const url = `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${playerId}/gamelog?region=us&lang=en&season=${year}`;
  return parseEspnGameLog(await fetchJson(url, 10000));
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function splitHistory(games) {
  const sorted = [...games].sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate)));
  const last5 = sorted.slice(0, 5);
  const last10 = sorted.slice(0, 10);

  return {
    gamesPlayed: sorted.length,
    seasonSummary: summarize(sorted),
    last5: summarize(last5),
    last10: summarize(last10),
    recentGames: sorted.slice(0, 10)
  };
}

// Every game this season in a compact form, newest first, for the player
// scouting cards (line hit rates, home and road, games without a teammate).
export function seasonGameLog(games) {
  return [...games].sort((a, b) => String(b.gameDate).localeCompare(String(a.gameDate))).map(g => {
    const matchup = String(g.matchup || "");
    return { d: String(g.gameDate).slice(0, 10), opp: matchup.split(/\s+/).pop() || "", home: !/@/.test(matchup),
      min: num(g.minutes), pts: num(g.points), reb: num(g.rebounds), ast: num(g.assists), fg3: num(g.threesMade) };
  });
}

export function historyFromSeasonSummary(summary) {
  return {
    gamesPlayed: summary.games,
    seasonSummary: summary,
    last5: null,
    last10: null,
    recentGames: [],
    recentFormAvailable: false,
    sourceKind: "season_summary_only"
  };
}

function cachedHistoryByPlayer() {
  const cached = new Map();
  const previous = readJSON(OUT, { players: [] });
  for (const player of previous.players || []) {
    if (num(player?.gamesPlayed) <= 0) continue;
    cached.set(String(player.playerId), {
      gamesPlayed: num(player.gamesPlayed),
      seasonSummary: player.seasonSummary,
      last5: player.last5,
      last10: player.last10,
      recentGames: player.recentGames || [],
      recentFormAvailable: Boolean(player.recentFormAvailable),
      sourceKind: "verified_history_cache"
    });
  }
  const core = readJSON(CACHED_CORE_FILE, { players: [] });
  for (const player of core.players || []) {
    const history = player?.history;
    if (cached.has(String(player.playerId)) || num(history?.gamesPlayed) <= 0) continue;
    cached.set(String(player.playerId), {
      gamesPlayed: num(history.gamesPlayed),
      seasonSummary: history.season,
      last5: history.last5,
      last10: history.last10,
      recentGames: history.recentGames || [],
      recentFormAvailable: Boolean(history.recentFormAvailable),
      sourceKind: "verified_core_history_cache"
    });
  }
  return cached;
}

async function main() {
  const core = readJSON(CORE_FILE, { players: [] });
  const players = Array.isArray(core.players) ? core.players : [];
  const currentSeason = seasonYear();
  const forceEspn = process.env.NBA_HISTORY_FORCE_ESPN === "true";
  const season = currentSeason;

  const errors = [];
  const cachedHistory = cachedHistoryByPlayer();
  const cachedSeasonGames = new Map((readJSON(OUT, { players: [] }).players || []).filter(p => Array.isArray(p.seasonGames)).map(p => [String(p.playerId), p.seasonGames]));
  let leagueGames = [];
  if (players.length && !forceEspn) {
    try {
      leagueGames = await fetchLeagueHistory(season);
    } catch (error) {
      errors.push({ source: "NBA league game log", message: error.message });
    }
  }
  const nbaLeagueGameLogCount = leagueGames.length;
  let espnGameLogCount = 0;
  const espnSummaryByPlayer = new Map();
  if (players.length && leagueGames.length === 0) {
    const year = seasonEndYear(season);
    const gameLogs = await mapWithConcurrency(players, ESPN_CONCURRENCY, async player => {
      try {
        return await fetchEspnGameLog(player.playerId, year);
      } catch {
        return [];
      }
    });
    players.forEach((player, index) => {
      if (gameLogs[index]?.length) {
        gameLogs[index].forEach(game => {
          game.playerId = String(player.playerId);
          game.player = safeName(player.player);
        });
        leagueGames.push(...gameLogs[index]);
        espnGameLogCount += gameLogs[index].length;
      }
    });
    const missing = players.filter(player => !gameLogs[players.indexOf(player)]?.length);
    const summaries = await mapWithConcurrency(missing, ESPN_CONCURRENCY, async player => {
      try { return await fetchEspnSeasonSummary(player.playerId, year); } catch { return null; }
    });
    missing.forEach((player, index) => {
      if (summaries[index]?.minutes > 0) espnSummaryByPlayer.set(String(player.playerId), summaries[index]);
    });
  }
  const gamesByPlayer = new Map();
  const gamesByName = new Map();
  for (const game of leagueGames) {
    const key = String(game.playerId || "");
    if (!key) continue;
    if (!gamesByPlayer.has(key)) gamesByPlayer.set(key, []);
    gamesByPlayer.get(key).push(game);
    const nameKey = safeName(game.player).toLowerCase();
    if (nameKey) {
      if (!gamesByName.has(nameKey)) gamesByName.set(nameKey, []);
      gamesByName.get(nameKey).push(game);
    }
  }

  const rows = players.map(player => {
    const games = gamesByPlayer.get(String(player.playerId)) || gamesByName.get(safeName(player.player).toLowerCase()) || [];
    let history = splitHistory(games);
    const espnSummary = espnSummaryByPlayer.get(String(player.playerId));
    if (history.gamesPlayed === 0 && espnSummary) {
      history = historyFromSeasonSummary(espnSummary);
    }

    return {
      playerId: player.playerId,
      player: safeName(player.player),
      team: player.teamAbbr,
      opponent: player.opponentAbbr,
      position: player.position,
      starter: Boolean(player.starter),
      status: player.status,
      season,
      recentFormAvailable: history.recentGames.length > 0,
      sourceKind: history.sourceKind || "game_logs",
      ...history,
      seasonGames: games.length ? seasonGameLog(games) : (cachedSeasonGames.get(String(player.playerId)) || [])
    };
  });
  const retainedHistoryCount = rows.filter(player => /history_cache/.test(String(player.sourceKind))).length;
  const hasCurrentData = rows.some(row => row.gamesPlayed > 0);
  const failures = hasCurrentData ? [] : errors;
  const out = {
    sport: "NBA",
    version: "1.1",
    source: "NBA stats league game logs with ESPN dated player game logs and season summaries as verified alternatives",
    fetchedAt: new Date().toISOString(),
    date: core.date || "",
    season,
    currentSeason,
    baselineMode: "current_season",
    playerCount: rows.length,
    availability: !players.length ? "no_games_scheduled" : hasCurrentData ? "players_available" : "history_unavailable",
    errorCount: failures.length,
    warnings: hasCurrentData ? errors : [],
    missingCurrentHistoryCount: rows.filter(row => !row.gamesPlayed).length,
    leagueGameLogCount: nbaLeagueGameLogCount,
    espnGameLogCount,
    espnSummaryCount: espnSummaryByPlayer.size,
    retainedHistoryCount,
    errors: failures,
    players: rows
  };

  fs.writeFileSync(OUT, JSON.stringify(out, null, 2));

  console.log("NBA HISTORY COMPLETE");
  console.log("Players:", rows.length);
  console.log("Errors:", errors.length);
  console.log("Saved:", OUT);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(err => {
  console.error("NBA HISTORY FAILED");
  console.error(err);
  process.exit(1);
});
