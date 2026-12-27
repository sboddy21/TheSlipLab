// Builds website/data/nfl_cards.json: a scouting card for every player with an
// NFL prop projection (Dec 26 2026). One tab per prop he has. Each tab: the
// projection, line and model chance; his last 10 games against the line; his
// season hit rate and averages; usage (target or carry share); and a case
// for and against built only from these numbers. Plus where he gets the ball
// (receivers: target map; quarterbacks: passing map; running backs: run gaps)
// against how tonight's defense does in each area.
// Inputs: website/data/nfl_props.json, data/nfl/current_usage_games.json and
// data/nfl/play_zones.json. Runs after build_nfl_props.mjs.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { aggregate, PASS_ZONES, RUN_GAPS } from './play_zones.mjs';
import { half } from '../../website/lib/player-number.mjs';
import { nflVulnerable, nflTeamDefense } from '../vulnerable.mjs';

export const MARKETS = { passingYards: 'Passing yards', passingTds: 'Passing TDs', rushingYards: 'Rushing yards', receptions: 'Receptions', receivingYards: 'Receiving yards' };
export const ZONE_NAMES = { shortLeft: 'short left', shortMiddle: 'short middle', shortRight: 'short right', deepLeft: 'deep left', deepMiddle: 'deep middle', deepRight: 'deep right' };
export const GAP_NAMES = { leftEnd: 'left end', leftTackle: 'left tackle', leftGuard: 'left guard', middle: 'up the middle', rightGuard: 'right guard', rightTackle: 'right tackle', rightEnd: 'right end' };
const WORD = { passingYards: 'passing yards', passingTds: 'passing TDs', rushingYards: 'rushing yards', receptions: 'catches', receivingYards: 'receiving yards' };
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '—');
const avg = (games, f) => (games.length ? games.reduce((n, g) => n + (g[f] || 0), 0) / games.length : null);
export const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
export const level = (rank, of) => (rank <= Math.round(of / 3.75) ? 'soft' : rank > of - Math.round(of / 3.75) ? 'tough' : 'average');

// Each player's games this season, newest first, with target and carry share
// of his team's totals that game, and home or road where the play data knows.
export function playerLogs(history, zones) {
  const homeOf = new Map(Object.entries(zones?.games || {}).map(([id, g]) => [id, g.home]));
  const logs = new Map();
  for (const game of history?.games || []) {
    const teamTotals = {};
    for (const p of game.players || []) {
      const t = teamTotals[p.team] || (teamTotals[p.team] = { targets: 0, carries: 0 });
      t.targets += p.targets || 0; t.carries += p.carries || 0;
    }
    const home = homeOf.get(String(game.gameId));
    for (const p of game.players || []) {
      const t = teamTotals[p.team];
      const row = { d: String(game.gameDate || '').slice(0, 10), opp: p.opponent, home: home ? home === p.team : null,
        passingYards: p.passingYards, passingTds: p.passingTds, passAttempts: p.passAttempts, rushingYards: p.rushingYards, carries: p.carries,
        receptions: p.receptions, receivingYards: p.receivingYards, targets: p.targets,
        targetShare: t.targets ? p.targets / t.targets : 0, carryShare: t.carries ? p.carries / t.carries : 0 };
      (logs.get(String(p.playerId)) || logs.set(String(p.playerId), []).get(String(p.playerId))).push(row);
    }
  }
  for (const list of logs.values()) list.sort((a, b) => b.d.localeCompare(a.d));
  return logs;
}

// Where he gets the ball, against tonight's defense in each area.
export function passMap(counts, defense, kind) {
  if (!counts) return null;
  const total = PASS_ZONES.reduce((n, z) => n + counts[z][0], 0);
  if (total < (kind === 'throws' ? 60 : 12)) return null;
  return { kind, total, zones: Object.fromEntries(PASS_ZONES.map(z => {
    const [n, caught, yards] = counts[z], d = defense?.[z];
    return [z, { share: Math.round(n / total * 1000) / 10, catchRate: n ? Math.round(caught / n * 100) : null, perTarget: n ? Math.round(yards / n * 10) / 10 : null,
      oppRate: d?.rate ?? null, rank: d?.rank ?? null, of: d?.of ?? null, level: d ? level(d.rank, d.of) : null }];
  })) };
}
export function runMap(counts, defense) {
  if (!counts) return null;
  const total = RUN_GAPS.reduce((n, g) => n + counts[g][0], 0);
  if (total < 25) return null;
  return { total, gaps: Object.fromEntries(RUN_GAPS.map(g => {
    const [n, yards] = counts[g], d = defense?.[g];
    return [g, { share: Math.round(n / total * 1000) / 10, perCarry: n ? Math.round(yards / n * 10) / 10 : null,
      oppRate: d?.rate ?? null, rank: d?.rank ?? null, of: d?.of ?? null, level: d ? level(d.rank, d.of) : null }];
  })) };
}

