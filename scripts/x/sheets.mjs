// More X posts (Dec 26 2026), in the style the owner asked for: cheat sheets,
// matchup sheets, lotto parlays, first basket and "what if he sits". Built only
// from the site's own data; pure functions, timed by scripts/x/run.mjs.
//
// Wording rules (owner, Dec 26 2026): naming the book with the best price is
// fine; no "edge", "value" or "beats the price" wording. Chances are our
// model's; lines and prices are the books' (PropLine). Lotto tickets say they
// are long shots and are graded the next morning like everything else.
import { easternDate, easternParts, inPregameWindow, shortDate, xLength } from './posts.mjs';
import { posGroup } from '../nba/shot_zones.mjs';
import { half } from '../../website/lib/player-number.mjs';
import { NBA_POSTING } from '../../website/lib/nba-prop-chance.mjs';
import { TILES, ordinal as nth } from '../../website/lib/nhl-heat.mjs';
import { TILES as NBA_TILES } from '../../website/lib/nba-heat.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
const f1 = v => Number(v).toFixed(1);
export const americanText = n => (n > 0 ? `+${n}` : String(n));
const STAT_LABEL = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists', threes: 'Threes' };
const STAT_SHORT = { points: 'pts', rebounds: 'reb', assists: 'ast', threes: 'threes' };
export const BOOKS_SHORT = { DraftKings: 'DK', FanDuel: 'FD', BetMGM: 'MGM', BetRivers: 'BetRivers', Fanatics: 'Fanatics', Pinnacle: 'Pinnacle' };
const timeET = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(' ', '\u00a0') + '\u00a0ET';
export function longDate(date) {
  const d = new Date(`${date}T12:00:00Z`), n = d.getUTCDate();
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return `${d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })} ${n}${suffix}`;
}
const weekday = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const dayIndex = date => Math.floor(Date.parse(`${date}T12:00:00Z`) / 86_400_000);
const place = n => (n === 1 ? 'most' : `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}-most`);

// ------------------------------------------------------------- shared NBA

// Today's NBA games that haven't started, and the first start.
export function nbaSlate(page, now) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now)) return null;
  const games = (page.games || []).filter(g => Date.parse(g.start) > now && Number(g.status) !== 2 && Number(g.status) !== 3);
  if (!games.length) return null;
  return { games, ids: new Set(games.map(g => String(g.id))), first: Math.min(...games.map(g => Date.parse(g.start))) };
}
const cardsReady = (cards, page, now) => cards?.sport === 'NBA' && cards.date === page?.date && now - Date.parse(cards.generatedAt) <= 3 * HOUR;

// Book prices for one player, stat and line: { over: [{book, price, decimal}], under: [...] }.
export function priceIndex(lines) {
  const out = new Map();
  for (const l of lines?.lines || []) {
    const key = `${l.gameId}:${l.playerId}:${l.market}:${l.line}`;
    const q = out.get(key) || out.set(key, { over: [], under: [] }).get(key);
    if (Number.isFinite(l.overOdds)) q.over.push({ book: l.book, price: l.overOdds, decimal: l.overDecimalOdds });
    if (Number.isFinite(l.underOdds)) q.under.push({ book: l.book, price: l.underOdds, decimal: l.underDecimalOdds });
  }
  return out;
}
const bestPrice = (index, p, stat, line, side) => {
  const list = index.get(`${p.gameId}:${p.id}:${stat}:${line}`)?.[side] || [];
  return list.length ? list.reduce((a, b) => (b.decimal > a.decimal ? b : a)) : null;
};
const linesFresh = (lines, page, now) => lines?.date === page?.date && now - Date.parse(lines.fetchedAt) <= 4 * HOUR;

// Every priced side on tonight's board: our chance (rebounds, assists, threes)
// or projection gap (points), the line and the best price for that side.
export function nbaRows(cards, page, lines, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !cardsReady(cards, page, now) || !linesFresh(lines, page, now)) return [];
  const index = priceIndex(lines), rows = [];
  for (const p of cards.players || []) {
    if (!slate.ids.has(String(p.gameId)) || p.injury) continue;
    for (const [stat, s] of Object.entries(p.stats || {})) {
      if (s.line == null || s.projection == null) continue;
      const side = s.chance ? s.chance.side : s.projection > s.line ? 'over' : 'under';
      const best = bestPrice(index, p, stat, s.line, side);
      if (!best) continue;
      rows.push({ player: p, stat, side, line: s.line, projection: s.projection, pct: s.chance?.pct ?? null, gap: Math.abs(s.projection - s.line), best, last10: s.last10Over, start: p.start });
    }
  }
  return rows;
}
const sideText = (side, line) => `${side === 'over' ? 'Over' : 'Under'} ${line}`;

// ------------------------------------------------------------- NBA cheat sheet

// Morning sheet by stat: the board's strongest sides with the best price.
// Points has no calibrated chance, so it ranks by the gap to the line.
export const CHEAT_OPEN = 330 * MIN, CHEAT_CLOSE = 120 * MIN;
// Chances are calibrated (pulled toward 50%) since Dec 27, so the bar is 55%.
const MIN_PCT = 55, MIN_GAP = 2.5;
export function nbaCheatSheet(cards, page, lines, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !inPregameWindow(slate.first, now, CHEAT_OPEN, CHEAT_CLOSE)) return null;
  const rows = nbaRows(cards, page, lines, now);
  const sections = [];
  for (const stat of ['points', 'rebounds', 'assists', 'threes']) {
    const picks = rows.filter(r => r.stat === stat && (r.pct !== null ? r.pct >= MIN_PCT : r.gap >= MIN_GAP))
      .sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0) || b.gap - a.gap).slice(0, stat === 'points' ? 3 : 4);
    if (picks.length) sections.push({ stat, picks });
  }
  const total = sections.reduce((n, s) => n + s.picks.length, 0);
  if (total < 6) return null;
  const tag = r => `${sideText(r.side, r.line)} ${STAT_SHORT[r.stat]} · ${r.best.book} ${americanText(r.best.price)}`;
  const top = sections.flatMap(s => s.picks).filter(r => r.pct !== null).sort((a, b) => b.pct - a.pct).slice(0, 3);
  return {
    id: `nba-cheat:${page.date}`, sport: 'NBA', kind: 'sheet', date: page.date, closesAt: slate.first - CHEAT_CLOSE,
    text: `${longDate(page.date)} NBA Cheat Sheet 🏀\n\n${top.map(r => `${r.player.name} ${tag(r)} (${r.pct}%)`).join('\n')}\n\n${total} rows in the image, each with the book pricing it best.\n\n#NBA`,
    image: { kind: 'sheet', sport: 'NBA', title: 'NBA Cheat Sheet', subtitle: `${weekday(page.date)} · ${shortDate(page.date)}`,
      sections: sections.map(s => ({ heading: STAT_LABEL[s.stat], lines: s.picks.map(r => ({ team: r.player.team, text: `${r.player.name} (${sideText(r.side, r.line)} · ${r.best.book} ${americanText(r.best.price)})`, right: r.pct !== null ? `${r.pct}%` : `our ${half(r.projection)}` })) })),
      footer: '% = our chance it hits. Points show our projection. Book = best price we found. Lines move.' }
  };
}

