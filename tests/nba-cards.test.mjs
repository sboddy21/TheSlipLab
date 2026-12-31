import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zoneOf, gameShots, aggregate, datesToCheck, ZONES, shotSpot } from '../scripts/nba/shot_zones.mjs';
import { buildCards, caseFacts, withoutSplit, outGroups, zoneLevel, ordinal } from '../scripts/nba/build_nba_cards.mjs';
import { seasonGameLog } from '../scripts/nba/build_nba_history.js';
import { barsView, cardSummary } from '../website/assets/tsl/nba.js';

// Real ESPN shooting plays from the Dec 25 2026 Knicks-Spurs game.
const real = JSON.parse(fs.readFileSync(new URL('./fixtures/nba/espn-shots-dec25.json', import.meta.url), 'utf8')).plays;

test('shots land in the right zone from ESPN coordinates', () => {
  const byText = t => zoneOf(real.find(p => p.text.startsWith(t)));
  assert.equal(byText('Karl-Anthony Towns makes layup'), 'rim');
  assert.equal(byText('Jalen Brunson makes 21-foot'), 'mid');
  assert.equal(byText('Jalen Brunson misses 17-foot'), 'mid');
  assert.equal(byText('Victor Wembanyama misses 25-foot three'), 'above3');
  assert.equal(byText('OG Anunoby misses 22-foot three'), 'corner3');
  assert.equal(byText('Jalen Brunson makes 10-foot'), 'paint');
  assert.equal(byText('Jalen Brunson makes free throw'), null);
});

const shot = (team, shooter, x, y, made, pts = 2, text = 'jump shot') => ({ shootingPlay: true, scoringPlay: made, pointsAttempted: pts, text, coordinate: { x, y }, team: { id: team }, participants: [{ athlete: { id: shooter } }] });
const summary = (date, plays) => ({ header: { competitions: [{ date: `${date}T00:00Z`, competitors: [{ team: { id: '1', abbreviation: 'PHX' } }, { team: { id: '2', abbreviation: 'DAL' } }] }] }, plays });

test('a game counts each shooter and the defense that faced him', () => {
  const plays = [];
  for (let i = 0; i < 40; i++) plays.push(shot('1', 'booker', 10, 15, i % 2 === 0));     // mid-range, PHX
  for (let i = 0; i < 30; i++) plays.push(shot('2', 'flagg', 25, 1, i % 3 !== 0, 2, 'layup')); // rim, DAL
  const g = gameShots(summary('2026-12-20', plays));
  assert.deepEqual(g.players.booker.z.mid, [40, 20]);
  assert.deepEqual(g.defense.DAL.mid, [40, 20], 'Dallas defended the Phoenix shots');
  assert.deepEqual(g.defense.PHX.rim, [30, 20]);
  assert.equal(gameShots(summary('2026-12-20', plays.slice(0, 20))), null, 'a thin play-by-play is skipped');
  assert.equal(g.players.booker.s.length, 40, 'every spot kept for the shot chart');
  assert.deepEqual(g.players.booker.s.slice(0, 2), [[10, 15, 1], [10, 15, 0]]);
  assert.equal(g.spots, 1);
});

test('shot spots for the charts: ESPN half-court coordinates, real Knicks-Spurs shots (Dec 30 2026)', () => {
  const spot = t => shotSpot(real.find(p => p.text.startsWith(t)));
  assert.deepEqual(spot('Karl-Anthony Towns makes layup'), [24, 0]);
  assert.deepEqual(spot('OG Anunoby misses 22-foot three'), [48, 0], 'corner three on the baseline');
  assert.deepEqual(spot('Jalen Brunson makes 21-foot'), [11, 17]);
  assert.equal(shotSpot({ coordinate: { x: 25, y: 70 } }), null, 'heaves from past half court left off');
  assert.equal(shotSpot({ coordinate: { x: -214748340, y: -214748365 } }), null, 'ESPN placeholder coordinates left off');
});

