import test from 'node:test';
import assert from 'node:assert/strict';
import { boxGame, playerGames, datesToCheck } from '../scripts/nba/boxscores.mjs';

// ESPN's NBA summary, trimmed (Spurs at Hornets, Dec 31 2026).
const names = ['MIN', 'PTS', 'FG', '3PT', 'FT', 'REB', 'AST', 'TO', 'STL', 'BLK', 'OREB', 'DREB', 'PF', '+/-'];
const line = (min, pts, reb, ast, threes) => [String(min), String(pts), '4-8', `${threes}-7`, '0-0', String(reb), String(ast), '1', '0', '0', '0', '2', '2', '+15'];
const team = (abbr, n) => ({ team: { abbreviation: abbr }, statistics: [{ names, athletes: [
  ...Array.from({ length: 5 }, (_, i) => ({ athlete: { id: `${abbr}${i}`, displayName: `${abbr} Starter ${i}` }, starter: true, stats: line(30 + i, 10 + n, 5, 3, 2) })),
  { athlete: { id: `${abbr}9`, displayName: 'Bench' }, starter: false, stats: line(12, 4, 2, 1, 0) },
  { athlete: { id: `${abbr}8`, displayName: 'Sat' }, starter: false, didNotPlay: true, stats: [] }] }] });
const summary = { header: { competitions: [{ competitors: [{ homeAway: 'home', team: { abbreviation: 'CHA' }, score: '93' }, { homeAway: 'away', team: { abbreviation: 'SA' }, score: '115' }] }] },
  boxscore: { players: [team('SA', 1), team('CHA', 0)] }, pickcenter: [{ spread: 8.5, overUnder: 204.5, details: 'SA -8.5', homeTeamOdds: { favorite: false }, awayTeamOdds: { favorite: true } }] };

test('NBA box score: every player who played, starters, the stats, the line', () => {
  const g = boxGame(summary, '2026-12-31');
  assert.deepEqual([g.home, g.away, g.hs, g.as, g.spread, g.total], ['CHA', 'SA', 93, 115, 8.5, 204.5]);
  assert.equal(g.p.length, 12, 'did-not-play left out');
  assert.deepEqual(g.p[0], ['SA0', 'SA Starter 0', 'SA', 30, 11, 5, 3, 2, 1]);
  const homeFav = boxGame({ ...summary, pickcenter: [{ spread: 3, overUnder: 220, homeTeamOdds: { favorite: true }, awayTeamOdds: { favorite: false } }] }, '2026-12-31');
  assert.equal(homeFav.spread, -3);
  assert.equal(boxGame({ ...summary, boxscore: { players: [team('SA', 1)] } }, '2026-12-31'), null, 'one team: not saved');
  const rows = playerGames({ games: { 401: g } });
  const sa = rows.find(r => r.playerId === 'SA0');
  assert.deepEqual([sa.opponent, sa.home, sa.teamSpread, sa.starter], ['CHA', false, -8.5, true]);
  assert.equal(datesToCheck({ datesDone: [] }, '2025-10-23')[0], '2025-10-22', 'newest first');
});