// ------------------------------------------------------------- Board Bites

// Four rows of one stat from the first games of the day, our number beside
// each line. The stat rotates by day.
export const BITES_OPEN = 180 * MIN, BITES_CLOSE = 40 * MIN;
const BITE_GAP = { points: 2, rebounds: 0.8, assists: 0.8, threes: 0.4 };
export function nbaBoardBites(cards, page, lines, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !inPregameWindow(slate.first, now, BITES_OPEN, BITES_CLOSE)) return null;
  const stat = ['rebounds', 'assists', 'threes', 'points'][dayIndex(page.date) % 4];
  const early = new Set(slate.games.filter(g => Date.parse(g.start) - slate.first <= 90 * MIN).map(g => String(g.id)));
  const rows = nbaRows(cards, page, lines, now).filter(r => r.stat === stat && early.has(String(r.player.gameId)) && r.gap >= BITE_GAP[stat])
    .sort((a, b) => b.gap - a.gap).slice(0, 4);
  if (rows.length < 3) return null;
  const line = r => `${r.player.name} (${sideText(r.side, r.line)} ${STAT_SHORT[stat]})`;
  return {
    id: `nba-bites:${page.date}`, sport: 'NBA', kind: 'sheet', date: page.date, closesAt: slate.first - BITES_CLOSE,
    text: `Board Bites · NBA ${STAT_LABEL[stat]}, early games (${longDate(page.date)})\n\n${rows.length} rows from today's NBA sheet, our number next to each line. First tip ${timeET(new Date(slate.first).toISOString())}.\n\n#NBA`,
    image: { kind: 'sheet', sport: 'NBA', title: 'Board Bites', subtitle: `NBA ${STAT_LABEL[stat]} · early games · ${shortDate(page.date)}`,
      sections: [{ heading: STAT_LABEL[stat], lines: rows.map(r => ({ text: line(r), team: r.player.team, right: `our ${half(r.projection)}` })) }],
      footer: "Every row is on today's sheet. Our number = the board's projection." }
  };
}

// ------------------------------------------------------------- Last 10

export const LAST10_OPEN = 420 * MIN, LAST10_CLOSE = 150 * MIN;
export function nbaLastTen(cards, page, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !cardsReady(cards, page, now) || !inPregameWindow(slate.first, now, LAST10_OPEN, LAST10_CLOSE)) return null;
  const stat = ['assists', 'threes', 'points', 'rebounds'][dayIndex(page.date) % 4];
  const rows = (cards.players || []).filter(p => slate.ids.has(String(p.gameId)) && !p.injury)
    .map(p => ({ p, s: p.stats?.[stat] })).filter(({ s }) => s?.line != null && s.last10?.length === 10 && s.last10Over >= 7)
    .sort((a, b) => b.s.last10Over - a.s.last10Over || b.s.projection - a.s.projection).slice(0, 5);
  if (rows.length < 3) return null;
  const line = ({ p, s }) => `${p.name} Over ${s.line} ${STAT_SHORT[stat]}: ${s.last10Over} of last 10`;
  return {
    id: `nba-last10:${page.date}`, sport: 'NBA', kind: 'sheet', date: page.date, closesAt: slate.first - LAST10_CLOSE,
    text: `Last 10 · NBA ${STAT_LABEL[stat]} (${longDate(page.date)})\n\nHow often each player on today's NBA sheet cleared today's line in his last 10 games.\n\n#NBA`,
    image: { kind: 'sheet', sport: 'NBA', title: `Last 10: ${STAT_LABEL[stat]}`, subtitle: `NBA · ${shortDate(page.date)}`,
      sections: [{ heading: `NBA ${STAT_LABEL[stat]}`, lines: rows.map(r => ({ text: `${r.p.name} (Over ${r.s.line} ${STAT_SHORT[stat]} · ${line(r).split(': ').pop()})`, right: `${r.s.last10Over}/10`, team: r.p.team })) }],
      footer: "Last 10 games at today's line. History, not a promise." }
  };
}

// ------------------------------------------------------------- Defense sheet

// What each defense gives up to guards, forwards and centers (per 48 minutes,
// season to date), for every game today: the spots where it ranks top 5 in
// the league in what it allows, and tonight's players at that spot.
export const DEFENSE_OPEN = 480 * MIN, DEFENSE_CLOSE = 180 * MIN;
const POS_NAME = { G: 'Guards', F: 'Forwards', C: 'Centers' };
export function nbaDefenseSheet(cards, page, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !cardsReady(cards, page, now) || !inPregameWindow(slate.first, now, DEFENSE_OPEN, DEFENSE_CLOSE)) return null;
  const dbp = cards.defenseByPosition || {};
  if (Object.keys(dbp).length < 20) return null;
  const players = (cards.players || []).filter(p => slate.ids.has(String(p.gameId)) && !p.injury);
  const blocks = [];
  for (const g of [...slate.games].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const parts = [];
    for (const [defense, offense] of [[g.away.abbreviation, g.home.abbreviation], [g.home.abbreviation, g.away.abbreviation]]) {
      const lines = [];
      for (const group of ['G', 'F', 'C']) {
        const soft = Object.entries(dbp[defense]?.[group] || {}).filter(([, v]) => v.rank <= 5).sort((a, b) => a[1].rank - b[1].rank).slice(0, 2);
        const who = players.filter(p => p.team === offense && posGroup(p.position) === group).sort((a, b) => (b.minutes || 0) - (a.minutes || 0)).slice(0, 2);
        if (!soft.length || !who.length) continue;
        lines.push({ text: `${POS_NAME[group]}: ${soft.map(([stat, v]) => `${place(v.rank)} ${stat} (${f1(v.per48)})`).join(', ')}: ${who.map(p => p.name).join(', ')}` });
      }
      if (lines.length) parts.push({ sub: `${defense} defense allows`, lines });
    }
    if (parts.length) blocks.push({ heading: `${g.away.abbreviation} @ ${g.home.abbreviation} · ${timeET(g.start)}`, parts });
  }
  if (blocks.length < 2) return null;
  const chunks = [];
  for (let i = 0; i < blocks.length && chunks.length < 4; i += 3) chunks.push(blocks.slice(i, i + 3));
  return {
    id: `nba-defense:${page.date}`, sport: 'NBA', kind: 'sheet', date: page.date, closesAt: slate.first - DEFENSE_CLOSE,
    text: `${longDate(page.date)} NBA Defense Sheet: what defenses give up by position, ${blocks.length} game${blocks.length > 1 ? 's' : ''}\n\n#NBA`,
    image: chunks.map((c, i) => ({ kind: 'sheet', sport: 'NBA', title: 'NBA Defense Sheet',
      subtitle: `${shortDate(page.date)}${chunks.length > 1 ? ` · ${i + 1} of ${chunks.length}` : ''} · per 48 min by position`, sections: c.flatMap(b => [{ heading: b.heading, lines: [] }, ...b.parts.map(p => ({ sub: p.sub, lines: p.lines }))]),
      footer: '"Most" = allows the most in the league. Players = tonight\'s top minutes at that spot.' }))
  };
}

