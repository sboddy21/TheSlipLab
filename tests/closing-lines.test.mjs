import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteFor, saveCloses, lineMove, buildClosing, implied } from '../website/lib/closing-lines.mjs';
import { runMarkets } from '../scripts/x/markets-run.mjs';

const at = iso => Date.parse(iso);
const game = (line, extra = {}) => ({ sport: 'CFB', gameId: '9', kickoff: '2027-01-01T21:00:00Z', date: '2027-01-01', matchup: 'BYU @ UGA', home: 'UGA', away: 'BYU', ...extra, ...line });

test('moves are read from our side: positive means the market came to us', () => {
  // Spread, our side's number: took BYU +13.5, closed +12.5 -> toward us.
  assert.deepEqual(lineMove(game({ market: 'spread', side: 'away', line: 13.5, close: { line: 12.5 } })), { delta: 1, unit: 'pts', dir: 'toward' });
  // Took UGA -13.5, closed -12.5 -> against.
  assert.equal(lineMove(game({ market: 'spread', side: 'home', line: -13.5, close: { line: -12.5 } })).dir, 'away');
  assert.equal(lineMove(game({ market: 'total', side: 'over', line: 46.5, close: { line: 48 } })).delta, 1.5);
  assert.equal(lineMove(game({ market: 'total', side: 'under', line: 46.5, close: { line: 48 } })).delta, -1.5);
  assert.equal(lineMove({ market: 'player_rebounds', side: 'over', line: 8.5, close: { line: 8.5 } }).dir, 'same');
  // Winner: -150 to -180 means the market made our side more likely.
  const ml = lineMove(game({ market: 'moneyline', side: 'home', price: -150, close: { price: -180 } }));
  assert.equal(ml.dir, 'toward'); assert.equal(ml.unit, '% chance'); assert.equal(ml.delta, 4.3);
  assert.equal(Math.round(implied(+150) * 100), 40);
  assert.equal(lineMove(game({ market: 'spread', side: 'home', line: -3 })), null, 'no close yet');
});

test('quotes come from the same sources the picks used', () => {
  const events = new Map([['9', { line: { homeSpread: -12.5, total: 48, homeML: -600, awayML: 425 } }]]);
  assert.deepEqual(quoteFor(game({ market: 'spread', side: 'away', line: 13.5 }), { events }), { line: 12.5 });
  assert.deepEqual(quoteFor(game({ market: 'moneyline', side: 'away', price: 450 }), { events }), { price: 425 });
  const nbaPage = { players: [{ id: 7, gameId: 3, stats: { rebounds: { line: 9.5 } } }] };
  assert.deepEqual(quoteFor({ sport: 'NBA', market: 'player_rebounds', stat: 'rebounds', playerId: '7', gameId: '3' }, { nbaPage }), { line: 9.5 });
  const nflProps = { rows: [{ gameId: '5', playerId: '8', market: 'receivingYards', line: 41.5 }] };
  assert.deepEqual(quoteFor({ sport: 'NFL', market: 'player_reception_yds', field: 'receivingYards', playerId: '8', gameId: '5' }, { nflProps }), { line: 41.5 });
  assert.deepEqual(quoteFor({ sport: 'NHL', market: 'total', gameId: '2' }, { nhlBoard: { games: [{ gameId: 2, marketTotal: 6 }] } }), { line: 6 });
  assert.equal(quoteFor(game({ market: 'spread', side: 'home' }), { events: new Map() }), null);
});

test('closes are saved only in the hour before start, and the last save wins', () => {
  const events = new Map([['9', { line: { homeSpread: -12.5, total: 48 } }]]);
  const p = game({ market: 'total', side: 'over', line: 46.5 });
  assert.equal(saveCloses([p], { events }, at('2027-01-01T19:30:00Z')), 0, '90 minutes out: too early');
  assert.equal(saveCloses([p], { events }, at('2027-01-01T20:15:00Z')), 1);
  events.get('9').line.total = 49;
  saveCloses([p], { events }, at('2027-01-01T20:50:00Z'));
  assert.deepEqual(p.close, { line: 49, at: '2027-01-01T20:50:00.000Z' });
  assert.equal(saveCloses([p], { events }, at('2027-01-01T21:05:00Z')), 0, 'after the start: the close stays');
  assert.equal(p.close.line, 49);
});

