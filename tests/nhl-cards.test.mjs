import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { zoneOf, gameShots, aggregate, gameLogs, datesToCheck, ZONES, shotSpot, shotSpots } from '../scripts/nhl/shot_zones.mjs';
import { buildCards, caseFacts, markFor, zoneLevel } from '../scripts/nhl/build_nhl_cards.mjs';
import { cardLabels, cardTiles } from '../website/assets/tsl/nhl.js';

// Real plays from the Dec 22 2026 Blues at Lightning game (NHL play-by-play).
const real = JSON.parse(fs.readFileSync(new URL('./fixtures/nhl/pbp-dec22.json', import.meta.url), 'utf8'));

test('shots land in the right area, either end of the rink', () => {
  const at = (x, y) => zoneOf({ xCoord: x, yCoord: y });
  assert.equal(at(81, 7), 'crease');
  assert.equal(at(-84, 2), 'crease', 'a goal batted in at the far net');
  assert.equal(at(71, 16), 'slot');
  assert.equal(at(-68, -36), 'wide');
  assert.equal(at(39, 4), 'point');
  assert.equal(at(10, 0), null, 'from the neutral zone');
  const goal = real.plays.find(p => p.typeDescKey === 'goal');
  assert.equal(zoneOf(goal.details), 'crease');
});

test('a game: zones from unblocked shots, box lines from the box score', () => {
  const box = { homeTeam: { abbrev: 'TBL' }, awayTeam: { abbrev: 'STL' }, playerByGameStats: {
    homeTeam: { forwards: [{ playerId: 8484770, goals: 0, assists: 0, sog: 3, toi: '17:30', powerPlayGoals: 0 }], defense: [] },
    awayTeam: { forwards: [{ playerId: 8480459, goals: 1, assists: 0, sog: 2, toi: '15:06', powerPlayGoals: 0 }], defense: [] } } };
  const plays = [...real.plays];
  while (plays.filter(p => p.typeDescKey !== 'blocked-shot').length < 45) plays.push(...real.plays.filter(p => p.typeDescKey === 'missed-shot'));
  const g = gameShots({ ...real, plays }, box);
  assert.equal(g.home, 'TBL');
  assert.equal(g.players['8480459'].g, 1);
  assert.equal(g.players['8480459'].toi, 15.1);
  assert.equal(g.players['8480459'].z.crease[1], 1, 'the goal counts in his net-front zone');
  assert.equal(g.defense.TBL.crease[1], 1, 'Tampa Bay allowed it');
  assert.ok(Object.values(g.players).every(p => ZONES.every(z => p.z[z][0] >= p.z[z][1])));
  assert.equal(gameShots({ ...real, plays: real.plays.slice(0, 5) }, box), null, 'a thin play-by-play is skipped');
});

test('shot spots for the heatmaps: facing the net at +89, offensive zone only, goals marked (Dec 30 2026)', () => {
  assert.deepEqual(shotSpot({ xCoord: -84, yCoord: 2 }), [84, -2], 'turned to face +89');
  assert.equal(shotSpot({ xCoord: 10, yCoord: 0 }), null, 'from outside the zone');
  const spots = shotSpots(real);
  assert.deepEqual(spots['8480459'].find(s => s[2] === 1), [84, -2, 1]);
  assert.ok(Object.values(spots).flat().every(([x, y, g]) => x >= 25 && Math.abs(y) <= 43 && (g === 0 || g === 1)));
  assert.ok(!real.plays.some(p => p.typeDescKey === 'blocked-shot' && Object.values(spots).flat().length === 0));
});

const zoneGame = (date, home, away, players, defense) => ({ date, home, away, players, defense });
const z = o => Object.fromEntries(ZONES.map(k => [k, o[k] || [0, 0]]));

test('season zones and game logs', () => {
  const games = {};
  ['AAA', 'BBB', 'CCC'].forEach((t, i) => {
    games[t] = zoneGame(`2026-12-0${i + 1}`, t, 'ZZZ', { '7': { team: 'ZZZ', z: z({ slot: [10, 2], crease: [6, 1] }), g: i === 0 ? 1 : 0, a: 1, sog: 4 + i, toi: 18, ppg: 0 } },
      { [t]: z({ slot: [50, 3 + i * 2], crease: [45, 5], wide: [50, 2], point: [50, 1] }) });
  });
  const out = aggregate({ games });
  assert.equal(out.teams.CCC.zones.slot.rank, 1);
  assert.equal(out.teams.AAA.zones.slot.rank, 3);
  assert.equal(out.players['7'].zones.slot.share, 62.5);
  const log = gameLogs({ games }).get('7');
  assert.equal(log.length, 3);
  assert.deepEqual(log[0], { d: '2026-12-03', opp: 'CCC', home: false, g: 0, a: 1, pts: 1, sog: 6, toi: 18, ppg: 0 });
  assert.equal(zoneLevel(1, 32), 'soft');
  assert.deepEqual(datesToCheck({ datesDone: [] }, '2026-10-09'), ['2026-10-07', '2026-10-08']);
});

test('the mark: a goal, a point, or the half-number closest to the shots projection', () => {
  assert.equal(markFor('goals', 3.1), 0.5);
  assert.equal(markFor('points'), 0.5);
  assert.equal(markFor('shots', 2.4), 2.5);
  assert.equal(markFor('shots', 2.8), 2.5);
  assert.equal(markFor('shots', 3.2), 3.5);
  assert.equal(markFor('shots', 0.2), 0.5);
});