export function caseFacts({ market, row, games, opponent, home, pass, run }) {
  const word = WORD[market], line = row.line, facts = [];
  const add = (side, weight, title, text) => facts.push({ side, weight, title, text });
  if (line != null && games.length >= 4) {
    const last = games.slice(0, 10), o = last.filter(g => g[market] > line).length;
    if (o >= Math.ceil(last.length * 0.7)) add('over', o / last.length * 6, `Over in ${o} of his last ${last.length}`, `He's cleared ${line} ${word} in ${o} of his last ${last.length} games.`);
    if (o <= Math.floor(last.length * 0.3)) add('under', (1 - o / last.length) * 6, `Under in ${last.length - o} of his last ${last.length}`, `He's stayed under ${line} ${word} in ${last.length - o} of his last ${last.length} games.`);
  }
  if (games.length >= 6) {
    const season = avg(games, market), last3 = avg(games.slice(0, 3), market);
    if (season > 0 && Math.abs(last3 - season) / season >= 0.2) add(last3 > season ? 'over' : 'under', Math.abs(last3 - season) / season * 5,
      last3 > season ? 'Trending up' : 'Trending down', `${half(last3)} ${word} a game over his last 3, versus ${half(season)} on the season.`);
    const share = market === 'rushingYards' ? 'carryShare' : ['receptions', 'receivingYards'].includes(market) ? 'targetShare' : null;
    if (share) {
      const s = avg(games, share), s3 = avg(games.slice(0, 3), share), what = share === 'carryShare' ? 'carries' : 'targets';
      if (Math.abs(s3 - s) >= 0.05) add(s3 > s ? 'over' : 'under', Math.abs(s3 - s) * 30, s3 > s ? 'Bigger role lately' : 'Smaller role lately',
        `${Math.round(s3 * 100)}% of the team's ${what} over his last 3 games, versus ${Math.round(s * 100)}% on the season.`);
    }
    const venue = games.filter(g => g.home === home);
    const v = avg(venue, market);
    if (home != null && venue.length >= 3 && season > 0 && Math.abs(v - season) / season >= 0.15) {
      const where = home ? 'at home' : 'on the road';
      add(v > season ? 'over' : 'under', Math.abs(v - season) / season * 4, v > season ? `Better ${where}` : `Quieter ${where}`, `${half(v)} ${word} a game ${where}, versus ${half(season)} overall.`);
    }
  }
  const areas = ['receptions', 'receivingYards'].includes(market) || market.startsWith('passing')
    ? pass && Object.entries(pass.zones).map(([k, z]) => ({ k, name: ZONE_NAMES[k], ...z, unit: 'yards per target' }))
    : market === 'rushingYards' && run ? Object.entries(run.gaps).map(([k, z]) => ({ k, name: GAP_NAMES[k], ...z, unit: 'yards per carry' })) : null;
  const top = (areas || []).filter(a => a.rank && a.share >= (market === 'rushingYards' ? 20 : 25)).sort((a, b) => b.share - a.share)[0];
  if (top && top.level !== 'average') {
    const verb = market === 'rushingYards' ? 'runs' : market.startsWith('passing') ? 'throws' : 'targets';
    const soft = top.level === 'soft';
    add(soft ? 'over' : 'under', 1.5, soft ? 'His area is open tonight' : 'Tough area tonight',
      `${Math.round(top.share)}% of his ${verb} go ${top.name}. ${opponent} allows ${f1(top.oppRate)} ${top.unit} there, ${soft ? `${ordinal(top.rank)} most` : `${ordinal(top.of - top.rank + 1)} fewest`} in the league.`);
  }
  if (row.pick && row.pickChance) add(row.pick, 0.5 + (row.pickChance - 0.5) * 4, `Model: ${row.pick} ${Math.round(row.pickChance * 100)}%`, `We project ${half(row.projection)} against a line of ${line}, leaning halfway toward the line.`);
  const pick = side => facts.filter(x => x.side === side).sort((a, b) => b.weight - a.weight).slice(0, 3).map(({ title, text }) => ({ title, text }));
  return { over: pick('over'), under: pick('under') };
}

