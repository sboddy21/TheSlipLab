// "Most vulnerable defense" (Dec 27 2026): for tonight's games, the defenses
// that give up the most in one area, and the props on the other side that
// our model already backs on its own. The matchup is context; a prop only
// appears if our projection is already over the line (the books price the
// matchup in, and matchup splits haven't been shown to improve our numbers).
//
// One shape for every sport, stored in each sport's cards file as
// `vulnerable` and used by the page section and the X/Discord post:
//   { defense, offense, gameId, start, area, headline, value, rank, of, z,
//     props: [{ playerId, name, team, label, line, projection, chance }] }
import { posGroup } from './nba/shot_zones.mjs';
import { NBA_CHANCE_WEIGHT } from '../website/lib/nba-prop-chance.mjs';

const r1 = v => Math.round(v * 10) / 10;
const place = n => (n === 1 ? 'the most' : `the ${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}-most`);
const MAX_RANK = 3, MAX_ENTRIES = 3, MAX_PROPS = 3;

// How far above the league a team's number is, in standard deviations.
export function zScores(values) {
  const list = Object.values(values).filter(Number.isFinite);
  const mean = list.reduce((s, v) => s + v, 0) / (list.length || 1);
  const sd = Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / (list.length || 1)) || 1;
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, (v - mean) / sd]));
}

// Best few, one entry per defense, strongest first.
function pick(candidates) {
  const seen = new Set();
  return candidates.sort((a, b) => b.z - a.z).filter(c => !seen.has(c.defense) && seen.add(c.defense)).slice(0, MAX_ENTRIES);
}

// ---------------------------------------------------------------- NBA

const NBA_GROUP = { G: 'guards', F: 'forwards', C: 'centers' };
const NBA_STAT = { points: 'points', rebounds: 'rebounds', assists: 'assists', threes: 'threes' };
const NBA_SHORT = { points: 'pts', rebounds: 'reb', assists: 'ast', threes: 'threes' };

// players: cards players (team, opponent, gameId, start, position, stats).
// defense: defenseByPosition { TEAM: { G: { points: { per48, rank, of } } } }.
export function nbaVulnerable(players, defense) {
  const games = new Map();
  for (const p of players) if (!games.has(p.opponent)) games.set(p.opponent, { offense: p.team, gameId: p.gameId, start: p.start });
  const candidates = [];
  for (const group of Object.keys(NBA_GROUP)) for (const stat of Object.keys(NBA_STAT)) {
    const z = zScores(Object.fromEntries(Object.entries(defense || {}).map(([t, d]) => [t, d[group]?.[stat]?.per48]).filter(([, v]) => Number.isFinite(v))));
    for (const [team, g] of games) {
      const d = defense?.[team]?.[group]?.[stat];
      if (!d || d.rank > MAX_RANK) continue;
      // No props for a stat our chances showed no skill on (assists for now).
      const props = NBA_CHANCE_WEIGHT[stat] === 0 ? [] : players.filter(p => p.team === g.offense && posGroup(p.position) === group && !p.injury)
        .map(p => ({ p, s: p.stats?.[stat] })).filter(({ s }) => s?.line != null && s.projection > s.line)
        .sort((a, b) => (b.s.projection - b.s.line) / b.s.line - (a.s.projection - a.s.line) / a.s.line).slice(0, MAX_PROPS)
        .map(({ p, s }) => ({ playerId: p.id, name: p.name, team: p.team, label: `Over ${s.line} ${NBA_SHORT[stat]}`, line: s.line, projection: s.projection, chance: s.chance?.side === 'over' ? s.chance.pct : null }));
      candidates.push({ defense: team, offense: g.offense, gameId: g.gameId, start: g.start, area: `${stat} to ${NBA_GROUP[group]}`,
        headline: `${team} allow ${place(d.rank)} ${stat} to ${NBA_GROUP[group]}`, value: `${d.per48} per 48 min`, rank: d.rank, of: d.of, z: r1(z[team] ?? 0), props });
    }
  }
  return pick(candidates);
}

// ---------------------------------------------------------------- NFL

// teams: { TEAM: { pass: { rate, rank, of }, run: { rate, rank, of } } }
// (yards per target / per carry allowed). rows: prop rows for this week.
export function nflVulnerable(rows, teams) {
  const games = new Map();
  for (const r of rows) if (!games.has(r.opponent)) games.set(r.opponent, { offense: r.team, gameId: r.gameId, start: r.kickoff });
  const z = { pass: zScores(Object.fromEntries(Object.entries(teams || {}).map(([t, d]) => [t, d.pass?.rate]))), run: zScores(Object.fromEntries(Object.entries(teams || {}).map(([t, d]) => [t, d.run?.rate]))) };
  const AREA = { pass: { words: 'yards per target', markets: ['receivingYards', 'receptions', 'passingYards'], unit: 'yds per target' }, run: { words: 'yards per carry', markets: ['rushingYards'], unit: 'yds per carry' } };
  const LABEL = { receivingYards: 'rec yds', receptions: 'receptions', passingYards: 'pass yds', rushingYards: 'rush yds' };
  const candidates = [];
  for (const [team, g] of games) for (const kind of ['pass', 'run']) {
    const d = teams?.[team]?.[kind];
    if (!d || d.rank > MAX_RANK) continue;
    const props = rows.filter(r => r.team === g.offense && AREA[kind].markets.includes(r.market) && r.line != null && r.projection > r.line)
      .sort((a, b) => (b.projection - b.line) / b.line - (a.projection - a.line) / a.line);
    const seen = new Set();
    const top = props.filter(r => !seen.has(r.playerId) && seen.add(r.playerId)).slice(0, MAX_PROPS)
      .map(r => ({ playerId: r.playerId, name: r.name, team: r.team, label: `Over ${r.line} ${LABEL[r.market]}`, line: r.line, projection: r.projection, chance: r.pick === 'over' && r.pickChance ? Math.round(r.pickChance * 100) : null }));
    candidates.push({ defense: team, offense: g.offense, gameId: g.gameId, start: g.start, area: kind === 'pass' ? 'the pass' : 'the run',
      headline: `${team} allow ${place(d.rank)} ${AREA[kind].words}`, value: `${d.rate} ${AREA[kind].unit}`, rank: d.rank, of: d.of, z: r1(z[kind][team] ?? 0), props: top });
  }
  return pick(candidates);
}

