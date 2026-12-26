// NBA shot zones from ESPN play-by-play (Dec 26 2026). stats.nba.com times out
// from GitHub's servers, so every shot is placed in a zone from ESPN's court
// coordinates: x runs 0-50 across the court, y is feet from the rim along the
// floor, with the rim at (25, 0). Checked against ESPN's own shot text (a
// "21-foot" jumper at (11, 17) is 22 feet from (25, 0)).
//
// Saved per game in data/nba/shot_zones.json (public box-score data, no member
// data): each shooter's attempts and makes by zone, and each defense's.
// Run daily by .github/workflows/nba-shot-zones.yml; it backfills the season a
// batch at a time and then keeps up with finished games.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ZONES = ['rim', 'paint', 'mid', 'corner3', 'above3'];
export const ZONE_NAMES = { rim: 'At the rim', paint: 'Paint', mid: 'Mid-range', corner3: 'Corner 3', above3: 'Above the break 3' };
const STORE = new URL('../../data/nba/shot_zones.json', import.meta.url);
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
export const SEASON_START = '2026-10-20';
const MAX_NEW_GAMES = Number(process.env.NBA_SHOT_GAMES || 160);

// Zone for one ESPN shooting play, or null for free throws and plays without a
// usable location.
export function zoneOf(play) {
  if (!play?.shootingPlay) return null;
  const text = `${play.type?.text || ''} ${play.text || ''}`;
  if (play.pointsAttempted === 1 || /free throw/i.test(text)) return null;
  const x = Number(play.coordinate?.x), y = Number(play.coordinate?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < -5 || x > 55 || y < -10 || y > 94) return null;
  const three = play.pointsAttempted === 3 || /three point/i.test(text);
  if (three) return y <= 9 ? 'corner3' : 'above3';
  const feet = Number(text.match(/(\d+)-foot/)?.[1]);
  const distance = Number.isFinite(feet) ? feet : Math.hypot(x - 25, y);
  if (distance <= 4 || /layup|dunk|tip/i.test(text) && distance <= 6) return 'rim';
  if (Math.abs(x - 25) <= 8 && y <= 14) return 'paint';
  return 'mid';
}

const blank = () => Object.fromEntries(ZONES.map(z => [z, [0, 0]]));

// One game's shots: by shooter and by the defense that faced them.
export function gameShots(summary) {
  const comp = summary?.header?.competitions?.[0];
  const teams = Object.fromEntries((comp?.competitors || []).map(c => [String(c.team?.id || c.id), c.team?.abbreviation]));
  const ids = Object.keys(teams);
  if (ids.length !== 2) return null;
  const players = {}, defense = { [teams[ids[0]]]: blank(), [teams[ids[1]]]: blank() };
  let shots = 0;
  for (const play of summary.plays || []) {
    const zone = zoneOf(play);
    const shooter = play.participants?.[0]?.athlete?.id;
    const team = String(play.team?.id || '');
    if (!zone || !shooter || !teams[team]) continue;
    const made = play.scoringPlay ? 1 : 0;
    const p = players[shooter] || (players[shooter] = { team: teams[team], z: blank() });
    p.z[zone][0]++; p.z[zone][1] += made;
    const d = defense[teams[ids.find(id => id !== team)]];
    d[zone][0]++; d[zone][1] += made;
    shots++;
  }
  return shots >= 60 ? { date: String(comp?.date || '').slice(0, 10), teams: Object.values(teams), players, defense } : null;
}

// Season totals: each player's shot share by zone, and each defense's field
// goal rate allowed by zone with a rank (1st = the softest, most made).
export function aggregate(store) {
  const players = {}, defense = {};
  for (const game of Object.values(store?.games || {})) {
    for (const [id, p] of Object.entries(game.players)) {
      const t = players[id] || (players[id] = { team: p.team, z: blank(), games: 0 });
      t.team = p.team; t.games++;
      for (const z of ZONES) { t.z[z][0] += p.z[z][0]; t.z[z][1] += p.z[z][1]; }
    }
    for (const [team, d] of Object.entries(game.defense)) {
      const t = defense[team] || (defense[team] = { z: blank(), games: 0 });
      t.games++;
      for (const z of ZONES) { t.z[z][0] += d[z][0]; t.z[z][1] += d[z][1]; }
    }
  }
  const teams = Object.keys(defense);
  const out = { teams: {}, players: {} };
  for (const z of ZONES) {
    const rates = teams.map(t => ({ t, a: defense[t].z[z][0], rate: defense[t].z[z][0] ? defense[t].z[z][1] / defense[t].z[z][0] : null })).filter(r => r.rate !== null && r.a >= 40)
      .sort((a, b) => b.rate - a.rate);
    rates.forEach((r, i) => { (out.teams[r.t] ||= { games: defense[r.t].games, zones: {} }).zones[z] = { pct: Math.round(r.rate * 1000) / 10, rank: i + 1, of: rates.length }; });
  }
  for (const [id, p] of Object.entries(players)) {
    const total = ZONES.reduce((n, z) => n + p.z[z][0], 0);
    if (total < 25) continue;
    out.players[id] = { team: p.team, games: p.games, shots: total,
      zones: Object.fromEntries(ZONES.map(z => [z, { share: Math.round(p.z[z][0] / total * 1000) / 10, pct: p.z[z][0] ? Math.round(p.z[z][1] / p.z[z][0] * 1000) / 10 : null, attempts: p.z[z][0] }])) };
  }
  return out;
}

const ymd = d => d.toISOString().slice(0, 10);
export function datesToCheck(store, today) {
  const done = new Set(store?.datesDone || []), out = [];
  for (let d = new Date(`${SEASON_START}T12:00:00Z`); ymd(d) < today; d.setUTCDate(d.getUTCDate() + 1)) if (!done.has(ymd(d))) out.push(ymd(d));
  return out;
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { season: '2026-27', datesDone: [], games: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  let added = 0, failed = 0;
  for (const date of datesToCheck(store, today)) {
    if (added >= MAX_NEW_GAMES) break;
    let board;
    try { board = await get(`${SITE}/scoreboard?dates=${date.replaceAll('-', '')}`); } catch { failed++; continue; }
    const finals = (board.events || []).filter(e => e.status?.type?.completed);
    let complete = true;
    for (const ev of finals) {
      if (store.games[ev.id]) continue;
      if (added >= MAX_NEW_GAMES) { complete = false; break; }
      try {
        const game = gameShots(await get(`${SITE}/summary?event=${ev.id}`));
        if (game) { store.games[ev.id] = game; added++; } else complete = false;
      } catch { complete = false; failed++; }
    }
    if (complete && finals.length === (board.events || []).length) store.datesDone.push(date);
  }
  store.updatedAt = new Date().toISOString();
  fs.mkdirSync(new URL('.', STORE), { recursive: true });
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  console.log(`NBA shot zones: ${added} new games, ${Object.keys(store.games).length} total, ${failed} failed fetches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
