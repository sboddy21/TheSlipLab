import test from 'node:test';
import assert from 'node:assert/strict';
import { regulars, missingPlayers } from '../website/lib/missing-players.mjs';
import { boxRecord, teamLogs } from '../scripts/ncaam/boxscores.mjs';

// ESPN's game summary, trimmed to what we read.
const athlete = (id, name, min, pts, starter = true, dnp = false) => ({ athlete: { id, displayName: name }, starter, didNotPlay: dnp, stats: dnp ? [] : [String(min), '4-9', '1-3', '2-2', '1', '5', '6', '3', '1', '0', '2', '2', String(pts)] });
const names = ['MIN', 'FG', '3PT', 'FT', 'OREB', 'DREB', 'REB', 'AST', 'STL', 'BLK', 'TO', 'PF', 'PTS'];
const side = (team, players) => ({ team: { id: team }, statistics: [{ names, athletes: players }] });

test('ESPN box score: minutes, points, starters; players who sat are left out', () => {
  const five = t => [1, 2, 3, 4, 5].map(i => athlete(`${t}${i}`, `P${t}${i}`, 30, 10));
  const rec = boxRecord({ boxscore: { players: [side('A', [...five('a'), athlete('a9', 'Hurt Guy', 0, 0, false, true)]), side('B', five('b'))] } }, '2026-12-30');
  assert.equal(rec.date, '2026-12-30');
  assert.deepEqual(rec.teams.A.players[0], ['a1', 'Pa1', 30, 10, 1]);
  assert.equal(rec.teams.A.players.length, 5, 'did-not-play left out'); assert.equal(rec.teams.A.pts, 50);
  assert.equal(boxRecord({ boxscore: { players: [side('A', five('a'))] } }, '2026-12-30'), null, 'one team only: not saved');
  const logs = teamLogs({ games: { 1: rec } });
  assert.deepEqual(logs.find(l => l.team === 'B').players[0], { id: 'b1', name: 'Pb1', min: 30, pts: 10, starter: true });
});

// Team T: Star scores 20 of 70 every game, then misses the last two.
function season() {
  const logs = [];
  for (let i = 0; i < 12; i++) {
    const date = `2026-12-${String(i + 1).padStart(2, '0')}`, out = i >= 10;
    const players = [{ id: 's', name: 'Star', min: 34, pts: 20, starter: true }, { id: 'r', name: 'Role', min: 25, pts: 10, starter: true }, { id: 'b', name: 'Bench', min: 8, pts: 2, starter: false }]
      .filter(p => !(out && p.id === 's'));
    logs.push({ date, team: 'T', points: 70, players });
  }
  return logs;
}

test('a regular missing from the latest games is flagged, with what he carried', () => {
  const logs = season();
  const r = regulars(logs, 'T', '2026-12-11');
  assert.deepEqual(r.map(x => x.name), ['Star', 'Role'], 'bench player under 15 minutes is not a regular');
  assert.equal(r[0].pointsShare, 0.286);
  const m = missingPlayers(logs, 'T', '2026-12-20');
  assert.deepEqual(m.missing.map(p => [p.name, p.missed]), [['Star', 2]]);
  assert.equal(m.lostPointsShare, 0.286);
  assert.equal(missingPlayers(logs, 'T', '2026-12-10').missing.length, 0, 'before he went out: nobody missing');
  assert.equal(missingPlayers(logs, 'NOPE', '2026-12-20').missing.length, 0);
});

test('out six games or more: listed, but no longer counted as news', () => {
  const logs = season().map((g, i) => (i >= 3 ? { ...g, players: g.players.filter(p => p.id !== 's') } : g));
  const m = missingPlayers(logs, 'T', '2026-12-20');
  assert.equal(m.missing.length, 0, 'out 9 straight: no longer a regular, already in the results');
  const six = season().map((g, i) => (i >= 6 ? { ...g, players: g.players.filter(p => p.id !== 's') } : g));
  const m6 = missingPlayers(six, 'T', '2026-12-20');
  assert.deepEqual([m6.missing[0]?.missed, m6.lostPointsShare], [6, 0]);
});
