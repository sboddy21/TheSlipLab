import test from 'node:test';
import assert from 'node:assert/strict';
import { nbaVulnerable, nflVulnerable, nflTeamDefense, nhlVulnerable, nhlTeamDefense, zScores } from '../scripts/vulnerable.mjs';
import { vulnerablePost } from '../scripts/x/sheets.mjs';
import { xLength } from '../scripts/x/posts.mjs';

const START = '2026-12-28T00:30:00Z';
const teams = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'];

function nbaDefense() {
  const out = {};
  teams.forEach((t, i) => {
    out[t] = {};
    for (const g of ['G', 'F', 'C']) {
      out[t][g] = {};
      for (const s of ['points', 'rebounds', 'assists', 'threes']) out[t][g][s] = { per48: 10 + i, rank: teams.length - i, of: teams.length };
    }
  });
  out.FFF.C.rebounds = { per48: 30, rank: 1, of: 6 }; // way above everyone
  return out;
}
const nbaPlayer = (id, team, opponent, position, rebounds, extra = {}) => ({ id, name: `P${id}`, team, opponent, position, gameId: 'g1', start: START,
  stats: { rebounds: { projection: rebounds[0], line: rebounds[1], chance: { side: rebounds[0] > rebounds[1] ? 'over' : 'under', pct: 56 } },
    assists: { projection: 9, line: 5.5, chance: null } }, ...extra });

test('zScores centers on the league', () => {
  const z = zScores({ a: 1, b: 2, c: 3 });
  assert.equal(Math.round(z.b * 100), 0);
  assert.ok(z.c > 1 && z.a < -1);
});

test('NBA: the biggest outlier tonight comes first, with only props our projection already has over', () => {
  const players = [
    nbaPlayer('1', 'AAA', 'FFF', 'C', [12.4, 10.5]),
    nbaPlayer('2', 'AAA', 'FFF', 'C', [7, 8.5]),             // under: left out
    nbaPlayer('3', 'AAA', 'FFF', 'G', [5, 3.5]),             // wrong position
    nbaPlayer('4', 'AAA', 'FFF', 'C', [13, 9.5], { injury: 'Out' }),
    nbaPlayer('5', 'FFF', 'AAA', 'C', [9, 8.5])
  ];
  const v = nbaVulnerable(players, nbaDefense());
  assert.equal(v[0].defense, 'FFF');
  assert.equal(v[0].area, 'rebounds to centers');
  assert.match(v[0].headline, /FFF allow the most rebounds to centers/);
  assert.deepEqual(v[0].props.map(p => p.name), ['P1']);
  assert.equal(v[0].props[0].label, 'Over 10.5 reb');
  assert.equal(new Set(v.map(e => e.defense)).size, v.length, 'one entry per defense');
  assert.ok(v.length <= 3);
  // Assists showed no skill in our tests: never backed with props.
  for (const e of v) if (e.area.startsWith('assists')) assert.equal(e.props.length, 0);
});

test('NFL: team defense from play zones, ranked 1st = most allowed, and over props on the other side', () => {
  const pass = (t, y) => ({ deep_left: [t, 0, y] }), run = (c, y) => ({ middle: [c, y] });
  const store = { games: {
    a: { defense: { AAA: { pass: pass(120, 1200), run: run(70, 280) }, BBB: { pass: pass(120, 840), run: run(70, 420) } } },
    b: { defense: { CCC: { pass: pass(120, 960), run: run(70, 350) }, DDD: { pass: pass(20, 900), run: run(10, 200) } } }
  } };
  const d = nflTeamDefense(store);
  assert.deepEqual(d.AAA.pass, { rate: 10, rank: 1, of: 3 });
  assert.equal(d.BBB.run.rank, 1);
  assert.equal(d.DDD, undefined, 'too few plays');
  const rows = [
    { market: 'receivingYards', playerId: '9', name: 'WR One', team: 'ZZZ', opponent: 'AAA', gameId: 'g', kickoff: START, line: 60.5, projection: 72, pick: 'over', pickChance: 0.57 },
    { market: 'receivingYards', playerId: '8', name: 'WR Two', team: 'ZZZ', opponent: 'AAA', gameId: 'g', kickoff: START, line: 50.5, projection: 44, pick: 'under', pickChance: 0.55 },
    { market: 'rushingYards', playerId: '7', name: 'RB', team: 'ZZZ', opponent: 'AAA', gameId: 'g', kickoff: START, line: 60.5, projection: 80, pick: 'over', pickChance: 0.6 }
  ];
  const v = nflVulnerable(rows, d);
  const passEntry = v.find(e => e.area === 'the pass');
  assert.ok(passEntry);
  assert.deepEqual(passEntry.props.map(p => [p.name, p.label, p.chance]), [['WR One', 'Over 60.5 rec yds', 57]]);
});

test('NHL: shot attempts and goal rate allowed, with our top goal chances against them', () => {
  const game = (a, b, shots, goals) => ({ defense: { [a]: { slot: [shots, goals] }, [b]: { slot: [20, 1] } } });
  const store = { games: {} };
  for (let i = 0; i < 12; i++) store.games[`g${i}`] = game('AAA', 'BBB', 40, 4);
  const d = nhlTeamDefense(store);
  assert.equal(d.AAA.shotsPerGame.rank, 1);
  assert.equal(d.AAA.goalRate.rate, 10);
  const v = nhlVulnerable([
    { playerId: 1, playerName: 'Sniper', team: 'ZZZ', opponent: 'AAA', gameId: 5, start: START, goalProbability: 41, shotsProjection: 3.6 },
    { playerId: 2, playerName: 'Grinder', team: 'ZZZ', opponent: 'AAA', gameId: 5, start: START, goalProbability: 12, shotsProjection: 1.1 }
  ], d);
  assert.equal(v[0].defense, 'AAA');
  assert.deepEqual(v[0].props.map(p => p.name), ['Sniper']);
});

test('post: one a day per sport, in the pregame window, fits on X', () => {
  const now = Date.parse(START) - 3 * 3600e3;
  const cards = { sport: 'NBA', date: '2026-12-27', generatedAt: new Date(now - 600e3).toISOString(),
    vulnerable: nbaVulnerable([nbaPlayer('1', 'AAA', 'FFF', 'C', [12.4, 10.5])], nbaDefense()) };
  const post = vulnerablePost('NBA', cards, now);
  assert.equal(post.id, 'vulnerable:NBA:2026-12-27');
  assert.match(post.text, /Most vulnerable defense, NBA: FFF allow the most rebounds to centers/);
  assert.match(post.text, /P1 o10\.5 reb/);
  assert.ok(xLength(post.text) <= 280);
  assert.doesNotMatch(post.text + JSON.stringify(post.image), /edge|value|beats the price/i);
  assert.equal(post.image.title, 'Most Vulnerable D');
  assert.equal(vulnerablePost('NBA', cards, Date.parse(START) - 30 * 60e3), null, 'closed an hour before');
  assert.equal(vulnerablePost('NBA', { ...cards, generatedAt: new Date(now - 5 * 3600e3).toISOString() }, now), null, 'stale cards');
  assert.equal(vulnerablePost('NHL', cards, now), null);
});
