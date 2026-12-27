import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTdFeed, gameLine, playText } from '../website/lib/nfl-live-tds.mjs';
import { createNflLiveTdsHandler } from '../website/api/nfl-live-tds.mjs';
import { xPostText, boardText } from '../website/assets/tsl/nfl-live-tds.js';

const summary = {
  header: { competitions: [{ status: { type: { state: 'in', detail: '3rd Quarter', completed: false } } }] },
  boxscore: { players: [{ team: { abbreviation: 'KC' }, statistics: [
    { name: 'passing', labels: ['C/ATT', 'YDS', 'AVG', 'TD', 'INT'], athletes: [{ athlete: { id: '10', displayName: 'Patrick Mahomes' }, stats: ['18/25', '231', '9.2', '2', '0'] }] },
    { name: 'receiving', labels: ['REC', 'YDS', 'AVG', 'TD', 'LONG', 'TGTS'], athletes: [{ athlete: { id: '87', displayName: 'Travis Kelce' }, stats: ['6', '94', '15.7', '2', '38', '8'] }] },
    { name: 'rushing', labels: ['CAR', 'YDS', 'AVG', 'TD', 'LONG'], athletes: [{ athlete: { id: '25', displayName: 'Isiah Pacheco' }, stats: ['14', '71', '5.1', '0', '19'] }] }
  ] }] },
  scoringPlays: [
    { id: 'a', type: { text: 'Passing Touchdown' }, scoringType: { name: 'touchdown' }, text: 'Travis Kelce 12 Yd pass from Patrick Mahomes (Harrison Butker Kick)', awayScore: 0, homeScore: 7, period: { number: 1 }, clock: { displayValue: '6:10' }, team: { abbreviation: 'KC' } },
    { id: 'b', type: { text: 'Passing Touchdown' }, scoringType: { name: 'touchdown' }, text: 'Travis Kelce 38 Yd pass from Patrick Mahomes (Harrison Butker Kick)', awayScore: 7, homeScore: 14, period: { number: 3 }, clock: { displayValue: '8:42' }, team: { abbreviation: 'KC' } }
  ]
};
const game = { gameId: '401', week: 17, kickoffUTC: '2026-12-27T18:00:00Z', state: 'in', status: '3rd Quarter', awayTeam: { abbreviation: 'LV', score: '7' }, homeTeam: { abbreviation: 'KC', score: '14' } };
const history = [{ gameId: 'old', players: [{ playerId: '87', rushingTds: 0, receivingTds: 6 }] }];
const snapshots = [{ gameId: '401', anytimeTouchdown: [{ playerId: '87', score: 37.6, rank: 2 }] }];

test('live TD feed: play, score after it, his game so far, season count and our pregame chance', () => {
  const feed = buildTdFeed({ games: [game], summaries: new Map([['401', summary]]), snapshots, history, members: true, now: Date.parse('2026-12-27T20:00:00Z') });
  assert.equal(feed.touchdowns.length, 2);
  const [latest, first] = feed.touchdowns;
  assert.equal(latest.id, '401|b', 'newest first');
  assert.equal(latest.play, '38-yd catch from Patrick Mahomes');
  assert.equal(latest.when, 'Q3 · 8:42');
  assert.deepEqual(latest.score, { away: 'LV', home: 'KC', awayScore: 7, homeScore: 14 });
  assert.equal(latest.tdInGame, 2);
  assert.equal(first.tdInGame, 1);
  assert.equal(latest.gameLine, '6 rec · 94 yds');
  assert.equal(latest.seasonText, '8th TD this season');
  assert.deepEqual(latest.board, { chance: 38, rank: 2 });
  assert.equal(latest.color.fill, '#E31837');
  assert.equal(feed.live, true);
  assert.equal(feed.games[0].tds, 2);
  const text = xPostText(latest);
  assert.match(text, /TOUCHDOWN KC/);
  assert.match(text, /Travis Kelce: 38-yd catch from Patrick Mahomes \(TD #2 today\)/);
  assert.match(text, /We had him at 38% to score before kickoff/);
  assert.match(text, /thesliplab\.com\/nfl\.html/);
  assert.ok([...text].length <= 280);
  assert.doesNotMatch(text, /\b(lock|edge|value|guarantee)/i);
  assert.equal(boardText(latest), '38% · No. 2 in game');
});

test('live TD feed: no pregame chances for non-members', () => {
  const feed = buildTdFeed({ games: [game], summaries: new Map([['401', summary]]), snapshots, history, members: false });
  assert.equal(feed.touchdowns[0].board, null);
  assert.doesNotMatch(xPostText(feed.touchdowns[0]), /We had him/);
});

test('helpers: rushing play text and box-score line', () => {
  assert.equal(playText({ scoringType: 'rushing', yards: 4, scoringLabel: 'Rushing TD' }), '4-yd run');
  assert.equal(playText({ scoringType: 'interception_return', yards: 55, scoringLabel: 'Pick-six' }), '55-yd pick-six');
  assert.deepEqual(gameLine(summary, '25'), { rushing: { carries: 14, yards: 71, tds: 0 } });
});

test('live TD API: owner only, with chances; ESPN read on the server', async () => {
  const calls = [];
  const fetcher = async url => { calls.push(String(url)); const body = String(url).includes('scoreboard')
    ? { leagues: [{ slug: 'nfl', season: { year: 2026 } }], season: { type: 2 }, week: { number: 17 }, events: [{ id: '401', date: '2026-12-27T18:00:00Z', week: { number: 17 }, competitions: [{ status: { type: { state: 'in', detail: '3rd Quarter' } }, competitors: [{ homeAway: 'home', score: '14', team: { id: '12', abbreviation: 'KC', displayName: 'Kansas City Chiefs' } }, { homeAway: 'away', score: '7', team: { id: '13', abbreviation: 'LV', displayName: 'Las Vegas Raiders' } }] }] }] }
    : String(url).includes('summary') ? summary : { games: history };
    return { ok: true, status: 200, json: async () => body }; };
  let out;
  const response = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { out = body; return this; } };
  const at = () => Date.parse('2026-12-27T20:00:00Z');
  await createNflLiveTdsHandler({ fetcher, checkAccess: async () => ({ allowed: false, status: 403, error: 'This page is only for the site owner.' }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 403);
  assert.equal(out.touchdowns, undefined, 'nothing for anyone else');
  calls.length = 0;
  await createNflLiveTdsHandler({ fetcher, checkAccess: async () => ({ allowed: true }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 200);
  assert.equal(out.touchdowns.length, 2);
  assert.equal(out.members, true);
  assert.ok(calls.some(c => c.includes('summary?event=401')));
});

test('live TD page: on the design system, hidden from search and not linked anywhere public', () => {
  const html = fs.readFileSync('website/nfl-live-tds.html', 'utf8');
  assert.match(html, /assets\/tsl\/nfl-live-tds\.js/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(fs.readFileSync('website/nfl.html', 'utf8'), /nfl-live-tds/);
  assert.doesNotMatch(fs.readFileSync('website/sitemap.xml', 'utf8'), /nfl-live-tds/);
  assert.ok(JSON.parse(fs.readFileSync('website/assets/tsl/pages.json', 'utf8')).pages.includes('nfl-live-tds.html'));
  assert.ok(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).functions['website/api/nfl-live-tds.mjs']);
});
