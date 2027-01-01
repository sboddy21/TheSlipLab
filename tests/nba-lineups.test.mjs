import test from 'node:test';
import assert from 'node:assert/strict';
import { frozenGame } from '../scripts/nba/build_first_basket_model.mjs';
import { lineupWindow } from '../scripts/nba/lineup-window.mjs';

const tip = '2027-01-02T00:30:00Z', at = iso => Date.parse(iso);
const prior = { gameId: '1', gameTimeUTC: tip, lineupStatus: 'CONFIRMED', savedAt: '2027-01-02T00:05:00Z', players: [{ playerId: 'a' }] };

test('a game sheet freezes at tip-off: the last save before it, never a rebuild after', () => {
  assert.equal(frozenGame(prior, { gameTimeUTC: tip }, at('2027-01-02T00:20:00Z')), null, 'before tip: rebuild as usual');
  const kept = frozenGame(prior, { gameTimeUTC: tip }, at('2027-01-02T00:31:00Z'));
  assert.deepEqual([kept.players, kept.frozenAt], [prior.players, prior.savedAt]);
  assert.equal(frozenGame(kept, { gameTimeUTC: tip }, at('2027-01-02T02:00:00Z')).frozenAt, prior.savedAt, 'stays frozen');
  assert.equal(frozenGame({ ...prior, savedAt: '2027-01-02T00:40:00Z' }, { gameTimeUTC: tip }, at('2027-01-02T00:45:00Z')), null, 'first save came after tip: nothing honest to freeze');
  assert.equal(frozenGame(null, { gameTimeUTC: tip }, at('2027-01-02T00:45:00Z')), null);
});

test('the 5-minute job only works when a game tips within 40 minutes without confirmed lineups', () => {
  const slate = { date: '2027-01-01', games: [{ gameId: '1', gameTimeUTC: tip, awayTeam: { abbreviation: 'LAC' }, homeTeam: { abbreviation: 'TOR' } }, { gameId: '2', gameTimeUTC: '2027-01-02T03:00:00Z', awayTeam: { abbreviation: 'BOS' }, homeTeam: { abbreviation: 'UTA' } }] };
  assert.deepEqual(lineupWindow(slate, null, at('2027-01-02T00:00:00Z')), ['LAC @ TOR']);
  assert.deepEqual(lineupWindow(slate, { date: '2027-01-01', games: [{ gameId: '1', lineupStatus: 'CONFIRMED' }] }, at('2027-01-02T00:00:00Z')), [], 'already confirmed');
  assert.deepEqual(lineupWindow(slate, null, at('2027-01-01T22:00:00Z')), [], 'too early');
  assert.deepEqual(lineupWindow(slate, null, at('2027-01-02T00:35:00Z')), [], 'already tipped');
});
