import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { goalsFromPbp, strength, buildGoalFeed, xPostText, onBoard, periodText } from '../website/lib/nhl-live-goals.mjs';

const game = { gameId: '2025020601', start: '2026-12-31T00:00:00Z', state: 'in', away: { id: 19, abbreviation: 'STL' }, home: { id: 14, abbreviation: 'TBL' } };
const spot = (playerId, first, last, teamId) => ({ playerId, teamId, firstName: { default: first }, lastName: { default: last } });
const goal = (eventId, period, time, situationCode, d) => ({ eventId, typeDescKey: 'goal', periodDescriptor: { number: period, periodType: period > 3 ? 'OT' : 'REG' }, timeInPeriod: time, situationCode, details: d });
const pbp = { awayTeam: { id: 19, abbrev: 'STL', score: 2 }, homeTeam: { id: 14, abbrev: 'TBL', score: 1 }, periodDescriptor: { number: 3 }, clock: { timeRemaining: '08:12' },
  rosterSpots: [spot(8480459, 'Pius', 'Suter', 19), spot(8480281, 'Robert', 'Thomas', 19), spot(8483463, 'Jake', 'Neighbours', 19), spot(8478010, 'Brayden', 'Point', 14)],
  plays: [
    { eventId: 1, typeDescKey: 'faceoff', periodDescriptor: { number: 1 } },
    goal(51, 1, '07:12', '1551', { shotType: 'bat', scoringPlayerId: 8480459, scoringPlayerTotal: 8, assist1PlayerId: 8480281, assist2PlayerId: 8483463, eventOwnerTeamId: 19, awayScore: 1, homeScore: 0 }),
    goal(88, 2, '11:40', '1451', { shotType: 'snap', scoringPlayerId: 8478010, scoringPlayerTotal: 14, eventOwnerTeamId: 14, awayScore: 1, homeScore: 1 }),
    goal(120, 3, '18:55', '1560', { shotType: 'wrist', scoringPlayerId: 8480459, scoringPlayerTotal: 9, assist1PlayerId: 8480281, eventOwnerTeamId: 19, awayScore: 2, homeScore: 1 }),
    goal(130, 5, '00:00', '1551', { shotType: 'wrist', scoringPlayerId: 8478010, eventOwnerTeamId: 14, awayScore: 2, homeScore: 2 })].map((p, i) => (i === 4 ? { ...p, periodDescriptor: { number: 5, periodType: 'SO' } } : p)) };
const snapshots = [
  { gameId: '2025020601', playerId: 8478010, player: 'Brayden Point', team: 'TBL', projections: { goalProbability: 0.34 } },
  { gameId: '2025020601', playerId: 8480459, player: 'Pius Suter', team: 'STL', projections: { goalProbability: 0.21 } },
  { gameId: '2025020602', playerId: 1, player: 'Leon Draisaitl', team: 'EDM', projections: { goalProbability: 0.39 } }];

test('goals from play-by-play: names, assists, strength, season count; shootout left out', () => {
  const goals = goalsFromPbp(pbp, game);
  assert.equal(goals.length, 3);
  assert.deepEqual(goals.map(g => [g.scorer.name, g.team, g.when, g.play, g.goalInGame]), [
    ['Pius Suter', 'STL', '1st · 07:12', 'Batted in', 1], ['Brayden Point', 'TBL', '2nd · 11:40', 'Power play snap shot', 1], ['Pius Suter', 'STL', '3rd · 18:55', 'Empty net wrister', 2]]);
  assert.deepEqual(goals[0].assists, ['Robert Thomas', 'Jake Neighbours']);
  assert.deepEqual(goals[2].score, { away: 'STL', home: 'TBL', awayScore: 2, homeScore: 1 });
  assert.equal(strength('1451', true), 'power play');
  assert.equal(strength('1451', false), 'shorthanded');
  assert.equal(periodText({ number: 4, periodType: 'OT' }), 'OT');
  assert.equal(strength('0651', false), null, 'own goalie pulled: extra attacker, not a power play');
});