test('season zones: shares per player, defenses ranked 1st = softest', () => {
  const games = {};
  const teams = ['AAA', 'BBB', 'CCC'];
  teams.forEach((t, i) => {
    const z = Object.fromEntries(ZONES.map(k => [k, [50, 20 + i * 5]]));
    games[t] = { date: '2026-12-01', teams: [t, 'ZZZ'], players: { [`p${i}`]: { team: 'ZZZ', z: { ...Object.fromEntries(ZONES.map(k => [k, [0, 0]])), mid: [30, 12], rim: [10, 6] } } }, defense: { [t]: z } };
  });
  const out = aggregate({ games });
  assert.equal(out.teams.CCC.zones.mid.rank, 1, 'CCC allows the most');
  assert.equal(out.teams.AAA.zones.mid.rank, 3);
  assert.equal(out.teams.CCC.zones.mid.pct, 60);
  assert.equal(out.players.p0.zones.mid.share, 75);
  assert.equal(out.players.p0.zones.rim.pct, 60);
  assert.equal(zoneLevel(1, 30), 'soft');
  assert.equal(zoneLevel(15, 30), 'average');
  assert.equal(zoneLevel(30, 30), 'tough');
  assert.equal(ordinal(22), '22nd');
});

test('dates to check skip finished days and stop before today', () => {
  const dates = datesToCheck({ datesDone: ['2026-10-20'] }, '2026-10-23');
  assert.deepEqual(dates, ['2026-10-21', '2026-10-22']);
});

test('season game log: opponent, home or road, newest first', () => {
  const log = seasonGameLog([
    { gameDate: '2026-12-20T00:00:00Z', matchup: '@ DAL', minutes: 35, points: 31, rebounds: 4, assists: 6, threesMade: 3 },
    { gameDate: '2026-12-22T00:00:00Z', matchup: 'vs HOU', minutes: 33, points: 22, rebounds: 5, assists: 8, threesMade: 1 }
  ]);
  assert.deepEqual(log[0], { d: '2026-12-22', opp: 'HOU', home: true, min: 33, pts: 22, reb: 5, ast: 8, fg3: 1 });
  assert.equal(log[1].home, false);
});

const day = n => `2026-11-${String(n).padStart(2, '0')}`;
const logOf = (values, start = 1) => values.map((v, i) => ({ d: day(30 - i - start + 1), opp: i % 3 ? 'SAC' : 'DAL', home: i % 2 === 0, min: 34, pts: v, reb: 5, ast: 6, fg3: 2 }));

test('without a teammate: only dates after his first game that he missed', () => {
  const games = logOf([30, 31, 20, 22, 33, 35, 21, 19]);
  const mate = games.filter((g, i) => i >= 2 && i !== 4).map(g => ({ ...g }));
  assert.deepEqual(withoutSplit(games, mate).map(g => g.pts), [30, 31, 33], 'his two most recent games, while the teammate is out, count too');
});

test('case for and against, from the numbers only', () => {
  const games = logOf([34, 36, 31, 33, 30, 29, 25, 31, 32, 30, 22, 24, 26, 21, 20]);
  const c = caseFacts({ name: 'Devin Booker', stat: 'points', projection: 29.3, line: 28.5, games, home: true, opponent: 'DAL', out: [], history: new Map(),
    zones: { rim: { share: 12 }, paint: { share: 23 }, mid: { share: 32 }, corner3: { share: 1 }, above3: { share: 31 } },
    oppZones: { mid: { pct: 45, rank: 1, of: 30 }, rim: { pct: 60, rank: 17, of: 30 }, paint: { pct: 40, rank: 8, of: 30 }, corner3: { pct: 36, rank: 28, of: 30 }, above3: { pct: 35, rank: 12, of: 30 } } });
  assert.ok(c.over.some(f => f.title === 'Over in 9 of his last 10'));
  assert.ok(c.over.some(f => /32% of his shots are mid-range\. Teams hit 45% there against DAL, 1st softest/.test(f.text)));
  assert.ok(c.over.length <= 3 && c.under.length <= 3);
  assert.ok([...c.over, ...c.under].every(f => !/\b(edge|value|lock|guarantee)/i.test(f.text + f.title)));
});

