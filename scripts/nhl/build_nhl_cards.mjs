// Builds website/data/nhl_cards.json: a scouting card for every skater on the
// NHL board (Dec 26 2026). Tabs for goals, shots and points. The board has no
// player lines, so each tab measures against a mark: a goal (0.5), a point
// (0.5), and for shots the half-number closest to our projection (2.8 -> 2.5).
// Each tab: his last 10 games against the mark, season rate, averages, and a
// case for and against built only from these numbers. Plus where he shoots
// from and how tonight's opponent allows goals from each zone.
// Inputs: nhl_board.json and data/nhl/shot_zones.json. Runs in the NHL refresh.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { aggregate, gameLogs, ZONES, ZONE_NAMES } from './shot_zones.mjs';
import { nhlVulnerable, nhlTeamDefense } from '../vulnerable.mjs';
import { half } from '../../website/lib/player-number.mjs';

export const STATS = { goals: 'g', shots: 'sog', points: 'pts' };
const WORD = { goals: 'goals', shots: 'shots', points: 'points' };
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '—');
const avg = (games, f) => (games.length ? games.reduce((n, g) => n + g[f], 0) / games.length : null);
export const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
export const zoneLevel = (rank, of) => (rank <= Math.round(of / 3.75) ? 'soft' : rank > of - Math.round(of / 3.75) ? 'tough' : 'average');

// The mark a tab measures against: a goal or a point (0.5), and for shots the
// half-number closest to our projection (2.4 or 2.8 -> 2.5).
export function markFor(stat, projection) {
  if (stat !== 'shots') return 0.5;
  return Math.max(0.5, Math.floor(Number(projection) || 0) + 0.5);
}

// "Scored in 4 of 10", "3+ shots in 7 of 10", "a point in 6 of 10".
const hitWord = (stat, mark) => (stat === 'goals' ? 'Scored' : stat === 'points' ? 'A point' : `${Math.ceil(mark)}+ shots`);

export function caseFacts({ stat, mark, projection, games, home, opponent, zones, oppZones }) {
  const f = STATS[stat], word = WORD[stat], facts = [];
  const add = (side, weight, title, text) => facts.push({ side, weight, title, text });
  const hit = g => g[f] > mark;
  const season = games.length ? games.filter(hit).length / games.length : null;
  if (games.length >= 8) {
    const last10 = games.slice(0, 10), h10 = last10.filter(hit).length, rate10 = h10 / last10.length;
    const what = hitWord(stat, mark);
    if (rate10 - season >= 0.15) add('over', (rate10 - season) * 12, `${what} in ${h10} of his last ${last10.length}`, `That's up from ${Math.round(season * 100)}% of his games this season.`);
    if (season - rate10 >= 0.15) add('under', (season - rate10) * 12, `${what} in only ${h10} of his last ${last10.length}`, `Down from ${Math.round(season * 100)}% of his games this season.`);
    if (stat === 'shots' && season >= 0.65) add('over', (season - 0.5) * 10, 'He gets there most nights', `${Math.ceil(mark)}+ shots in ${games.filter(hit).length} of ${games.length} games this season.`);
    if (stat === 'shots' && season <= 0.35) add('under', (0.5 - season) * 10, 'It is a big number for him', `${Math.ceil(mark)}+ shots in only ${games.filter(hit).length} of ${games.length} games this season.`);
  }
  if (games.length >= 10) {
    const sog = avg(games, 'sog'), sog5 = avg(games.slice(0, 5), 'sog');
    if (stat !== 'shots' && sog > 0 && Math.abs(sog5 - sog) / sog >= 0.2) add(sog5 > sog ? 'over' : 'under', Math.abs(sog5 - sog) / sog * 5, sog5 > sog ? 'Shooting more lately' : 'Shooting less lately', `${half(sog5)} shots a game over his last 5, versus ${half(sog)} on the season.`);
    if (stat === 'shots' && sog > 0 && Math.abs(sog5 - sog) / sog >= 0.2) add(sog5 > sog ? 'over' : 'under', Math.abs(sog5 - sog) / sog * 6, sog5 > sog ? 'Hot stretch' : 'Cooling off', `${half(sog5)} shots a game over his last 5, versus ${half(sog)} on the season.`);
    const toi = avg(games, 'toi'), toi5 = avg(games.slice(0, 5), 'toi');
    if (Math.abs(toi5 - toi) >= 1.5) add(toi5 > toi ? 'over' : 'under', Math.abs(toi5 - toi) / 1.5, toi5 > toi ? 'More ice time lately' : 'Less ice time lately', `${f1(toi5)} minutes a game over his last 5, versus ${f1(toi)} on the season.`);
    const venue = games.filter(g => g.home === home);
    if (venue.length >= 5 && season > 0.05) {
      const v = venue.filter(hit).length / venue.length, where = home ? 'at home' : 'on the road';
      if (Math.abs(v - season) >= 0.12) add(v > season ? 'over' : 'under', Math.abs(v - season) * 8, v > season ? `Better ${where}` : `Quieter ${where}`, `${hitWord(stat, mark)} in ${Math.round(v * 100)}% of his games ${where}, versus ${Math.round(season * 100)}% overall.`);
    }
    const vs = games.filter(g => g.opp === opponent);
    const va = avg(vs, f), sa = avg(games, f);
    if (vs.length >= 2 && sa > 0 && Math.abs(va - sa) / sa >= 0.3) add(va > sa ? 'over' : 'under', Math.abs(va - sa) / sa * 3, va > sa ? `Good history with ${opponent}` : `${opponent} has kept him quiet`, `${f1(va)} ${word} a game in ${vs.length} games against ${opponent} this season.`);
  }
  if (zones && oppZones && stat === 'goals') { // goals allowed by zone bear on scoring, not on shot volume
    const top = ZONES.map(z => ({ z, share: zones[z]?.share || 0, opp: oppZones[z] })).filter(x => x.opp && x.share >= 25).sort((a, b) => b.share - a.share)[0];
    if (top) {
      const level = zoneLevel(top.opp.rank, top.opp.of), where = ZONE_NAMES[top.z].toLowerCase();
      if (level === 'soft') add('over', 1.5, 'His spot is open tonight', `${Math.round(top.share)}% of his shots come from the ${where}. ${opponent} allows a goal on ${f1(top.opp.pct)}% of shots from there, ${ordinal(top.opp.rank)} most in the league.`);
      if (level === 'tough') add('under', 1.5, 'Tough spot tonight', `${Math.round(top.share)}% of his shots come from the ${where}. ${opponent} allows a goal on only ${f1(top.opp.pct)}% of shots from there, ${ordinal(top.opp.of - top.opp.rank + 1)} fewest in the league.`);
    }
  }
  if (stat === 'shots' && Number.isFinite(projection) && Math.abs(projection - mark) >= 0.3) add(projection > mark ? 'over' : 'under', 0.5, projection > mark ? 'Our projection is over' : 'Our projection is under', `We project ${half(projection)} shots.`);
  const pick = side => facts.filter(x => x.side === side).sort((a, b) => b.weight - a.weight).slice(0, 3).map(({ title, text }) => ({ title, text }));
  return { over: pick('over'), under: pick('under') };
}