// ------------------------------------------------------------- What if he sits

export const SITS_OPEN = 330 * MIN, SITS_CLOSE = 90 * MIN;
export function nbaSits(cards, page, now) {
  const slate = nbaSlate(page, now);
  if (!slate || !cardsReady(cards, page, now) || !inPregameWindow(slate.first, now, SITS_OPEN, SITS_CLOSE)) return null;
  if (cards.availabilityAt && !(now - Date.parse(cards.availabilityAt) <= 8 * HOUR)) return null;
  const playing = new Set(slate.games.flatMap(g => [g.home.abbreviation, g.away.abbreviation]));
  const pick = (cards.sits || []).find(s => playing.has(s.player.team) && s.rows.length >= 3);
  if (!pick) return null;
  const g = slate.games.find(x => x.home.abbreviation === pick.player.team || x.away.abbreviation === pick.player.team);
  const teamName = (g.home.abbreviation === pick.player.team ? g.home.name : g.away.name).split(' ').pop();
  const out = pick.player.status === 'out', name = pick.player.name;
  const title = out ? `${name} is out: ${teamName} without him` : `What if ${name} sits?`;
  const lead = out ? `${name} is OUT. ${teamName} without him this season:` : `${name} is listed day-to-day. ${teamName} without him this season:`;
  const lines = pick.rows.slice(0, 2).map(r => `${r.name} averages ${half(r.points[1])} points in ${r.gamesWithout} games without him, ${half(r.points[0])} in ${r.gamesWith} with.`);
  return {
    id: `nba-sits:${page.date}`, sport: 'NBA', kind: 'context', date: page.date, closesAt: slate.first - SITS_CLOSE,
    text: `${lead}\n\n${lines.join('\n')}\n\nContext, not picks. #NBA`,
    image: { kind: 'arrows', title, subtitle: `NBA · ${shortDate(page.date)}`,
      rows: pick.rows.map(r => ({ name: r.name, meta: `REB ${half(r.rebounds[0])}→${half(r.rebounds[1])} · AST ${half(r.assists[0])}→${half(r.assists[1])}`, from: r.points[0], to: r.points[1], values: [`${r.gamesWithout} games`, 'without'] })),
      footer: 'Points a game with him, then without him, this season. Small samples: context, not picks.' }
  };
}

// ------------------------------------------------------------- Lotto parlays

// Long-shot tickets from tonight's sides with the highest chances (rebounds,
// assists, threes: the stats with calibrated chances). Every leg is priced at
// one book, the book with the most legs and then the best payout, so the
// ticket can actually be placed there. Numbered; graded next morning.
export const PARLAY_WINDOWS = [{ open: 240 * MIN, close: 45 * MIN }, { open: 200 * MIN, close: 30 * MIN }];
// Legs only from stats the bot posts (NBA_POSTING: rebounds since Dec 27), at a
// calibrated 55%+.
const LEG_PCT = 55, MIN_LEGS = 4, MAX_LEGS = 6;
export function buildTicket(rows) {
  // Every book that prices each leg at our line.
  const books = new Set(rows.flatMap(r => r.prices.map(q => q.book)));
  let best = null;
  for (const book of books) {
    const legs = rows.map(r => ({ ...r, quote: r.prices.find(q => q.book === book) })).filter(r => r.quote).sort((a, b) => b.pct - a.pct).slice(0, MAX_LEGS);
    if (legs.length < MIN_LEGS) continue;
    const decimal = legs.reduce((d, l) => d * l.quote.decimal, 1);
    if (!best || legs.length > best.legs.length || (legs.length === best.legs.length && decimal > best.decimal)) best = { book, legs, decimal };
  }
  if (!best) return null;
  const american = Math.round((best.decimal - 1) * 100);
  return { ...best, american, chance: best.legs.reduce((c, l) => c * l.pct / 100, 1) };
}
export function nbaParlays(cards, page, lines, ledger, now) {
  const slate = nbaSlate(page, now);
  if (!slate) return [];
  const index = priceIndex(lines);
  const pool = nbaRows(cards, page, lines, now).filter(r => NBA_POSTING[r.stat] && r.pct !== null && r.pct >= LEG_PCT)
    .map(r => ({ ...r, prices: index.get(`${r.player.gameId}:${r.player.id}:${r.stat}:${r.line}`)?.[r.side] || [] }));
  const count = (ledger?.posts || []).filter(p => p.kind === 'parlay').length;
  const out = [];
  // Ticket 1: one stat (the one with the most strong sides). Ticket 2: mixed, other players.
  const byStat = ['assists', 'rebounds', 'threes'].map(stat => ({ stat, rows: pool.filter(r => r.stat === stat) })).sort((a, b) => b.rows.length - a.rows.length);
  const oneEach = rows => { const seen = new Set(); return rows.sort((a, b) => b.pct - a.pct).filter(r => !seen.has(r.player.id) && seen.add(r.player.id)); };
  const t1 = buildTicket(oneEach(byStat[0]?.rows || []));
  const used = new Set((t1?.legs || []).map(l => l.player.id));
  // A mixed ticket needs two stats that the bot posts.
  const t2 = new Set(pool.map(r => r.stat)).size >= 2 ? buildTicket(oneEach(pool.filter(r => !used.has(r.player.id)))) : null;
  const already = new Set((ledger?.posts || []).filter(p => p.kind === 'parlay' && p.date === page.date).map(p => p.id));
  [[t1, `${STAT_LABEL[byStat[0]?.stat]} Parlay`], [t2, 'Mixed Parlay']].forEach(([t, theme], i) => {
    const w = PARLAY_WINDOWS[i], id = `nba-parlay:${page.date}:${i + 1}`;
    if (!t || !inPregameWindow(slate.first, now, w.open, w.close)) return;
    const number = count + 1 + (i === 1 && !already.has(`nba-parlay:${page.date}:1`) && t1 ? 1 : 0);
    const legText = l => `${l.player.name} ${sideText(l.side, l.line)} ${STAT_SHORT[l.stat]}`;
    // Long names: last names, then fewer legs in the text (all of them are in the image).
    const pay = `$10 to $${Math.round(10 * t.decimal).toLocaleString('en-US')}`;
    const body = legs => `🚨 ${theme}\n\n${legs}\n\nBest book: ${t.book}\nOdds: ${americanText(t.american)}\n${pay}\n\nLotto ticket #${number}. Long shot, small stake.`;
    const lastName = n => String(n).split(' ').filter(w => !/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(w)).pop();
    let text = body(t.legs.map(legText).join('\n'));
    if (xLength(text) > 280) text = body(t.legs.map(l => legText({ ...l, player: { name: lastName(l.player.name) } })).join('\n'));
    for (let n = t.legs.length - 1; xLength(text) > 280 && n >= 2; n--) text = body(`${t.legs.slice(0, n).map(l => legText({ ...l, player: { name: lastName(l.player.name) } })).join('\n')}\n+${t.legs.length - n} more in the image`);
    out.push({
      id, sport: 'NBA', kind: 'parlay', date: page.date, closesAt: slate.first - w.close, number, book: t.book, american: t.american,
      legs: t.legs.map(l => ({ playerId: l.player.id, name: l.player.name, stat: l.stat, side: l.side, line: l.line, price: l.quote.price })),
      text,
      image: { kind: 'ticket', sport: 'NBA', title: theme, number, subtitle: `${weekday(page.date).slice(0, 3)} · ${shortDate(page.date)}`,
        legs: t.legs.map(l => ({ name: l.player.name, meta: `${l.player.team} vs ${l.player.opponent} · ${timeET(l.player.start)}`, pick: `${sideText(l.side, l.line)} ${STAT_SHORT[l.stat]}`, price: americanText(l.quote.price), pct: l.pct })),
        book: t.book, odds: americanText(t.american), payout: `$10 → $${Math.round(10 * t.decimal).toLocaleString('en-US')}`,
        footer: `${t.book} prices as posted · lines move · 21+ · play responsibly` }
    });
  });
  return out;
}

