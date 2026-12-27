// Builds website/data/nba_cards.json: a scouting card for every player on the
// NBA page (Dec 26 2026). For each stat: the projection and line, his last 10
// games against the line, season hit rate, averages, and a case for and
// against built only from these numbers. For points and threes: where he
// shoots from and how tonight's defense allows shots from each zone.
// Inputs: nba_page.json, nba_history.json (season game logs),
// nba_availability.json (who is out), data/nba/shot_zones.json.
// Runs after build_nba_page.mjs in the NBA and odds refreshes.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { aggregate, positionDefense, ZONES, ZONE_NAMES } from './shot_zones.mjs';
import { chanceOver, calibratedOver, NBA_CHANCE_WEIGHT } from '../../website/lib/nba-prop-chance.mjs';
import { half } from '../../website/lib/player-number.mjs';
import { nbaVulnerable } from '../vulnerable.mjs';

export const STAT_FIELD = { points: 'pts', rebounds: 'reb', assists: 'ast', threes: 'fg3' };
const STAT_WORD = { points: 'points', rebounds: 'rebounds', assists: 'assists', threes: 'threes' };
// The Discord props model's spreads (scripts/x/markets.mjs). Points has none:
// its chances were never calibrated, so the card shows no points chance.
const DISPERSION = { rebounds: 1.71, assists: 1.58, threes: 1.63 };
const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const f1 = v => (Number.isFinite(v) ? v.toFixed(1) : '—');
const avg = (games, f) => (games.length ? games.reduce((n, g) => n + g[f], 0) / games.length : null);
export const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const lastName = name => String(name).split(' ').filter(w => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w)).pop();

// Soft, average or tough for one zone rank (1st = softest of `of` teams).
export const zoneLevel = (rank, of) => (rank <= Math.round(of / 3.75) ? 'soft' : rank > of - Math.round(of / 3.75) ? 'tough' : 'average');

// His games this season where a teammate didn't play (the teammate has no
// game on that date), from both players' game logs.
export function withoutSplit(games, teammateGames) {
  if (!teammateGames?.length) return [];
  const played = new Set(teammateGames.map(g => g.d));
  const first = teammateGames.at(-1).d;
  return games.filter(g => g.d >= first && !played.has(g.d));
}

// Teammates who are out, grouped when they missed mostly the same games, so
// one stretch isn't counted twice (Dec 26 2026: Irving and Washington were out
// together for the same 7 Dallas games). Each group carries the games he
// played without all of them.
export function outGroups(games, out, history) {
  const sets = out.map(m => ({ mates: [m], games: withoutSplit(games, history.get(m.id)) })).filter(x => x.games.length);
  const groups = [];
  for (const x of sets) {
    const dates = new Set(x.games.map(g => g.d));
    const match = groups.find(g => {
      const shared = g.games.filter(h => dates.has(h.d)).length;
      return shared >= 3 && shared / Math.max(g.games.length, dates.size) >= 0.7;
    });
    if (match) { match.mates.push(...x.mates); match.games = match.games.filter(h => dates.has(h.d)); }
    else groups.push({ mates: [...x.mates], games: [...x.games] });
  }
  return groups;
}

