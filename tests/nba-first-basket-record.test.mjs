import test from 'node:test';
import assert from 'node:assert/strict';
import { updateRecord, bestPrices, breakEven, priceFor, teamKey } from '../website/lib/nba-first-basket-record.mjs';

const start = '2026-12-31T00:00:00Z';
const players = [['77', 'Jalen Duren', 'DET', 12.3], ['5', 'Zion Williamson', 'NO', 15.1], ['20', 'Duncan Robinson', 'DET', 9.6], ...Array.from({ length: 7 }, (_, i) => [`x${i}`, `Player ${i}`, i < 3 ? 'DET' : 'NO', 9])]
  .map(([playerId, player, team, pct]) => ({ playerId, player, team, probability: pct / 100, probabilityPct: pct }));
const sheet = { date: '2026-12-30', games: [{ gameId: '0022600501', matchup: 'NOP @ DET', gameTimeUTC: start, lineupStatus: 'CONFIRMED', players }] };
const q = (book, player, price) => ({ market: 'player_first_basket', side: 'yes', book, player, price, kickoff: start, quotedAt: '2026-12-30T23:00:00Z' });
const odds = { quotes: [q('FanDuel', 'Jalen Duren', 650), q('DraftKings', 'Jalen Duren', 640), q('FanDuel', 'Duncan Robinson', 1000), q('DraftKings', 'Duncan Robinson', 1140), q('FanDuel', 'Zion Williamson', 600),
  { ...q('FanDuel', 'Jalen Duren', 2000), kickoff: '2027-01-02T00:00:00Z' }, { market: 'player_points', side: 'over', player: 'Jalen Duren', price: 500, kickoff: start }] };
const history = [{ date: '2026-12-31T00:00Z', teams: [{ abbreviation: 'DET' }, { abbreviation: 'NO' }], firstBasketPlayerId: '20', starters: [{ playerId: '20', player: 'Duncan Robinson' }] }];

test('best price per player for that game only; break-even', () => {
  const best = bestPrices(odds, start);
  assert.deepEqual(best.get('jalenduren'), { price: 650, book: 'FanDuel', quotedAt: '2026-12-30T23:00:00Z' });
  assert.equal(best.get('duncanrobinson').price, 1140);
  assert.equal(Math.round(breakEven(1140) * 1000) / 10, 8.1);
  assert.equal(teamKey('NOP'), 'NO');
});

test('saved before tip-off, frozen after, graded from play-by-play, summary in units', () => {
  const before = updateRecord(null, sheet, odds, [], Date.parse('2026-12-30T23:30:00Z'));
  const g = before.games[0];
  assert.deepEqual([g.away, g.home], ['NO', 'DET']);
  assert.deepEqual(g.players.slice(0, 3).map(p => [p.player, p.rank, p.chance, p.price ?? null, p.breakEven ?? null]),
    [['Zion Williamson', 1, 15.1, 600, 14.3], ['Jalen Duren', 2, 12.3, 650, 13.3], ['Duncan Robinson', 3, 9.6, 1140, 8.1]]);
  // After tip: a changed sheet does not touch the saved game.
  const changed = { ...sheet, games: [{ ...sheet.games[0], players: players.map(p => ({ ...p, probabilityPct: 50, probability: .5 })) }] };
  const after = updateRecord(before, changed, { quotes: [] }, history, Date.parse('2026-12-31T00:30:00Z'));
  assert.equal(after.games[0].players[0].chance, 15.1);
  assert.deepEqual(after.games[0].result, { scorerId: '20', scorer: 'Duncan Robinson', hits: ['20'] });
  const s = after.summary.before; // a Dec 30 game: before the Jan 1 lineup fix
  assert.equal(after.summary.games, 0);
  assert.equal(s.games, 1);
  assert.equal(s.topPickHits, 0);
  assert.equal(s.priced, 3);
  assert.equal(s.cleared, 2, 'Zion 15.1 > 14.3 and Robinson 9.6 > 8.1; Duren 12.3 < 13.3');
  assert.equal(s.clearedHits, 1);
  assert.equal(s.units, 10.4, 'Robinson +11.40, Zion -1');
  assert.deepEqual(priceFor(after, start, { id: '20', name: 'Duncan Robinson' }), { price: 1140, book: 'DraftKings', breakEven: 8.1, cleared: true });
});

test('a game with no play-by-play after 3 days is voided, not counted', () => {
  const before = updateRecord(null, sheet, odds, [], Date.parse('2026-12-30T23:30:00Z'));
  const later = updateRecord(before, null, null, [], Date.parse('2027-01-03T12:00:00Z'));
  assert.equal(later.games[0].result.void, 'no play-by-play found');
  assert.equal(later.summary.games + later.summary.before.games, 0);
});