// Next-morning grade of yesterday's tickets, one post for all of them.
export function nbaParlayRecap(tickets, history) {
  if (!tickets?.length) return null;
  const date = tickets[0].date, best = new Map();
  const rank = { graded: 3, dnp: 2, pending: 1 };
  for (const r of history?.snapshots || []) {
    if (r.date !== date) continue;
    const had = best.get(String(r.playerId));
    if (!had || (rank[r.status] || 0) > (rank[had.status] || 0)) best.set(String(r.playerId), r);
  }
  const graded = [];
  for (const t of tickets) {
    const legs = t.legs.map(l => {
      const r = best.get(String(l.playerId));
      if (!r || r.status === 'pending') return { ...l, result: undefined };
      if (r.status === 'dnp') return { ...l, result: null };
      const v = Number(r.actual?.[l.stat]);
      return { ...l, actual: v, result: l.side === 'over' ? v > l.line : v < l.line };
    });
    if (legs.some(l => l.result === undefined)) return null;
    graded.push({ ...t, legs, hits: legs.filter(l => l.result === true).length, won: legs.every(l => l.result !== false) });
  }
  const line = t => `Ticket #${t.number} (${t.legs.length} legs, ${americanText(t.american)}): ${t.hits} of ${t.legs.length} hit${t.won ? ', CASHED ✅' : ''}`;
  return {
    id: `nba-parlay-recap:${date}`, sport: 'NBA', kind: 'recap', date, quote: graded[0].tweetId,
    text: `Last night's lotto tickets, graded\n\n${graded.map(line).join('\n')}\n\nEvery ticket gets graded, misses included. #NBA`,
    image: graded.map(t => ({ kind: 'ticket', sport: 'NBA', title: `Ticket #${t.number}, graded`, number: t.number, subtitle: shortDate(date),
      legs: t.legs.map(l => ({ name: l.name, meta: l.result === null ? 'Did not play' : `Finished with ${l.actual}`, pick: `${sideText(l.side, l.line)} ${STAT_SHORT[l.stat]}`, price: americanText(l.price), result: l.result })),
      book: t.book, odds: americanText(t.american), payout: t.won ? 'CASHED' : `${t.hits} of ${t.legs.length} legs`, footer: 'Every ticket graded the next morning, misses included.' }))
  };
}

// ------------------------------------------------------------- First basket

// From the site's first-basket model (nba_first_basket.json): who wins the
// tip and the three likeliest first baskets in each game. Only while the
// model passes its own test against picking at random.
export const BASKET_OPEN = 240 * MIN, BASKET_CLOSE = 75 * MIN;
export function nbaFirstBasket(fb, page, now) {
  const slate = nbaSlate(page, now);
  if (!slate || fb?.date !== page.date || !(now - Date.parse(fb.generatedAt) <= 4 * HOUR) || !fb.validation?.beatsUniformBaseline) return null;
  if (!inPregameWindow(slate.first, now, BASKET_OPEN, BASKET_CLOSE)) return null;
  const games = (fb.games || []).filter(g => Date.parse(g.gameTimeUTC) > now && g.players?.length === 10).sort((a, b) => Date.parse(a.gameTimeUTC) - Date.parse(b.gameTimeUTC));
  if (games.length < 2) return null;
  const blocks = games.map(g => {
    const [away, home] = g.matchup.split(' @ ');
    const tip = team => Math.round(100 * (g.players.find(p => p.team === team)?.factors?.openingPossessionRate ?? 0.5));
    const top = g.players.slice(0, 3);
    return { heading: `${g.matchup} · ${timeET(g.gameTimeUTC)}`, lines: [
      { text: `Tip: ${away} ${tip(away)}% · ${home} ${tip(home)}%${g.lineupStatus === 'CONFIRMED' ? '' : ' · projected starters'}`, dim: true },
      ...top.map(p => ({ text: p.player, team: p.team, right: `${Math.round(p.probabilityPct)}%` }))] };
  });
  const leaders = games.flatMap(g => g.players.slice(0, 1)).sort((a, b) => b.probabilityPct - a.probabilityPct).slice(0, 3);
  const chunks = [];
  for (let i = 0; i < blocks.length && chunks.length < 4; i += 4) chunks.push(blocks.slice(i, i + 4));
  return {
    id: `nba-first-basket:${page.date}`, sport: 'NBA', kind: 'sheet', date: page.date, closesAt: slate.first - BASKET_CLOSE,
    text: `${longDate(page.date)} NBA First Basket Cheatsheet\n\n${leaders.map(p => `${p.player} (${p.team}) ${Math.round(p.probabilityPct)}%`).join('\n')}\n\nWho wins the tip and who scores first, every game. Chances, not plays.\n\n#NBA`,
    image: chunks.map((c, i) => ({ kind: 'sheet', sport: 'NBA', title: 'First Basket',
      subtitle: `Who wins the tip · ${shortDate(page.date)}${chunks.length > 1 ? ` · ${i + 1} of ${chunks.length}` : ''}`, sections: c,
      footer: '% = our chance to score the first basket, from tip and first-shot history.' }))
  };
}

