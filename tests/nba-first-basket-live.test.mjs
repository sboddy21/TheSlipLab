import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreboardGames, firstBasket, boardFor, buildFirstBasketFeed, xPostText, onBoard } from '../website/lib/nba-first-basket-live.mjs';

const scoreboard = { events: [
  { id: '401', date: '2026-12-31T00:00Z', status: { type: { state: 'in', shortDetail: '1st 10:58' } }, competitions: [{ competitors: [
    { homeAway: 'home', score: '2', team: { id: '8', abbreviation: 'DET' } }, { homeAway: 'away', score: '0', team: { id: '3', abbreviation: 'NO' } }] }] },
  { id: '402', date: '2026-12-31T03:00Z', status: { type: { state: 'pre', shortDetail: '10:00 PM' } }, competitions: [{ competitors: [
    { homeAway: 'home', score: '0', team: { id: '9', abbreviation: 'GS' } }, { homeAway: 'away', score: '0', team: { id: '10', abbreviation: 'HOU' } }] }] }] };
const summary = { boxscore: { players: [{ statistics: [{ athletes: [{ athlete: { id: '77', displayName: 'Jalen Duren' } }] }] }] }, plays: [
  { period: { number: 1 }, type: { text: 'Jumpball' }, team: { id: '8' } },
  { period: { number: 1 }, shootingPlay: true, scoringPlay: false, scoreValue: 0, team: { id: '3' }, text: 'Zion Williamson misses layup', participants: [{ athlete: { id: '5' } }] },
  { period: { number: 1 }, shootingPlay: true, scoringPlay: true, scoreValue: 1, team: { id: '3' }, text: 'Zion Williamson makes free throw 1 of 2', participants: [{ athlete: { id: '5' } }] },
  { period: { number: 1 }, clock: { displayValue: '11:12' }, shootingPlay: true, scoringPlay: true, scoreValue: 2, awayScore: 1, homeScore: 2, team: { id: '8' }, text: 'Jalen Duren makes driving dunk (Cade Cunningham assists)', participants: [{ athlete: { id: '77' } }] }] };
const sheet = { date: '2026-12-30', games: [{ matchup: 'NO @ DET', players: [
  { playerId: '77', player: 'Jalen Duren', team: 'DET', probability: 0.12, probabilityPct: 12.3 },
  { playerId: '5', player: 'Zion Williamson', team: 'NO', probability: 0.15, probabilityPct: 15.1 },
  { playerId: '6', player: 'Herb Jones', team: 'NO', probability: 0.06, probabilityPct: 5.8 }] }] };

test('first made field goal, not a free throw; tip winner; score after', () => {
  const [game] = scoreboardGames(scoreboard);
  const fb = firstBasket(summary, game);
  assert.equal(fb.scorer.name, 'Jalen Duren');
  assert.equal(fb.team, 'DET');
  assert.equal(fb.shot, 'driving dunk');
  assert.equal(fb.when, '1st Q · 11:12');
  assert.deepEqual([fb.score.awayScore, fb.score.homeScore], [1, 2]);
  assert.equal(fb.tipWonBy, 'DET');
  assert.equal(firstBasket({ plays: summary.plays.slice(0, 3) }, game), null, 'free throws only: no first basket yet');
});

test('board: chance and rank from the pregame sheet, top pick when the scorer is not on it', () => {
  const b = boardFor(sheet, { id: '77', name: 'Jalen Duren' }, ['NO', 'DET']);
  assert.deepEqual([b.chance, b.rank, b.of, b.top.name], [12, 2, 3, 'Zion Williamson']);
  const miss = boardFor(sheet, { id: '999', name: 'Daniss Jenkins' }, ['NO', 'DET']);
  assert.equal(miss.chance, null);
  assert.equal(miss.top.name, 'Zion Williamson');
});

