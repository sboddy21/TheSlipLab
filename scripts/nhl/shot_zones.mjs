// NHL shot zones and game logs for the player scouting cards (Dec 26 2026).
// From the NHL's own play-by-play (every unblocked shot with its rink
// coordinates) and box score (each skater's goals, assists, shots and ice
// time). Coordinates run x -100..100 along the rink and y -42.5..42.5 across;
// the nets sit at x = ±89. Each shot is turned to face the net at +89 and
// placed in a zone. Blocked shots are left out: their coordinates mark the
// block, not the shot.
//
// Saved per game in data/nhl/shot_zones.json (public box-score data). Run
// daily by .github/workflows/nhl-shot-zones.yml: backfills the season a batch
// at a time, then keeps up with finished games.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ZONES = ['crease', 'slot', 'wide', 'point'];
export const ZONE_NAMES = { crease: 'Net front', slot: 'Slot', wide: 'Sharp angle', point: 'Point' };
const STORE = new URL('../../data/nhl/shot_zones.json', import.meta.url);
const API = 'https://api-web.nhle.com/v1';
export const SEASON_START = '2026-10-07';
const MAX_NEW_GAMES = Number(process.env.NHL_SHOT_GAMES || 160);

export function zoneOf(details) {
  let x = Number(details?.xCoord), y = Number(details?.yCoord);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0) { x = -x; y = -y; }
  if (x < 25) return null; // from outside the offensive zone
  if (Math.hypot(89 - x, y) <= 12) return 'crease';
  if (x > 89) return 'wide'; // from behind the goal line
  if (x >= 55) return Math.abs(y) <= 20 ? 'slot' : 'wide';
  return 'point';
}

const blank = () => Object.fromEntries(ZONES.map(z => [z, [0, 0]]));
const minutes = toi => { const [m, s] = String(toi || '').split(':').map(Number); return Number.isFinite(m) ? Math.round((m + (s || 0) / 60) * 10) / 10 : 0; };

// Each unblocked shot's spot (Dec 30 2026), for the smooth heatmaps on the
// player cards: [x, y, goal] in whole feet, turned to face the net at x = +89,
// offensive zone only (x >= 25). Saved per skater as "s".
export function shotSpot(details) {
  let x = Number(details?.xCoord), y = Number(details?.yCoord);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < 0) { x = -x; y = -y; }
  return x >= 25 ? [Math.round(x), Math.round(y)] : null;
}
export function shotSpots(pbp) {
  const out = {};
  for (const play of pbp?.plays || []) {
    if (!['shot-on-goal', 'missed-shot', 'goal'].includes(play.typeDescKey) || play.periodDescriptor?.periodType === 'SO') continue;
    const d = play.details || {}, shooter = d.shootingPlayerId || d.scoringPlayerId, spot = shotSpot(d);
    if (!shooter || !spot) continue;
    (out[String(shooter)] ||= []).push([...spot, play.typeDescKey === 'goal' ? 1 : 0]);
  }
  return out;
}

// One game: each skater's zones and box line, and each defense's zones.
export function gameShots(pbp, box) {
  const teams = { [pbp?.homeTeam?.id]: pbp?.homeTeam?.abbrev, [pbp?.awayTeam?.id]: pbp?.awayTeam?.abbrev };
  const home = pbp?.homeTeam?.abbrev, away = pbp?.awayTeam?.abbrev;
  if (!home || !away) return null;
  const players = {}, defense = { [home]: blank(), [away]: blank() };
  const player = (id, team) => players[id] || (players[id] = { team, z: blank(), g: 0, a: 0, sog: 0, toi: 0, ppg: 0 });
  let shots = 0;
  for (const play of pbp.plays || []) {
    if (!['shot-on-goal', 'missed-shot', 'goal'].includes(play.typeDescKey)) continue;
    const d = play.details || {}, team = teams[d.eventOwnerTeamId];
    const shooter = d.shootingPlayerId || d.scoringPlayerId, zone = zoneOf(d);
    if (!team || !shooter || !zone || play.periodDescriptor?.periodType === 'SO') continue;
    const goal = play.typeDescKey === 'goal' ? 1 : 0;
    const p = player(String(shooter), team);
    p.z[zone][0]++; p.z[zone][1] += goal;
    const against = defense[team === home ? away : home];
    against[zone][0]++; against[zone][1] += goal;
    shots++;
  }
  for (const side of ['homeTeam', 'awayTeam']) {
    const team = box?.[side]?.abbrev || (side === 'homeTeam' ? home : away);
    for (const s of ['forwards', 'defense'].flatMap(g => box?.playerByGameStats?.[side]?.[g] || [])) {
      const p = player(String(s.playerId), team);
      Object.assign(p, { g: s.goals || 0, a: s.assists || 0, sog: s.sog ?? s.shots ?? 0, toi: minutes(s.toi), ppg: s.powerPlayGoals || 0 });
    }
  }
  for (const [id, spots] of Object.entries(shotSpots(pbp))) if (players[id]) players[id].s = spots;
  return shots >= 40 ? { date: String(pbp.gameDate || '').slice(0, 10), home, away, players, defense, spots: 1 } : null;
}