// ------------------------------------------------------------- NHL top goal guys

export const GOALS_OPEN = 240 * MIN, GOALS_CLOSE = 75 * MIN;
export function nhlTopGoals(board, now) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !(now - Date.parse(board.generatedAt) <= 3 * HOUR)) return null;
  const upcoming = (board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now);
  if (!upcoming.length) return null;
  const first = Math.min(...upcoming.map(g => Date.parse(g.startTimeUTC)));
  if (!inPregameWindow(first, now, GOALS_OPEN, GOALS_CLOSE)) return null;
  const ids = new Set(upcoming.map(g => String(g.gameId)));
  const rows = (board.players || []).filter(p => ids.has(String(p.gameId)) && Number.isFinite(Number(p.goalProbability)))
    .sort((a, b) => b.goalProbability - a.goalProbability).slice(0, 15);
  if (rows.length < 8) return null;
  const top = rows[0], name = p => p.playerName || p.name;
  return {
    id: `nhl-top-goals:${board.date}`, sport: 'NHL', kind: 'sheet', date: board.date, closesAt: first - GOALS_CLOSE,
    text: `${name(top)} has a ${Math.round(top.goalProbability)}% chance to score a goal, the best on the board.\n\n🚨 Our top ${rows.length} in the NHL, ${weekday(board.date)}.\n\n#NHL`,
    image: { kind: 'sheet', sport: 'NHL', title: 'Top Goal Guys', subtitle: `NHL · ${weekday(board.date)} · ${shortDate(board.date)}`,
      sections: [{ heading: 'Anytime goal', lines: rows.map(p => ({ text: `${name(p)} · ${p.team} vs ${p.opponent}`, right: `${Math.round(p.goalProbability)}%` })) }],
      footer: '% = our chance he scores a goal tonight.' }
  };
}

// ------------------------------------------------------------- Standout plays

// Single plays that stand out on tonight's board (owner, Dec 26 2026: "if the
// bot sees something that looks really good, post it"), sent to Discord as
// they show up. A standout is a side our numbers rate unusually high:
//   NBA, stats the bot posts (rebounds since Dec 27): our calibrated chance 58%+
//   (about a raw 68%) at a book price no shorter than -200, with at least one reason on the scouting card for that side.
//   NHL: a 45%+ chance to score a goal.
// At most 5 NBA and 2 NHL a day, best first, each until 30 minutes before its
// game. Every one is graded the next morning, misses included.
export const STANDOUT = { pct: 58, minDecimal: 1.5, nba: 5, nhl: 2, goal: 45, open: 360 * MIN, close: 30 * MIN };
const reasonsFor = (cards, r) => cards.players.find(p => p.id === r.player.id)?.stats?.[r.stat]?.case?.[r.side] || [];
export function standouts({ cards, page, lines, board, ledger, now }) {
  const out = [];
  const postedToday = date => (ledger?.posts || []).filter(p => p.kind === 'standout' && p.date === date);
  const live = start => { const t = Date.parse(start) - now; return t <= STANDOUT.open && t >= STANDOUT.close && easternParts(now).minutes >= 7.5 * 60; };
  if (page?.date) {
    const rows = nbaRows(cards, page, lines, now).filter(r => NBA_POSTING[r.stat] && r.pct !== null && r.pct >= STANDOUT.pct && r.best.decimal >= STANDOUT.minDecimal && live(r.start))
      .map(r => ({ ...r, reasons: reasonsFor(cards, r) })).filter(r => r.reasons.length)
      .sort((a, b) => b.pct - a.pct);
    const room = STANDOUT.nba - postedToday(page.date).filter(p => p.sport === 'NBA').length;
    const seen = new Set();
    for (const r of rows) {
      if (out.length >= room || seen.has(r.player.id)) continue;
      seen.add(r.player.id);
      const pick = `${sideText(r.side, r.line)} ${STAT_LABEL[r.stat].toLowerCase()}`;
      out.push({
        id: `standout:NBA:${page.date}:${r.player.id}:${r.stat}`, sport: 'NBA', kind: 'standout', date: page.date, closesAt: Date.parse(r.start) - STANDOUT.close,
        pick: { playerId: r.player.id, gameId: r.player.gameId, name: r.player.name, stat: r.stat, side: r.side, line: r.line, book: r.best.book, price: r.best.price, pct: r.pct },
        text: `⭐ Standout play\n\n${r.player.name} ${pick} (${r.best.book} ${americanText(r.best.price)})\nOur chance: ${r.pct}%\n\nWhy: ${r.reasons[0].text}\n\n${r.player.team} vs ${r.player.opponent}, ${timeET(r.start)}. Graded tomorrow.\n\n#NBA`,
        image: { kind: 'sheet', title: `Standout: ${r.player.name}`, subtitle: `NBA · ${r.player.team} vs ${r.player.opponent} · ${timeET(r.start)}`,
          sections: [{ heading: pick, lines: [{ text: `Best price: ${r.best.book} ${americanText(r.best.price)}`, right: `${r.pct}%`, big: true }, { text: `Our projection ${half(r.projection)} · last 10: ${r.last10 ?? '—'} of 10 over ${r.line}`, dim: true }] },
            { heading: 'Why it stands out', lines: r.reasons.map(x => ({ text: `${x.title}: ${x.text}` })) }],
          footer: '% = our chance it hits. Every standout is graded the next morning, misses included.' }
      });
    }
  }
  if (board?.sport === 'NHL' && board.date === easternDate(now) && now - Date.parse(board.generatedAt) <= 3 * HOUR) {
    const games = new Map((board.games || []).filter(g => g.state === 'FUT' && live(g.startTimeUTC)).map(g => [String(g.gameId), g]));
    const room = STANDOUT.nhl - postedToday(board.date).filter(p => p.sport === 'NHL').length;
    const rows = (board.players || []).filter(p => games.has(String(p.gameId)) && Number(p.goalProbability) >= STANDOUT.goal).sort((a, b) => b.goalProbability - a.goalProbability).slice(0, Math.max(0, room));
    for (const p of rows) {
      const g = games.get(String(p.gameId)), name = p.playerName || p.name, pct = Math.round(p.goalProbability);
      const facts = [p.season?.goals != null && `${p.season.goals} goals in ${p.season.games} games this season`, p.shotsProjection != null && `${half(p.shotsProjection)} projected shots on goal tonight`].filter(Boolean);
      out.push({
        id: `standout:NHL:${board.date}:${p.playerId}`, sport: 'NHL', kind: 'standout', date: board.date, closesAt: Date.parse(g.startTimeUTC) - STANDOUT.close,
        pick: { playerId: String(p.playerId), gameId: String(p.gameId), name, stat: 'goal', side: 'over', line: 0.5, pct },
        text: `⭐ Standout play\n\n${name} to score a goal\nOur chance: ${pct}%\n\n${facts.join('. ')}.\n\n${p.team} vs ${p.opponent}, ${timeET(g.startTimeUTC)}. Graded tomorrow.\n\n#NHL`,
        image: { kind: 'sheet', title: `Standout: ${name}`, subtitle: `NHL · ${p.team} vs ${p.opponent} · ${timeET(g.startTimeUTC)}`,
          sections: [{ heading: 'Anytime goal', lines: [{ text: `${name} to score a goal`, right: `${pct}%`, big: true }, ...facts.map(t => ({ text: t, dim: true }))] }],
          footer: '% = our chance he scores. Every standout is graded the next morning, misses included.' }
      });
    }
  }
  return out;
}

