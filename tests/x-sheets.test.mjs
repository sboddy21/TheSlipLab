import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../scripts/x/sheets.mjs';
import { xLength } from '../scripts/x/posts.mjs';
import { choosePost, DAILY_LIMIT, EXTRA_LIMIT } from '../scripts/x/run.mjs';
import { cardSvg, altText } from '../scripts/x/render.mjs';
import { boxFromSummary, positionDefense, posGroup } from '../scripts/nba/shot_zones.mjs';
import { sitsImpact } from '../scripts/nba/build_nba_cards.mjs';

const BANNED = /\b(lock|locks|guaranteed|edge|\+ev|value play|value|hammer|smash|free money|can't miss|beats)\b/i;
const at = iso => Date.parse(iso);
const DATE = '2026-12-20';
const NAMES = { WAS: 'Washington Wizards', BKN: 'Brooklyn Nets', CHA: 'Charlotte Hornets', ATL: 'Atlanta Hawks', IND: 'Indiana Pacers', UTA: 'Utah Jazz', DET: 'Detroit Pistons', CHI: 'Chicago Bulls' };
// Four games; first tip 20:00Z (3:00 PM ET).
const games = [['WAS', 'BKN', '20:00'], ['CHA', 'ATL', '22:30'], ['IND', 'UTA', '23:00'], ['DET', 'CHI', '01:00']].map(([a, h, t], i) => ({
  id: `g${i}`, status: 1, start: `${t < '12' ? '2026-12-21' : DATE}T${t}:00Z`, away: { abbreviation: a, name: NAMES[a] }, home: { abbreviation: h, name: NAMES[h] } }));
const page = { sport: 'NBA', date: DATE, games };
const BOOKS = ['DraftKings', 'FanDuel', 'BetMGM'];
const players = [], lineRows = [];
games.forEach((g, gi) => [g.away.abbreviation, g.home.abbreviation].forEach((team, ti) => {
  for (let k = 0; k < 4; k++) {
    const id = `p${gi}${ti}${k}`, pos = ['G', 'G', 'F', 'C'][k];
    const stats = {};
    for (const [si, stat] of ['points', 'rebounds', 'assists', 'threes'].entries()) {
      const line = [20.5, 6.5, 4.5, 2.5][si] - k, projection = line + (k % 2 ? -1 : 1) * (1 + gi * 0.4 + si * 0.2) * (stat === 'points' ? 3 : 1);
      const pct = stat === 'points' ? null : 58 + ((gi * 7 + ti * 3 + k * 5 + si) % 15);
      stats[stat] = { projection: Math.round(projection * 10) / 10, line, chance: pct === null ? null : { side: projection > line ? 'over' : 'under', pct },
        last10: Array.from({ length: 10 }, () => ({ v: 1 })), last10Over: 5 + ((gi + k + si) % 6) };
      BOOKS.forEach((book, bi) => lineRows.push({ gameId: g.id, playerId: id, market: stat, line, book, overOdds: -110 + bi * 5, underOdds: -110 - bi * 5,
        overDecimalOdds: 1 + 100 / (110 - bi * 5), underDecimalOdds: 1 + 100 / (110 + bi * 5) }));
    }
    players.push({ id, name: `Player ${gi}${ti}${k} Smith`, team, opponent: ti ? g.away.abbreviation : g.home.abbreviation, home: Boolean(ti), gameId: g.id, start: g.start, position: pos, minutes: 34 - k * 4, stats });
  }
}));
const lines = { date: DATE, fetchedAt: '2026-12-20T15:00:00Z', lines: lineRows };
const teams = ['WAS', 'BKN', 'CHA', 'ATL', 'IND', 'UTA', 'DET', 'CHI', ...Array.from({ length: 22 }, (_, i) => `T${i}`)];
const defenseByPosition = Object.fromEntries(teams.map((t, i) => [t, Object.fromEntries(['G', 'F', 'C'].map((g, j) => [g, Object.fromEntries(['points', 'rebounds', 'assists', 'threes'].map((s, k) => [s, { per48: 20 - k * 4, rank: 1 + ((i + j * 3 + k * 7) % 30), of: 30 }]))]))]));
const cards = { sport: 'NBA', date: DATE, generatedAt: '2026-12-20T15:00:00Z', availabilityAt: '2026-12-20T15:00:00Z', players, defenseByPosition,
  sits: [{ player: { id: 'x1', name: 'Anthony Davis', team: 'WAS', status: 'doubtful', minutes: 34 }, gamesWithout: 6,
    rows: players.filter(p => p.team === 'WAS').map((p, i) => ({ id: p.id, name: p.name, minutes: p.minutes, gamesWith: 20, gamesWithout: 6, points: [15 - i, 18 - i * 2], rebounds: [5, 6], assists: [3, 4], min: [30, 32] })) }] };

function check(post) {
  assert.ok(post, 'post built');
  assert.ok(xLength(post.text) <= 280, `${post.id} is ${xLength(post.text)} chars`);
  assert.doesNotMatch(post.text, BANNED);
  assert.doesNotMatch(post.text, /https?:|\.com\b|thesliplab/i, 'no links in post text');
  const images = Array.isArray(post.image) ? post.image : [post.image];
  assert.ok(images.length >= 1 && images.length <= 4);
  for (const image of images) {
    assert.doesNotMatch(JSON.stringify(image), BANNED);
    assert.match(cardSvg(image), /^<svg[\s\S]*thesliplab\.com[\s\S]*<\/svg>$/);
    assert.ok(altText(image).length > 20);
  }
  assert.ok(Number.isFinite(post.closesAt));
}

test('cheat sheet: strongest priced sides by stat, best book named, inside its window', () => {
  assert.equal(S.nbaCheatSheet(cards, page, lines, at('2026-12-20T14:20:00Z')), null, 'before 5 1/2 hours out');
  assert.equal(S.nbaCheatSheet(cards, page, lines, at('2026-12-20T18:10:00Z')), null, 'after 2 hours out');
  const post = S.nbaCheatSheet(cards, page, lines, at('2026-12-20T15:30:00Z'));
  check(post);
  assert.equal(post.id, `nba-cheat:${DATE}`);
  const rows = post.image.sections.flatMap(s => s.lines);
  assert.ok(rows.length >= 6);
  // Overs priced best at BetMGM (-100), unders at DraftKings (-110 is better than -115/-120).
  assert.ok(rows.every(r => /(Over .* BetMGM -100|Under .* DraftKings -110)/.test(r.text)), rows.map(r => r.text).join('\n'));
  assert.deepEqual(post.image.sections.map(s => s.heading), ['Points', 'Rebounds', 'Assists', 'Threes']);
  assert.equal(S.nbaCheatSheet(cards, page, { ...lines, date: '2026-12-19' }, at('2026-12-20T15:30:00Z')), null, 'old lines');
});

test('board bites and last 10 rotate the stat by day', () => {
  const bites = S.nbaBoardBites(cards, page, lines, at('2026-12-20T18:00:00Z'));
  check(bites);
  assert.ok(bites.image.sections[0].lines.length >= 3 && bites.image.sections[0].lines.length <= 4);
  const ten = S.nbaLastTen(cards, page, at('2026-12-20T15:00:00Z'));
  check(ten);
  assert.ok(ten.image.sections[0].lines.every(l => /: (7|8|9|10) of last 10$/.test(l.text)));
  assert.notEqual(bites.image.title.split(': NBA ')[1].split(' ')[0], ten.image.title.split(': NBA ')[1]);
});

test('defense sheet: top-5 spots each defense allows, tonight\'s players at that spot, up to 4 images', () => {
  const post = S.nbaDefenseSheet(cards, page, at('2026-12-20T13:00:00Z'));
  check(post);
  assert.ok(Array.isArray(post.image));
  const text = post.image.flatMap(i => i.sections.flatMap(s => s.lines.map(l => l.text))).join('\n');
  assert.match(text, /^(Guards|Forwards|Centers): (most|\d+(st|nd|rd|th)-most) /m);
  assert.doesNotMatch(text, /(6|7|8|9)th-most/);
  assert.equal(S.nbaDefenseSheet({ ...cards, defenseByPosition: {} }, page, at('2026-12-20T13:00:00Z')), null, 'no defense data yet');
});

test('what if he sits: teammates with him and without him, context only', () => {
  const post = S.nbaSits(cards, page, at('2026-12-20T16:00:00Z'));
  check(post);
  assert.equal(post.kind, 'context');
  assert.match(post.text, /^Anthony Davis is listed day-to-day\. Wizards without him this season:/);
  assert.match(post.image.title, /What if Anthony Davis sits\?/);
  const out = S.nbaSits({ ...cards, sits: [{ ...cards.sits[0], player: { ...cards.sits[0].player, status: 'out' } }] }, page, at('2026-12-20T16:00:00Z'));
  assert.match(out.text, /^Anthony Davis is OUT\./);
});

test('lotto tickets: every leg at one book, combined odds multiplied, numbered, two a day', () => {
  const now = at('2026-12-20T17:00:00Z');
  const [one, two] = S.nbaParlays(cards, page, lines, { posts: [{ id: 'old', kind: 'parlay', date: '2026-12-19' }] }, now);
  check(one); check(two);
  assert.equal(one.number, 2); assert.equal(two.number, 3);
  assert.ok(one.legs.length >= 4 && one.legs.length <= 6);
  const book = one.book, decimal = one.legs.reduce((d, l) => d * lineRows.find(r => r.playerId === l.playerId && r.market === l.stat && r.book === book)[`${l.side}DecimalOdds`], 1);
  assert.equal(one.american, Math.round((decimal - 1) * 100));
  assert.ok(new Set(one.legs.map(l => l.stat)).size === 1, 'ticket 1 is one stat');
  assert.ok(!two.legs.some(l => one.legs.some(m => m.playerId === l.playerId)), 'ticket 2 uses other players');
  assert.match(one.text, /Best book: \w+\nOdds: \+\d+\n\$10 to \$[\d,]+\n\nLotto ticket #2\. Long shot, small stake\.$/);
  assert.deepEqual(S.nbaParlays(cards, page, lines, { posts: [] }, at('2026-12-20T19:50:00Z')), [], 'too close to tip');
});

test('lotto recap waits for every leg, then grades each ticket in one post', () => {
  const tickets = [{ id: 'nba-parlay:x:1', date: DATE, number: 4, book: 'BetMGM', american: 1200, tweetId: 't1',
    legs: [{ playerId: 'a', name: 'A', stat: 'rebounds', side: 'over', line: 6.5, price: -110 }, { playerId: 'b', name: 'B', stat: 'assists', side: 'under', line: 4.5, price: -105 }, { playerId: 'c', name: 'C', stat: 'threes', side: 'over', line: 1.5, price: 120 }] }];
  const snap = (playerId, status, actual) => ({ date: DATE, playerId, status, actual });
  assert.equal(S.nbaParlayRecap(tickets, { snapshots: [snap('a', 'graded', { rebounds: 8 }), snap('b', 'pending')] }), null);
  const recap = S.nbaParlayRecap(tickets, { snapshots: [snap('a', 'graded', { rebounds: 8 }), snap('b', 'graded', { assists: 3 }), snap('c', 'graded', { threes: 1 })] });
  assert.equal(recap.quote, 't1');
  assert.match(recap.text, /Ticket #4 \(3 legs, \+1200\): 2 of 3 hit\n/);
  assert.deepEqual(recap.image[0].legs.map(l => l.result), [true, true, false]);
  const cashed = S.nbaParlayRecap(tickets, { snapshots: [snap('a', 'graded', { rebounds: 8 }), snap('b', 'graded', { assists: 3 }), snap('c', 'graded', { threes: 2 })] });
  assert.match(cashed.text, /3 of 3 hit, CASHED/);
});

test('first basket: tip and top 3 per game, only while the model passes its test', () => {
  const fb = { date: DATE, generatedAt: '2026-12-20T15:00:00Z', validation: { beatsUniformBaseline: true }, games: games.map(g => ({ gameId: g.id, matchup: `${g.away.abbreviation} @ ${g.home.abbreviation}`, gameTimeUTC: g.start, lineupStatus: 'PROJECTED',
    players: Array.from({ length: 10 }, (_, i) => ({ player: `Starter ${i}`, team: i % 2 ? g.home.abbreviation : g.away.abbreviation, probabilityPct: 16 - i, factors: { openingPossessionRate: i % 2 ? 0.55 : 0.45 } })) })) };
  const post = S.nbaFirstBasket(fb, page, at('2026-12-20T17:00:00Z'));
  check(post);
  assert.match(post.image[0].sections[0].lines[0].text, /^Tip: WAS 45% · BKN 55% · projected starters$/);
  assert.equal(post.image[0].sections[0].lines.length, 4);
  assert.match(post.text, /Chances, not plays\./);
  assert.equal(S.nbaFirstBasket({ ...fb, validation: { beatsUniformBaseline: false } }, page, at('2026-12-20T17:00:00Z')), null);
});

test('NHL top goal guys: 15 best chances on tonight\'s board', () => {
  const board = { sport: 'NHL', date: DATE, generatedAt: '2026-12-20T20:00:00Z', games: [{ gameId: 1, state: 'FUT', startTimeUTC: '2026-12-21T00:00:00Z' }],
    players: Array.from({ length: 20 }, (_, i) => ({ playerName: `Skater ${i}`, team: 'MIN', opponent: 'WPG', gameId: 1, goalProbability: 30 + i })) };
  const post = S.nhlTopGoals(board, at('2026-12-20T21:00:00Z'));
  check(post);
  assert.match(post.text, /^Skater 19 has a 49% chance to score a goal, the best on the board\./);
  assert.equal(post.image.sections[0].lines.length, 15);
});

test('runner: extras go to X only, soonest window first, and leave room for the picks posts', () => {
  const data = { nbaPage: page, nbaCards: cards, nbaLines: lines };
  const now = at('2026-12-20T16:00:00Z');
  const post = choosePost({ ledger: { posts: [] }, data, now });
  assert.equal(post.id, `nba-defense:${DATE}`, 'the defense sheet closes soonest of those open at 11 AM ET');
  const next = choosePost({ ledger: { posts: [{ ...post, postedAt: new Date(now).toISOString() }] }, data, now });
  assert.equal(next.id, `nba-last10:${DATE}`);
  assert.equal(choosePost({ ledger: { posts: [] }, data, now, channel: 'Discord' }), null);
  assert.equal(DAILY_LIMIT, 16);
  const busy = { posts: Array.from({ length: EXTRA_LIMIT }, (_, i) => ({ id: `x${i}`, postedAt: new Date(now).toISOString() })) };
  assert.equal(choosePost({ ledger: busy, data, now }), null, 'extras stop at 13 a day');
});

test('box scores: positions grouped G/F/C, defenses ranked 1st = allows the most per 48', () => {
  assert.deepEqual(['PG', 'SG', 'G', 'SF', 'PF', 'F', 'C', 'FC', ''].map(posGroup), ['G', 'G', 'G', 'F', 'F', 'F', 'C', 'C', null]);
  const keys = ['minutes', 'points', 'fieldGoalsMade-fieldGoalsAttempted', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'rebounds', 'assists'];
  const athletes = (n, pos) => Array.from({ length: n }, (_, i) => ({ athlete: { id: `${pos}${i}${n}`, position: { abbreviation: pos } }, stats: ['24', '12', '5-10', '2-5', '6', '3'] }));
  const summary = { boxscore: { players: [{ team: { abbreviation: 'AAA' }, statistics: [{ keys, athletes: [...athletes(4, 'G'), ...athletes(3, 'F'), ...athletes(2, 'C'), { athlete: { id: 'dnp', position: { abbreviation: 'G' } }, didNotPlay: true, stats: [] }] }] },
    { team: { abbreviation: 'BBB' }, statistics: [{ keys, athletes: [...athletes(3, 'PG'), ...athletes(3, 'SF'), ...athletes(1, 'C')] }] }] } };
  const box = boxFromSummary(summary);
  assert.equal(Object.keys(box).length, 16);
  assert.deepEqual(box.G04, ['AAA', 'G', 24, 12, 6, 3, 2]);
  const store = { games: {} };
  for (let i = 0; i < 20; i++) store.games[i] = { teams: ['AAA', 'BBB'], box };
  const d = positionDefense(store);
  // BBB faced AAA's 4 guards (96 min a game), AAA faced BBB's 3: same per-48 rate.
  assert.equal(d.BBB.G.points.per48, 24);
  assert.equal(d.AAA.G.points.rank + d.BBB.G.points.rank, 3);
});

test('if he sits: teammates playing tonight, 5+ games each way, most minutes first', () => {
  const dates = Array.from({ length: 20 }, (_, i) => `2026-11-${String(30 - i).padStart(2, '0')}`);
  const g = (d, pts) => ({ d, min: 30, pts, reb: 5, ast: 3, fg3: 1 });
  const logs = new Map([['star', dates.slice(8).map(d => g(d, 25))], ...['a', 'b', 'c', 'd'].map((id, i) => [id, dates.map((d, k) => g(d, k < 8 ? 16 + i : 10 + i))])]);
  const players = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id.toUpperCase(), team: 'WAS', minutes: 20 + i, stats: {} }));
  const [row] = sitsImpact({ availability: { players: [{ playerId: 'star', player: 'Star', team: 'WAS', unavailable: false, availabilityStatus: 'DAY_TO_DAY' }] }, logs, players });
  assert.equal(row.player.status, 'doubtful');
  assert.deepEqual(row.rows.map(r => r.name), ['D', 'C', 'B', 'A']);
  assert.deepEqual(row.rows[0].points, [13, 19]);
  assert.equal(row.rows[0].gamesWithout, 8);
  assert.deepEqual(sitsImpact({ availability: { players: [{ playerId: 'star', player: 'Star', team: 'WAS', availabilityStatus: 'ROSTER_ACTIVE' }] }, logs, players }), []);
});
