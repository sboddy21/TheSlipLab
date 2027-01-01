// NBA first-basket record (Dec 30 2026). Every chance on the first-basket sheet
// is saved with the best sportsbook price (PropLine: FanDuel, DraftKings) and
// that price's break-even, up to tip-off, then frozen and graded from ESPN's
// play-by-play (data/nba/first_basket_history.json). Owner only for now: the
// public sheet doesn't say "clears break-even" until this record shows it holds up.
// No imports: the Live page loads this file in the browser too.

export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z]/g, '');
const ALIAS = { GSW: 'GS', NYK: 'NY', NOP: 'NO', SAS: 'SA', UTAH: 'UTA', WSH: 'WAS', BRK: 'BKN', PHO: 'PHX', CHO: 'CHA' };
export const teamKey = a => ALIAS[String(a || '').toUpperCase()] || String(a || '').toUpperCase();
export const breakEven = price => (price > 0 ? 100 / (price + 100) : -price / (-price + 100));
const r1 = v => Math.round(v * 10) / 10;
const HOUR = 3600_000;
// Jan 1 2027: confirmed lineups lost every player's history (NBA vs ESPN ids)
// and projected starters used most-starts-ever. Fixed before that night's
// games; games that started earlier are kept, counted apart and labeled.
export const FIXED_AT = '2027-01-01T20:00:00Z';
export const beforeFix = g => Date.parse(g.start) < Date.parse(FIXED_AT);

// Best "scores first" price per player for a game starting at `start`.
export function bestPrices(odds, start) {
  const best = new Map();
  for (const q of odds?.quotes || []) {
    if (q.market !== 'player_first_basket' || q.side !== 'yes' || !Number.isFinite(q.price)) continue;
    if (Math.abs(Date.parse(q.kickoff) - Date.parse(start)) > 2 * HOUR) continue;
    const k = norm(q.player), cur = best.get(k);
    if (!cur || q.price > cur.price) best.set(k, { price: q.price, book: q.book || q.bookKey, quotedAt: q.quotedAt });
  }
  return best;
}

export function snapshotGame(game, odds, now) {
  const prices = bestPrices(odds, game.gameTimeUTC);
  const [away, home] = String(game.matchup || '').split(' @ ');
  return { gameId: String(game.gameId), matchup: game.matchup, away: teamKey(away), home: teamKey(home), start: game.gameTimeUTC, savedAt: new Date(now).toISOString(),
    lineupStatus: game.lineupStatus || null,
    players: [...(game.players || [])].sort((a, b) => b.probability - a.probability).map((p, i) => {
      const best = prices.get(norm(p.player)) || null;
      return { playerId: String(p.playerId), player: p.player, team: p.team, rank: i + 1, chance: r1(p.probabilityPct),
        ...(best ? { price: best.price, book: best.book, breakEven: r1(breakEven(best.price) * 100) } : {}) };
    }), result: null };
}

// history: first_basket_history games ({ date, teams:[{abbreviation}], firstBasketPlayerId, starters:[{playerId, player}] }).
export function gradeGame(g, history) {
  const teams = [g.away, g.home].sort().join('|');
  const h = (history || []).find(x => Math.abs(Date.parse(x.date) - Date.parse(g.start)) < 3 * HOUR && (x.teams || []).map(t => teamKey(t.abbreviation)).sort().join('|') === teams);
  if (!h?.firstBasketPlayerId) return null;
  const scorer = (h.starters || []).find(s => String(s.playerId) === String(h.firstBasketPlayerId));
  const hit = p => String(p.playerId) === String(h.firstBasketPlayerId) || (scorer && norm(p.player) === norm(scorer.player));
  return { scorerId: String(h.firstBasketPlayerId), scorer: scorer?.player || null, hits: g.players.filter(hit).map(p => p.playerId) };
}

export function updateRecord(previous, sheet, odds, history, now = Date.now()) {
  const games = new Map((previous?.games || []).map(g => [g.gameId, g]));
  // Before tip-off a game's snapshot is replaced each refresh (latest chances and prices); after, it's frozen.
  for (const game of sheet?.games || []) {
    if (!(Date.parse(game.gameTimeUTC) > now) || (game.players || []).length !== 10) continue;
    games.set(String(game.gameId), { ...snapshotGame(game, odds, now), date: sheet.date });
  }
  for (const [id, g] of games) {
    if (g.result || !(Date.parse(g.start) + 20 * 60_000 < now)) continue;
    const graded = gradeGame(g, history);
    if (graded) games.set(id, { ...g, result: graded });
    else if (Date.parse(g.start) + 3 * 24 * HOUR < now) games.set(id, { ...g, result: { void: 'no play-by-play found' } });
  }
  const list = [...games.values()].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, 1500);
  return { schemaVersion: 1, sport: 'NBA', market: 'First made field goal', generatedAt: new Date(now).toISOString(), fixedAt: FIXED_AT, games: list,
    summary: { ...summarize(list.filter(g => !beforeFix(g))), before: summarize(list.filter(beforeFix)) } };
}

// Over graded games: how often each chance level hit, and the priced chances
// that cleared break-even, one unit each at the best price.
export function summarize(games) {
  const graded = games.filter(g => g.result && !g.result.void);
  const rows = graded.flatMap(g => g.players.map(p => ({ ...p, hit: g.result.hits.includes(p.playerId) })));
  const cleared = rows.filter(p => p.price != null && p.chance > p.breakEven);
  const units = cleared.reduce((s, p) => s + (p.hit ? p.price / 100 : -1), 0);
  const bins = [[0, 8], [8, 10], [10, 12], [12, 14], [14, 100]].map(([a, b]) => {
    const s = rows.filter(p => p.chance >= a && p.chance < b);
    return { range: `${a}–${b === 100 ? '+' : b}%`, players: s.length, said: s.length ? r1(s.reduce((x, p) => x + p.chance, 0) / s.length) : null, happened: s.length ? r1(100 * s.filter(p => p.hit).length / s.length) : null };
  }).filter(b => b.players);
  return { games: graded.length, topPickHits: graded.filter(g => g.result.hits.includes(g.players[0]?.playerId)).length,
    priced: rows.filter(p => p.price != null).length, cleared: cleared.length, clearedHits: cleared.filter(p => p.hit).length, units: r1(units), bins };
}

// One player's line for the Live page.
export function priceFor(record, gameStart, scorer) {
  for (const g of record?.games || []) {
    if (Math.abs(Date.parse(g.start) - Date.parse(gameStart)) > 2 * HOUR) continue;
    const p = g.players.find(x => (scorer.id && x.playerId === String(scorer.id)) || norm(x.player) === norm(scorer.name));
    if (p) return p.price == null ? null : { price: p.price, book: p.book, breakEven: p.breakEven, cleared: p.chance > p.breakEven };
  }
  return null;
}
