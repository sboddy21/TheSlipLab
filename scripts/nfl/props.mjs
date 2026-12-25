// NFL player props: passing yards, rushing yards, receptions, passing TDs and
// receiving yards. Pure functions; scripts/nfl/build_nfl_props.mjs does the I/O.
//
// Projection: the player's season average per game. Recent-form blends and
// matchup tweaks were tested on this season's games and did worse, so they're
// left out (same finding as the receiving-yards board).
// Chance of going over a line: yardage as a normal curve whose spread grows
// with the projection (and whose middle sits a bit below the average for
// rushing and receiving, which are lopsided: a few huge games pull the average
// up); receptions as a slightly spread-out count; passing TDs as a plain count.
// The spreads were fitted on this season's games, half fitted and half checked.
//
// Chances lean toward the sportsbook line (nfl-props-2, Dec 25 2026): a season
// average knows nothing about a backup QB, weather or a changed role, and a
// big gap from the line usually means the book knows something. The chance is
// figured from line + lineWeight × (projection − line). The weight starts at
// 0.5 and is refitted from the graded archive once it holds MIN_FIT_ROWS
// picks with lines (half fitted, half checked; kept only if it does better).

export const PROPS_MODEL = {
  version: 'nfl-props-2',
  lineWeight: 0.5,
  yards: {
    passingYards: { spread: 0.36, shift: 0 },
    rushingYards: { spread: 0.60, shift: -0.12 },
    receivingYards: { spread: 0.80, shift: -0.15 }
  },
  counts: { receptions: 1.3, passingTds: 1.0 }
};

export const MARKETS = {
  passingYards: { label: 'Passing yards', short: 'pass yds', provider: 'player_pass_yds' },
  rushingYards: { label: 'Rushing yards', short: 'rush yds', provider: 'player_rush_yds' },
  receptions: { label: 'Receptions', short: 'receptions', provider: 'player_receptions' },
  passingTds: { label: 'Passing TDs', short: 'pass TDs', provider: 'player_pass_tds' },
  receivingYards: { label: 'Receiving yards', short: 'rec yds', provider: 'player_reception_yds' }
};
export const BY_PROVIDER = Object.fromEntries(Object.entries(MARKETS).map(([key, m]) => [m.provider, key]));

const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (v, d = 1) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
const erf = x => { // Abramowitz-Stegun 7.1.26
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
};
const normalAbove = (x, mean, sd) => 0.5 * (1 - erf((x - mean) / (sd * Math.SQRT2)));

function countAbove(line, mean, d) {
  const k = Math.floor(line);
  if (k < 0) return 1;
  mean = Math.max(mean, 0.05);
  let cdf = 0;
  if (d <= 1.02) { let t = Math.exp(-mean); for (let i = 0; i <= k; i++) { if (i) t *= mean / i; cdf += t; } }
  else { const r = mean / (d - 1), p = r / (r + mean); let t = Math.pow(p, r); for (let i = 0; i <= k; i++) { if (i) t *= ((r + i - 1) / i) * (1 - p); cdf += t; } }
  return Math.min(1, Math.max(0, 1 - cdf));
}

// Chance the stat finishes over `line`, given the projection.
export function overChance(market, line, projection) {
  if (line === null || projection === null || projection <= 0) return null;
  const y = PROPS_MODEL.yards[market];
  if (y) return normalAbove(line, projection * (1 + y.shift), y.spread * projection);
  return countAbove(line, projection, PROPS_MODEL.counts[market]);
}

export const leanTowardLine = (projection, line, weight) => (line === null || projection === null ? projection : line + weight * (projection - line));

export const MIN_FIT_ROWS = 300;
const logLoss = (rows, w) => {
  let sum = 0;
  for (const r of rows) {
    const q = Math.min(0.999, Math.max(0.001, overChance(r.market, r.line, leanTowardLine(r.projection, r.line, w))));
    sum -= r.actual > r.line ? Math.log(q) : Math.log(1 - q);
  }
  return sum / rows.length;
};
// Refits the line weight from graded picks: fit on the older half, check on
// the newer half. Keeps the default unless the fitted weight does better.
export function fitLineWeight(archive = [], fallback = PROPS_MODEL.lineWeight, minRows = MIN_FIT_ROWS) {
  const rows = archive.filter(r => r.line !== null && r.projection > 0 && Number.isFinite(r.actual) && r.actual !== r.line && MARKETS[r.market])
    .sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
  if (rows.length < minRows) return { weight: fallback, rows: rows.length, fitted: false };
  const half = Math.floor(rows.length / 2), train = rows.slice(0, half), test = rows.slice(half);
  let best = fallback, bestLoss = Infinity;
  for (let w = 0; w <= 1.0001; w += 0.1) { const l = logLoss(train, w); if (l < bestLoss) { bestLoss = l; best = Math.round(w * 10) / 10; } }
  const better = logLoss(test, best) < logLoss(test, fallback);
  return { weight: better ? best : fallback, rows: rows.length, fitted: better, testLogLoss: +logLoss(test, better ? best : fallback).toFixed(4) };
}