// One morning post grading the day's standouts. Waits until all are settled.
export function standoutRecap(posted, nbaHistory, nhlResults) {
  if (!posted?.length) return null;
  const date = posted[0].date, rank = { graded: 3, dnp: 2, pending: 1 }, nba = new Map();
  for (const r of nbaHistory?.snapshots || []) {
    if (r.date !== date) continue;
    const had = nba.get(String(r.playerId));
    if (!had || (rank[r.status] || 0) > (rank[had.status] || 0)) nba.set(String(r.playerId), r);
  }
  const nhl = new Map((nhlResults?.snapshots || []).map(r => [`${r.gameId}:${r.playerId}`, r]));
  const rows = posted.map(p => {
    const k = p.pick;
    if (p.sport === 'NHL') {
      const r = nhl.get(`${k.gameId}:${k.playerId}`);
      if (!r || (r.status !== 'graded' && r.status !== 'void')) return { ...k, result: undefined };
      return { ...k, result: r.status === 'void' ? null : r.actual?.scored === 1, actual: r.actual?.scored === 1 ? 'Scored' : 'No goal' };
    }
    const r = nba.get(String(k.playerId));
    if (!r || r.status === 'pending') return { ...k, result: undefined };
    if (r.status === 'dnp') return { ...k, result: null, actual: 'Did not play' };
    const v = Number(r.actual?.[k.stat]);
    return { ...k, result: k.side === 'over' ? v > k.line : v < k.line, actual: `Finished with ${v}` };
  });
  if (rows.some(r => r.result === undefined)) return null;
  const done = rows.filter(r => r.result !== null), hits = done.filter(r => r.result).length;
  if (!done.length) return null;
  const label = r => (r.stat === 'goal' ? `${r.name} to score` : `${r.name} ${sideText(r.side, r.line)} ${STAT_SHORT[r.stat]}`);
  return {
    id: `standout-recap:${date}`, sport: 'ALL', kind: 'recap', date,
    text: `Yesterday's standout plays: ${hits}-${done.length - hits}\n\n${rows.map(r => `${r.result === null ? '➖' : r.result ? '✅' : '❌'} ${label(r)}`).join('\n')}\n\nEvery standout gets graded, misses included.`,
    image: { kind: 'sheet', title: `Standout plays, graded: ${hits}-${done.length - hits}`, subtitle: shortDate(date),
      sections: [{ heading: 'Yesterday', lines: rows.map(r => ({ text: `${label(r)} · ${r.actual}`, right: r.result === null ? 'void' : r.result ? 'HIT' : 'MISS', tone: r.result === null ? 'dim' : r.result ? undefined : 'bad' })) }],
      footer: 'Every standout is graded the next morning, misses included.' }
  };
}

// ------------------------------------------------------ Most vulnerable defense

// One post per sport on game day (owner, Dec 27 2026): the defenses playing
// today that give up the most in one area, and the props on the other side our
// numbers already back on their own (scripts/vulnerable.mjs). Context, not a
// pick: the book line already prices the matchup in.
export const VULN_OPEN = 300 * MIN, VULN_CLOSE = 60 * MIN;
const VULN_FRESH = { NBA: 3 * HOUR, NHL: 4 * HOUR, NFL: 26 * HOUR };
export function vulnerablePost(sport, cards, now) {
  if (cards?.sport !== sport || !(now - Date.parse(cards.generatedAt) <= VULN_FRESH[sport])) return null;
  const today = easternDate(now);
  if (sport !== 'NFL' && cards.date !== today) return null;
  const entries = (cards.vulnerable || []).filter(v => v.start && Date.parse(v.start) > now && easternDate(Date.parse(v.start)) === today);
  if (!entries.length) return null;
  const first = Math.min(...entries.map(v => Date.parse(v.start)));
  if (!inPregameWindow(first, now, VULN_OPEN, VULN_CLOSE)) return null;
  const top = entries[0];
  const right = p => (p.chance != null ? `${p.chance}%` : p.projection != null ? `proj ${half(p.projection)}` : '');
  const backed = top.props.length
    ? `\n\nOur numbers already like: ${top.props.map(p => `${p.name} ${p.label.replace(/^Over /, 'o')}`).join(', ')}`
    : '';
  return {
    id: `vulnerable:${sport}:${today}`, sport, kind: 'sheet', date: today, closesAt: first - VULN_CLOSE,
    text: `🎯 Most vulnerable defense, ${sport}: ${top.headline} (${top.value}). ${top.offense} gets them ${sport === 'NFL' ? weekday(today) : 'tonight'}.${backed}\n\n#${sport}`,
    image: { kind: 'sheet', sport, title: 'Most Vulnerable D', subtitle: `${sport} · ${weekday(today)} · ${shortDate(today)}`,
      sections: entries.map(v => ({ heading: `${v.defense} D · ${v.area}`, sub: `${v.rank === 1 ? 'Most' : `${place(v.rank)}`} allowed · ${v.value} · vs ${v.offense} ${timeET(v.start)}`,
        lines: v.props.length ? v.props.map(p => ({ text: `${p.name} · ${p.label}`, right: right(p), team: p.team })) : [{ text: 'No props our numbers back tonight' }] })),
      footer: 'Players = ones our projection already has over. Context, not a pick: the line prices the matchup in.' }
  };
}