test('the markets runner saves closes, and the admin summary reads them', async () => {
  const espn = { id: '9', date: '2027-01-01T21:00:00Z', status: { type: { state: 'pre', completed: false, name: 'STATUS_SCHEDULED' } }, competitions: [{
    competitors: [{ homeAway: 'home', score: '0', team: { id: 'UGA', abbreviation: 'UGA' } }, { homeAway: 'away', score: '0', team: { id: 'BYU', abbreviation: 'BYU' } }],
    odds: [{ provider: { name: 'DraftKings' }, pointSpread: { home: { close: { line: '-12.5' } }, away: { close: { line: '12.5' } } }, total: { over: { close: { line: 'o48' } } }, moneyline: { home: { close: { odds: '-600' } }, away: { close: { odds: '+425' } } } }] }] };
  const ledger = { posts: [{ id: 'picks:CFB:2027-01-01', kind: 'picks', sport: 'CFB', date: '2027-01-01' }], picks: [
    game({ market: 'spread', side: 'away', line: 13.5, postId: 'picks:CFB:2027-01-01' }), game({ market: 'total', side: 'under', line: 46.5, postId: 'picks:CFB:2027-01-01' })] };
  const r = await runMarkets({ now: at('2027-01-01T20:40:00Z'), ledger, data: {}, events: async (sport, date) => (sport === 'CFB' && date === '2027-01-01' ? [espn] : []), finalsNhl: async () => new Map(), send: async () => {}, log: () => {} });
  assert.equal(r.closes, 2);
  ledger.picks[0].result = 'win'; ledger.picks[1].result = 'loss';
  const c = buildClosing({ ledger, now: at('2027-01-02T12:00:00Z') });
  assert.deepEqual([c.overall.picks, c.overall.toward, c.overall.away, c.overall.towardRate], [2, 1, 1, 50]);
  assert.deepEqual(c.overall.wonWhenToward, { n: 1, won: 100 });
  assert.equal(c.byMarket.length, 2);
  assert.match(c.biggest[0].pick, /BYU @ UGA/);
});

test('paused markets: picked and graded privately, never in the Discord record', async () => {
  const M = await import('../scripts/x/markets.mjs');
  const board = { sport: 'NHL', date: '2027-01-01', generatedAt: '2027-01-01T18:00:00Z', games: [{ gameId: 5, state: 'FUT', startTimeUTC: '2027-01-01T23:00:00Z', marketTotal: 6, projectedTotal: 6.6, away: { abbrev: 'MIN' }, home: { abbrev: 'PIT' } }] };
  const ledger = { posts: [{ id: 'picks:NHL:2026-12-30', kind: 'picks', sport: 'NHL', date: '2026-12-30' }], picks: [{ sport: 'NHL', market: 'total', side: 'over', line: 6, matchup: 'A @ B', projection: 6.5, postId: 'picks:NHL:2026-12-30', result: 'win', date: '2026-12-30' }] };
  const nhlEvent = { id: '9', date: '2027-01-01T23:00:00Z', status: { type: { state: 'pre', completed: false, name: 'STATUS_SCHEDULED' } }, competitions: [{ competitors: [{ homeAway: 'home', score: '0', team: { id: 'PIT', abbreviation: 'PIT' } }, { homeAway: 'away', score: '0', team: { id: 'MIN', abbreviation: 'MIN' } }] }] };
  const sent = [];
  const args = { now: Date.parse('2027-01-01T20:00:00Z'), ledger, data: { nhlBoard: board }, events: async (sport) => (sport === 'NHL' ? [nhlEvent] : []), finalsNhl: async () => new Map(), send: async (c, m) => sent.push(m), log: () => {} };
  const r = await runMarkets(args);
  assert.equal(r.shadowed, 1);
  assert.ok(!r.sent.some(id => id.startsWith('picks:NHL')), 'no public NHL picks post');
  assert.equal(ledger.picks.filter(p => p.shadow).length, 1);
  assert.equal((await runMarkets({ ...args, now: args.now + 15 * 60e3 })).shadowed, 0, 'once a day');
  ledger.picks.find(p => p.shadow).result = 'loss';
  // The public recap of Dec 30 counts only the posted pick.
  assert.match(M.recapPost(ledger.posts[0], ledger.picks).messages.join('\n'), /Total: 1-0/);
  const c = buildClosing({ ledger });
  assert.deepEqual(c.shadow.map(x => [x.name, x.win, x.loss]), [['NHL Total', 0, 1]]);
  assert.equal(c.overall.picks, 0, 'shadow picks stay out of the posted numbers');
});
