import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { homeWinChanceFromSpread, modelLineGap } from '../website/lib/model-line.mjs';
import { boardIsCurrent, filterGames, reviewState, seasonRecord, gameView, BOARD_MAX_AGE_MS } from '../website/assets/tsl/ncaam.js';

const NOW = Date.parse('2026-12-20T23:00:00Z'); // 6 PM ET
const team = (name, extra = {}) => ({ name, shortName: name, abbreviation: name.slice(0, 3).toUpperCase(), ...extra });
const board = (overrides = {}) => ({ sport: 'NCAAM', date: '2026-12-20', generatedAt: new Date(NOW - 5 * 60_000).toISOString(), model: { status: 'validated_winner_forecasts' }, ...overrides });
const game = (overrides = {}) => ({
  id: 1, state: 'pre', kickoff: '2026-12-21T00:30:00Z', away: team('Portland'), home: team('Oregon'),
  prediction: { homeProbability: 0.46, awayProbability: 0.54, side: 'away', probability: 0.54, eligible: false },
  ...overrides
});

test('a spread converts to a sensible win chance', () => {
  assert.ok(Math.abs(homeWinChanceFromSpread(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(homeWinChanceFromSpread(-13.5) - 0.89) < 0.01);
  assert.ok(homeWinChanceFromSpread(7) < 0.5);
});

test('model-vs-line gap flags only big disagreements', () => {
  const big = modelLineGap({ homeProbability: 0.46, side: 'away' }, -13.5);
  assert.equal(big.disagrees, true);
  assert.ok(big.market < 0.15);
  const small = modelLineGap({ homeProbability: 0.15, side: 'away' }, 19.5);
  assert.equal(small.disagrees, false);
  assert.equal(modelLineGap({ homeProbability: 0.6, side: 'home' }, null), null);
});

test('board must be today, recent and NCAAM', () => {
  assert.equal(boardIsCurrent(board(), NOW), true);
  assert.equal(boardIsCurrent(board({ generatedAt: new Date(NOW - BOARD_MAX_AGE_MS - 1000).toISOString() }), NOW), false);
  assert.equal(boardIsCurrent(board({ date: '2026-12-19' }), NOW), false);
  assert.equal(boardIsCurrent(board({ sport: 'NHL' }), NOW), false);
  assert.equal(boardIsCurrent(null, NOW), false);
});

test('a stale board shows games without picks', () => {
  const view = gameView(game(), board({ generatedAt: new Date(NOW - 3_600_000).toISOString() }), NOW);
  assert.equal(view.pick, null);
  assert.equal(view.disagreement, null);
});

test('a game past tip-off is never shown as a pick', () => {
  const view = gameView(game({ kickoff: '2026-12-20T22:00:00Z', prediction: { homeProbability: 0.8, awayProbability: 0.2, side: 'home', probability: 0.8, eligible: true } }), board(), NOW);
  assert.notEqual(view.state, 'pre');
  assert.deepEqual(filterGames([view], 'picks'), []);
});

test('filters split games by state and eligibility', () => {
  const views = [
    { state: 'pre', pick: { eligible: true } }, { state: 'pre', pick: { eligible: false } },
    { state: 'in' }, { state: 'post' }, { state: 'post' }
  ];
  assert.equal(filterGames(views, 'picks').length, 1);
  assert.equal(filterGames(views, 'upcoming').length, 2);
  assert.equal(filterGames(views, 'live').length, 1);
  assert.equal(filterGames(views, 'final').length, 2);
});

test('only this sport’s failed checks put the page under review', () => {
  const report = { generatedAt: new Date(NOW - 600_000).toISOString(), findings: [
    { sport: 'NCAAM', status: 'fail', summary: 'missing games' }, { sport: 'NCAAM', status: 'warn', summary: 'x' }, { sport: 'NHL', status: 'fail', summary: 'y' }
  ] };
  assert.deepEqual(reviewState(report, NOW), { known: true, failing: ['missing games'] });
  assert.equal(reviewState({ ...report, generatedAt: new Date(NOW - 4 * 3_600_000).toISOString() }, NOW).known, false);
  assert.equal(reviewState(null, NOW).known, false);
});

test('season record counts only graded picks', () => {
  assert.deepEqual(seasonRecord({ picks: [{ result: 'win' }, { result: 'loss' }, { result: 'win' }, { result: 'pending' }, { result: 'void' }] }), { wins: 2, losses: 1, accuracy: 2 / 3 });
  assert.equal(seasonRecord({ picks: [] }), null);
});

test('the page is on the shared design and loads the new script only', async () => {
  const html = await readFile(new URL('../website/ncaam.html', import.meta.url), 'utf8');
  assert.match(html, /assets\/tsl\/ncaam\.js/);
  assert.doesNotMatch(html, /ncaam-lab\.js|college-board\.css|sports-notebook|site-header/);
  const pages = JSON.parse(await readFile(new URL('../website/assets/tsl/pages.json', import.meta.url), 'utf8'));
  assert.ok(pages.pages.includes('ncaam.html'));
});