// ------------------------------------------------------------- player cards

// Tall player cards, four to a post (owner, Dec 29 2026; render kind 'player').
// NBA: tonight's strongest rebound sides by our calibrated chance, each with
// its last 10 games against the line and the best prices (main line plus two
// alternate lines when the books post them). NHL: the most likely goal scorers
// with the matchup. No letter grades: the chance is the number.
export const PLAYERS_OPEN = 300 * MIN, PLAYERS_CLOSE = 75 * MIN;
const STAT_WORD = { points: 'points', rebounds: 'rebounds', assists: 'assists', threes: 'threes' };
const cap = s => s[0].toUpperCase() + s.slice(1);
const lastName = name => { const p = String(name).split(' '); return p.length > 2 && /^(Jr\.?|Sr\.?|II|III|IV)$/i.test(p.at(-1)) ? p.slice(-2).join(' ') : p.at(-1); };
const matchupText = (team, opp, home, start) => `${team} ${home === false ? '@' : 'vs'} ${opp}${start ? ` · ${timeET(start)}` : ''}`;

// Best price for each line a player has on one side, nearest lines first.
export function lineLadder(lines, p, stat, side, mainLine) {
  const by = new Map();
  for (const l of lines?.lines || []) {
    if (String(l.gameId) !== String(p.gameId) || String(l.playerId) !== String(p.id) || l.market !== stat) continue;
    const price = side === 'over' ? l.overOdds : l.underOdds, dec = side === 'over' ? l.overDecimalOdds : l.underDecimalOdds;
    if (!Number.isFinite(price)) continue;
    const had = by.get(l.line);
    if (!had || dec > had.decimal) by.set(l.line, { line: l.line, book: l.book, price, decimal: dec });
  }
  const main = by.get(mainLine);
  const alts = [...by.values()].filter(x => x.line !== mainLine && (side === 'over' ? x.line > mainLine : x.line < mainLine))
    .sort((a, b) => Math.abs(a.line - mainLine) - Math.abs(b.line - mainLine)).slice(0, 2);
  return main ? [main, ...alts] : alts;
}

// The NBA shot-chart card (Dec 30 2026), when tonight's charts are built (nba_heat.json):
// the pick and our chance on the left, his shot chart, percentile tiles.
const NBA_ZONE_WORD = { rim: 'at the rim', paint: 'in the paint', mid: 'from mid-range', corner3: 'from the corners', above3: 'from above-the-break three' };
export function nbaHeatImage(r, heat) {
  const h = heat?.players?.[r.player.id];
  if (!h) return null;
  const p = r.player, s = p.stats[r.stat];
  const top = Object.entries(p.zones || {}).filter(([, z]) => z?.rank && z.oppPct != null && z.share >= 20).sort((a, b) => b[1].share - a[1].share)[0];
  const note = top ? (() => { const [k, z] = top, soft = z.rank <= z.of / 2;
    return `Tonight vs ${p.opponent}: ${Math.round(z.share)}% of his shots come ${NBA_ZONE_WORD[k]}. Teams make ${f1(z.oppPct)}% there against ${p.opponent}, ${nth(soft ? z.rank : z.of - z.rank + 1)} ${soft ? 'highest' : 'lowest'} in the league.`; })() : null;
  const hit = g => (r.side === 'over' ? g.v > r.line : g.v < r.line);
  return { kind: 'heat', sport: 'NBA', team: p.team, name: p.name, meta: `${p.position ? `${p.position} · ` : ''}${p.team} · this season`,
    game: `Tonight: ${matchupText(p.team, p.opponent, p.home, p.start)}`,
    box: { label: `${cap(r.side)} ${r.line} ${STAT_WORD[r.stat]}`, value: `${Math.round(r.pct)}%`, sub: `Our chance · projection ${half(r.projection)}` },
    last10Label: `LAST ${Math.min(10, s.last10.length)} · ${STAT_SHORT[r.stat].toUpperCase()} VS ${r.line}`, last10: s.last10.slice(-10).map(g => g.v), hits: s.last10.slice(-10).map(hit),
    heat: h.heat, shots: h.shots, mapSub: `${h.shots} shots vs. the league average · red = more often`,
    tilesTitle: 'PERCENTILES · NBA PLAYERS', tiles: NBA_TILES.map(([k, label, fmt]) => ({ label, value: fmt(h.values[k]), pct: h.pct[k] })),
    season: [['GP', h.season.gp], ['PTS', h.season.pts], ['REB', h.season.reb], ['AST', h.season.ast]], note,
    fine: `Percentiles among ${heat.pool} players with 15+ games and 20+ minutes. Chance: our model, saved before tip-off.` };
}

