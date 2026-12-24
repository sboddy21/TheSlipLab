import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { consensusLines, eligible, lineKey, overChance, propRows, propsRecord, updateArchive } from '../scripts/nfl/props.mjs';
import { buildProps } from '../scripts/nfl/build_nfl_props.mjs';
import { buildNflPage } from '../scripts/nfl/build_nfl_page.mjs';
import { chanceText, viewRows } from '../website/assets/tsl/nfl.js';

const role = (id, name, position, season, extra = {}) => ({ playerId: id, playerName: name, team: 'KC', position, depth: { rank: 1 }, currentSeasonUsage: { games: 10, seasonPerGame: season, last3PerGame: season }, ...extra });

test('over chances: further from the projection, more sure; counts too', () => {
  assert.ok(Math.abs(overChance('passingYards', 250, 250) - 0.5) < 0.01);
  assert.ok(overChance('passingYards', 220.5, 250) > 0.6);
  assert.ok(overChance('passingYards', 280.5, 250) < 0.4);
  assert.ok(overChance('rushingYards', 60, 60) < 0.5, 'lopsided stat: the middle sits below the average');
  assert.ok(overChance('receptions', 4.5, 5.2) > 0.5);
  assert.ok(Math.abs(overChance('passingTds', 1.5, 1.6) - (1 - Math.exp(-1.6) * 2.6)) < 1e-6);
  assert.equal(overChance('passingYards', null, 250), null);
});

test('who gets a projection', () => {
  assert.equal(eligible('passingYards', role('1', 'QB One', 'QB', { passingYards: 240, rushingYards: 10 })), true);
  assert.equal(eligible('passingYards', role('2', 'QB Two', 'QB', { passingYards: 240 }, { depth: { rank: 2 } })), false, 'backup');
  assert.equal(eligible('rushingYards', role('3', 'RB', 'RB', { rushingYards: 70, receptions: 3 })), true);
  assert.equal(eligible('receptions', role('4', 'WR', 'WR', { receptions: 1.5 })), false);
  assert.equal(eligible('receptions', role('5', 'WR', 'WR', { receptions: 6 }, { currentSeasonUsage: { games: 2, seasonPerGame: { receptions: 6 } } })), false, 'needs 3 games');
});

test('sportsbook lines: the line most books are on, typical prices', () => {
  const q = (book, line, side, price, player = 'Patrick Mahomes II', market = 'player_pass_yds') => ({ provider: 'PropLine', market, player, side, line, price, bookKey: book, kickoff: '2027-01-03T18:00:00Z' });
  const lines = consensusLines({ quotes: [q('dk', 254.5, 'over', -115), q('dk', 254.5, 'under', -105), q('fd', 254.5, 'over', -110), q('fd', 254.5, 'under', -110), q('mgm', 249.5, 'over', -120), q('mgm', 249.5, 'under', 100), q('pin', 260.5, 'over', -110)] }, Date.parse('2027-01-01T00:00:00Z'));
  const l = lines.get(lineKey('Patrick Mahomes', 'passingYards'));
  assert.equal(l.line, 254.5);
  assert.equal(l.books, 2);
  assert.equal(consensusLines({ quotes: [q('dk', 254.5, 'over', -115)] }, Date.parse('2027-01-05T00:00:00Z')).size, 0, 'kicked off');
});

