// Builds website/data/wnba_page.json: the one small file the WNBA page reads.
// Inputs (all from the WNBA refresh): today's games, the latest projections
// (wnba_live_snapshot.json, recomputed every run so injury news is current),
// PropLine lines and the graded accuracy summary. Same shape as nba_page.json.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { referenceLines } from '../nba/build_nba_page.mjs';

export const STATS = [
  { key: 'points', name: 'Points' }, { key: 'rebounds', name: 'Rebounds' },
  { key: 'assists', name: 'Assists' }, { key: 'threes', name: 'Threes' }
];
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const round1 = value => (value === null ? null : Math.round(value * 10) / 10);
const seasonKey = key => (key === 'threes' ? 'threesMade' : key);

// "Day-to-day (hand)" from ESPN's injury entry; null when healthy.
export function injuryLabel(injury) {
  if (!injury) return null;
  const status = String(injury.status || '').toLowerCase();
  const word = ['out', 'doubtful', 'questionable', 'probable', 'day-to-day'].find(w => status.includes(w));
  const label = word ? word[0].toUpperCase() + word.slice(1) : 'On injury report';
  const body = String(injury.detail || '').match(/\(([a-z ,-]{3,30})\)/i)?.[1];
  return body ? `${label} (${body.toLowerCase()})` : label;
}

// Seasonal check from the start of 2026, until live comparisons take over.
export function accuracyRows(calibration, seasonCheck) {
  return STATS.map(({ key, name }) => {
    const live = calibration?.markets?.[key];
    if (!live?.samples) return null;
    const compared = live.comparedGames
      ? { model: live.modelMaeOnCompared, seasonAverage: live.seasonAverageMae, games: live.comparedGames }
      : seasonCheck?.markets?.[key] ? { ...seasonCheck.markets[key], games: seasonCheck.games } : null;
    return { stat: name, samples: live.samples, typicalMiss: live.mae, compared };
  }).filter(Boolean);
}

export function buildWnbaPage({ games, snapshot, baselines, lines, calibration, seasonCheck, now = Date.now() }) {
  const reference = referenceLines(lines?.lines);
  const byId = new Map((baselines?.players || []).map(player => [String(player.playerId), player]));
  const gameRows = (games?.games || []).map(game => ({
    id: String(game.gameId), start: game.gameTimeUTC, state: game.state, statusText: game.statusDetail || game.status || '',
    away: { abbreviation: game.awayTeam?.abbreviation, name: game.awayTeam?.name, record: game.awayTeam?.record || '', score: num(game.awayTeam?.score) },
    home: { abbreviation: game.homeTeam?.abbreviation, name: game.homeTeam?.name, record: game.homeTeam?.record || '', score: num(game.homeTeam?.score) }
  }));
  const home = new Map(gameRows.map(game => [game.id, game.home.abbreviation]));
  const players = (snapshot?.projections || []).filter(row => home.has(String(row.gameId))).map(row => {
    const base = byId.get(String(row.playerId));
    // The latest injury report wins over the one at projection time.
    const injury = base ? base.injury : row.injury;
    if (/\bout\b/i.test(injury?.status || '')) return null;
    const stats = {};
    for (const { key } of STATS) {
      const projection = num(row.projections?.[key]?.value);
      if (projection === null) continue;
      const ref = reference.get(`${row.gameId}:${row.playerId}:${key}`);
      stats[key] = {
        projection: round1(projection),
        season: round1(num(base?.season?.[seasonKey(key)] ?? row.seasonAverage?.[key])),
        last5: round1(num(base?.recent?.[key] ?? row.last5?.[key])),
        line: ref ? ref.line : null, books: ref ? ref.books : 0
      };
    }
    return {
      id: String(row.playerId), name: row.player, team: row.team, opponent: row.opponent,
      home: home.get(String(row.gameId)) === row.team, position: base?.position || '',
      gameId: String(row.gameId), start: row.gameTimeUTC, injury: injuryLabel(injury), minutes: round1(num(row.expectedMinutes)), stats
    };
  }).filter(player => player && Object.keys(player.stats).length);
  const linesSeen = [...reference.values()].map(ref => Date.parse(ref.seenAt)).filter(Number.isFinite);
  return {
    schemaVersion: 1, sport: 'WNBA', date: games?.date, season: baselines?.season ?? null,
    generatedAt: new Date(now).toISOString(),
    projectionsAt: snapshot?.generatedAt || null,
    linesAt: linesSeen.length ? new Date(Math.max(...linesSeen)).toISOString() : null,
    games: gameRows, players,
    accuracy: accuracyRows(calibration, seasonCheck),
    voided: calibration?.voidedProjections ?? 0,
    gradedThrough: calibration?.generatedAt || null
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const games = await read(new URL('wnba_games_today.json', data), null);
  if (!games?.games) { console.log('WNBA page: no games file, skipped'); process.exit(0); }
  const page = buildWnbaPage({
    games,
    snapshot: await read(new URL('wnba_live_snapshot.json', data), {}),
    baselines: await read(new URL('wnba_player_baselines.json', data), {}),
    lines: await read(new URL('wnba_market_lines.json', data), {}),
    calibration: await read(new URL('wnba_calibration.json', data), {}),
    seasonCheck: await read(new URL('./season-average-check.json', import.meta.url), null)
  });
  const target = new URL('wnba_page.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(page)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`WNBA page: ${page.games.length} games, ${page.players.length} players`);
}