test('feed: pregame chance, rank on tonight\'s board, post text without links', () => {
  const feed = buildGoalFeed({ games: [game], pbps: new Map([[game.gameId, pbp]]), snapshots, now: Date.parse('2026-12-31T02:00Z') });
  assert.equal(feed.members, true);
  assert.equal(feed.goals[0].scorer.name, 'Pius Suter', 'newest first');
  assert.equal(feed.goals[0].goalInGame, 2);
  const point = feed.goals.find(g => g.scorer.name === 'Brayden Point');
  assert.deepEqual([point.board.chance, point.board.nightRank, point.board.gameRank], [34, 2, 1]);
  assert.equal(onBoard(point), true);
  const text = xPostText(point);
  assert.equal(text, '🚨 GOAL: TBL\n\nBrayden Point (14th of the season): power play snap shot\n2nd · 11:40 · STL 1, TBL 1\n\nWe had him at 34% to score before puck drop, No. 2 on tonight\'s board 🧪\n\n#NHL #TBL');
  assert.doesNotMatch(text, /https?:|thesliplab\.com/);
  const unknown = buildGoalFeed({ games: [game], pbps: new Map([[game.gameId, pbp]]), snapshots: snapshots.filter(s => s.playerId !== 8480459) }).goals[0];
  assert.match(xPostText(unknown), /Not on our board\. Our top pick in this game: Brayden Point at 34%/);
});

