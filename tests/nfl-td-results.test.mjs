import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTdResults } from '../scripts/nfl/build_nfl_td_results.mjs';

const games = [
  { gameId: 'g1', gameDate: '2026-11-02T18:00Z', players: [
    { playerId: '1', name: 'Run Back', team: 'AAA', opponent: 'BBB', rushingTds: 2, receivingTds: 0 },
    { playerId: '2', name: 'Wide Out', team: 'AAA', opponent: 'BBB', rushingTds: 0, receivingTds: 0 },
    { playerId: '3', name: 'Tight End', team: 'BBB', opponent: 'AAA', rushingTds: 0, receivingTds: 1 },
    { playerId: '4', name: 'Surprise Guy', team: 'BBB', opponent: 'AAA', rushingTds: 1, receivingTds: 1 }
  ] },
  { gameId: 'g0', gameDate: '2026-10-01T18:00Z', players: [{ playerId: '1', name: 'Run Back', team: 'AAA', opponent: 'CCC', rushingTds: 1, receivingTds: 0 }] }
];
const snapshots = [
  { week: 9, gameId: 'g1', anytimeTouchdown: [
    { playerId: '1', playerName: 'Run Back', score: 48.2 }, { playerId: '2', playerName: 'Wide Out', score: 31 },
    { playerId: '3', playerName: 'Tight End', score: 22 }, { playerId: '9', playerName: 'Did Not Play', score: 40 }] },
  { week: 4, gameId: 'g0', anytimeTouchdown: [{ playerId: '1', playerName: 'Run Back', score: 90 }] }, // before chances were probabilities
  { week: 10, gameId: 'g-not-final', anytimeTouchdown: [{ playerId: '1', playerName: 'Run Back', score: 50 }] }
];

test('TD results: graded picks, every scorer, and the expected count', () => {
  const page = buildTdResults({ snapshots, games, now: Date.parse('2026-11-03T12:00Z') });
  assert.equal(page.weeks.length, 1, 'only finished games from the probability weeks');
  const w = page.weeks[0];
  assert.equal(w.week, 9);
  assert.deepEqual(w.picks.map(p => [p.name, p.chance, p.scored, p.tds, p.how]), [
    ['Run Back', 48.2, true, 2, 'rush'], ['Wide Out', 31, false, 0, null], ['Tight End', 22, true, 1, 'catch']]);
  assert.deepEqual(w.summary, { picks: 3, hits: 2, expected: 1, top10: { picks: 3, hits: 2, expected: 1 }, scorers: 3, scorersOnBoard: 2 });
  assert.deepEqual(w.scorers.map(s => [s.name, s.tds, s.chance, s.how]), [
    ['Run Back', 2, 48.2, 'rush'], ['Surprise Guy', 2, null, 'rush + catch'], ['Tight End', 1, 22, 'catch']]);
  assert.equal(page.season.hits, 2);
  assert.equal(page.leaders[0].name, 'Run Back');
  assert.equal(page.leaders[0].tds, 2);
});

test('TD results page: on the design system, linked from the NFL page, built in the NFL refresh', () => {
  const html = fs.readFileSync('website/nfl-td-results.html', 'utf8');
  assert.match(html, /assets\/tsl\/nfl-td-results\.js/);
  assert.match(html, /prefers-reduced-motion|tsl-confetti/);
  assert.match(fs.readFileSync('website/assets/tsl/tsl.css', 'utf8'), /prefers-reduced-motion: reduce\) \{\n  \.tsl-td-field/);
  assert.match(fs.readFileSync('website/nfl.html', 'utf8'), /href="\/nfl-td-results\.html"/);
  assert.match(fs.readFileSync('.github/workflows/nfl-refresh.yml', 'utf8'), /build_nfl_td_results\.mjs/);
  assert.ok(JSON.parse(fs.readFileSync('website/assets/tsl/pages.json', 'utf8')).pages.includes('nfl-td-results.html'));
});