test('rows, locking at kickoff, grading from the box score', () => {
  const now = Date.parse('2027-01-03T12:00:00Z');
  const roles = { roles: [role('1', 'Patrick Mahomes', 'QB', { passingYards: 250, passingTds: 1.8, rushingYards: 20 }), role('2', 'Travis Kelce', 'TE', { receptions: 5.6, receivingYards: 60 })] };
  const assignments = [{ playerId: '1', gameId: 'g1', opponent: 'DEN', homeAway: 'home' }, { playerId: '2', gameId: 'g1', opponent: 'DEN', homeAway: 'home' }];
  const games = [{ gameId: 'g1', kickoffUTC: '2027-01-03T21:25:00Z' }];
  const lines = new Map([[lineKey('Patrick Mahomes', 'passingYards'), { line: 239.5, over: -110, under: -110, books: 3 }], [lineKey('Travis Kelce', 'receptions'), { line: 5.5, over: -120, under: -100, books: 4 }]]);
  const rows = propRows({ roles, assignments, practice: { players: [{ playerId: '2', gameStatus: 'uncertain' }] }, lines, games, now });
  assert.deepEqual(rows.map(r => r.market).sort(), ['passingTds', 'passingYards', 'receivingYards', 'receptions']);
  const py = rows.find(r => r.market === 'passingYards');
  assert.equal(py.pick, 'over');
  assert.ok(py.pickChance > 0.5);
  assert.equal(rows.find(r => r.market === 'receptions').limited, true);
  assert.equal(propRows({ roles, assignments, practice: { players: [{ playerId: '1', gameStatus: 'out' }] }, lines, games, now }).filter(r => r.playerId === '1').length, 0);
  // Players with no games this season have no usage at all: skipped, not a crash.
  assert.equal(propRows({ roles: { roles: [...roles.roles, { playerId: '9', playerName: 'Rookie', position: 'WR', currentSeasonUsage: null }] }, assignments: [...assignments, { playerId: '9', gameId: 'g1' }], lines, games, now }).length, rows.length);

  let archive = updateArchive([], rows, null, now);
  assert.equal(archive.length, 4);
  const changed = rows.map(r => ({ ...r, projection: 999 }));
  archive = updateArchive(archive, changed, null, Date.parse('2027-01-03T22:00:00Z'));
  assert.notEqual(archive.find(r => r.market === 'passingYards').projection, 999, 'locked at kickoff');
  const history = { games: [{ gameId: 'g1', players: [{ playerId: '1', passingYards: 301, passingTds: 3, rushingYards: 5 }, { playerId: '2', receptions: 4, receivingYards: 41 }] }] };
  archive = updateArchive(archive, [], history, Date.parse('2027-01-04T05:00:00Z'));
  const by = m => archive.find(r => r.market === m);
  assert.equal(by('passingYards').result, 'hit');
  // 5.6 a game against a 5.5 line is still under 50% to reach 6, so the call is under; he had 4.
  assert.equal(by('receptions').pick, 'under');
  assert.equal(by('receptions').result, 'hit');
  assert.equal(by('passingTds').result, 'no_line');
  const rec = propsRecord(archive);
  assert.equal(rec.passingYards.hits, 1);
  assert.equal(rec.passingYards.typicalMiss, 51);
  assert.equal(rec.passingTds.projections, 1);
});

test('the chances hold up on this season\'s real games (lines near the projection)', () => {
  let history;
  try { history = JSON.parse(fs.readFileSync(new URL('../data/nfl/current_usage_games.json', import.meta.url), 'utf8')); } catch { return; }
  const games = [...history.games].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
  const logs = new Map();
  for (const g of games) for (const p of g.players) logs.set(p.playerId, [...(logs.get(p.playerId) || []), p]);
  for (const [market, minAvg] of [['passingYards', 150], ['rushingYards', 25], ['receptions', 2.5], ['receivingYards', 25]]) {
    let pred = 0, act = 0, n = 0;
    for (const log of logs.values()) for (let i = 3; i < log.length; i++) {
      const avg = log.slice(0, i).reduce((s, g) => s + g[market], 0) / i;
      if (avg < minAvg) continue;
      for (const m of [0.85, 1, 1.15]) { const line = Math.floor(avg * m) + 0.5; pred += overChance(market, line, avg); act += log[i][market] > line ? 1 : 0; n++; }
    }
    if (n < 150) continue;
    assert.ok(Math.abs(pred / n - act / n) < 0.08, `${market}: shown ${(pred / n).toFixed(3)} vs happened ${(act / n).toFixed(3)}`);
  }
});

test('page file and page: props views, receiving gets its line', () => {
  const now = Date.parse('2027-01-03T12:00:00Z');
  const props = buildProps({ now, roles: { roles: [role('2', 'Travis Kelce', 'TE', { receptions: 5.6, receivingYards: 60 })] },
    matchup: { week: 18, games: [{ gameId: 'g1', kickoffUTC: '2027-01-03T21:25:00Z' }], playerAssignments: [{ playerId: '2', gameId: 'g1', opponent: 'DEN', homeAway: 'home' }] },
    odds: { quotes: [{ provider: 'PropLine', market: 'player_reception_yds', player: 'Travis Kelce', side: 'over', line: 55.5, price: -110, bookKey: 'dk', kickoff: '2027-01-03T21:25:00Z' }, { provider: 'PropLine', market: 'player_reception_yds', player: 'Travis Kelce', side: 'under', line: 55.5, price: -110, bookKey: 'dk', kickoff: '2027-01-03T21:25:00Z' }] } });
  const page = buildNflPage({ td: { week: 18, rows: [] }, receiving: { rows: [{ playerId: '2', playerName: 'Travis Kelce', team: 'KC', gameId: 'g1', launchEligible: true, receivingYardsProjection: 60 }] }, schedule: {}, props, now });
  assert.equal(page.props.receptions.length, 1);
  const rec = viewRows(page, 'receiving');
  assert.equal(rec[0].line, 55.5);
  assert.match(chanceText(rec[0]), /% (over|under)$/);
  assert.equal(viewRows(page, 'passingYards').length, 0);
});