// Team totals from the play zones store: yards per target and per carry
// allowed, ranked (1st = allows the most).
export function nflTeamDefense(store, { minTargets = 100, minCarries = 60 } = {}) {
  const tot = {};
  for (const game of Object.values(store?.games || {})) for (const [team, d] of Object.entries(game.defense || {})) {
    const t = (tot[team] ||= { tg: 0, ty: 0, c: 0, cy: 0 });
    for (const z of Object.values(d.pass || {})) { t.tg += z[0] || 0; t.ty += z[2] || 0; }
    for (const g of Object.values(d.run || {})) { t.c += g[0] || 0; t.cy += g[1] || 0; }
  }
  const out = {};
  const rank = (key, n, y, min) => {
    const rows = Object.entries(tot).filter(([, t]) => t[n] >= min).map(([team, t]) => ({ team, rate: t[y] / t[n] })).sort((a, b) => b.rate - a.rate);
    rows.forEach((r, i) => { (out[r.team] ||= {})[key] = { rate: r1(r.rate), rank: i + 1, of: rows.length }; });
  };
  rank('pass', 'tg', 'ty', minTargets); rank('run', 'c', 'cy', minCarries);
  return out;
}

// ---------------------------------------------------------------- NHL

// teams: { TEAM: { shotsPerGame: { rate, rank, of }, goalRate: { rate, rank, of } } }
// (shot attempts allowed a game, missed shots included; goals per attempt, as a %). players: board
// skaters with goalProbability and shotsProjection.
export function nhlVulnerable(players, teams) {
  const games = new Map();
  for (const p of players) if (!games.has(p.opponent)) games.set(p.opponent, { offense: p.team, gameId: p.gameId, start: p.start });
  const z = { shotsPerGame: zScores(Object.fromEntries(Object.entries(teams || {}).map(([t, d]) => [t, d.shotsPerGame?.rate]))), goalRate: zScores(Object.fromEntries(Object.entries(teams || {}).map(([t, d]) => [t, d.goalRate?.rate]))) };
  const candidates = [];
  for (const [team, g] of games) for (const kind of ['shotsPerGame', 'goalRate']) {
    const d = teams?.[team]?.[kind];
    if (!d || d.rank > MAX_RANK) continue;
    const mine = players.filter(p => p.team === g.offense);
    const props = kind === 'shotsPerGame'
      ? mine.filter(p => Number(p.shotsProjection) >= 2.5).sort((a, b) => b.shotsProjection - a.shotsProjection).slice(0, MAX_PROPS)
        .map(p => ({ playerId: String(p.playerId), name: p.playerName || p.name, team: p.team, label: 'Shots on goal', line: null, projection: r1(p.shotsProjection), chance: null }))
      : mine.filter(p => Number(p.goalProbability) >= 25).sort((a, b) => b.goalProbability - a.goalProbability).slice(0, MAX_PROPS)
        .map(p => ({ playerId: String(p.playerId), name: p.playerName || p.name, team: p.team, label: 'To score a goal', line: null, projection: null, chance: Math.round(p.goalProbability) }));
    candidates.push({ defense: team, offense: g.offense, gameId: String(g.gameId), start: g.start, area: kind === 'shotsPerGame' ? 'shots' : 'goals',
      headline: kind === 'shotsPerGame' ? `${team} allow ${place(d.rank)} shot attempts` : `${team} allow ${place(d.rank)} goals per shot attempt`,
      value: kind === 'shotsPerGame' ? `${d.rate} shot attempts a game` : `${d.rate}% of attempts go in`, rank: d.rank, of: d.of, z: r1(z[kind][team] ?? 0), props });
  }
  return pick(candidates);
}

// Team totals from the NHL shot zones store.
export function nhlTeamDefense(store, { minGames = 10 } = {}) {
  const tot = {};
  for (const game of Object.values(store?.games || {})) for (const [team, d] of Object.entries(game.defense || {})) {
    const t = (tot[team] ||= { games: 0, shots: 0, goals: 0 });
    t.games++;
    for (const z of Object.values(d)) { t.shots += z[0] || 0; t.goals += z[1] || 0; }
  }
  const out = {};
  const rank = (key, rateOf) => {
    const rows = Object.entries(tot).filter(([, t]) => t.games >= minGames && t.shots).map(([team, t]) => ({ team, rate: rateOf(t) })).sort((a, b) => b.rate - a.rate);
    rows.forEach((r, i) => { (out[r.team] ||= {})[key] = { rate: r1(r.rate), rank: i + 1, of: rows.length }; });
  };
  rank('shotsPerGame', t => t.shots / t.games); rank('goalRate', t => (t.goals / t.shots) * 100);
  return out;
}