// Season totals: each skater's shot share by zone; each defense's goals per
// unblocked shot allowed by zone, ranked 1st = the softest.
export function aggregate(store) {
  const players = {}, defense = {};
  for (const game of Object.values(store?.games || {})) {
    for (const [id, p] of Object.entries(game.players)) {
      const t = players[id] || (players[id] = { z: blank() });
      for (const z of ZONES) { t.z[z][0] += p.z[z][0]; t.z[z][1] += p.z[z][1]; }
    }
    for (const [team, d] of Object.entries(game.defense)) {
      const t = defense[team] || (defense[team] = { z: blank() });
      for (const z of ZONES) { t.z[z][0] += d[z][0]; t.z[z][1] += d[z][1]; }
    }
  }
  const out = { teams: {}, players: {} };
  for (const z of ZONES) {
    const rates = Object.keys(defense).map(t => ({ t, a: defense[t].z[z][0], rate: defense[t].z[z][0] ? defense[t].z[z][1] / defense[t].z[z][0] : null }))
      .filter(r => r.rate !== null && r.a >= 40).sort((a, b) => b.rate - a.rate);
    rates.forEach((r, i) => { (out.teams[r.t] ||= { zones: {} }).zones[z] = { pct: Math.round(r.rate * 1000) / 10, rank: i + 1, of: rates.length }; });
  }
  for (const [id, p] of Object.entries(players)) {
    const total = ZONES.reduce((n, z) => n + p.z[z][0], 0);
    if (total < 15) continue;
    out.players[id] = { shots: total, zones: Object.fromEntries(ZONES.map(z => [z, { share: Math.round(p.z[z][0] / total * 1000) / 10, goals: p.z[z][1], attempts: p.z[z][0] }])) };
  }
  return out;
}

// Each skater's games this season, newest first, from the saved box scores.
export function gameLogs(store) {
  const logs = new Map();
  for (const game of Object.values(store?.games || {})) {
    for (const [id, p] of Object.entries(game.players)) {
      if (!(p.toi > 0)) continue;
      const home = p.team === game.home;
      (logs.get(id) || logs.set(id, []).get(id)).push({ d: game.date, opp: home ? game.away : game.home, home, g: p.g, a: p.a, pts: p.g + p.a, sog: p.sog, toi: p.toi, ppg: p.ppg });
    }
  }
  for (const list of logs.values()) list.sort((a, b) => b.d.localeCompare(a.d));
  return logs;
}

const ymd = d => d.toISOString().slice(0, 10);
export function datesToCheck(store, today) {
  const done = new Set(store?.datesDone || []), out = [];
  for (let d = new Date(`${SEASON_START}T12:00:00Z`); ymd(d) < today; d.setUTCDate(d.getUTCDate() + 1)) if (!done.has(ymd(d))) out.push(ymd(d));
  return out;
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { season: '20262027', datesDone: [], games: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  let added = 0, failed = 0;
  for (const date of datesToCheck(store, today)) {
    if (added >= MAX_NEW_GAMES) break;
    let day;
    try { day = await get(`${API}/score/${date}`); } catch { failed++; continue; }
    const games = (day.games || []).filter(g => g.gameType === 2 || g.gameType === undefined);
    const finals = games.filter(g => ['OFF', 'FINAL'].includes(g.gameState));
    let complete = finals.length === games.length;
    for (const g of finals) {
      if (store.games[g.id]) continue;
      if (added >= MAX_NEW_GAMES) { complete = false; break; }
      try {
        const [pbp, box] = await Promise.all([get(`${API}/gamecenter/${g.id}/play-by-play`), get(`${API}/gamecenter/${g.id}/boxscore`)]);
        const game = gameShots(pbp, box);
        if (game) { store.games[g.id] = game; added++; } else complete = false;
      } catch { complete = false; failed++; }
    }
    if (complete) store.datesDone.push(date);
  }
  // Games saved before Dec 30 2026 have zones but no shot spots: fill them in
  // with the budget left (play-by-play only), oldest first.
  let filled = 0;
  for (const [id, game] of Object.entries(store.games).sort((a, b) => a[1].date.localeCompare(b[1].date))) {
    if (game.spots || added + filled >= MAX_NEW_GAMES) continue;
    try {
      const spots = shotSpots(await get(`${API}/gamecenter/${id}/play-by-play`));
      for (const [pid, list] of Object.entries(spots)) if (game.players[pid]) game.players[pid].s = list;
      game.spots = 1; filled++;
    } catch { failed++; }
  }
  store.updatedAt = new Date().toISOString();
  fs.mkdirSync(new URL('.', STORE), { recursive: true });
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  const missing = Object.values(store.games).filter(g => !g.spots).length;
  console.log(`NHL shot zones: ${added} new games, ${filled} older games given shot spots (${missing} still to do), ${Object.keys(store.games).length} total, ${failed} failed fetches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
