import test from 'node:test';
import assert from 'node:assert/strict';
import { usualQbs, qbReport, withQbs, QB_OUT } from '../scripts/nfl/game_model.mjs';
import { qbNotes } from '../website/assets/tsl/nfl.js';

const game = (date, team, qb, id) => ({ gameDate: date, players: [{ playerId: id, name: qb, team, passAttempts: 30 }, { playerId: 'x', name: 'Wideout', team, passAttempts: 0 }] });
const history = { games: [
  game('2026-12-27T18:00Z', 'BAL', 'Tyler Huntley', '2'), game('2026-12-20T18:00Z', 'BAL', 'Lamar Jackson', '1'), game('2026-12-13T18:00Z', 'BAL', 'Lamar Jackson', '1'),
  game('2026-12-06T18:00Z', 'BAL', 'Lamar Jackson', '1'), game('2026-11-29T18:00Z', 'BAL', 'Lamar Jackson', '1')] };

test('usual QB from recent starts, and the injury report decides if he is out', () => {
  const qbs = usualQbs(history, Date.parse('2027-01-02T00:00:00Z'));
  assert.deepEqual([qbs.get('BAL').name, qbs.get('BAL').starts, qbs.get('BAL').next.name], ['Lamar Jackson', 4, 'Tyler Huntley']);
  const out = qbReport('BAL', qbs, { injuries: [{ playerId: '1', playerName: 'Lamar Jackson', team: 'BAL', status: 'Out', type: 'Ankle' }] });
  assert.deepEqual([out.out, out.next, out.detail], [true, 'Tyler Huntley', 'Ankle']);
  assert.equal(qbReport('BAL', qbs, { injuries: [{ playerId: '1', status: 'Questionable' }] }).out, false);
  assert.equal(qbReport('BAL', qbs, { injuries: [] }), null, 'not on the report: nothing to say');
});

test('a ruled-out QB lowers his team: margin and total', () => {
  const p = { homeScore: 27, awayScore: 20, margin: 7, total: 47, homeWinChance: 0.7 };
  const home = { name: 'Lamar Jackson', status: 'Out', out: true, next: 'Tyler Huntley' };
  const adj = withQbs(p, home, null);
  assert.equal(adj.margin, 7 - QB_OUT.margin); assert.equal(adj.total, 47 - QB_OUT.total);
  assert.equal(adj.homeScore + adj.awayScore, adj.total); assert.ok(adj.homeWinChance < 0.7);
  assert.deepEqual(adj.beforeQbs, { margin: 7, total: 47 });
  const q = withQbs(p, { name: 'Lamar Jackson', status: 'Questionable', out: false }, null);
  assert.equal(q.margin, 7, 'questionable: shown, not subtracted');
  assert.equal(withQbs(p, null, null).qbs, undefined);
  const notes = qbNotes({ away: { abbreviation: 'CIN' }, home: { abbreviation: 'BAL' }, projection: adj });
  assert.deepEqual(notes.map(n => n.out), [true]);
  assert.match(notes[0].text, /^BAL QB Lamar Jackson: Out\. Tyler Huntley likely starts; projection lowered by 3\.5 points/);
  assert.match(qbNotes({ away: { abbreviation: 'CIN' }, home: { abbreviation: 'BAL' }, projection: q })[0].text, /Questionable\. Projection assumes he plays\./);
});
