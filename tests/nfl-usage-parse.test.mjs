import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNflUsageGame } from '../scripts/nfl/current_usage.mjs';

// ESPN's passing line packs completions and attempts into one field. Before
// Dec 26 2026 every quarterback was saved with 0 pass attempts.
test('pass attempts and completions are read from the combined "C/ATT" field', () => {
  const summary = { boxscore: { players: [{ team: { abbreviation: 'HOU' }, statistics: [
    { keys: ['completions/passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions'], athletes: [{ athlete: { id: '4432577', displayName: 'C.J. Stroud' }, stats: ['16/28', '114', '2', '0'] }] },
    { keys: ['rushingAttempts', 'rushingYards', 'rushingTouchdowns'], athletes: [{ athlete: { id: '4432577', displayName: 'C.J. Stroud' }, stats: ['5', '15', '0'] }] }
  ] }] } };
  const [qb] = parseNflUsageGame(summary, { gameId: '401873140', homeTeam: { abbreviation: 'PHI' }, awayTeam: { abbreviation: 'HOU' } }).players;
  assert.equal(qb.passAttempts, 28);
  assert.equal(qb.completions, 16);
  assert.equal(qb.passingYards, 114);
  assert.equal(qb.carries, 5);
  assert.equal(qb.opponent, 'PHI');
});
