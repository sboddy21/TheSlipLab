// Builds website/data/nfl_page.json: the one small file the NFL page reads.
// Inputs (already published by the NFL refresh): the anytime-touchdown and
// receiving-yards boards, the schedule, weather, and the pregame snapshots and
// per-game results used to grade them.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gameProjections } from './game_model.mjs';

// Before week 9 the saved anytime-touchdown number was a 0-100 signal score,
// not a probability, so grading the shown chance starts at week 9.
export const PROBABILITY_SINCE_WEEK = 9;
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const round1 = value => (value === null ? null : Math.round(value * 10) / 10);

// Shown touchdown chance vs. how often those players scored, from snapshots
// locked before kickoff, in 10-point groups with at least `minBucket` players.
// `model` picks one version of the chances: snapshots record which one they saved
// (older snapshots have none and are the raw version).
export function gradeTouchdowns(snapshots = [], games = [], { sinceWeek = PROBABILITY_SINCE_WEEK, minBucket = 15, model = 'raw' } = {}) {
  const scored = new Map();
  for (const game of games) for (const p of game.players || []) {
    scored.set(`${game.gameId}:${p.playerId}`, (Number(p.rushingTds) || 0) + (Number(p.receivingTds) || 0) > 0);
  }
  const buckets = new Map();
  let n = 0, hits = 0, shownSum = 0, firstWeek = null;
  for (const snap of snapshots) {
    if (!(Number(snap.week) >= sinceWeek) || (snap.tdModel || 'raw') !== model) continue;
    for (const pick of snap.anytimeTouchdown || []) {
      const hit = scored.get(`${snap.gameId}:${pick.playerId}`);
      const shown = num(pick.score);
      if (hit === undefined || shown === null) continue;
      const b = Math.min(Math.floor(shown / 10), 9);
      const e = buckets.get(b) || { count: 0, scored: 0, sum: 0 };
      e.count++; e.scored += hit ? 1 : 0; e.sum += shown; buckets.set(b, e);
      n++; hits += hit ? 1 : 0; shownSum += shown;
      firstWeek = firstWeek === null ? Number(snap.week) : Math.min(firstWeek, Number(snap.week));
    }
  }
  return {
    model, sinceWeek: firstWeek ?? sinceWeek, graded: n,
    averageShown: n ? round1(shownSum / n) : null, scoredRate: n ? round1(hits / n * 100) : null,
    calibration: [...buckets].sort((a, b) => a[0] - b[0]).filter(([, e]) => e.count >= minBucket)
      .map(([b, e]) => ({ range: `${b * 10}–${b * 10 + 10}%`, count: e.count, shown: round1(e.sum / e.count), scored: round1(e.scored / e.count * 100) }))
  };
}

// Grade the corrected chances once enough are graded; until then show the raw
// record and say that new picks are already corrected.
export const MIN_CORRECTED_GRADED = 30;
export function touchdownRecord(snapshots, games, model = 'raw') {
  const raw = gradeTouchdowns(snapshots, games);
  if (!model || model === 'raw') return { ...raw, note: null };
  const corrected = gradeTouchdowns(snapshots, games, { model });
  if (corrected.graded >= MIN_CORRECTED_GRADED) return { ...corrected, note: `Graded since the week ${corrected.sinceWeek} correction to the chances.` };
  return { ...raw, note: `Before the correction, the highest chances ran above what actually happened. New picks use corrected chances; this table switches to them once ${MIN_CORRECTED_GRADED} are graded.` };
}

// Receiving-yard projections vs. what happened: the typical miss.
export function gradeReceiving(snapshots = [], games = []) {
  const yards = new Map();
  for (const game of games) for (const p of game.players || []) yards.set(`${game.gameId}:${p.playerId}`, num(p.receivingYards));
  const misses = [];
  for (const snap of snapshots) for (const pick of snap.receivingYards || []) {
    const actual = yards.get(`${snap.gameId}:${pick.playerId}`), projection = num(pick.projection);
    if (actual != null && projection != null) misses.push(Math.abs(projection - actual));
  }
  return { graded: misses.length, typicalMiss: misses.length ? round1(misses.reduce((a, b) => a + b, 0) / misses.length) : null };
}

