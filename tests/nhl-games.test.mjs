import test from 'node:test';
import assert from 'node:assert/strict';
import { gameRecord, datesToCheck } from '../scripts/nhl/games.mjs';
import { buildState, projectStarter, projectGame, totalChances, backtest } from '../scripts/nhl/goalie-model.mjs';

const row = { id: 1, gameDate: '2026-12-30', homeTeam: { abbrev: 'NYR', score: 3 }, awayTeam: { abbrev: 'DAL', score: 4 }, gameOutcome: { lastPeriodType: 'OT' } };
const goalie = (id, extra) => ({ playerId: id, name: { default: `G${id}` }, toi: '60:00', ...extra });

test('box scores: starters, shots and goals against, in both NHL formats', () => {
  const newer = gameRecord(row, { homeTeam: { sog: 30 }, awayTeam: { sog: 33 }, playerByGameStats: {
    homeTeam: { goalies: [goalie(1, { starter: true, shotsAgainst: 33, saves: 29, goalsAgainst: 4 }), goalie(2, { starter: false, toi: '00:00' })] },
    awayTeam: { goalies: [goalie(3, { starter: true, shotsAgainst: 30, saves: 27, goalsAgainst: 3 })] } } });
  assert.deepEqual(newer, { date: '2026-12-30', home: 'NYR', away: 'DAL', hs: 3, as: 4, end: 'OT', hsog: 30, asog: 33,
    goalies: [{ id: '1', name: 'G1', team: 'NYR', starter: 1, toi: 60, sa: 33, ga: 4 }, { id: '3', name: 'G3', team: 'DAL', starter: 1, toi: 60, sa: 30, ga: 3 }] });
  // Older: "saves/shots" text and no starter flag: the goalie with the most ice time started.
  const older = gameRecord(row, { homeTeam: { sog: 30 }, awayTeam: { sog: 33 }, playerByGameStats: {
    homeTeam: { goalies: [goalie(1, { toi: '40:00', saveShotsAgainst: '20/23' }), goalie(2, { toi: '20:00', saveShotsAgainst: '9/10' })] },
    awayTeam: { goalies: [goalie(3, { saveShotsAgainst: '27/30' })] } } });
  assert.deepEqual(older.goalies.map(g => [g.id, g.starter, g.sa, g.ga]), [['1', 1, 23, 3], ['2', 0, 10, 1], ['3', 1, 30, 3]]);
  assert.equal(gameRecord(row, { playerByGameStats: {} }), null, 'no goalies: not saved');
  assert.ok(datesToCheck({ datesDone: [] }, '2025-10-10').join() === '2025-10-07,2025-10-08,2025-10-09');
});

// A small league: four teams, each with a starter and a backup. Team D's
// backup (D2) lets in far more.
function league() {
  const games = [], teams = ['A', 'B', 'C', 'D'];
  let day = 0, seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let round = 0; round < 60; round++) {
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      if (i === j || (i + j + round) % 3) continue;
      const date = new Date(Date.UTC(2025, 9, 7) + day++ * 86400000 / 2).toISOString().slice(0, 10);
      const [home, away] = [teams[i], teams[j]];
      const g = t => `${t}${rnd() < 0.3 ? 2 : 1}`;
      const hg = g(home), ag = g(away), hsog = 30, asog = 30;
      const leak = id => (id === 'D2' ? 0.2 : 0.09);
      const hs = Math.round(hsog * leak(ag)), as = Math.round(asog * leak(hg));
      games.push({ date, home, away, hs, as, end: 'REG', hsog, asog, goalies: [
        { id: hg, name: hg, team: home, starter: 1, toi: 60, sa: asog, ga: as }, { id: ag, name: ag, team: away, starter: 1, toi: 60, sa: hsog, ga: hs }] });
    }
  }
  return games;
}

test('the goalie in net moves the projected total', () => {
  const games = league(), state = buildState(games, '2030-01-01');
  assert.ok(state.goalies.get('D2').save < state.goalies.get('D1').save - 0.03, 'D2 rated well below D1');
  const withStarter = projectGame(state, 'A', 'D', 'A1', 'D1').total, withBackup = projectGame(state, 'A', 'D', 'A1', 'D2').total;
  assert.ok(withBackup - withStarter > 0.5, `backup adds goals: ${withStarter.toFixed(2)} -> ${withBackup.toFixed(2)}`);
  const bt = backtest(games);
  assert.ok(bt.all.withGoalies < bt.all.noGoalies, 'knowing the goalie beats not knowing');
});

test('starter projection: most recent starts, partner on a back-to-back, confirmed wins', () => {
  const g = (date, id) => ({ date, home: 'NYR', away: 'X', hs: 2, as: 2, hsog: 30, asog: 30, goalies: [{ id, name: id, team: 'NYR', starter: 1 }, { id: 'x', name: 'x', team: 'X', starter: 1 }] });
  const games = [g('2026-12-20', 'S'), g('2026-12-22', 'S'), g('2026-12-24', 'B'), g('2026-12-27', 'S'), g('2026-12-29', 'S')];
  assert.equal(projectStarter(games, 'NYR', '2026-12-31').id, 'S');
  const b2b = projectStarter(games, 'NYR', '2026-12-30');
  assert.deepEqual([b2b.id, b2b.status], ['B', 'projected']); assert.match(b2b.reason, /back-to-back/);
  assert.equal(projectStarter(games, 'NYR', '2026-12-30', { confirmed: { id: 'S', name: 'S' } }).status, 'confirmed');
});

test('total chances add up, and whole lines can push', () => {
  const half = totalChances(6.1, 5.5), whole = totalChances(6.1, 6);
  assert.ok(Math.abs(half.over + half.under - 1) < 1e-9 && half.push === 0);
  assert.ok(whole.push > 0.1 && Math.abs(whole.over + whole.under + whole.push - 1) < 1e-9);
  assert.ok(totalChances(7, 5.5).over > totalChances(5, 5.5).over);
});
