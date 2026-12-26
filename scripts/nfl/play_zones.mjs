// NFL pass and run locations for the player scouting cards (Dec 26 2026).
// ESPN's play text says where each play went: "P.Mahomes pass short right to
// T.Kelce to NE 45 for 13 yards", "K.Walker left tackle to KC 37 for 4 yards".
// Passes land in six zones (short or deep; left, middle or right) and runs in
// seven gaps (left end, tackle, guard, up the middle, right guard, tackle,
// end). Names in the text ("T.Kelce") are matched to ESPN player IDs through
// the same game's box score. Plays wiped out by penalty ("No Play"), sacks,
// kneels and scrambles are left out.
//
// Saved per game in data/nfl/play_zones.json (public play-by-play data). Run
// by .github/workflows/nfl-play-zones.yml for every regular-season game in
// data/nfl/current_usage_games.json that isn't saved yet.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PASS_ZONES = ['shortLeft', 'shortMiddle', 'shortRight', 'deepLeft', 'deepMiddle', 'deepRight'];
export const RUN_GAPS = ['leftEnd', 'leftTackle', 'leftGuard', 'middle', 'rightGuard', 'rightTackle', 'rightEnd'];
const STORE = new URL('../../data/nfl/play_zones.json', import.meta.url);
const HISTORY = new URL('../../data/nfl/current_usage_games.json', import.meta.url);
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const MAX_NEW_GAMES = Number(process.env.NFL_PLAY_GAMES || 300);

const NAME = "[A-Z][A-Za-z'-]*\\.\\s?[A-Z][A-Za-z'.-]*(?:\\s(?:St\\.\\s)?[A-Z][A-Za-z'-]+)*";
const PASS = new RegExp(`(${NAME}) pass (incomplete )?(short|deep) (left|middle|right)(?: (?:to|intended for) (${NAME}))?`);
const RUN = new RegExp(`(${NAME}) (?:(left|right) (end|tackle|guard)|up the middle)`);
const cap = s => s[0].toUpperCase() + s.slice(1);

// Name keys for matching play text to the box score: "T.Kelce" -> t|kelce,
// "A.St. Brown" -> a|stbrown, "Dr.Jones" -> dr|jones.
const norm = s => String(s).toLowerCase().replace(/[^a-z]/g, '');
export function textKey(short) {
  const [first, ...rest] = String(short).split('.');
  return { initial: norm(first), last: norm(rest.join('.')) };
}
export function rosterIndex(summary) {
  const teams = {};
  for (const team of summary?.boxscore?.players || []) {
    const abbr = team.team?.abbreviation;
    const people = new Map();
    for (const cat of team.statistics || []) for (const a of cat.athletes || []) {
      const id = String(a.athlete?.id || ''), name = a.athlete?.displayName || '';
      if (id && name) people.set(id, name);
    }
    const byFull = new Map(), byLast = new Map();
    for (const [id, name] of people) {
      const [first, ...rest] = name.split(' ');
      const last = norm(rest.filter(w => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(w)).join(' '));
      for (let n = 1; n <= Math.min(3, first.length); n++) byFull.set(`${norm(first).slice(0, n)}|${last}`, id);
      byLast.set(last, byLast.has(last) ? null : id);
    }
    teams[abbr] = { byFull, byLast };
  }
  return teams;
}
export function findId(index, team, short) {
  const t = index[team];
  if (!t || !short) return null;
  const { initial, last } = textKey(short);
  return t.byFull.get(`${initial}|${last}`) || t.byLast.get(last) || null;
}

// One play's text -> { kind: 'pass' | 'run', ... } or null.
export function parsePlay(text) {
  const t = String(text || '');
  if (/no play|kneels|sacked|scrambles|two-point|aborted|fumbles \(aborted\)/i.test(t)) return null;
  const yards = /for no gain/i.test(t) ? 0 : Number(t.match(/for (-?\d+) yards?/i)?.[1] ?? NaN);
  const p = t.match(PASS);
  if (p) {
    const caught = !p[2] && !/intercepted/i.test(t);
    return { kind: 'pass', passer: p[1], target: p[5] ? p[5].replace(/\.$/, '') : null, zone: `${p[3]}${cap(p[4])}`, caught, yards: caught && Number.isFinite(yards) ? yards : 0 };
  }
  const r = t.match(RUN);
  if (r && !/ pass /.test(t)) {
    const gap = r[2] ? `${r[2]}${cap(r[3])}` : 'middle';
    return Number.isFinite(yards) ? { kind: 'run', runner: r[1], gap, yards } : null;
  }
  return null;
}

