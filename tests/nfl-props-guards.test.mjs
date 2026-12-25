import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../scripts/x/markets.mjs';
import { fitLineWeight, leanTowardLine, overChance, PROPS_MODEL } from '../scripts/nfl/props.mjs';

// The Dec 24 2026 HOU at PHI post, as the model saw it at 4:16 PM.
const kick = '2026-12-25T01:15:00Z';
const r = (playerId, name, team, opponent, market, line, pick, pickChance) => ({ id: `g1:${playerId}:${market}`, market, playerId, name, team, opponent, gameId: 'g1', kickoff: kick, line, pick, pickChance, projection: 0, overChance: pick === 'over' ? pickChance : 1 - pickChance });
const dec24 = { model: { version: 'nfl-props-2' }, rows: [
  r('1', 'Woody Marks', 'HOU', 'PHI', 'rushingYards', 50.5, 'under', 0.77),
  r('2', 'C.J. Stroud', 'HOU', 'PHI', 'passingYards', 215.5, 'over', 0.70),
  r('3', 'Dalton Schultz', 'HOU', 'PHI', 'receptions', 2.5, 'over', 0.64),
  r('4', 'Tank Dell', 'HOU', 'PHI', 'receivingYards', 28.5, 'over', 0.63),
  r('5', 'DeVonta Smith', 'PHI', 'HOU', 'receptions', 4.5, 'over', 0.62),
  r('6', 'Xavier Hutchinson', 'HOU', 'PHI', 'receptions', 3.5, 'under', 0.61)
] };

test('no more than 2 per team, 3 per game, and one pick per direction on a passing game', () => {
  const picks = M.nflProps(dec24, Date.parse('2026-12-24T23:45:00Z'));
  assert.deepEqual(picks.map(p => p.player), ['Woody Marks', 'C.J. Stroud', 'DeVonta Smith']);
  const sameDir = M.nflProps({ rows: [dec24.rows[1], dec24.rows[2], dec24.rows[5]] }, Date.parse('2026-12-24T23:45:00Z'));
  assert.deepEqual(sameDir.map(p => p.player), ['C.J. Stroud', 'Xavier Hutchinson'], 'a second HOU passing-game over is skipped; an under is allowed');
});

test('NFL props post per kickoff time, 10 to 80 minutes before', () => {
  const rows = [{ ...dec24.rows[0] }, { ...dec24.rows[4], kickoff: '2026-12-25T21:30:00Z' }];
  assert.deepEqual(M.nflPropSlots({ rows }, Date.parse('2026-12-24T21:16:00Z')), [], '4:16 PM is too early');
  assert.deepEqual(M.nflPropSlots({ rows }, Date.parse('2026-12-25T00:00:00Z')), [kick], '7:00 PM, 75 minutes out');
  assert.deepEqual(M.nflPropSlots({ rows }, Date.parse('2026-12-25T01:10:00Z')), [], 'too late');
  const post = M.picksPost('NFL', M.nflProps(dec24, Date.parse('2026-12-25T00:00:00Z'), 10, { kickoff: kick }), Date.parse('2026-12-25T00:00:00Z'), kick);
  assert.equal(post.id, `picks:NFL:2026-12-24:${kick}`);
});

test('one recap per day across kickoff-time posts', () => {
  const picks = [
    { sport: 'NFL', market: 'player_rush_yds', stat: 'rushing yards', player: 'A', team: 'X', opponent: 'Y', side: 'under', line: 50.5, projection: 40, chance: 70, result: 'win', postId: 'picks:NFL:2026-12-27:2026-12-27T18:00:00Z' },
    { sport: 'NFL', market: 'player_rush_yds', stat: 'rushing yards', player: 'B', team: 'Z', opponent: 'W', side: 'over', line: 60.5, projection: 75, chance: 65, result: 'loss', postId: 'picks:NFL:2026-12-27:2026-12-27T21:25:00Z' }
  ];
  const recap = M.recapPost({ id: 'picks:NFL:2026-12-27:2026-12-27T18:00:00Z', sport: 'NFL', date: '2026-12-27' }, picks);
  assert.equal(recap.id, 'recap:NFL:2026-12-27');
  assert.match(recap.messages.join('\n'), /A \(X vs Y\)[\s\S]*B \(Z vs W\)/);
  assert.equal(M.recapPost({ id: 'picks:NFL:2026-12-27:x', sport: 'NFL', date: '2026-12-27' }, [{ ...picks[0] }, { ...picks[1], result: undefined }]), null, 'waits until every post that day is graded');
});

test('chances lean halfway toward the line', () => {
  assert.equal(PROPS_MODEL.lineWeight, 0.5);
  assert.equal(leanTowardLine(266.4, 215.5, 0.5), 240.95);
  const raw = overChance('passingYards', 215.5, 266.4), leaned = overChance('passingYards', 215.5, leanTowardLine(266.4, 215.5, 0.5));
  assert.ok(raw > 0.7 && leaned < 0.65 && leaned > 0.5);
});

test('line weight is refitted only with enough graded picks, and only if it checks out better', () => {
  assert.deepEqual(fitLineWeight([]), { weight: 0.5, rows: 0, fitted: false });
  // Books are right and the season average is noise: the fit should lean further toward the line.
  const rows = [];
  for (let i = 0; i < 400; i++) {
    const line = 200 + (i % 7) * 10, projection = line + ((i * 37) % 81) - 40;
    const actual = line + (((i * 53) % 61) - 30) * 3 + 0.5;
    rows.push({ market: 'passingYards', line, projection, actual, kickoff: new Date(Date.UTC(2026, 9, 1) + i * 36e5).toISOString() });
  }
  const fit = fitLineWeight(rows);
  assert.equal(fit.rows, 400);
  assert.ok(fit.weight <= 0.5);
});
