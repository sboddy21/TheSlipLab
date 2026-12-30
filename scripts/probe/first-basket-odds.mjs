// One-off (Dec 30 2026): does PropLine carry NBA first-basket odds? Saves a
// small summary to data/probe/propline_first_basket.json: which market keys
// PropLine lists for one upcoming game, and any first-basket prices it returns
// (books, players, prices). At most 5 requests from the daily PropLine quota.
// Never saves the key or response headers other than the quota counts.
// Run by the "Check PropLine first-basket odds" workflow; changes nothing on the site.
import fs from 'node:fs';
import { proplineRequest } from '../providers/propline.mjs';

export const SPORT = 'basketball_nba';
export const CANDIDATES = ['player_first_basket', 'player_first_field_goal', 'player_first_team_basket'];
const MAX_CALLS = 5;

export function summarizeMarkets(data) {
  const keys = new Map();
  for (const book of data?.bookmakers || []) for (const m of book.markets || []) {
    if (!keys.has(m.key)) keys.set(m.key, new Set());
    keys.get(m.key).add(book.key);
  }
  return [...keys].map(([key, books]) => ({ key, books: [...books].sort() })).sort((a, b) => a.key.localeCompare(b.key));
}

export function summarizePrices(data, market) {
  const out = [];
  for (const book of data?.bookmakers || []) for (const m of book.markets || []) {
    if (m.key !== market) continue;
    for (const o of m.outcomes || []) out.push({ book: book.key, player: o.description || o.name, name: o.name, price: o.price, point: o.point ?? null });
  }
  return out;
}

export async function probe({ request = proplineRequest, now = Date.now() } = {}) {
  const report = { checkedAt: new Date(now).toISOString(), sport: SPORT, calls: [], marketsListed: null, game: null, firstBasket: null, quota: null };
  let calls = 0;
  const call = async (label, endpoint) => {
    if (calls >= MAX_CALLS) return null;
    calls++;
    try { const r = await request(endpoint); report.quota = r.quota; report.calls.push({ label, ok: true }); return r.data; }
    catch (error) { report.calls.push({ label, ok: false, error: error.message }); return null; }
  };
  const events = await call('events', `/sports/${SPORT}/events`);
  const game = (Array.isArray(events) ? events : []).filter(e => Date.parse(e.commence_time) > now).sort((a, b) => Date.parse(a.commence_time) - Date.parse(b.commence_time))[0];
  if (!game) { report.conclusion = 'No upcoming NBA game found to check.'; return report; }
  report.game = { id: String(game.id), matchup: `${game.away_team} at ${game.home_team}`, start: game.commence_time };
  const id = encodeURIComponent(game.id);
  const listed = await call('market list', `/sports/${SPORT}/events/${id}/markets`);
  if (listed) report.marketsListed = summarizeMarkets(listed);
  const named = (report.marketsListed || []).map(m => m.key);
  const order = [...CANDIDATES.filter(k => named.includes(k)), ...named.filter(k => /first/i.test(k) && !CANDIDATES.includes(k)), ...CANDIDATES.filter(k => !named.includes(k))];
  for (const market of [...new Set(order)]) {
    const odds = await call(`odds ${market}`, `/sports/${SPORT}/events/${id}/odds?markets=${market}`);
    const prices = summarizePrices(odds, market);
    if (prices.length) { report.firstBasket = { market, books: [...new Set(prices.map(p => p.book))].sort(), prices: prices.slice(0, 60), total: prices.length }; break; }
    if (calls >= MAX_CALLS) break;
  }
  report.conclusion = report.firstBasket
    ? `PropLine has first-basket prices (${report.firstBasket.market}) from ${report.firstBasket.books.join(', ')}.`
    : 'No first-basket prices returned for this game.';
  return report;
}

if (process.argv[1]?.endsWith('first-basket-odds.mjs')) {
  const report = await probe();
  fs.mkdirSync(new URL('../../data/probe/', import.meta.url), { recursive: true });
  fs.writeFileSync(new URL('../../data/probe/propline_first_basket.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
  console.log(report.conclusion);
  console.log(`Requests used: ${report.calls.length}. Quota: ${JSON.stringify(report.quota)}`);
  for (const c of report.calls) console.log(`${c.ok ? 'OK ' : 'ERR'} ${c.label}${c.error ? ` (${c.error})` : ''}`);
  if (report.marketsListed) console.log(`Markets listed: ${report.marketsListed.map(m => m.key).join(', ')}`);
}