// Facts for the over and the under, strongest first. Each is a short title and
// one sentence, built only from the numbers on the card.
export function caseFacts({ name, stat, projection, line, games, home, opponent, out = [], history, zones, oppZones }) {
  const f = STAT_FIELD[stat], word = STAT_WORD[stat], facts = [];
  const add = (side, weight, title, text) => facts.push({ side, weight, title, text });
  const season = avg(games, f), last5 = avg(games.slice(0, 5), f);
  if (line != null && games.length) {
    const last10 = games.slice(0, 10), o10 = last10.filter(g => g[f] > line).length;
    if (o10 >= 7) add('over', o10 - 5, `Over in ${o10} of his last ${last10.length}`, `He's cleared ${line} ${word} in ${o10} of his last ${last10.length} games.`);
    if (o10 <= 3 && last10.length >= 8) add('under', 5 - o10, `Under in ${last10.length - o10} of his last ${last10.length}`, `He's stayed under ${line} in ${last10.length - o10} of his last ${last10.length} games.`);
    const o = games.filter(g => g[f] > line).length, rate = o / games.length;
    if (games.length >= 8 && rate >= 0.6) add('over', (rate - 0.5) * 12, 'He clears it most nights', `Over ${line} in ${o} of ${games.length} games this season.`);
    if (games.length >= 8 && rate <= 0.4) add('under', (0.5 - rate) * 12, 'It is a big number', `Over ${line} in only ${o} of ${games.length} games this season.`);
  }
  if (games.length >= 10 && season > 0) {
    const change = (last5 - season) / season;
    if (change >= 0.15) add('over', change * 10, 'Hot stretch', `${half(last5)} a game over his last 5, up from ${half(season)} on the season.`);
    if (change <= -0.15) add('under', -change * 10, 'Cooling off', `${half(last5)} a game over his last 5, down from ${half(season)} on the season.`);
    const venue = games.filter(g => g.home === home);
    const v = avg(venue, f);
    if (venue.length >= 5 && v != null && Math.abs(v - season) / season >= 0.1) {
      const better = v > season, where = home ? 'at home' : 'on the road';
      add(better ? 'over' : 'under', Math.abs(v - season) / season * 6, better ? `Better ${where}` : `Quieter ${where}`, `${half(v)} a game ${where} this season, versus ${half(season)} overall.`);
    }
    const vs = games.filter(g => g.opp === opponent);
    const va = avg(vs, f);
    if (vs.length && va != null && Math.abs(va - season) / season >= 0.15) add(va > season ? 'over' : 'under', Math.min(2, vs.length) * Math.abs(va - season) / season * 4,
      va > season ? `Good history with ${opponent}` : `${opponent} has kept him quiet`, `${half(va)} a game in ${vs.length} game${vs.length > 1 ? 's' : ''} against ${opponent} this season.`);
  }
  for (const group of outGroups(games, out, history)) {
    const w = avg(group.games, f);
    if (group.games.length >= 3 && season > 0 && w != null && Math.abs(w - season) >= (stat === 'points' ? 2 : 0.8)) {
      const names = group.mates.map(m => m.name), lasts = group.mates.map(m => lastName(m.name));
      const joined = list => (list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
      add(w > season ? 'over' : 'under', 2 + Math.abs(w - season) / season * 10, `${joined(names)} ${names.length > 1 ? 'are' : 'is'} out`,
        `He averages ${half(w)} ${word} in ${group.games.length} games without ${names.length > 1 ? `${names.length === 2 ? 'both' : 'all of them'}` : lasts[0]} this season, versus ${half(season)} overall.`);
    }
  }
  if (zones && oppZones && (stat === 'points' || stat === 'threes')) {
    const pool = stat === 'threes' ? ['corner3', 'above3'] : ZONES;
    const top = pool.map(z => ({ z, share: zones[z]?.share || 0, opp: oppZones[z] })).filter(x => x.opp && x.share >= (stat === 'threes' ? 8 : 20)).sort((a, b) => b.share - a.share)[0];
    if (top) {
      const level = zoneLevel(top.opp.rank, top.opp.of), where = ZONE_NAMES[top.z].toLowerCase();
      if (level === 'soft') add('over', (top.opp.of / 3.75 - top.opp.rank + 1) * 0.8 + 1, 'His spot is open tonight', `${Math.round(top.share)}% of his shots are ${where}. Teams hit ${Math.round(top.opp.pct)}% there against ${opponent}, ${ordinal(top.opp.rank)} softest in the league.`);
      if (level === 'tough') add('under', (top.opp.rank - top.opp.of + top.opp.of / 3.75) * 0.8 + 1, 'Tough spot tonight', `${Math.round(top.share)}% of his shots are ${where}. Teams hit only ${Math.round(top.opp.pct)}% there against ${opponent}, ${ordinal(top.opp.of - top.opp.rank + 1)} toughest in the league.`);
    }
  }
  if (line != null && projection != null && Math.abs(projection - line) >= 0.3) {
    add(projection > line ? 'over' : 'under', 0.5, projection > line ? 'Our projection is over' : 'Our projection is under', `We project ${half(projection)} against a line of ${line}.`);
  }
  const pick = side => facts.filter(x => x.side === side).sort((a, b) => b.weight - a.weight).slice(0, 3).map(({ title, text }) => ({ title, text }));
  return { over: pick('over'), under: pick('under') };
}

// "He is out. Who picks up the slack?" For each regular who is out tonight,
// the teammate playing tonight whose average rose the most in games without
// him: games both played versus games he missed (after his first game). Small
// samples, and other players may have missed the same games, so this is shown
// as context only: our Dec 2026 test found that adding these splits to the
// projections made them less accurate.
export const IMPACT_MIN = { points: 2, rebounds: 1.2, assists: 1.2, threes: 0.6 };
export const IMPACT_GAMES = 5; // games with him and without him; 3 let 1.3 -> 9.3 noise through
export function outImpact({ outByTeam, logs, players, limit = 8 }) {
  const tonight = new Map();
  for (const p of players) (tonight.get(p.team) || tonight.set(p.team, []).get(p.team)).push(p);
  const out = {};
  for (const [stat, f] of Object.entries(STAT_FIELD)) {
    const rows = [];
    for (const [team, missing] of outByTeam) {
      for (const m of missing) {
        const mateGames = logs.get(m.id) || [];
        if (!mateGames.length) continue;
        const played = new Set(mateGames.map(g => g.d)), first = mateGames.at(-1).d;
        let best = null;
        for (const p of tonight.get(team) || []) {
          if (p.id === m.id || !p.stats?.[stat]) continue;
          const games = logs.get(p.id) || [];
          const without = games.filter(g => g.d >= first && !played.has(g.d)), withHim = games.filter(g => played.has(g.d));
          if (without.length < IMPACT_GAMES || withHim.length < IMPACT_GAMES) continue;
          const a = avg(withHim, f), b = avg(without, f), gain = b - a;
          if (gain >= IMPACT_MIN[stat] && (!best || gain > best.gain)) best = { out: { id: m.id, name: m.name, team }, player: { id: p.id, name: p.name, team: p.team, opponent: p.opponent },
            with: r1(a), without: r1(b), gain: r1(gain), gamesWithout: without.length, gamesWith: withHim.length };
        }
        if (best) rows.push(best);
      }
    }
    // One row per player: his biggest jump (Booker showed up twice when two
    // Phoenix guards were out).
    const seen = new Set();
    out[stat] = rows.sort((x, y) => y.gain - x.gain).filter(r => !seen.has(r.player.id) && seen.add(r.player.id)).slice(0, limit);
  }
  return out;
}

// "What if he sits?" / "He's out: the team without him" (X posts). For each
// regular (18+ minutes, 5+ games) who is out or day-to-day tonight: his
// teammates playing tonight, their averages in games with him and without him
// (5+ games each), most minutes first. Context only, like outImpact.
export function sitsImpact({ availability, logs, players }) {
  const tonight = new Map();
  for (const p of players) (tonight.get(p.team) || tonight.set(p.team, []).get(p.team)).push(p);
  const out = [];
  for (const a of availability?.players || []) {
    const status = a.unavailable ? 'out' : /DAY_TO_DAY|QUESTION|DOUBT/i.test(a.availabilityStatus || '') ? 'doubtful' : null;
    const mine = logs.get(String(a.playerId)) || [];
    if (!status || mine.length < 5 || avg(mine, 'min') < 18) continue;
    const played = new Set(mine.map(g => g.d)), first = mine.at(-1).d;
    const rows = [];
    let without = 0;
    for (const p of tonight.get(a.team) || []) {
      if (p.id === String(a.playerId)) continue;
      const games = logs.get(p.id) || [];
      const wo = games.filter(g => g.d >= first && !played.has(g.d)), wi = games.filter(g => played.has(g.d));
      if (wo.length < IMPACT_GAMES || wi.length < IMPACT_GAMES) continue;
      without = Math.max(without, wo.length);
      rows.push({ id: p.id, name: p.name, minutes: p.minutes, gamesWith: wi.length, gamesWithout: wo.length,
        ...Object.fromEntries(Object.entries(STAT_FIELD).map(([stat, f]) => [stat, [r1(avg(wi, f)), r1(avg(wo, f))]])), min: [r1(avg(wi, 'min')), r1(avg(wo, 'min'))] });
    }
    if (rows.length >= 3) out.push({ player: { id: String(a.playerId), name: a.player, team: a.team, status, minutes: r1(avg(mine, 'min')) }, gamesWithout: without, rows: rows.sort((x, y) => (y.minutes || 0) - (x.minutes || 0)).slice(0, 5) });
  }
  return out.sort((x, y) => y.player.minutes - x.player.minutes);
}

export function buildCards({ page, history, availability, shots, now = Date.now() }) {
  const logs = new Map((history?.players || []).map(p => [String(p.playerId), p.seasonGames || []]));
  const outByTeam = new Map();
  for (const p of availability?.players || []) {
    if (!p.unavailable) continue;
    const games = logs.get(String(p.playerId)) || [];
    const minutes = avg(games, 'min');
    if (games.length >= 5 && minutes >= 18) (outByTeam.get(p.team) || outByTeam.set(p.team, []).get(p.team)).push({ id: String(p.playerId), name: p.player, minutes: r1(minutes) });
  }
  const zoneData = shots ? aggregate(shots) : { teams: {}, players: {} };
  const players = (page?.players || []).map(p => {
    const games = logs.get(p.id) || [];
    const shooter = zoneData.players[p.id], opp = zoneData.teams[p.opponent];
    const zones = shooter && opp ? Object.fromEntries(ZONES.map(z => [z, { share: shooter.zones[z].share, pct: shooter.zones[z].pct,
      oppPct: opp.zones[z]?.pct ?? null, rank: opp.zones[z]?.rank ?? null, of: opp.zones[z]?.of ?? null, level: opp.zones[z] ? zoneLevel(opp.zones[z].rank, opp.zones[z].of) : null }])) : null;
    const out = (outByTeam.get(p.team) || []).filter(m => m.id !== p.id).sort((a, b) => b.minutes - a.minutes);
    const stats = {};
    for (const [stat, s] of Object.entries(p.stats || {})) {
      const f = STAT_FIELD[stat];
      const last10 = games.slice(0, 10).reverse().map(g => ({ d: g.d, opp: g.opp, home: g.home, v: g[f] }));
      const venue = games.filter(g => g.home === p.home);
      // Shown chance: pulled toward 50% by how well this stat's chances have held up
      // (website/lib/nba-prop-chance.mjs). None for a stat with no skill yet.
      const chance = s.line != null && DISPERSION[stat] && NBA_CHANCE_WEIGHT[stat] !== 0 && s.projection != null ? calibratedOver(stat, chanceOver(s.line, s.projection, DISPERSION[stat])) : null;
      stats[stat] = {
        projection: s.projection, line: s.line,
        chance: chance === null ? null : { side: chance >= 0.5 ? 'over' : 'under', pct: Math.round(Math.max(chance, 1 - chance) * 100) },
        last10, last10Over: s.line == null ? null : last10.filter(g => g.v > s.line).length,
        seasonOver: s.line == null || !games.length ? null : { over: games.filter(g => g[f] > s.line).length, games: games.length },
        avg: { season: r1(avg(games, f)) ?? s.season, last5: r1(avg(games.slice(0, 5), f)) ?? s.last5, venue: r1(avg(venue, f)), venueLabel: p.home ? 'Home' : 'Road' },
        case: caseFacts({ name: p.name, stat, projection: s.projection, line: s.line, games, home: p.home, opponent: p.opponent, out, history: logs, zones: shooter?.zones, oppZones: opp?.zones })
      };
    }
    return { id: p.id, name: p.name, team: p.team, opponent: p.opponent, home: p.home, start: p.start, gameId: p.gameId, position: p.position,
      injury: p.injury, minutes: p.minutes, out: out.slice(0, 4).map(m => m.name), zones, zoneShots: shooter?.shots || 0, stats };
  });
  const impact = outImpact({ outByTeam, logs, players: page?.players || [] });
  const sits = sitsImpact({ availability, logs, players: page?.players || [] });
  const defenseByPosition = shots ? positionDefense(shots) : {};
  return { schemaVersion: 1, sport: 'NBA', date: page?.date, season: page?.season, generatedAt: new Date(now).toISOString(), outImpact: impact, sits,
    defenseByPosition, vulnerable: nbaVulnerable(players, defenseByPosition), availabilityAt: availability?.generatedAt || null,
    projectionsAt: page?.projectionsAt || null, shotGames: Object.keys(shots?.games || {}).length, players };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const page = await read(new URL('nba_page.json', data), null);
  if (!page?.players?.length) { console.log('NBA cards: no page players, skipped'); process.exit(0); }
  const cards = buildCards({ page, history: await read(new URL('nba_history.json', data), {}), availability: await read(new URL('nba_availability.json', data), {}),
    shots: await read(new URL('../../data/nba/shot_zones.json', import.meta.url), null) });
  const target = new URL('nba_cards.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(cards)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NBA cards: ${cards.players.length} players, shot zones from ${cards.shotGames} games, ${cards.players.filter(p => p.zones).length} with zone matchups`);
}