const log = (sogs, goals, toi = 18) => sogs.map((s, i) => ({ d: `2026-11-${String(30 - i).padStart(2, '0')}`, opp: i % 4 ? 'BOS' : 'TBL', home: i % 2 === 0, g: goals[i] || 0, a: 0, pts: goals[i] || 0, sog: s, toi: i < 5 ? toi + 2 : toi, ppg: 0 }));

test('case for and against, from the numbers only', () => {
  const games = log([5, 4, 6, 5, 4, 2, 2, 3, 2, 1, 2, 3, 2, 2, 3], [1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const c = caseFacts({ stat: 'goals', mark: 0.5, projection: 0.38, games, home: true, opponent: 'TBL',
    zones: { crease: { share: 40 }, slot: { share: 30 }, wide: { share: 10 }, point: { share: 20 } },
    oppZones: { crease: { pct: 22, rank: 2, of: 32 }, slot: { pct: 10, rank: 20, of: 32 }, wide: { pct: 4, rank: 10, of: 32 }, point: { pct: 2, rank: 30, of: 32 } } });
  const titles = c.over.map(f => f.title);
  assert.ok(titles.includes('Shooting more lately'));
  assert.ok(titles.includes('His spot is open tonight'));
  const hot = caseFacts({ stat: 'goals', mark: 0.5, games: log([3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], [1, 1, 1, 0, 1, 1, 0, 0, 1, 0]), home: true, opponent: 'BOS' });
  assert.equal(hot.over[0].title, 'Scored in 6 of his last 10');
  assert.match(hot.over[0].text, /up from 30% of his games this season/);
  assert.ok(c.over.length <= 3);
  const shots = caseFacts({ stat: 'shots', mark: 2.5, projection: 3.6, games, home: true, opponent: 'TBL' });
  assert.ok(shots.over.some(f => f.title === 'Hot stretch'));
  const shotsZones = caseFacts({ stat: 'shots', mark: 2.5, projection: 3.6, games, home: true, opponent: 'TBL', zones: { crease: { share: 40 } }, oppZones: { crease: { pct: 22, rank: 2, of: 32 } } });
  assert.ok(![...shotsZones.over, ...shotsZones.under].some(f => /spot/.test(f.title)), 'goals allowed by zone is a goals reason, not a shots reason');
  assert.ok([...c.over, ...c.under, ...shots.over, ...shots.under].every(f => !/\b(edge|value|lock|guarantee)/i.test(f.title + f.text)));
});

test('cards: every board skater, three tabs, zones against tonight’s opponent', () => {
  const board = { date: '2026-12-27', season: 20262027, historySeason: 20262027, games: [{ gameId: 9, startTimeUTC: '2026-12-28T00:00:00Z', home: { abbreviation: 'TBL' }, away: { abbreviation: 'EDM' } }],
    players: [{ playerId: 8478402, playerName: 'Connor McDavid', team: 'EDM', opponent: 'TBL', position: 'C', gameId: 9, goalProbability: 41.2, shotsProjection: 3.6, pointsProjection: 1.7 }] };
  const games = {};
  for (let i = 0; i < 12; i++) games[`g${i}`] = zoneGame(`2026-12-${String(10 + i).padStart(2, '0')}`, i % 2 ? 'EDM' : 'BOS', i % 2 ? 'BOS' : 'EDM',
    { '8478402': { team: 'EDM', z: z({ slot: [3, 1], crease: [2, 0] }), g: i % 3 === 0 ? 1 : 0, a: 1, sog: 4, toi: 22, ppg: 0 } }, { TBL: z({ slot: [45, 6], crease: [45, 7], wide: [45, 1], point: [45, 1] }) });
  const cards = buildCards({ board, shots: { games }, now: Date.parse('2026-12-27T15:00:00Z') });
  const c = cards.players[0];
  assert.equal(cards.sport, 'NHL');
  assert.equal(cards.season, 20262027);
  assert.equal(c.id, '8478402');
  assert.equal(c.home, false);
  assert.deepEqual(Object.keys(c.stats), ['goals', 'shots', 'points']);
  assert.equal(c.stats.goals.chance, 41);
  assert.equal(c.stats.shots.mark, 3.5);
  assert.equal(c.stats.goals.last10.length, 10);
  assert.equal(c.stats.goals.last10.at(-1).d, '2026-12-21', 'oldest to newest, ending with his last game');
  assert.equal(c.stats.points.avg.season, 1.33);
  assert.equal(c.toi.season, 22);
  assert.equal(c.zones.slot.share, 60);
  assert.equal(c.zones.slot.rank, 1);
});

test('page labels and tiles', () => {
  assert.deepEqual(cardLabels('shots', 2.5), { over: 'Case for 3+ shots', under: 'Case for 2 or fewer', hit: '3+ shots' });
  assert.equal(cardLabels('goals', 0.5).over, 'Case for a goal');
  assert.deepEqual(cardTiles('goals', { chance: 41, avg: { season: 0.42, last5: 0.6, venue: 0.5, venueLabel: 'Road' } })[0], ['Goal chance', '41%']);
});
