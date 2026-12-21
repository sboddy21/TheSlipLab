import test from 'node:test';
import assert from 'node:assert/strict';
import { seasonLine, expectations, bullpenSummary, abbr } from '../scripts/mlb/build_mlb_page.mjs';
import { boardIsCurrent, boardRows, zoneCell, whyFacts, gameState } from '../website/assets/tsl/mlb.js';

const now = Date.parse('2026-08-20T18:15:00Z');

test('season line and expectations come straight from real season counts', () => {
  const s = seasonLine({ plateAppearances: 550, atBats: 480, hits: 140, doubles: 30, triples: 2, homeRuns: 27, avg: '.292', obp: '.370', slg: '.540', ops: '.910' });
  assert.equal(s.tb, 140 + 30 + 4 + 81);
  assert.equal(s.iso, Number(((s.tb - 140) / 480).toFixed(3)));
  assert.deepEqual(expectations(s, 4.4), { hits: Number((140 / 550 * 4.4).toFixed(2)), tb: Number((255 / 550 * 4.4).toFixed(2)) });
  assert.equal(seasonLine({}), null);
  assert.equal(expectations(s, 0), null);
});

test('bullpen totals weight ERA by innings and count only 10+ IP arms as homer-prone', () => {
  const b = bullpenSummary([
    { name: 'A', hand: 'R', inningsPitched: '30.0', era: '3.00', homeRunsAllowed: 3, hr9: '0.90' },
    { name: 'B', hand: 'L', inningsPitched: '9.0', era: '6.00', homeRunsAllowed: 3, hr9: '3.00' },
    { name: 'C', hand: 'R', inningsPitched: '0', era: '0', homeRunsAllowed: 0 }
  ]);
  assert.equal(b.innings, 39); assert.equal(b.relievers, 2);
  assert.equal(b.era, Number(((10 + 6) / 39 * 9).toFixed(2)));
  assert.deepEqual(b.mostHomers.map(p => p.name), ['A']);
  assert.equal(abbr('Washington Nationals'), 'WSH');
});

const page = {
  sport: 'MLB', date: '2026-08-20', generatedAt: '2026-08-20T18:05:00Z',
  games: [{ id: 'g1', start: '2026-08-20T23:05:00Z', state: 'pre' }, { id: 'g2', start: '2026-08-20T17:10:00Z', state: 'pre' }, { id: 'g3', start: '2026-08-20T16:00:00Z', state: 'post' }],
  players: [
    { id: 'a', gameId: 'g1', hrChance: 9, hrRank: 1, expHits: 1.1, expTb: 1.9 },
    { id: 'b', gameId: 'g1', hrChance: 12, hrRank: 1, expHits: 0.8, expTb: null },
    { id: 'c', gameId: 'g2', hrChance: 13, hrRank: 5, expHits: 1.3, expTb: 2.4 },
    { id: 'd', gameId: 'g3', hrChance: 13, hrRank: 5, expHits: 1.3, expTb: 2.4 }
  ]
};

test('boards list only hitters in games that have not started, best first', () => {
  assert.equal(gameState(page.games[1], now), 'in');
  assert.deepEqual(boardRows(page, { market: 'hr', now }).map(p => p.id), ['b', 'a']);
  assert.deepEqual(boardRows(page, { market: 'hits', now }).map(p => p.id), ['a', 'b']);
  assert.deepEqual(boardRows(page, { market: 'tb', now }).map(p => p.id), ['a']);
  assert.deepEqual(boardRows(page, { market: 'hr', games: ['g2'], now }), []);
});

test('a board is current only for today and within 90 minutes', () => {
  assert.equal(boardIsCurrent(page, now), true);
  assert.equal(boardIsCurrent({ ...page, generatedAt: '2026-08-20T16:30:00Z' }, now), false);
  assert.equal(boardIsCurrent({ ...page, date: '2026-08-19' }, now), false);
  assert.equal(boardIsCurrent({ ...page, sport: 'NBA' }, now), false);
});

test('zone cells under 5 at-bats are marked too thin to judge', () => {
  assert.deepEqual(zoneCell(1.2, 4), { text: '–', level: 'thin' });
  assert.deepEqual(zoneCell(0.85, 12), { text: '.850', level: 4 });
  assert.equal(zoneCell(0.2, 12).level, 0);
});

test('the "why" list states facts from the card, with no invented scores', () => {
  const facts = whyFacts({ hrChance: 12.04 }, { season: { pa: 400, hr: 20 }, splits: { vsR: { pa: 300, ops: 0.9, hr: 16 } } },
    { name: 'P', hand: 'RHP', stats: { hrPer9: 1.4, homeRuns: 18, innings: '115.2' } }, null, 2, 40);
  assert.match(facts[0], /^12\.0% chance to homer, #2 of 40/);
  assert.match(facts[1], /one every 20 PA/);
  assert.match(facts[2], /right-handed pitching: \.900 OPS and 16 HR in 300 PA/);
  assert.ok(facts.every(f => !/score|edge|value/i.test(f)));
});

import { buildSpray, sprayAngle, SPRAY_POINTS } from '../scripts/mlb/build_pitch_type_damage.js';
import { sprayView } from '../website/assets/tsl/mlb.js';

test('spray charts use only balls in play, newest first, with pull judged by batting side', () => {
  const row = (x, y, events, date, stand = 'R', type = 'X') => ({ hc_x: String(x), hc_y: String(y), events, game_date: date, stand, type });
  const spray = buildSpray([
    row(60, 120, 'home_run', '2026-08-01'),            // left field: pulled by a righty
    row(125, 90, 'single', '2026-08-03'),              // center
    row(190, 120, 'double', '2026-08-02'),             // right field: opposite for a righty
    row(190, 120, 'field_out', '2026-08-04', 'L'),     // right field: pulled by a lefty
    row(100, 100, '', '2026-08-05', 'R', 'S'),         // a strike, not in play
    row('', '', 'strikeout', '2026-08-05', 'R', 'S')
  ]);
  assert.equal(spray.battedBalls, 4); assert.equal(spray.hits, 3); assert.equal(spray.homeRuns, 1);
  assert.deepEqual([spray.pull, spray.center, spray.oppo], [0.5, 0.25, 0.25]);
  assert.deepEqual(spray.points.map(p => p[2]), [0, 1, 2, 3]);
  assert.ok(sprayAngle(60, 120) < -15 && sprayAngle(190, 120) > 15);
  assert.equal(buildSpray([row('', '', 'strikeout', '2026-08-05', 'R', 'S')]), null);
  const many = buildSpray(Array.from({ length: 200 }, (_, i) => row(125, 100, 'field_out', `2026-07-${String(1 + (i % 28)).padStart(2, '0')}`)));
  assert.equal(many.points.length, SPRAY_POINTS); assert.equal(many.battedBalls, 200);
  const view = sprayView(spray);
  assert.deepEqual(view.points.map(p => p[2]), [0, 1, 2, 3]);
  assert.deepEqual(view.split, [['Pull', '50%'], ['Center', '25%'], ['Opposite', '25%']]);
  assert.equal(view.thin, true);
  assert.equal(sprayView(null), null);
});