test('cards: every page player, zones against tonight’s defense, teammates out', () => {
  const page = { date: '2026-12-26', season: '2026-27', projectionsAt: '2026-12-26T15:00:00Z', players: [
    { id: '10', name: 'Cooper Flagg', team: 'DAL', opponent: 'PHX', home: true, start: '2026-12-27T01:00Z', gameId: '9', position: 'F', injury: null, minutes: 35,
      stats: { points: { projection: 29.3, line: 28.5, season: 27.1, last5: 34 }, rebounds: { projection: 8.1, line: 7.5, season: 7.8, last5: 8 } } }] };
  const flagg = logOf([34, 36, 31, 33, 30, 29, 25, 31, 32, 30, 22, 24, 26, 21, 20]);
  const washington = flagg.filter((_, i) => i >= 7).map(g => ({ ...g, pts: 10 }));
  const history = { players: [{ playerId: '10', seasonGames: flagg }, { playerId: '11', seasonGames: washington }] };
  const availability = { players: [{ playerId: '11', player: 'P.J. Washington', team: 'DAL', unavailable: true }] };
  const plays = [];
  for (let i = 0; i < 70; i++) plays.push(shot('2', '10', 25, 1, i % 2 === 0, 2, 'layup'));
  for (let i = 0; i < 70; i++) plays.push(shot('1', '20', 25, 1, i % 4 === 0, 2, 'layup'));
  const shots = { games: { g1: gameShots(summary('2026-12-20', plays)) } };
  const cards = buildCards({ page, history, availability, shots, now: Date.parse('2026-12-26T15:05:00Z') });
  const c = cards.players[0];
  assert.equal(cards.sport, 'NBA');
  assert.deepEqual(c.out, ['P.J. Washington']);
  assert.match(c.stats.points.case.over.map(f => f.text).join(' '), /without Washington/);
  assert.equal(c.stats.points.last10.length, 10);
  assert.equal(c.stats.points.last10.at(-1).v, 34, 'oldest to newest, ending with his last game');
  assert.equal(c.stats.points.chance, null, 'no points chance: never calibrated');
  assert.equal(c.stats.rebounds.chance.side, 'over');
  assert.equal(c.zones.rim.share, 100);
  assert.equal(c.zones.rim.rank, 1, 'PHX allowed the rim shots');
  assert.equal(c.stats.points.avg.venueLabel, 'Home');
});

test('page helpers: bars against the line and the summary tiles', () => {
  const bars = barsView([{ v: 17, opp: 'BOS' }, { v: 38, opp: 'SAS' }], 28.5);
  assert.equal(bars[0].over, false);
  assert.equal(bars[1].over, true);
  assert.ok(bars.at(-1).lineY > 0 && bars.at(-1).lineY < 130);
  assert.deepEqual(cardSummary({ projection: 29.3, line: 28.5, chance: null }), [['Projection', '29'], ['Line', '28.5'], ['Lean', 'Over']]);
  assert.deepEqual(cardSummary({ projection: 5.2, line: 7.5, chance: { side: 'under', pct: 80 } })[2], ['Model chance', 'Under 80%']);
});

test('teammates out for the same games make one reason, not two', () => {
  const games = logOf([34, 36, 31, 33, 30, 29, 25, 21, 22, 20, 22, 24, 26, 21, 20]);
  const irving = games.slice(7).map(g => ({ ...g }));
  const washington = games.slice(7).map(g => ({ ...g }));
  const lively = games.filter((_, i) => i !== 9 && i !== 10 && i !== 11).map(g => ({ ...g }));
  const history = new Map([['1', irving], ['2', washington], ['3', lively]]);
  const out = [{ id: '1', name: 'Kyrie Irving' }, { id: '2', name: 'P.J. Washington' }, { id: '3', name: 'Dereck Lively II' }];
  const groups = outGroups(games, out, history);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].mates.map(m => m.name), ['Kyrie Irving', 'P.J. Washington']);
  assert.equal(groups[0].games.length, 7);
  const c = caseFacts({ name: 'Cooper Flagg', stat: 'points', projection: 27.7, line: 29.5, games, home: true, opponent: 'PHX', out, history });
  const titles = c.over.map(f => f.title);
  assert.ok(titles.includes('Kyrie Irving and P.J. Washington are out'));
  assert.ok(!titles.includes('Kyrie Irving is out') && !titles.includes('P.J. Washington is out'));
  assert.match(c.over.find(f => f.title.includes('Irving')).text, /in 7 games without both this season/);
});

