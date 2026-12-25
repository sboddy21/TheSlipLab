import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../scripts/x/markets.mjs';
import * as P from '../website/lib/pickem.mjs';
import { buildLegs, slipFromSelection } from '../website/lib/slip.mjs';
import { nflPropStatus, nflStatValue, questionTrack, trackStatus } from '../website/lib/live-tracker.mjs';

const now = Date.parse('2026-12-27T15:00:00Z'); // 10 AM ET Sunday
const kick = '2026-12-27T18:00:00Z';
const row = (playerId, name, market, line, overChance, projection) => ({ id: `g1:${playerId}:${market}`, market, playerId, name, team: 'KC', opponent: 'DEN', home: true, gameId: 'g1', kickoff: kick,
  projection, line, overChance, pick: overChance >= 0.5 ? 'over' : 'under', pickChance: Math.max(overChance, 1 - overChance) });
const props = { sport: 'NFL', generatedAt: '2026-12-27T14:30:00Z', model: { version: 'nfl-props-1' }, rows: [
  row('1', 'Patrick Mahomes', 'passingYards', 239.5, 0.66, 262), row('1', 'Patrick Mahomes', 'passingTds', 1.5, 0.62, 1.9),
  row('2', 'Travis Kelce', 'receptions', 5.5, 0.47, 5.6), row('3', 'Isiah Pacheco', 'rushingYards', 58.5, 0.55, 64)
], archive: [] };

test('Discord: confident NFL props only, one per player, graded from the box score', () => {
  const picks = M.nflProps(props, now);
  assert.deepEqual(picks.map(p => `${p.player}:${p.field}`), ['Patrick Mahomes:passingYards']);
  assert.equal(picks[0].market, 'player_pass_yds');
  assert.match(M.describePick(picks[0]), /^Over 239\.5 passing yards: Patrick Mahomes \(KC vs DEN\)\. Season avg 262\.0, 66% chance$/);
  const graded = { archive: [{ id: 'g1:1:passingYards', actual: 301, result: 'hit' }] };
  assert.equal(M.gradeNflProp(picks[0], graded), 'win');
  assert.equal(M.gradeNflProp(picks[0], { archive: [{ id: 'g1:1:passingYards', result: 'void' }] }), 'void');
  assert.equal(M.gradeNflProp(picks[0], { archive: [] }), null);
});

test('Beat the Model: NFL prop questions, graded from the props archive', () => {
  const qs = P.buildCandidates({ nflProps: props, now });
  const q = qs.find(x => x.kind === 'nfl_prop');
  assert.equal(q.prompt, 'Patrick Mahomes: over or under 239.5 passing yards?');
  assert.equal(q.model.pick, 'over');
  const src = { nflProps: { archive: [{ id: 'g1:1:passingYards', actual: 220 }] } };
  assert.equal(P.gradeQuestion(q, src, now + 86400e3), 'under');
  assert.equal(P.gradeQuestion(q, { nflProps: { archive: [{ id: 'g1:1:passingYards', actual: 239.5 }] } }, now + 86400e3), 'void');
});

test('Slip builder: NFL prop legs that My record can grade', () => {
  const legs = buildLegs({ nflProps: props, now, full: true });
  const leg = legs.find(l => l.id === 'nflprop:g1:2:receptions');
  assert.ok(leg);
  assert.ok(Math.abs(leg.sides[0].chance + leg.sides[1].chance - 1) < 0.002);
  const slip = slipFromSelection([{ id: leg.id, side: 'under' }], legs);
  assert.equal(slip.legs[0].grade.kind, 'nfl_prop');
  assert.equal(P.gradeQuestion({ kind: 'nfl_prop', grade: slip.legs[0].grade, start: kick }, { nflProps: { archive: [{ id: 'g1:2:receptions', actual: 4 }] } }, now + 86400e3), 'under');
  assert.equal(buildLegs({ nflProps: props, now }).filter(l => l.sport === 'NFL').length, 3, 'top 3 for non-members');
});

test('Live: an NFL prop question follows the box score', () => {
  const summary = { boxscore: { players: [{ statistics: [{ name: 'passing', labels: ['C/ATT', 'YDS', 'AVG', 'TD', 'INT'], athletes: [{ athlete: { id: '1' }, stats: ['18/26', '244', '9.4', '2', '0'] }] }] }] } };
  assert.deepEqual(nflStatValue(summary, '1', 'passingYards'), { value: 244, found: true });
  assert.deepEqual(nflStatValue(summary, '1', 'passingTds'), { value: 2, found: true });
  const q = P.buildCandidates({ nflProps: props, now }).find(x => x.kind === 'nfl_prop');
  const t = questionTrack(q);
  const game = { gameId: 'e1', state: 'in', status: '3rd 8:12', homeTeam: { abbreviation: 'KC' }, awayTeam: { abbreviation: 'DEN' } };
  const s = trackStatus(t, { nflGames: [game], nflSummaries: new Map([['e1', summary]]) });
  assert.equal(s.settled, 'over');
  assert.equal(s.progress, '244 passing yards so far');
  assert.equal(nflPropStatus({ playerId: '1', market: 'passingYards', line: 260.5 }, { ...game, state: 'post' }, summary).settled, 'under');
});
