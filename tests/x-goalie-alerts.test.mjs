import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGoalies } from '../scripts/nhl/live-board.mjs';
import { pickGoalies } from '../scripts/nhl/goalies.mjs';
import { publishedGoalies } from '../scripts/nhl/goalie-pick.mjs';
import { goalieAlerts } from '../scripts/x/live.mjs';
import { choosePost } from '../scripts/x/run.mjs';

// Team PIT: Silovs starts most; Murashov is the backup and lets in more.
function history() {
  const games = [];
  for (let i = 0; i < 40; i++) {
    const date = new Date(Date.UTC(2026, 9, 10) + i * 2 * 86400000).toISOString().slice(0, 10);
    const backup = i % 4 === 3;
    const g = backup ? { id: 'M', name: 'S. Murashov', ga: 5 } : { id: 'S', name: 'A. Silovs', ga: 2 };
    games.push({ date, home: 'PIT', away: 'OPP', hs: 3, as: g.ga, hsog: 30, asog: 30, goalies: [
      { id: g.id, name: g.name, team: 'PIT', starter: 1, toi: 60, sa: 30, ga: g.ga }, { id: 'O', name: 'O. Goalie', team: 'OPP', starter: 1, toi: 60, sa: 30, ga: 3 }] });
  }
  return games;
}

test('board: goalies attached before puck drop, skaters adjusted, an X alert with the new chances', async () => {
  const goalieGames = history();
  const game = { gameId: 9, state: 'FUT', startTimeUTC: '2027-01-01T23:00:00Z', away: { abbreviation: 'OPP', name: 'Opp' }, home: { abbreviation: 'PIT', name: 'Pittsburgh Penguins' } };
  const players = [{ playerId: 1, playerName: 'Big Shooter', team: 'OPP', gameId: 9, goalProbability: 30 }, { playerId: 2, playerName: 'Home Guy', team: 'PIT', gameId: 9, goalProbability: 20 }];
  const source = async () => ({ goalies: new Map([['PIT', { name: 'Sergei Murashov', status: 'confirmed' }]]), note: '1 game read' });
  const picked = await pickGoalies({ date: '2027-01-01', goalieGames, source })([game]);
  assert.equal(picked.byTeam.get('OPP').status, 'projected', 'no news: our rotation guess');
  const out = applyGoalies({ matchups: [game], players, goaliesByTeam: picked.byTeam });
  // The site's live board reuses what the refresh published, for the same day only.
  assert.equal(publishedGoalies({ date: '2027-01-01', games: out.matchups }, '2027-01-01').byTeam.get('PIT').name, 'Sergei Murashov');
  assert.equal(publishedGoalies({ date: '2026-12-31', games: out.matchups }, '2027-01-01').byTeam.size, 0);
  const shooter = out.players.find(p => p.playerId === 1);
  assert.equal(shooter.goalProbabilityBeforeGoalie, 30); assert.ok(shooter.goalProbability > 30);
  assert.equal(shooter.facingGoalie.name, 'Sergei Murashov');
  const board = { sport: 'NHL', games: out.matchups, players: out.players };
  const now = Date.parse('2027-01-01T21:00:00Z');
  const [alert] = goalieAlerts(board, now);
  assert.equal(alert.id, 'nhl-goalie:9:PIT');
  assert.match(alert.text, /BACKUP IN NET: PIT/); assert.match(alert.text, /Sergei Murashov starts for PIT vs OPP tonight \(confirmed\)\. A\. Silovs sits\./);
  assert.match(alert.text, /OPP goal chances tonight \(with A\. Silovs in net\):\nBig Shooter \d+% \(\d+%\)/);
  assert.ok(shooter.goalProbability > shooter.goalProbabilityVsUsual);
  assert.doesNotMatch(alert.text, /edge|value|lock|https?:/i);
  assert.equal(goalieAlerts(board, Date.parse('2027-01-01T22:55:00Z')).length, 0, '5 minutes out: too late');
  assert.equal(goalieAlerts({ ...board, games: [{ ...out.matchups[0], goalies: { ...out.matchups[0].goalies, home: { ...out.matchups[0].goalies.home, status: 'likely' } } }] }, now).length, 0, 'likely is not enough to post');
  // The X runner posts it before anything else, once.
  const chosen = choosePost({ ledger: { posts: [] }, data: { nhlBoard: board }, now, channel: 'X' });
  assert.equal(chosen.id, 'nhl-goalie:9:PIT');
  assert.notEqual(choosePost({ ledger: { posts: [{ id: 'nhl-goalie:9:PIT', kind: 'alert', postedAt: new Date(now).toISOString() }] }, data: { nhlBoard: board }, now, channel: 'X' })?.id, 'nhl-goalie:9:PIT');
});
