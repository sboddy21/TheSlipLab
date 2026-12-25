import test from 'node:test';
import assert from 'node:assert/strict';
import { applyScratchRule, lineupFromBox } from '../scripts/nhl/live-board.mjs';
import { goalieRatings, nhlGoalieTest } from '../scripts/analysis/absence-goalie-tests.mjs';

const skaters = n => Array.from({ length: n }, (_, i) => ({ playerId: 100 + i }));
const box = (id, date, home, away, homeGoalie, awayGoalie, homeSkaters = skaters(18)) => ({
  id, gameDate: date, homeTeam: { abbrev: home }, awayTeam: { abbrev: away },
  playerByGameStats: {
    homeTeam: { forwards: homeSkaters.slice(0, 12), defense: homeSkaters.slice(12), goalies: [{ playerId: homeGoalie.id, starter: true, toi: '60:00', saves: homeGoalie.saves, shotsAgainst: homeGoalie.shots }] },
    awayTeam: { forwards: skaters(12).map(p => ({ playerId: p.playerId + 500 })), defense: skaters(6).map(p => ({ playerId: p.playerId + 600 })), goalies: [{ playerId: awayGoalie.id, starter: true, toi: '60:00', saveShotsAgainst: `${awayGoalie.saves}/${awayGoalie.shots}` }] }
  }
});

test('skaters who missed the last game are left off; teams without a lineup keep everyone', () => {
  const lineups = new Map([['TBL', new Set(['1', '2'])]]);
  const players = [{ playerId: 1, team: 'TBL' }, { playerId: 3, team: 'TBL', playerName: 'Out Guy', gameId: 9 }, { playerId: 4, team: 'BOS' }];
  const { kept, leftOut } = applyScratchRule(players, lineups);
  assert.deepEqual(kept.map(p => p.playerId), [1, 4]);
  assert.deepEqual(leftOut, [{ playerId: 3, playerName: 'Out Guy', team: 'TBL', gameId: 9 }]);
});

test('an incomplete box score proves nothing about who sat out', () => {
  const full = box(1, '2026-12-01', 'TBL', 'BOS', { id: 1, saves: 20, shots: 22 }, { id: 2, saves: 20, shots: 22 });
  assert.equal(lineupFromBox(full, 'TBL').size, 18);
  assert.equal(lineupFromBox(full, 'NYR'), null);
  const thin = box(2, '2026-12-02', 'TBL', 'BOS', { id: 1, saves: 20, shots: 22 }, { id: 2, saves: 20, shots: 22 }, skaters(9));
  assert.equal(lineupFromBox(thin, 'TBL'), null);
});

test('goalie ratings use only earlier games and read both box score formats', () => {
  const boxes = [];
  for (let d = 1; d <= 30; d++) boxes.push(box(d, `2026-11-${String(d).padStart(2, '0')}`, 'TBL', 'BOS', { id: 'good', saves: 29, shots: 30 }, { id: 'bad', saves: 24, shots: 30 }));
  const { before, leagueSavePct } = goalieRatings(boxes);
  assert.ok(Math.abs(leagueSavePct - 53 / 60) < 1e-9);
  const first = before.get('1:TBL');
  assert.equal(first, undefined, 'no rating before any shots are seen');
  const late = before.get('30:TBL'), lateBad = before.get('30:BOS');
  assert.ok(late.ratio < 1 && lateBad.ratio > 1, 'the better goalie allows fewer goals than league average');
  assert.equal(late.priorShots, 29 * 30, 'game 30 is not part of its own rating');
});

test('goalie test reads percent-scale chances and fits on the first half only', () => {
  const boxes = [], snapshots = [];
  for (let d = 1; d <= 60; d++) {
    const date = `2026-${d <= 30 ? '11' : '12'}-${String(((d - 1) % 30) + 1).padStart(2, '0')}`;
    boxes.push(box(d, date, 'TBL', 'BOS', { id: 'g1', saves: 27, shots: 30 }, { id: 'g2', saves: 27, shots: 30 }));
    for (let k = 0; k < 4; k++) snapshots.push({ gameId: d, date, team: 'TBL', status: 'graded', projections: { goalProbability: 25 }, actual: { scored: k === 0 ? 1 : 0 } });
  }
  const out = nhlGoalieTest({ snapshots }, boxes);
  assert.ok(out.rows > 100);
  assert.ok(out.testLogLossNow > 0.4 && out.testLogLossNow < 0.7, 'chances were read as 25%, not clipped to 95%');
});