export function buildCards({ board, shots, now = Date.now() }) {
  const logs = shots ? gameLogs(shots) : new Map();
  const zoneData = shots ? aggregate(shots) : { teams: {}, players: {} };
  const games = new Map((board?.games || []).map(g => [String(g.gameId), g]));
  const players = (board?.players || []).map(p => {
    const id = String(p.playerId), log = logs.get(id) || [], game = games.get(String(p.gameId));
    const home = game ? game.home?.abbreviation === p.team : null;
    const shooter = zoneData.players[id], opp = zoneData.teams[p.opponent];
    const zones = shooter && opp ? Object.fromEntries(ZONES.map(z => [z, { share: shooter.zones[z].share, goals: shooter.zones[z].goals,
      pct: opp.zones[z]?.pct ?? null, rank: opp.zones[z]?.rank ?? null, of: opp.zones[z]?.of ?? null, level: opp.zones[z] ? zoneLevel(opp.zones[z].rank, opp.zones[z].of) : null }])) : null;
    const projections = { goals: p.goalProbability != null ? p.goalProbability / 100 : null, shots: p.shotsProjection, points: p.pointsProjection };
    const stats = {};
    for (const [stat, f] of Object.entries(STATS)) {
      const mark = markFor(stat, projections.shots), last10 = log.slice(0, 10).reverse().map(g => ({ d: g.d, opp: g.opp, home: g.home, v: g[f] }));
      stats[stat] = {
        projection: projections[stat], chance: stat === 'goals' && p.goalProbability != null ? Math.round(p.goalProbability) : null, mark,
        last10, last10Over: last10.filter(g => g.v > mark).length,
        seasonOver: log.length ? { over: log.filter(g => g[f] > mark).length, games: log.length } : null,
        avg: { season: avg(log, f), last5: avg(log.slice(0, 5), f), venue: avg(log.filter(g => g.home === home), f), venueLabel: home ? 'Home' : 'Road' },
        case: caseFacts({ stat, mark, projection: projections[stat], games: log, home, opponent: p.opponent, zones: shooter?.zones, oppZones: opp?.zones })
      };
      for (const k of ['season', 'last5', 'venue']) stats[stat].avg[k] = Number.isFinite(stats[stat].avg[k]) ? Math.round(stats[stat].avg[k] * 100) / 100 : null;
    }
    const toi = { season: avg(log, 'toi'), last5: avg(log.slice(0, 5), 'toi') };
    return { id, name: p.playerName, team: p.team, opponent: p.opponent, home, position: p.position, gameId: String(p.gameId), start: game?.startTimeUTC || null,
      toi: { season: toi.season == null ? null : +toi.season.toFixed(1), last5: toi.last5 == null ? null : +toi.last5.toFixed(1) },
      zones, zoneShots: shooter?.shots || 0, stats };
  });
  return { schemaVersion: 1, sport: 'NHL', date: board?.date, season: board?.season, historySeason: board?.historySeason, baselineMode: 'current_season',
    generatedAt: new Date(now).toISOString(), shotGames: Object.keys(shots?.games || {}).length, players,
    // Team defense for the player-card matchup box (shot attempts and goal rate allowed).
    teamDefense: shots ? nhlTeamDefense(shots) : {},
    vulnerable: nhlVulnerable((board?.players || []).map(p => ({ ...p, start: games.get(String(p.gameId))?.startTimeUTC || null })), shots ? nhlTeamDefense(shots) : {}) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const board = await read(new URL('nhl_board.json', data), null);
  if (!board?.players?.length) { console.log('NHL cards: no board players, skipped'); process.exit(0); }
  const cards = buildCards({ board, shots: await read(new URL('../../data/nhl/shot_zones.json', import.meta.url), null) });
  const target = new URL('nhl_cards.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(cards)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NHL cards: ${cards.players.length} skaters, shot zones from ${cards.shotGames} games, ${cards.players.filter(p => p.zones).length} with zone matchups`);
}
