import test from 'node:test';
import assert from 'node:assert/strict';
import { indexGames, project } from '../website/lib/nba-props-model.mjs';
import { evaluate } from '../scripts/analysis/nba-props-vs-line.mjs';

// One player, 12 games: 30 minutes, 20 points; an opponent that allows more.
const rows = [];
for (let i = 0; i < 12; i++) {
  const date = `2026-12-${String(i + 1).padStart(2, '0')}`;
  rows.push({ gameId: `g${i}`, date, playerId: 'p', name: 'Test Guard', team: 'AAA', opponent: i % 2 ? 'SOFT' : 'HARD', home: true, min: 30, pts: 20, reb: 5, ast: 4, fg3: 2, starter: true, teamSpread: -3 });
  rows.push({ gameId: `g${i}`, date, playerId: `o${i}`, name: 'Other', team: i % 2 ? 'SOFT' : 'HARD', opponent: 'AAA', home: false, min: 30, pts: i % 2 ? 30 : 10, reb: 5, ast: 4, fg3: 2, starter: true, teamSpread: 3 });
}

test('lab model: minutes x rate x opponent, only games before the date', () => {
  const idx = indexGames(rows);
  assert.equal(project(idx, { date: '2026-12-03', playerId: 'p', opponent: 'SOFT' }), null, 'under 5 games: no projection');
  const p = project(idx, { date: '2026-12-13', playerId: 'p', opponent: 'SOFT' });
  assert.ok(Math.abs(p.minutes - 30) < 0.01);
  assert.ok(p.pts > 18 && p.pts < 22, `points ${p.pts}`);
  const later = project(indexGames([...rows, { ...rows[0], gameId: 'x', date: '2026-12-20', pts: 60 }]), { date: '2026-12-13', playerId: 'p', opponent: 'SOFT' });
  assert.equal(later.pts, p.pts, 'a later game never leaks in');
});

test('vs-line test: line, current and lab misses, and how each model\'s side did', () => {
  const snaps = [{ status: 'graded', player: 'Test Guard', gameTimeUTC: '2026-12-13T00:30:00Z', projections: { points: 25, rebounds: 5, assists: 4, threes: 2 },
    actual: { points: 17, rebounds: 6, assists: 4, threes: 2 }, lines: [{ market: 'points', line: 21.5, overOdds: -110, underOdds: -105 }, { market: 'points', line: 21.5, overOdds: -115, underOdds: 100 }] }];
  const box = [...rows, { ...rows[0], gameId: 'g12', date: '2026-12-12', pts: 17 }];
  const out = evaluate(snaps, box);
  assert.equal(out.points.samples, 1);
  assert.deepEqual(out.points.mae.line, 4.5);
  const cur = out.points.current.find(s => s.gap === 2);
  assert.deepEqual([cur.picks, cur.winRate, cur.units], [1, 0, -1], 'current said over 25 vs 21.5: lost');
  assert.equal(out.rebounds.samples, 0, 'no rebounds line: not counted');
});