export function buildCards({ props, history, zones, now = Date.now() }) {
  const logs = playerLogs(history, zones);
  const z = zones ? aggregate(zones) : { players: {}, passDefense: {}, runDefense: {} };
  const byPlayer = new Map();
  for (const row of props?.rows || []) (byPlayer.get(row.playerId) || byPlayer.set(row.playerId, []).get(row.playerId)).push(row);
  const players = [...byPlayer.values()].map(rows => {
    const r0 = rows[0], id = String(r0.playerId), games = logs.get(id) || [], mine = z.players[id];
    const qb = r0.position === 'QB';
    const pass = qb ? passMap(mine?.thrown, z.passDefense[r0.opponent], 'throws') : passMap(mine?.targets, z.passDefense[r0.opponent], 'targets');
    const run = r0.position === 'RB' || (!qb && (mine ? RUN_GAPS.reduce((n, g) => n + mine.runs[g][0], 0) : 0) >= 40) ? runMap(mine?.runs, z.runDefense[r0.opponent]) : null;
    const usage = qb ? null : r0.position === 'RB'
      ? { label: 'Carry share', season: avg(games, 'carryShare'), last3: avg(games.slice(0, 3), 'carryShare') }
      : { label: 'Target share', season: avg(games, 'targetShare'), last3: avg(games.slice(0, 3), 'targetShare') };
    const markets = {};
    for (const row of rows.filter(r => MARKETS[r.market]).sort((a, b) => Object.keys(MARKETS).indexOf(a.market) - Object.keys(MARKETS).indexOf(b.market))) {
      const m = row.market, last10 = games.slice(0, 10).reverse().map(g => ({ d: g.d, opp: g.opp, home: g.home, v: g[m] }));
      const venue = games.filter(g => g.home === r0.home);
      markets[m] = { projection: row.projection, line: row.line, pick: row.pick || null, chance: row.pickChance ? Math.round(row.pickChance * 100) : null,
        last10, last10Over: row.line == null ? null : last10.filter(g => g.v > row.line).length,
        seasonOver: row.line == null || !games.length ? null : { over: games.filter(g => g[m] > row.line).length, games: games.length },
        avg: { season: avg(games, m), last3: avg(games.slice(0, 3), m), venue: venue.length ? avg(venue, m) : null, venueLabel: r0.home ? 'Home' : 'Road' },
        case: caseFacts({ market: m, row, games, opponent: r0.opponent, home: r0.home, pass, run }) };
      for (const k of ['season', 'last3', 'venue']) markets[m].avg[k] = Number.isFinite(markets[m].avg[k]) ? Math.round(markets[m].avg[k] * 10) / 10 : null;
    }
    return { id, name: r0.name, team: r0.team, opponent: r0.opponent, home: r0.home, position: r0.position, gameId: r0.gameId, kickoff: r0.kickoff,
      usage: usage && Number.isFinite(usage.season) ? { label: usage.label, season: Math.round(usage.season * 100), last3: Math.round(usage.last3 * 100) } : null,
      pass, run, markets };
  }).filter(p => Object.keys(p.markets).length);
  return { schemaVersion: 1, sport: 'NFL', week: props?.week ?? null, generatedAt: new Date(now).toISOString(), playGames: Object.keys(zones?.games || {}).length, players,
    vulnerable: nflVulnerable((props?.rows || []).filter(r => Date.parse(r.kickoff) > now), zones ? nflTeamDefense(zones) : {}) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const props = await read(new URL('../../website/data/nfl_props.json', import.meta.url), null);
  if (!props?.rows?.length) { console.log('NFL cards: no props, skipped'); process.exit(0); }
  const cards = buildCards({ props, history: await read(new URL('../../data/nfl/current_usage_games.json', import.meta.url), { games: [] }),
    zones: await read(new URL('../../data/nfl/play_zones.json', import.meta.url), null) });
  const target = new URL('../../website/data/nfl_cards.json', import.meta.url);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(cards)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NFL cards: ${cards.players.length} players, play zones from ${cards.playGames} games, ${cards.players.filter(p => p.pass || p.run).length} with field maps`);
}