export function nbaPlayerCards(cards, page, lines, now, heat = null) {
  const slate = nbaSlate(page, now);
  if (!slate || !inPregameWindow(slate.first, now, PLAYERS_OPEN, PLAYERS_CLOSE)) return null;
  const seen = new Set();
  const rows = nbaRows(cards, page, lines, now)
    .filter(r => r.pct !== null && r.pct >= MIN_PCT && NBA_POSTING[r.stat] && (r.player.stats[r.stat].last10 || []).length >= 5)
    .sort((a, b) => b.pct - a.pct).filter(r => !seen.has(r.player.id) && seen.add(r.player.id)).slice(0, 4);
  if (rows.length < 2) return null;
  const stats = [...new Set(rows.map(r => r.stat))];
  const what = stats.length === 1 ? STAT_WORD[stats[0]].replace(/s$/, '') : 'prop';
  const maps = heat?.sport === 'NBA' && heat.date === page.date ? heat : null;
  const image = rows.map(r => {
    const chart = maps && nbaHeatImage(r, maps);
    if (chart) return chart;
    const s = r.player.stats[r.stat], n = s.last10.length, over = s.last10.filter(g => g.v > r.line).length;
    const hit = r.side === 'over' ? over : n - over;
    return { kind: 'player', sport: 'NBA', team: r.player.team, name: r.player.name, subtitle: `NBA · ${shortDate(page.date)}`,
      game: matchupText(r.player.team, r.player.opponent, r.player.home, r.player.start),
      pick: `${cap(r.side)} ${r.line} ${STAT_WORD[r.stat]}`, say: `Our model projects him for ${half(r.projection)} ${STAT_WORD[r.stat]}.`,
      numbers: [[String(half(r.projection)), 'Projection'], [`${Math.round(r.pct)}%`, 'Our chance'], [`${hit}/${n}`, `${cap(r.side)} in last ${n}`]],
      last10: s.last10.map(g => ({ v: g.v, opp: g.opp })), line: r.line, side: r.side, rowsTitle: 'Best prices',
      rows: lineLadder(lines, r.player, r.stat, r.side, r.line).map(x => ({ label: `${cap(r.side)} ${x.line} ${STAT_SHORT[r.stat]}`, book: x.book, price: americanText(x.price) })) };
  });
  return {
    id: `nba-players:${page.date}`, sport: 'NBA', kind: 'cards', date: page.date, closesAt: slate.first - PLAYERS_CLOSE,
    text: `🧪 Tonight's top ${rows.length} ${what} plays\n\n${rows.map(r => `${lastName(r.player.name)} ${r.side === 'over' ? 'o' : 'u'}${r.line} ${STAT_SHORT[r.stat]} (${Math.round(r.pct)}%)`).join('\n')}\n\nOur chances, saved before tip-off and graded tomorrow.\n\n#NBA`,
    image
  };
}

// NHL: tonight's most likely goal scorers (nhl_cards), with the matchup.
// The shot-map card (Dec 30 2026) when tonight's maps are built (nhl_heat.json),
// else the older trading card.
const NHL_POS = { C: 'Center', L: 'Left wing', R: 'Right wing', D: 'Defense' };
const ZONE_WORD = { crease: 'net-front', slot: 'slot', wide: 'sharp-angle', point: 'point' };
export function nhlHeatImage(p, heat, rank, pool) {
  const h = heat?.players?.[p.id];
  if (!h) return null;
  const top = Object.entries(p.zones || {}).filter(([, z]) => z?.rank && z.share >= 25).sort((a, b) => b[1].share - a[1].share)[0];
  const note = top ? (() => { const [k, z] = top, soft = z.rank <= z.of / 2;
    return `Tonight vs ${p.opponent}: ${p.opponent} allows a goal on ${f1(z.pct)}% of ${ZONE_WORD[k]} shots, ${nth(soft ? z.rank : z.of - z.rank + 1)} ${soft ? 'most' : 'fewest'} in the league. ${Math.round(z.share)}% of his shots come from there.`; })() : null;
  return { kind: 'heat', sport: 'NHL', team: p.team, name: p.name, meta: `${NHL_POS[p.position] || p.position || 'Skater'} · ${p.team} · this season`,
    game: `Tonight: ${matchupText(p.team, p.opponent, p.home, p.start)}`, chance: p.stats.goals.chance, rankText: `No. ${rank} on tonight's board`,
    last10: (p.stats.goals.last10 || []).map(x => x.v), heat: h.heat, goals: h.goals, shots: h.shots,
    tiles: TILES.map(([k, label, fmt]) => ({ label, value: fmt(h.values[k]), pct: h.pct[k] })),
    season: [['GP', h.season.gp], ['GOALS', h.season.g], ['ASSISTS', h.season.a], ['SHOTS', h.season.sog]], note,
    fine: `Percentiles among ${pool} skaters with 15+ games. Goal chance: our calibrated model, saved before puck drop.` };
}

export function nhlPlayerCards(cards, now, heat = null) {
  if (cards?.sport !== 'NHL' || cards.date !== easternDate(now) || !(now - Date.parse(cards.generatedAt) <= 4 * HOUR)) return null;
  const seen = new Set();
  const picks = (cards.players || []).filter(p => p.start && Date.parse(p.start) > now && Number(p.stats?.goals?.chance) >= 25 && (p.stats.goals.last10 || []).length >= 5)
    .sort((a, b) => b.stats.goals.chance - a.stats.goals.chance).filter(p => !seen.has(p.id) && seen.add(p.id)).slice(0, 4);
  if (picks.length < 2) return null;
  const first = Math.min(...picks.map(p => Date.parse(p.start)));
  if (!inPregameWindow(first, now, PLAYERS_OPEN, PLAYERS_CLOSE)) return null;
  const ranked = [...(cards.players || [])].filter(p => p.stats?.goals?.chance != null).sort((a, b) => b.stats.goals.chance - a.stats.goals.chance).map(p => p.id);
  const maps = heat?.date === cards.date ? heat : null;
  const image = picks.map(p => {
    const card = maps && nhlHeatImage(p, maps, ranked.indexOf(p.id) + 1, maps.pool);
    if (card) return card;
    const g = p.stats.goals, games = g.seasonOver?.games || 0, goals = Math.round((g.avg?.season || 0) * games);
    const d = cards.teamDefense?.[p.opponent] || {};
    return { kind: 'player', sport: 'NHL', team: p.team, name: p.name, subtitle: `NHL · ${shortDate(cards.date)}`,
      game: matchupText(p.team, p.opponent, p.home, p.start), pick: 'Anytime goal', say: `Our model gives him a ${g.chance}% chance to score.`,
      numbers: [[p.stats.shots?.projection != null ? f1(p.stats.shots.projection) : '—', 'Shots proj.'], [`${g.chance}%`, 'Goal chance'], [String(goals), `Goals in ${games} GP`]],
      last10: g.last10.map(x => ({ v: x.v, opp: x.opp })), line: 0.5, rowsTitle: 'The matchup',
      rows: [d.shotsPerGame && { label: `${p.opponent} allow ${d.shotsPerGame.rate} shot attempts a game (${place(d.shotsPerGame.rank)} of ${d.shotsPerGame.of})` },
        d.goalRate && { label: `${d.goalRate.rate}% of attempts get past them (${place(d.goalRate.rank)} of ${d.goalRate.of})` }].filter(Boolean) };
  });
  return {
    id: `nhl-players:${cards.date}`, sport: 'NHL', kind: 'cards', date: cards.date, closesAt: first - PLAYERS_CLOSE,
    text: `🏒 Most likely to score tonight\n\n${picks.map(p => `${lastName(p.name)} (${p.team}) ${p.stats.goals.chance}%`).join('\n')}\n\nOur chances, saved before puck drop and graded tomorrow.\n\n#NHL`,
    image
  };
}
