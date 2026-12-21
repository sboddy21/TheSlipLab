// Builds website/data/nba_page.json: the one small file the NBA page reads.
// Inputs (already published by the NBA and odds refreshes): today's games, the
// four stat projections, PropLine lines and the graded accuracy summary.
// Runs after the NBA refresh (projections) and after the odds refresh (lines).
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const STATS = [
  { key: 'points', name: 'Points' }, { key: 'rebounds', name: 'Rebounds' },
  { key: 'assists', name: 'Assists' }, { key: 'threes', name: 'Threes' }
];
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const round1 = value => (value === null ? null : Math.round(value * 10) / 10);

// One reference line per player and stat: the middle line across books.
// No prices: this is context, not odds shopping.
export function referenceLines(lines = []) {
  const groups = new Map();
  for (const row of lines) {
    const line = num(row.line);
    if (line === null || !row.playerId || !row.market || !row.gameId) continue;
    const key = `${row.gameId}:${row.playerId}:${row.market}`;
    const group = groups.get(key) || { values: [], seen: [] };
    group.values.push(line);
    if (Number.isFinite(Date.parse(row.fetchedAt))) group.seen.push(Date.parse(row.fetchedAt));
    groups.set(key, group);
  }
  const out = new Map();
  for (const [key, { values, seen }] of groups) {
    const sorted = values.sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    out.set(key, { line: median, books: sorted.length, seenAt: seen.length ? new Date(Math.max(...seen)).toISOString() : null });
  }
  return out;
}

// "Questionable", "Doubtful", ... from the injury note; null when healthy.
export function injuryLabel(injury) {
  if (!injury) return null;
  const text = `${injury.shortComment || ''} ${injury.rawStatus || ''}`.toLowerCase();
  const word = ['out', 'doubtful', 'questionable', 'probable'].find(w => new RegExp(`\\b${w}\\b`).test(text));
  const body = (injury.shortComment || '').match(/\(([^)]+)\)/)?.[1];
  return [word ? word[0].toUpperCase() + word.slice(1) : 'Day-to-day', body].filter(Boolean).join(' · ');
}

// Accuracy card: the current model's own graded record once it has 150 graded
// player-games per stat; until then, its test on games its tuning never saw.
export const LIVE_MINIMUM = 150;
export function accuracyRows(calibration, rateModel) {
  return STATS.map(({ key, name }) => {
    const live = calibration?.markets?.[key]?.byModel?.[rateModel?.version];
    const test = rateModel?.heldOut?.[key];
    if (live?.samples >= LIVE_MINIMUM) return { stat: name, source: 'graded', samples: live.samples, typicalMiss: live.mae };
    if (test) return { stat: name, source: 'test', samples: rateModel.testedOn.playerGames, typicalMiss: Math.round(test.newModelMae * 100) / 100,
      seasonAverageMiss: Math.round(test.seasonAverageMae * 100) / 100, previousModelMiss: Math.round(test.previousModelMae * 100) / 100, testedFrom: rateModel.testedOn.from, testedThrough: rateModel.testedOn.through };
    return null;
  }).filter(Boolean);
}

export function buildNbaPage({ games, stats, lines, calibration, rateModel, now = Date.now() }) {
  const reference = referenceLines(lines?.lines);
  const players = new Map();
  for (const { key } of STATS) {
    const label = key[0].toUpperCase() + key.slice(1);
    for (const row of stats[key]?.players || []) {
      if (!row.publicationEligible || /^OUT/i.test(row.availabilityStatus || '')) continue;
      const id = String(row.playerId);
      const player = players.get(id) || {
        id, name: row.player, team: row.team, opponent: row.opponent, home: row.homeAway === 'HOME', position: row.position || '',
        gameId: String(row.gameId), start: row.gameTimeUTC, injury: injuryLabel(row.injury), minutes: round1(num(row.expectedMinutes)), stats: {}
      };
      const projection = num(row[`${key}Lean`]);
      if (projection === null) continue;
      const ref = reference.get(`${row.gameId}:${id}:${key}`);
      player.stats[key] = {
        projection: round1(projection), season: round1(num(row[`season${label}`])), last5: round1(num(row[`last5${label}`])),
        line: ref ? ref.line : null, books: ref ? ref.books : 0
      };
      players.set(id, player);
    }
  }
  const linesSeen = [...reference.values()].map(ref => Date.parse(ref.seenAt)).filter(Number.isFinite);
  const accuracy = accuracyRows(calibration, rateModel);
  return {
    schemaVersion: 1, sport: 'NBA', date: games?.date, season: stats.points?.season,
    generatedAt: new Date(now).toISOString(),
    projectionsAt: stats.points?.fetchedAt || null,
    linesAt: linesSeen.length ? new Date(Math.max(...linesSeen)).toISOString() : null,
    games: (games?.games || []).map(game => ({
      id: String(game.gameId), start: game.gameTimeUTC, status: game.gameStatus, statusText: game.gameStatusText,
      away: { abbreviation: game.awayTeam?.abbreviation, name: `${game.awayTeam?.city || ''} ${game.awayTeam?.team || ''}`.trim(), score: num(game.awayTeam?.score) },
      home: { abbreviation: game.homeTeam?.abbreviation, name: `${game.homeTeam?.city || ''} ${game.homeTeam?.team || ''}`.trim(), score: num(game.homeTeam?.score) }
    })),
    players: [...players.values()].filter(player => Object.keys(player.stats).length),
    accuracy, gradedThrough: calibration?.generatedAt || null
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (file, fallback) => { try { return JSON.parse(await fs.readFile(new URL(file, data), 'utf8')); } catch { return fallback; } };
  const games = await read('nba_games_today.json', null);
  if (!games?.games) { console.log('NBA page: no games file, skipped'); process.exit(0); }
  const stats = Object.fromEntries(await Promise.all(STATS.map(async ({ key }) => [key, await read(`nba_${key}.json`, {})])));
  const page = buildNbaPage({ games, stats, lines: await read('nba_market_lines.json', {}), calibration: await read('nba_calibration.json', {}), rateModel: JSON.parse(await fs.readFile(new URL('./rate-model.json', import.meta.url), 'utf8')) });
  const target = new URL('nba_page.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(page)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NBA page: ${page.games.length} games, ${page.players.length} players`);
}