test('feed: only started games with a basket, post text without links', () => {
  const games = scoreboardGames(scoreboard);
  const feed = buildFirstBasketFeed({ games, summaries: new Map([['401', summary]]), sheet, now: Date.parse('2026-12-31T00:05Z') });
  assert.equal(feed.live, true);
  assert.equal(feed.baskets.length, 1);
  assert.deepEqual(feed.games.map(g => g.firstBasket), [true, false]);
  const b = feed.baskets[0];
  assert.equal(onBoard(b), true);
  const text = xPostText(b);
  assert.match(text, /^🏀 FIRST BASKET: DET\n\nJalen Duren: driving dunk\n1st Q · 11:12 · NO 1, DET 2\n\nWe had him at 12%, No\. 2 in this game 🧪\n\n#NBA #DET$/);
  assert.doesNotMatch(text, /https?:|thesliplab\.com/);
  assert.match(xPostText({ ...b, board: { chance: 6, rank: 9, of: 10 } }), /Long shot: we had him at 6% \(No\. 9 of 10\)/);
  assert.match(xPostText({ ...b, board: { chance: null, top: { name: 'Zion Williamson', chance: 15 } } }), /Not on our sheet\. Our top pick was Zion Williamson \(15%\)/);
});

test('live first-basket API: owner only; ESPN read on the server; today\'s sheet only', async () => {
  const fs = await import('node:fs');
  const { createNbaLiveHandler } = await import('../website/api/nba-first-baskets.mjs');
  const calls = [];
  const fetcher = async url => { calls.push(String(url));
    // No encrypted copy here, as on GitHub when the data key is set (Dec 30 2026 fix:
    // returning plain text for the .enc URL failed decryption in the NHL refresh).
    if (String(url).includes('.json.enc')) return { ok: false, status: 404 };
    if (String(url).includes('scoreboard')) return { ok: true, status: 200, json: async () => scoreboard };
    if (String(url).includes('summary')) return { ok: true, status: 200, json: async () => summary };
    if (String(url).includes('nba_first_basket')) return { ok: true, status: 200, json: async () => sheet, text: async () => JSON.stringify(sheet) };
    return { ok: false, status: 404 }; };
  let out;
  const response = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { out = body; return this; } };
  const at = () => Date.parse('2026-12-31T00:05:00Z'); // 7:05 PM ET Dec 30
  await createNbaLiveHandler({ fetcher, checkAccess: async () => ({ allowed: false, status: 403, error: 'This page is only for the site owner.' }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 403);
  assert.equal(out.baskets, undefined);
  await createNbaLiveHandler({ fetcher, checkAccess: async () => ({ allowed: true }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 200);
  assert.ok(calls.some(c => c.includes('scoreboard?dates=20261230')), 'today in Eastern time');
  assert.ok(calls.some(c => c.includes('summary?event=401')));
  assert.ok(!calls.some(c => c.includes('summary?event=402')), 'no summary for a game that hasn\'t tipped');
  assert.equal(out.baskets[0].scorer.name, 'Jalen Duren');
  assert.equal(out.baskets[0].color.fill, '#C8102E', 'Detroit red');
  assert.equal(out.sheetDate, '2026-12-30');
  assert.equal(out.baskets[0].board.chance, 12);
  const html = fs.readFileSync('website/nba-live.html', 'utf8');
  assert.match(html, /assets\/tsl\/nba-live\.js/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(fs.readFileSync('website/nba.html', 'utf8'), /nba-live\.html/);
  assert.doesNotMatch(fs.readFileSync('website/sitemap.xml', 'utf8'), /nba-live/);
  assert.match(fs.readFileSync('website/admin.html', 'utf8'), /href="\/nba-live\.html"/);
  assert.ok(JSON.parse(fs.readFileSync('website/assets/tsl/pages.json', 'utf8')).pages.includes('nba-live.html'));
  assert.ok(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).functions['website/api/nba-first-baskets.mjs']);
});

test('page helpers', async () => {
  const { chanceText, topText, tagText } = await import('../website/assets/tsl/nba-live.js');
  const b = { board: { chance: 12, rank: 2, of: 10, top: { name: 'Zion Williamson', chance: 15 } } };
  assert.equal(chanceText(b), '12% · No. 2 of 10');
  assert.equal(topText(b), 'Zion Williamson 15%');
  assert.equal(tagText({ board: { rank: 1 } }), 'FIRST BASKET · OUR TOP PICK');
  assert.equal(chanceText({ board: { chance: null } }), 'Not on our sheet');
});

test('Live page: best price from the frozen record, and the record line', async () => {
  const { priceText, recordText } = await import('../website/assets/tsl/nba-live.js');
  const games = scoreboardGames(scoreboard);
  const record = { games: [{ start: '2026-12-31T00:00Z', players: [{ playerId: '77', player: 'Jalen Duren', chance: 12.3, price: 650, book: 'FanDuel', breakEven: 13.3 }] }],
    summary: { games: 3, topPickHits: 1, priced: 30, cleared: 4, clearedHits: 1, units: 3.4, before: { games: 24, topPickHits: 1, units: -5.6 } } };
  const feed = buildFirstBasketFeed({ games, summaries: new Map([['401', summary]]), sheet, record, now: Date.parse('2026-12-31T00:05Z') });
  assert.deepEqual(feed.baskets[0].price, { price: 650, book: 'FanDuel', breakEven: 13.3, cleared: false });
  assert.equal(priceText(feed.baskets[0]), '+650 FanDuel · needs 13.3%');
  assert.equal(recordText(feed.recordSummary), 'First-basket record since the Jan 1 lineup fix: 3 games graded · our top pick scored first in 1 · 4 priced chances cleared break-even, 1 hit, +3.4 units at the best price. Before the Jan 1 lineup fix (counted apart): 24 games, top pick scored first in 1, -5.6 units.');
  assert.match(recordText(null), /nothing graded yet/);
});

test('last night\'s games stay up past midnight, until 6 AM ET (Dec 31 2026)', async () => {
  const { slateDay } = await import('../website/api/nba-first-baskets.mjs');
  assert.equal(slateDay(Date.parse('2026-12-31T05:12:00Z')), '2026-12-30', '12:12 AM ET: still last night');
  assert.equal(slateDay(Date.parse('2026-12-31T10:59:00Z')), '2026-12-30', '5:59 AM ET');
  assert.equal(slateDay(Date.parse('2026-12-31T11:00:00Z')), '2026-12-31', '6 AM ET: today');
  assert.equal(slateDay(Date.parse('2026-12-31T23:30:00Z')), '2026-12-31', '6:30 PM ET: tonight');
});

test('the record splits at the Jan 1 lineup fix: earlier games kept, counted apart', async () => {
  const { updateRecord, beforeFix } = await import('../website/lib/nba-first-basket-record.mjs');
  const g = (id, start, hit) => ({ gameId: id, start, away: 'NY', home: 'PHX', players: [{ playerId: 'a', player: 'A', rank: 1, chance: 15 }], result: { hits: hit ? ['a'] : [] } });
  const rec = updateRecord({ games: [g('1', '2026-12-31T02:00:00Z', false), g('2', '2026-12-31T03:00:00Z', true), g('3', '2027-01-02T00:30:00Z', true)] }, null, null, [], Date.parse('2027-01-02T06:00:00Z'));
  assert.equal(beforeFix({ start: '2027-01-01T19:00:00Z' }), true);
  assert.deepEqual([rec.summary.games, rec.summary.topPickHits, rec.summary.before.games, rec.summary.before.topPickHits], [1, 1, 2, 1]);
  assert.equal(rec.games.length, 3, 'nothing deleted');
});