const blankPass = () => Object.fromEntries(PASS_ZONES.map(z => [z, [0, 0, 0]])); // targets, catches, yards
const blankRun = () => Object.fromEntries(RUN_GAPS.map(g => [g, [0, 0]]));      // carries, yards

export function gameZones(summary) {
  const competitors = summary?.header?.competitions?.[0]?.competitors || [];
  const teams = competitors.map(c => c.team?.abbreviation);
  const home = competitors.find(c => c.homeAway === 'home')?.team?.abbreviation || null;
  if (teams.length !== 2) return null;
  const index = rosterIndex(summary);
  const players = {}, defense = Object.fromEntries(teams.map(t => [t, { pass: blankPass(), run: blankRun() }]));
  const player = (id, team) => players[id] || (players[id] = { team, targets: blankPass(), thrown: blankPass(), runs: blankRun() });
  let plays = 0, matched = 0;
  for (const drive of summary?.drives?.previous || []) {
    const offense = drive.team?.abbreviation;
    const defenseTeam = teams.find(t => t !== offense);
    if (!offense || !defenseTeam) continue;
    for (const play of drive.plays || []) {
      const p = parsePlay(play.text);
      if (!p) continue;
      plays++;
      const d = defense[defenseTeam];
      if (p.kind === 'pass') {
        const zone = [1, p.caught ? 1 : 0, p.yards];
        zone.forEach((v, i) => { d.pass[p.zone][i] += v; });
        const qb = findId(index, offense, p.passer), wr = findId(index, offense, p.target);
        if (qb) zone.forEach((v, i) => { player(qb, offense).thrown[p.zone][i] += v; });
        if (wr) { zone.forEach((v, i) => { player(wr, offense).targets[p.zone][i] += v; }); matched++; }
      } else {
        d.run[p.gap][0]++; d.run[p.gap][1] += p.yards;
        const rb = findId(index, offense, p.runner);
        if (rb) { const r = player(rb, offense).runs[p.gap]; r[0]++; r[1] += p.yards; matched++; }
      }
    }
  }
  return plays >= 60 ? { date: String(summary.header?.competitions?.[0]?.date || '').slice(0, 10), teams, home, players, defense, plays, matched } : null;
}

const add = (into, from) => { for (const k of Object.keys(from)) from[k].forEach((v, i) => { into[k][i] += v; }); };
// Season totals: each player's pass targets, throws and runs by area; each
// defense's yards allowed per target and per carry by area, ranked 1st = most.
export function aggregate(store) {
  const players = {}, defense = {};
  for (const game of Object.values(store?.games || {})) {
    for (const [id, p] of Object.entries(game.players)) {
      const t = players[id] || (players[id] = { targets: blankPass(), thrown: blankPass(), runs: blankRun() });
      add(t.targets, p.targets); add(t.thrown, p.thrown); add(t.runs, p.runs);
    }
    for (const [team, d] of Object.entries(game.defense)) {
      const t = defense[team] || (defense[team] = { pass: blankPass(), run: blankRun() });
      add(t.pass, d.pass); add(t.run, d.run);
    }
  }
  const ranks = (kind, keys, rateOf, min) => {
    const out = {};
    for (const k of keys) {
      const rows = Object.entries(defense).map(([team, d]) => ({ team, n: d[kind][k][0], rate: rateOf(d[kind][k]) })).filter(r => r.n >= min).sort((a, b) => b.rate - a.rate);
      rows.forEach((r, i) => { ((out[r.team] ||= {})[k] = { rate: Math.round(r.rate * 10) / 10, rank: i + 1, of: rows.length }); });
    }
    return out;
  };
  return {
    passDefense: ranks('pass', PASS_ZONES, z => z[2] / z[0], 25),
    runDefense: ranks('run', RUN_GAPS, g => g[1] / g[0], 15),
    players
  };
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { games: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  const history = JSON.parse(fs.readFileSync(HISTORY, 'utf8'));
  const ids = [...new Set((history.games || []).map(g => String(g.gameId)))].filter(id => !store.games[id]);
  let added = 0, failed = 0, plays = 0, matched = 0;
  for (const id of ids.slice(0, MAX_NEW_GAMES)) {
    try {
      const game = gameZones(await get(`${SITE}/summary?event=${id}`));
      if (game) { store.games[id] = game; added++; plays += game.plays; matched += game.matched; } else failed++;
    } catch { failed++; }
  }
  store.updatedAt = new Date().toISOString();
  fs.mkdirSync(new URL('.', STORE), { recursive: true });
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  console.log(`NFL play zones: ${added} new games (${plays} plays, ${matched} matched to a player), ${Object.keys(store.games).length} total, ${failed} failed`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
