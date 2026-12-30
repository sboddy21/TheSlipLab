import test from 'node:test';
import assert from 'node:assert/strict';
import { nbaPlayerCards, nhlPlayerCards, lineLadder } from '../scripts/x/sheets.mjs';
import { playerSvg, splitName, altText } from '../scripts/x/render.mjs';
import { xText, xLength } from '../scripts/x/posts.mjs';

const NOW = Date.parse('2026-12-29T20:00:00Z'), START = '2026-12-30T00:30:00Z';
const ten = vals => vals.map((v, i) => ({ v, opp: ['BOS', 'MIA', 'NYK', 'CHI', 'TOR', 'ORL', 'PHI', 'WAS', 'MIL', 'IND'][i] }));
const player = (id, name, pct, proj, extra = {}) => ({ id, name, team: 'DET', opponent: 'BOS', home: true, start: START, gameId: 'g1',
  stats: { rebounds: { projection: proj, line: 9.5, chance: { side: 'over', pct }, last10: ten([12, 8, 14, 11, 9, 13, 10, 15, 7, 12]), last10Over: 7 },
    assists: { projection: 9, line: 5.5, chance: null, last10: ten([6, 7, 8, 5, 6, 7, 8, 9, 4, 6]) } }, ...extra });
const page = { sport: 'NBA', date: '2026-12-29', games: [{ id: 'g1', start: START, status: 1 }] };
const cards = { sport: 'NBA', date: '2026-12-29', generatedAt: new Date(NOW - 600_000).toISOString(),
  players: [player('1', 'Jalen Duren', 59, 11.2), player('2', 'Jaren Jackson Jr.', 57, 10.4), player('3', 'Bench Guy', 52, 10), player('4', 'Out Guy', 70, 13, { injury: 'Out' })] };
const L = (playerId, line, book, overOdds) => ({ gameId: 'g1', playerId, market: 'rebounds', line, book, overOdds, overDecimalOdds: overOdds > 0 ? 1 + overOdds / 100 : 1 + 100 / -overOdds });
const lines = { date: '2026-12-29', fetchedAt: new Date(NOW - 600_000).toISOString(),
  lines: [L('1', 9.5, 'DraftKings', -115), L('1', 9.5, 'FanDuel', -125), L('1', 10.5, 'FanDuel', 130), L('1', 11.5, 'BetMGM', 185), L('1', 8.5, 'BetMGM', -160), L('2', 9.5, 'BetMGM', -110), L('3', 9.5, 'BetMGM', -110), L('4', 9.5, 'BetMGM', -110)] };

test('NBA player cards: top rebound sides by our chance, healthy players, best price and two alternate lines', () => {
  const post = nbaPlayerCards(cards, page, lines, NOW);
  assert.equal(post.id, 'nba-players:2026-12-29');
  assert.deepEqual(post.image.map(i => i.name), ['Jalen Duren', 'Jaren Jackson Jr.'], 'under 55% and injured players left out');
  const c = post.image[0];
  assert.equal(c.kind, 'player'); assert.equal(c.pick, 'Over 9.5 rebounds');
  assert.deepEqual(c.numbers, [['11', 'Projection'], ['59%', 'Our chance'], ['7/10', 'Over in last 10']]);
  assert.deepEqual(c.rows.map(r => [r.label, r.book, r.price]), [['Over 9.5 reb', 'DraftKings', '-115'], ['Over 10.5 reb', 'FanDuel', '+130'], ['Over 11.5 reb', 'BetMGM', '+185']]);
  assert.match(post.text, /Tonight's top 2 rebound plays/);
  assert.match(post.text, /Jackson Jr\. o9\.5 reb \(57%\)/);
  const x = xText(post);
  assert.ok(xLength(x) <= 280);
  assert.doesNotMatch(x, /thesliplab\.com/, 'no link on X posts (Dec 30 2026)');
  assert.doesNotMatch(x + JSON.stringify(post.image), /\bedge\b|\bvalue\b|\block\b|A\+/i);
  assert.equal(nbaPlayerCards(cards, page, lines, Date.parse(START) - 30 * 60_000), null, 'closed 75 minutes before the first game');
});

test('alternate lines go the same way as the pick', () => {
  assert.deepEqual(lineLadder(lines, { id: '1', gameId: 'g1' }, 'rebounds', 'over', 9.5).map(x => x.line), [9.5, 10.5, 11.5]);
});

test('NHL player cards: most likely goal scorers with the matchup', () => {
  const sk = (id, name, chance) => ({ id, name, team: 'COL', opponent: 'ANA', home: true, start: START,
    stats: { goals: { chance, last10: ten([1, 0, 2, 0, 1, 0, 0, 1, 1, 0]), seasonOver: { over: 22, games: 39 }, avg: { season: 0.82 } }, shots: { projection: 4.6 } } });
  const nhl = { sport: 'NHL', date: '2026-12-29', generatedAt: new Date(NOW - 600_000).toISOString(), players: [sk('1', 'Nathan MacKinnon', 41), sk('2', 'Cale Makar', 30), sk('3', 'Depth', 12)],
    teamDefense: { ANA: { shotsPerGame: { rate: 63.1, rank: 4, of: 32 }, goalRate: { rate: 5.4, rank: 6, of: 32 } } } };
  const post = nhlPlayerCards(nhl, NOW);
  assert.deepEqual(post.image.map(i => i.name), ['Nathan MacKinnon', 'Cale Makar']);
  const c = post.image[0];
  assert.deepEqual(c.numbers, [['4.6', 'Shots proj.'], ['41%', 'Goal chance'], ['32', 'Goals in 39 GP']]);
  assert.deepEqual(c.rows.map(r => r.label), ['ANA allow 63.1 shot attempts a game (4th-most of 32)', '5.4% of attempts get past them (6th-most of 32)']);
  assert.match(post.text, /Most likely to score tonight/);
});

test('player card image: names split with suffixes, renders, alt text', () => {
  assert.deepEqual(splitName('Jaren Jackson Jr.'), { first: 'Jaren', last: 'Jackson Jr.' });
  assert.deepEqual(splitName('Nathan MacKinnon'), { first: 'Nathan', last: 'MacKinnon' });
  const img = nbaPlayerCards(cards, page, lines, NOW).image[0];
  const svg = playerSvg(img);
  assert.match(svg, /^<svg[^>]+width="900" height="1600"/);
  assert.match(svg, /JALEN/); assert.match(svg, /DUREN/); assert.match(svg, /THESLIPLAB\.COM/);
  assert.match(altText(img), /Jalen Duren, DET\. Over 9\.5 rebounds/);
});