test('live goals API: owner only; NHL read on the server; page wired like the other live pages', async () => {
  const { createNhlLiveGoalsHandler } = await import('../website/api/nhl-live-goals.mjs');
  const calls = [];
  const fetcher = async url => { calls.push(String(url));
    // No encrypted copy here, as on GitHub when the data key is set (Dec 30 2026 fix:
    // returning plain text for the .enc URL failed decryption in the NHL refresh).
    if (String(url).includes('.json.enc')) return { ok: false, status: 404 };
    if (String(url).includes('/schedule/')) return { ok: true, status: 200, json: async () => ({ gameWeek: [{ date: '2026-12-30', games: [
      { id: 2025020601, startTimeUTC: '2026-12-31T00:00:00Z', gameState: 'LIVE', awayTeam: { id: 19, abbrev: 'STL' }, homeTeam: { id: 14, abbrev: 'TBL' } },
      { id: 2025020602, startTimeUTC: '2026-12-31T03:00:00Z', gameState: 'FUT', awayTeam: { id: 22, abbrev: 'EDM' }, homeTeam: { id: 6, abbrev: 'BOS' } }] }] }) };
    if (String(url).includes('play-by-play')) return { ok: true, status: 200, json: async () => pbp };
    if (String(url).includes('nhl_results')) return { ok: true, status: 200, json: async () => ({ snapshots }), text: async () => JSON.stringify({ snapshots }) };
    return { ok: false, status: 404 }; };
  let out;
  const response = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { out = body; return this; } };
  const at = () => Date.parse('2026-12-31T01:30:00Z');
  await createNhlLiveGoalsHandler({ fetcher, checkAccess: async () => ({ allowed: false, status: 403, error: 'This page is only for the site owner.' }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 403);
  assert.equal(out.goals, undefined);
  await createNhlLiveGoalsHandler({ fetcher, checkAccess: async () => ({ allowed: true }), now: at })({ method: 'GET', headers: {} }, response);
  assert.equal(response.code, 200);
  assert.ok(calls.some(c => c.includes('/schedule/2026-12-30')), 'tonight in Eastern time');
  assert.ok(calls.some(c => c.includes('2025020601/play-by-play')));
  assert.ok(!calls.some(c => c.includes('2025020602/play-by-play')), 'no play-by-play for a game that hasn\'t started');
  assert.equal(out.goals.length, 3);
  assert.equal(out.games[0].status, '3rd · 08:12');
  assert.equal(out.goals.find(g => g.scorer.name === 'Brayden Point').board.chance, 34);
  assert.equal(out.goals[0].color.fill.startsWith('#'), true);
  const html = fs.readFileSync('website/nhl-live-goals.html', 'utf8');
  assert.match(html, /assets\/tsl\/nhl-live-goals\.js/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(fs.readFileSync('website/nhl.html', 'utf8'), /nhl-live-goals/);
  assert.doesNotMatch(fs.readFileSync('website/sitemap.xml', 'utf8'), /nhl-live-goals/);
  assert.match(fs.readFileSync('website/admin.html', 'utf8'), /href="\/nhl-live-goals\.html"/);
  assert.ok(JSON.parse(fs.readFileSync('website/assets/tsl/pages.json', 'utf8')).pages.includes('nhl-live-goals.html'));
  assert.ok(JSON.parse(fs.readFileSync('vercel.json', 'utf8')).functions['website/api/nhl-live-goals.mjs']);
  const page = await import('../website/assets/tsl/nhl-live-goals.js');
  const g = out.goals.find(x => x.scorer.name === 'Brayden Point');
  assert.equal(page.chanceText(g), '34% · No. 2 tonight');
  assert.equal(page.chanceText({ board: { chance: 8, nightRank: 143 } }), '8%', 'no rank outside the top 10');
  assert.equal(page.tagText(g), 'GOAL · ON OUR BOARD');
  assert.equal(page.assistText(g), 'Unassisted');
});

test('goals sort newest first across games, by estimated clock time (Dec 30 2026)', async () => {
  const { goalClockTime, gameSeconds } = await import('../website/lib/nhl-live-goals.mjs');
  const now = Date.parse('2026-12-31T01:45:00Z');
  // FLA at BUF started 7:00 ET and is live in the 2nd at 16:55 left... EDM at BOS started 7:30 and is in the 1st.
  const buf = { gameId: 1, start: '2026-12-31T00:00:00Z', state: 'in' }, bos = { gameId: 2, start: '2026-12-31T00:30:00Z', state: 'in' };
  const bufPbp = { periodDescriptor: { number: 2 }, clock: { secondsRemaining: 180, inIntermission: false } };
  const bosPbp = { periodDescriptor: { number: 1 }, clock: { secondsRemaining: 600, inIntermission: false } };
  const tkachuk = goalClockTime(gameSeconds(2, '16:55'), buf, bufPbp, now);   // two game-minutes ago
  const brazeau = goalClockTime(gameSeconds(1, '08:59'), bos, bosPbp, now);   // about a game-minute before that game's clock
  assert.ok(tkachuk > brazeau, 'the goal just scored in the earlier game is on top');
  assert.ok(now - tkachuk < 5 * 60e3);
  // Final games: start + puck drop + periods and intermissions.
  const fin = goalClockTime(gameSeconds(3, '10:00'), { start: '2026-12-30T00:00:00Z', state: 'post' }, null, now);
  assert.equal(new Date(fin).toISOString(), '2026-12-30T02:16:30.000Z');
});

test('last night\'s games stay up past midnight, until 6 AM ET (Dec 31 2026)', async () => {
  const { slateDate } = await import('../website/api/nhl-live-goals.mjs');
  assert.equal(slateDate(Date.parse('2026-12-31T05:12:00Z')), '2026-12-30', '12:12 AM ET: still last night');
  assert.equal(slateDate(Date.parse('2026-12-31T10:59:00Z')), '2026-12-30', '5:59 AM ET');
  assert.equal(slateDate(Date.parse('2026-12-31T11:00:00Z')), '2026-12-31', '6 AM ET: today');
  assert.equal(slateDate(Date.parse('2026-12-31T23:30:00Z')), '2026-12-31', '6:30 PM ET: tonight');
});