test('he is out: the teammate who gained most, games both played versus games he missed', async () => {
  const { outImpact } = await import('../scripts/nba/build_nba_cards.mjs');
  const day = n => `2026-12-${String(n).padStart(2, '0')}`;
  // Wagner played Dec 1-10 and has missed Dec 11-16; Suggs and Banchero played all 16.
  const wagner = Array.from({ length: 10 }, (_, i) => ({ d: day(10 - i), pts: 22 })).map(g => ({ ...g, reb: 5, ast: 3, fg3: 2 }));
  const suggs = Array.from({ length: 16 }, (_, i) => ({ d: day(16 - i), pts: i < 6 ? 23 : 10, reb: 4, ast: i < 6 ? 6 : 5, fg3: 1 }));
  const banchero = Array.from({ length: 16 }, (_, i) => ({ d: day(16 - i), pts: 25, reb: 8, ast: 5, fg3: 1 }));
  const logs = new Map([['w', wagner], ['s', suggs], ['b', banchero]]);
  const players = [{ id: 's', name: 'Jalen Suggs', team: 'ORL', opponent: 'TOR', stats: { points: {}, assists: {} } }, { id: 'b', name: 'Paolo Banchero', team: 'ORL', opponent: 'TOR', stats: { points: {} } }];
  const out = outImpact({ outByTeam: new Map([['ORL', [{ id: 'w', name: 'Franz Wagner' }]]]), logs, players });
  assert.deepEqual(out.points, [{ out: { id: 'w', name: 'Franz Wagner', team: 'ORL' }, player: { id: 's', name: 'Jalen Suggs', team: 'ORL', opponent: 'TOR' },
    with: 10, without: 23, gain: 13, gamesWithout: 6, gamesWith: 10 }]);
  assert.deepEqual(out.assists, [], 'a one-assist bump is below the bar');
  assert.deepEqual(out.rebounds, []);
});

test('he is out: arrows share one scale', async () => {
  const { impactScale } = await import('../website/assets/tsl/nba.js');
  const scale = impactScale([{ with: 9.5, without: 23.3 }, { with: 6.8, without: 14.1 }]);
  const a = scale({ with: 9.5, without: 23.3 }), b = scale({ with: 6.8, without: 14.1 });
  assert.ok(a.to > b.to && a.from > b.from && a.to <= 386);
});

test('he is out: one row per player, and at least 5 games each way', async () => {
  const { outImpact } = await import('../scripts/nba/build_nba_cards.mjs');
  const day = n => `2026-12-${String(n).padStart(2, '0')}`;
  const log = (n, f) => Array.from({ length: n }, (_, i) => ({ d: day(20 - i), pts: f(i), reb: 4, ast: 3, fg3: 1 }));
  // Gillespie missed the last 6, Brooks the last 7; Booker scored more in both stretches.
  const gillespie = log(20, () => 10).slice(6), brooks = log(20, () => 12).slice(7);
  const booker = log(20, i => (i < 6 ? 35 : 25)), bittle = log(20, i => (i < 3 ? 9 : 1));
  const thin = log(20, () => 8).slice(3); // a teammate out for only 3 games
  const logs = new Map([['g', gillespie], ['b', brooks], ['bk', booker], ['t', thin], ['bt', bittle]]);
  const players = [{ id: 'bk', name: 'Devin Booker', team: 'PHX', stats: { points: {} } }, { id: 'bt', name: 'Nate Bittle', team: 'TOR', stats: { points: {} } }];
  const out = outImpact({ outByTeam: new Map([['PHX', [{ id: 'g', name: 'Collin Gillespie' }, { id: 'b', name: 'Dillon Brooks' }]], ['TOR', [{ id: 't', name: 'Jakob Poeltl' }]]]), logs, players });
  assert.equal(out.points.filter(r => r.player.id === 'bk').length, 1, 'Booker once');
  assert.ok(!out.points.some(r => r.player.id === 'bt'), 'three games without is too few');
});