export function buildNflPage({ td, receiving, schedule, weather, results, history, props, injuries = null, now = Date.now() }) {
  const week = Number(td?.week);
  const weatherById = new Map((weather?.games || []).map(row => [String(row.gameId), row.forecast || null]));
  const weekGames = (schedule?.games || []).filter(game => Number(game.week) === week && Number(game.seasonType) === 2);
  // Model winner, spread and total next to ESPN's line (Dec 27 2026), and the season test.
  const model = gameProjections(schedule, new Set(weekGames.map(g => String(g.gameId))), now, { history, injuries });
  const games = weekGames.map(game => {
    const forecast = weatherById.get(String(game.gameId));
    const m = model.byId.get(String(game.gameId)) || {};
    return {
      id: String(game.gameId), kickoff: game.kickoffUTC, state: game.state, status: game.status, indoor: Boolean(game.indoor),
      away: { abbreviation: game.awayTeam?.abbreviation, name: game.awayTeam?.displayName },
      home: { abbreviation: game.homeTeam?.abbreviation, name: game.homeTeam?.displayName },
      weather: game.indoor || !forecast ? null : { tempF: num(forecast.temperatureF), windMph: num(forecast.windMph), rainChance: num(forecast.precipitationProbability) },
      score: num(game.homeScore) !== null ? { home: num(game.homeScore), away: num(game.awayScore) } : null,
      line: m.line || null, projection: m.projection || null
    };
  });
  const player = row => ({
    id: String(row.playerId), name: row.playerName, team: row.team, opponent: row.opponent, home: row.homeAway === 'home',
    position: row.position, gameId: String(row.gameId), kickoff: row.kickoffUTC || null
  });
  const kickoffs = new Map(games.map(game => [game.id, game.kickoff]));
  return {
    schemaVersion: 1, sport: 'NFL', season: schedule?.season, week, gameTest: model.test, homeEdge: model.homeEdge,
    generatedAt: new Date(now).toISOString(),
    games,
    touchdowns: (td?.rows || []).filter(row => row.launchEligible && num(row.touchdownProbability) !== null).map(row => ({
      ...player(row), chance: round1(num(row.touchdownProbability)), role: row.roleLabel || null,
      limited: row.readiness === 'limited', tdPerGame: round1(num(row.probabilityInputs?.currentSeasonTdPerGame)), games: num(row.probabilityInputs?.currentSeasonGames)
    })).sort((a, b) => b.chance - a.chance),
    receiving: (receiving?.rows || []).filter(row => row.launchEligible && num(row.receivingYardsProjection) !== null).map(row => ({
      ...player(row), kickoff: row.kickoffUTC || kickoffs.get(String(row.gameId)) || null,
      projection: round1(num(row.receivingYardsProjection)), low: num(row.projectionRange?.floor20), high: num(row.projectionRange?.ceiling80),
      seasonAvg: round1(num(row.currentSeason?.receivingYardsPerGame)), last3Avg: round1(num(row.currentSeason?.last3ReceivingYardsPerGame)), targets: round1(num(row.currentSeason?.targetsPerGame))
    })).sort((a, b) => b.projection - a.projection),
    // Player props (scripts/nfl/build_nfl_props.mjs), one list per market.
    props: Object.fromEntries(['passingYards', 'rushingYards', 'receptions', 'passingTds', 'receivingYards'].map(market => [market,
      (props?.rows || []).filter(r => r.market === market).map(r => ({
        id: r.playerId, name: r.name, team: r.team, opponent: r.opponent, home: r.home, position: r.position, gameId: r.gameId, kickoff: r.kickoff,
        projection: r.projection, last3Avg: r.last3Avg, games: r.games, limited: r.limited, line: r.line, overChance: r.overChance, pick: r.pick, pickChance: r.pickChance, overPrice: r.overPrice, underPrice: r.underPrice
      })).sort((a, b) => (b.projection ?? 0) - (a.projection ?? 0))])),
    record: { touchdowns: touchdownRecord(results?.snapshots, history?.games, td?.probabilityModel), receiving: gradeReceiving(results?.snapshots, history?.games), props: props?.record || null }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const td = await read(new URL('nfl_td_decision_center.json', data), null);
  if (!td?.rows) { console.log('NFL page: no touchdown board, skipped'); process.exit(0); }
  const page = buildNflPage({
    td, receiving: await read(new URL('nfl_receiving_yards_board.json', data), {}), schedule: await read(new URL('nfl_schedule.json', data), {}),
    weather: await read(new URL('nfl_weather.json', data), {}), results: await read(new URL('nfl_results_tracking.json', data), {}),
    history: await read(new URL('../../data/nfl/current_usage_games.json', import.meta.url), {}),
    props: await read(new URL('nfl_props.json', data), null),
    injuries: await read(new URL('nfl_injuries.json', data), null)
  });
  const target = new URL('nfl_page.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(page)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NFL page: week ${page.week}, ${page.games.length} games, ${page.touchdowns.length} TD, ${page.receiving.length} receiving`);
  const qbNotes = page.games.flatMap(g => ['away', 'home'].map(side => g.projection?.qbs?.[side] && `${g[side].abbreviation} ${g.projection.qbs[side].name}: ${g.projection.qbs[side].status}${g.projection.qbs[side].out ? ' (projection adjusted)' : ''}`)).filter(Boolean);
  console.log(`NFL QBs on the injury report: ${qbNotes.length ? qbNotes.join('; ') : 'none'}`);
}
