import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { backtestFirstBasketModel, buildFirstBasketProfiles, parseFirstBasketGame, scoreFirstBasketGame } from "./first_basket_model.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DATA_DIR = path.join(ROOT, "website/data");
const CACHE_FILE = path.join(ROOT, "data/nba/first_basket_history.json");
const OUT = path.join(DATA_DIR, "nba_first_basket.json");
const TEAMS = ["atl","bos","bkn","cha","chi","cle","dal","den","det","gs","hou","ind","lac","lal","mem","mia","mil","min","no","ny","okc","orl","phi","phx","por","sac","sa","tor","utah","wsh"];
const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const seasonYear = () => new Date().getUTCMonth() >= 8 ? new Date().getUTCFullYear() + 1 : new Date().getUTCFullYear();

async function fetchJson(url, timeout = 12000) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeout);
  try { const response = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" } }); if (!response.ok) throw new Error(`${response.status} ${url}`); return response.json(); }
  finally { clearTimeout(timer); }
}
async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length); let cursor = 0;
  async function worker() { while (cursor < items.length) { const index = cursor++; results[index] = await mapper(items[index]); } }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker)); return results;
}
async function scheduleIds(year) {
  const schedules = await mapLimit(TEAMS, 10, team => fetchJson(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${team}/schedule?season=${year}`).catch(() => null));
  return [...new Set(schedules.flatMap(data => data?.events || []).filter(event => event?.seasonType?.type === 2 && event?.competitions?.[0]?.status?.type?.completed).map(event => String(event.id || "")).filter(Boolean))];
}
// Jan 1 2027, two fixes:
// 1. The NBA's box score (confirmed starters) uses NBA player ids; our history
//    uses ESPN's. Players are matched to their history by name, then carry the
//    ESPN id, so a confirmed lineup keeps every player's record (before this,
//    confirmed games fell back to about 10% for everyone).
// 2. Projected starters (before lineups are posted) are the team's starters
//    from its most recent games, not its most starts ever: on 2,900 saved
//    team-games the last game's starters got 83.5% of starters right, against
//    64.6% for most starts ever.
const plainName = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
export function historyIndex(historyGames) {
  const byName = new Map(), starts = new Map();
  for (const game of historyGames) for (const s of game.starters || []) {
    byName.set(plainName(s.player), String(s.playerId));
    const list = starts.get(String(s.playerId)) || starts.set(String(s.playerId), []).get(String(s.playerId));
    list.push(String(game.date));
  }
  return { byName, starts };
}
export function selectCandidates(pool, profiles, historyGames = []) {
  const index = historyIndex(historyGames);
  const grouped = new Map();
  for (const player of pool.players || []) {
    if (String(player.status).toUpperCase() === "OUT") continue;
    const known = profiles.players.has(String(player.playerId)) ? String(player.playerId) : index.byName.get(plainName(player.player));
    const id = known || String(player.playerId);
    const teamId = String(player.teamId || ""); if (!grouped.has(teamId)) grouped.set(teamId, []);
    grouped.get(teamId).push({ ...player, playerId: id, sourcePlayerId: String(player.playerId), starts: index.starts.get(id) || [], historicalStarts: profiles.players.get(id)?.starterGames || 0, lineupStatus: player.starter && player.starterKnown ? "CONFIRMED" : "PROJECTED" });
  }
  return [...grouped.values()].flatMap(rows => {
    const confirmed = rows.filter(row => row.lineupStatus === "CONFIRMED");
    if (confirmed.length === 5) return confirmed;
    // The team's last five game dates in our history, newest first.
    const dates = [...new Set(rows.flatMap(row => row.starts))].sort().reverse().slice(0, 5);
    const score = row => [Number(row.starts.includes(dates[0])), dates.filter(d => row.starts.includes(d)).length, row.historicalStarts];
    const better = (a, b) => { const x = score(a), y = score(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
    return rows.sort(better).slice(0, 5).map(row => ({ ...row, lineupStatus: "PROJECTED" }));
  }).map(({ starts, ...row }) => row);
}
function lastFiveFirstBasket(historyGames, playerId) {
  const games = historyGames.filter(game => (game.starters || []).some(starter => String(starter.playerId) === String(playerId))).slice(-5).reverse();
  return { games: games.length, results: games.map(game => Number(String(game.firstBasketPlayerId) === String(playerId))), dates: games.map(game => game.date) };
}
// Each game's sheet is frozen at tip-off (Jan 1 2027): the chances graded and
// posted live are the last ones saved before the game started, never a rebuild
// made after it began. A game is frozen once the clock passes its tip time and
// an earlier save exists.
export function frozenGame(prior, game, now) {
  const tip = Date.parse(game?.gameTimeUTC || prior?.gameTimeUTC || "");
  if (!prior || !Number.isFinite(tip) || now < tip) return null;
  if (Date.parse(prior.savedAt) >= tip && !prior.frozenAt) return null; // saved after tip: no honest sheet to keep
  return { ...prior, frozenAt: prior.frozenAt || prior.savedAt };
}

async function main() {
  const slate = read(path.join(DATA_DIR, "nba_games_today.json"), { games: [], date: "" });
  const pool = read(path.join(DATA_DIR, "nba_player_pool.json"), { players: [] });
  const cache = read(CACHE_FILE, { games: [] }); const known = new Set(cache.games.map(game => game.gameId));
  const years = process.env.NBA_FIRST_BASKET_BOOTSTRAP === "1" ? [seasonYear() - 1, seasonYear()] : [seasonYear()];
  const ids = (await Promise.all(years.map(scheduleIds))).flat().filter(id => !known.has(id));
  const additions = (await mapLimit(ids, 12, async id => { try { return parseFirstBasketGame(await fetchJson(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${id}`)); } catch { return null; } })).filter(Boolean);
  const historyGames = [...cache.games, ...additions].sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-1600);
  const profiles = buildFirstBasketProfiles(historyGames); const candidates = selectCandidates(pool, profiles, historyGames);
  const validation = backtestFirstBasketModel(historyGames);
  const generatedAt = new Date().toISOString();
  const previous = read(OUT, null);
  const before = previous?.date === slate.date ? new Map((previous.games || []).map(game => [String(game.gameId), { ...game, savedAt: game.savedAt || previous.generatedAt }])) : new Map();
  const games = (slate.games || []).map(game => {
    const kept = frozenGame(before.get(String(game.gameId)), game, Date.parse(generatedAt));
    if (kept) return kept;
    const players = (scoreFirstBasketGame({ game, candidates, profiles }) || []).map(player => ({ ...player, lastFive: lastFiveFirstBasket(historyGames, player.playerId) }));
    const confirmed = players.length === 10 && players.every(player => player.lineupStatus === "CONFIRMED");
    const prior = before.get(String(game.gameId));
    return { gameId: game.gameId, matchup: `${game.awayTeam?.abbreviation || ""} @ ${game.homeTeam?.abbreviation || ""}`, gameTimeUTC: game.gameTimeUTC, lineupStatus: confirmed ? "CONFIRMED" : "PROJECTED",
      lineupConfirmedAt: confirmed ? (prior?.lineupConfirmedAt || generatedAt) : null, savedAt: generatedAt,
      publicationStatus: confirmed && players.some(player => player.publicationEligible) ? "PUBLISHED" : "WAITING_FOR_CONFIRMED_LINEUPS", players };
  });
  const output = { sport: "NBA", market: "First Made Field Goal", version: "1.0", date: slate.date, generatedAt, source: "ESPN verified play-by-play and box-score starters", methodology: "Competing probability across ten starters using first-basket history, first-team-shot share, shooting efficiency, opening possession, tip history, and confirmed-lineup gating.", trainingGames: historyGames.length, addedTrainingGames: additions.length, validation, gameCount: games.length, publicationEligibleGames: validation.beatsUniformBaseline ? games.filter(game => game.publicationStatus === "PUBLISHED").length : 0, games: validation.beatsUniformBaseline ? games : games.map(game => ({ ...game, publicationStatus: "VALIDATION_GATE_CLOSED", players: game.players.map(player => ({ ...player, publicationEligible: false })) })) };
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify({ source: output.source, updatedAt: generatedAt, games: historyGames }, null, 2)); fs.writeFileSync(OUT, JSON.stringify(output, null, 2));
  console.log(`NBA FIRST BASKET: ${historyGames.length} training games, ${games.length} slate games, ${output.publicationEligibleGames} published, ${games.filter(g => g.lineupStatus === 'CONFIRMED').length} with confirmed lineups, ${games.filter(g => g.frozenAt).length} frozen at tip`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exit(1); });
