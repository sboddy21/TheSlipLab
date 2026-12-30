import test from 'node:test';
import assert from 'node:assert/strict';
import { probe, summarizeMarkets } from '../scripts/probe/first-basket-odds.mjs';

const now = Date.parse('2026-12-30T22:00:00Z');
const game = { id: 'g1', home_team: 'Detroit Pistons', away_team: 'New Orleans Pelicans', commence_time: '2026-12-31T00:00:00Z' };
const book = (key, market, outcomes) => ({ key, markets: [{ key: market, outcomes }] });

test('finds first-basket prices in at most 5 calls and keeps no key', async () => {
  const seen = [];
  const request = async endpoint => {
    seen.push(endpoint);
    if (endpoint.endsWith('/events')) return { data: [game], quota: { limit: '1000', used: '10', remaining: '990' } };
    if (endpoint.endsWith('/markets')) return { data: { bookmakers: [book('fanduel', 'player_first_basket', []), book('draftkings', 'player_points', [])] }, quota: {} };
    if (endpoint.includes('markets=player_first_basket')) return { data: { bookmakers: [book('fanduel', 'player_first_basket', [{ name: 'Yes', description: 'Jalen Duren', price: 550 }])] }, quota: {} };
    throw new Error('PropLine HTTP 422');
  };
  const r = await probe({ request, now });
  assert.ok(seen.length <= 5);
  assert.equal(r.firstBasket.market, 'player_first_basket');
  assert.deepEqual(r.firstBasket.books, ['fanduel']);
  assert.equal(r.firstBasket.prices[0].player, 'Jalen Duren');
  assert.match(r.conclusion, /has first-basket prices/);
  assert.doesNotMatch(JSON.stringify(r), /X-API-Key|apiKey/i);
});

test('reports plainly when there are no first-basket prices, and never goes over 5 calls', async () => {
  let n = 0;
  const request = async endpoint => { n++; if (endpoint.endsWith('/events')) return { data: [game], quota: {} }; throw new Error('PropLine HTTP 422'); };
  const r = await probe({ request, now });
  assert.ok(n <= 5);
  assert.equal(r.firstBasket, null);
  assert.equal(r.conclusion, 'No first-basket prices returned for this game.');
  assert.deepEqual(summarizeMarkets({ bookmakers: [book('b', 'x', []), book('a', 'x', [])] }), [{ key: 'x', books: ['a', 'b'] }]);
});