import { SIT_OUT } from './game-status.mjs';

// Who gets a projection in each market (season per-game numbers, 3+ games).
export function eligible(market, role) {
  const u = role.currentSeasonUsage, s = u?.seasonPerGame;
  if (!s || Number(u.games || 0) < 3) return false;
  const pos = role.position, starter = role.depth?.rank === 1;
  if (market === 'passingYards' || market === 'passingTds') return pos === 'QB' && starter && num(s.passingYards) >= 150;
  if (market === 'rushingYards') return (pos === 'RB' || pos === 'QB') && num(s.rushingYards) >= 25 && (pos === 'QB' ? starter : true);
  if (market === 'receptions') return ['WR', 'TE', 'RB'].includes(pos) && num(s.receptions) >= 2.5;
  if (market === 'receivingYards') return ['WR', 'TE', 'RB'].includes(pos) && num(s.receivingYards) >= 25;
  return false;
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z0-9]/g, '');

// Sportsbook lines from the odds catalog (odds_nfl.json): for each player and
// market, the line most books are on, with the typical over and under prices.
export function consensusLines(catalog, now = Date.now()) {
  const groups = new Map();
  for (const q of catalog?.quotes || []) {
    const market = BY_PROVIDER[q.market];
    if (q.provider !== 'PropLine' || !market || !q.player || !['over', 'under'].includes(q.side) || num(q.line) === null) continue;
    if (Date.parse(q.kickoff) <= now) continue;
    const key = `${norm(q.player)}|${market}`;
    if (!groups.has(key)) groups.set(key, { player: q.player, market, kickoff: q.kickoff, home: q.home, away: q.away, quotes: [] });
    groups.get(key).quotes.push(q);
  }
  const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
  const out = new Map();
  for (const [key, g] of groups) {
    const books = new Map();
    for (const q of g.quotes) { const k = `${q.bookKey}|${q.line}`; if (!books.has(k)) books.set(k, { line: Number(q.line), book: q.bookKey }); books.get(k)[q.side] = Number(q.price); }
    const paired = [...books.values()].filter(b => b.over != null && b.under != null);
    if (!paired.length) continue;
    const counts = new Map();
    for (const b of paired) counts.set(b.line, (counts.get(b.line) || 0) + 1);
    const top = Math.max(...counts.values());
    const line = median([...counts].filter(([, c]) => c === top).map(([l]) => l));
    const at = paired.filter(b => b.line === line);
    out.set(key, { line, over: median(at.map(b => b.over)), under: median(at.map(b => b.under)), books: at.length, kickoff: g.kickoff });
  }
  return out;
}

export const lineKey = (name, market) => `${norm(name)}|${market}`;

