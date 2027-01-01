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

import { selectCandidates } from '../scripts/nba/build_first_basket_model.mjs';
import { buildFirstBasketProfiles } from '../scripts/nba/first_basket_model.mjs';

// NYK in our history (ESPN ids): Dadiet has started the last two games, Hart started before that.
const starter = (id, player, teamId = '18') => ({ playerId: id, player, position: 'G', teamId, fieldGoalsMade: 1, fieldGoalsAttempted: 2 });
const base = [['1', 'Jalen Brunson'], ['2', 'Mikal Bridges'], ['3', 'Karl-Anthony Towns'], ['4', 'OG Anunoby']];
const hist = [];
for (let i = 0; i < 12; i++) hist.push({ gameId: `g${i}`, date: `2026-12-${String(i + 1).padStart(2, '0')}`, starters: [...base.map(([id, n]) => starter(id, n)), i >= 10 ? starter('9', 'Pacome Dadiet') : starter('5', 'Josh Hart')] });

test('projected starters follow the latest games, not most starts ever', () => {
  const profiles = buildFirstBasketProfiles(hist);
  const pool = { players: [...base, ['5', 'Josh Hart'], ['9', 'Pacome Dadiet']].map(([id, n]) => ({ playerId: id, player: n, teamId: '1610612752', status: 'ACTIVE', starter: false, starterKnown: false })) };
  const picked = selectCandidates(pool, profiles, hist).map(p => p.player);
  assert.ok(picked.includes('Pacome Dadiet') && !picked.includes('Josh Hart'), picked.join(', '));
});

test('confirmed starters from the NBA box score keep their history (NBA ids matched to ESPN by name)', () => {
  const profiles = buildFirstBasketProfiles(hist);
  const nbaIds = [['1628973', 'Jalen Brunson'], ['1628969', 'Mikal Bridges'], ['1626157', 'Karl-Anthony Towns'], ['1628384', 'O.G. Anunoby'], ['1642000', 'Pacome Dadiet']];
  const pool = { players: nbaIds.map(([id, n]) => ({ playerId: id, player: n, teamId: '1610612752', status: 'ACTIVE', starter: true, starterKnown: true })) };
  const picked = selectCandidates(pool, profiles, hist);
  assert.deepEqual(picked.map(p => p.playerId).sort(), ['1', '2', '3', '4', '9'], 'matched by name, "O.G." and "OG" too');
  assert.equal(picked.find(p => p.player === 'Jalen Brunson').historicalStarts, 12);
  assert.equal(picked.find(p => p.player === 'Jalen Brunson').sourcePlayerId, '1628973');
});