// Today's rows: every eligible player and market, with the line and chances
// when a sportsbook has one.
export function propRows({ roles, assignments, practice, lines, games, now = Date.now(), lineWeight = PROPS_MODEL.lineWeight, statuses = new Map() }) {
  const assign = new Map((assignments || []).map(a => [String(a.playerId), a]));
  const status = new Map((practice?.players || []).map(p => [String(p.playerId), p]));
  const gameById = new Map((games || []).map(g => [String(g.gameId), g]));
  const rows = [];
  for (const role of roles?.roles || []) {
    const a = assign.get(String(role.playerId)), p = status.get(String(role.playerId));
    const game = a && gameById.get(String(a.gameId));
    const espn = statuses.get(String(role.playerId)) || '';
    if (!role.currentSeasonUsage || !a || !game || p?.activeRosterGate === false || p?.gameStatus === 'out' || SIT_OUT.test(espn)) continue;
    const s = role.currentSeasonUsage.seasonPerGame || {}, l3 = role.currentSeasonUsage.last3PerGame || {};
    for (const market of Object.keys(MARKETS)) {
      if (!eligible(market, role)) continue;
      const projection = round(num(s[market]), market === 'receptions' || market === 'passingTds' ? 2 : 1);
      const ln = lines?.get(lineKey(role.playerName, market)) || null;
      const leaned = ln ? round(leanTowardLine(projection, ln.line, lineWeight), 2) : null;
      const over = ln ? overChance(market, ln.line, leaned) : null;
      rows.push({
        id: `${a.gameId}:${role.playerId}:${market}`, market, playerId: String(role.playerId), name: role.playerName, team: role.team,
        opponent: a.opponent, home: a.homeAway === 'home', position: role.position, gameId: String(a.gameId), kickoff: game.kickoffUTC,
        projection, seasonAvg: projection, last3Avg: round(num(l3[market]), 1), games: Number(role.currentSeasonUsage.games),
        limited: p?.gameStatus === 'uncertain' || /^questionable/i.test(espn),
        line: ln?.line ?? null, overPrice: ln?.over ?? null, underPrice: ln?.under ?? null, books: ln?.books ?? 0,
        chanceProjection: leaned, overChance: over === null ? null : round(over, 3),
        pick: over === null ? null : over >= 0.5 ? 'over' : 'under',
        pickChance: over === null ? null : round(Math.max(over, 1 - over), 3)
      });
    }
  }
  return rows;
}

// Locks each row's numbers at kickoff (the last values seen before it), then
// grades from the box score: the over/under pick against the line, and the
// projection's miss. Players who didn't play are void; players who played
// without a stat line (from ESPN's game roster) are graded as 0.
export function updateArchive(previous = [], rows, history, now = Date.now(), keepDays = 150, played = new Map()) {
  const archive = new Map(previous.map(r => [r.id, r]));
  for (const r of rows) {
    if (Date.parse(r.kickoff) <= now) continue;
    archive.set(r.id, { id: r.id, market: r.market, playerId: r.playerId, name: r.name, team: r.team, gameId: r.gameId, kickoff: r.kickoff,
      projection: r.projection, line: r.line, pick: r.pick, pickChance: r.pickChance, overChance: r.overChance, result: null });
  }
  const actual = new Map();
  const finished = new Set();
  for (const g of history?.games || []) { finished.add(String(g.gameId)); for (const p of g.players || []) actual.set(`${g.gameId}:${p.playerId}`, p); }
  for (const r of archive.values()) {
    if (Date.parse(r.kickoff) > now) continue;
    // A void from before the game roster was checked gets one more look.
    const recheck = r.result === 'void' && !r.rosterChecked && played.has(r.gameId);
    if (r.result !== null && !recheck) continue;
    if (played.has(r.gameId)) r.rosterChecked = true;
    if (recheck) r.result = null;
    let stats = actual.get(`${r.gameId}:${r.playerId}`);
    // Played but no stat line (no catches, no carries): that's a 0, not a void.
    if (!stats && finished.has(r.gameId) && played.get(r.gameId)?.played.has(String(r.playerId))) stats = { [r.market]: 0 };
    if (stats) {
      const v = num(stats[r.market]);
      r.actual = v;
      if (r.line === null || r.pick === null) r.result = 'no_line';
      else r.result = v === r.line ? 'push' : (v > r.line ? 'over' : 'under') === r.pick ? 'hit' : 'miss';
    } else if (recheck || finished.has(r.gameId) || now - Date.parse(r.kickoff) > 5 * 864e5) r.result = 'void';
  }
  return [...archive.values()].filter(r => now - Date.parse(r.kickoff) < keepDays * 864e5).sort((a, b) => Date.parse(b.kickoff) - Date.parse(a.kickoff));
}

export function propsRecord(archive) {
  const out = {};
  for (const market of Object.keys(MARKETS)) {
    const rows = archive.filter(r => r.market === market);
    const picks = rows.filter(r => r.result === 'hit' || r.result === 'miss');
    const projected = rows.filter(r => r.actual !== undefined && r.actual !== null && ['hit', 'miss', 'push', 'no_line'].includes(r.result));
    out[market] = {
      graded: picks.length, hits: picks.filter(r => r.result === 'hit').length,
      expected: Math.round(picks.reduce((s, r) => s + (r.pickChance || 0), 0) * 10) / 10,
      projections: projected.length,
      typicalMiss: projected.length ? round(projected.reduce((s, r) => s + Math.abs(r.projection - r.actual), 0) / projected.length, market === 'receptions' || market === 'passingTds' ? 2 : 1) : null
    };
  }
  return out;
}
