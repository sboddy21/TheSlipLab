import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../scripts/x/posts.mjs';
import { choosePost, DAILY_LIMIT } from '../scripts/x/run.mjs';
import { cardSvg } from '../scripts/x/render.mjs';
import { half } from '../website/lib/player-number.mjs';

const fx = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/x/${name}`, import.meta.url), 'utf8'));
const nba = fx('nba_page.json'), nhl = fx('nhl_board.json'), td = fx('nfl_td_decision_center.json');
const BANNED = /\b(lock|locks|guaranteed|edge|\+ev|value play|hammer|smash|free money|can't miss)\b/i;
const at = iso => Date.parse(iso);

function checkPost(post) {
  assert.ok(P.xLength(post.text) <= 280, `${post.id} is ${P.xLength(post.text)} chars`);
  assert.doesNotMatch(post.text, BANNED);
  assert.doesNotMatch(post.text, /https?:|\.com\b|thesliplab/i, 'no links in post text (X charges $0.20 instead of $0.015)');
  assert.doesNotMatch(JSON.stringify(post.image), BANNED);
  assert.ok(post.image.rows.length >= 3 && post.image.rows.length <= 5);
  assert.match(cardSvg(post.image), /^<svg[\s\S]*thesliplab\.com[\s\S]*<\/svg>$/);
}

test('NBA pregame post: top 5 by projection, only inside the 100–20 minute window', () => {
  // First tip 20:00Z; projections fetched 19:28Z.
  assert.equal(P.nbaTonight(nba, at('2026-12-20T18:10:00Z')), null, 'too early');
  assert.equal(P.nbaTonight(nba, at('2026-12-20T19:45:00Z')), null, 'too close to tip');
  const post = P.nbaTonight(nba, at('2026-12-20T19:30:00Z'));
  checkPost(post);
  assert.equal(post.id, 'nba-tonight:2026-12-20');
  const sorted = post.picks.map(p => p.projection);
  assert.deepEqual(sorted, [...sorted].sort((a, b) => b - a));
  assert.equal(post.picks[0].projection, Math.max(...nba.players.filter(p => !p.injury).map(p => p.stats.points.projection)));
  assert.equal(P.nbaTonight({ ...nba, date: '2026-12-19' }, at('2026-12-20T19:30:00Z')), null, 'old board');
  assert.equal(P.nbaTonight({ ...nba, projectionsAt: '2026-12-20T14:00:00Z' }, at('2026-12-20T19:30:00Z')), null, 'stale projections');
});

test('NBA recap waits for every pick, reports DNPs, and quotes real box-score points', () => {
  const posted = P.nbaTonight(nba, at('2026-12-20T19:30:00Z'));
  const snap = (p, extra) => ({ date: '2026-12-20', playerId: p.playerId, ...extra });
  const pending = { snapshots: posted.picks.map(p => snap(p, { status: 'pending' })) };
  assert.equal(P.nbaRecap(posted, pending), null);
  const settled = { snapshots: [
    ...posted.picks.map((p, i) => snap(p, i === 4 ? { status: 'dnp' } : { status: 'graded', actual: { points: 20 + i } })),
    snap(posted.picks[0], { status: 'pending' }) // a second id-source snapshot
  ] };
  const recap = P.nbaRecap(posted, settled);
  checkPost(recap);
  assert.match(recap.text, new RegExp(`${posted.picks[4].name}: did not play`));
  assert.match(recap.text, new RegExp(`${posted.picks[0].name}: ${half(posted.picks[0].projection)} → 20`));
  const miss = posted.picks.slice(0, 4).reduce((s, p, i) => s + Math.abs(p.projection - (20 + i)), 0) / 4;
  assert.match(recap.text, new RegExp(`Average miss: ${miss.toFixed(1)} points`));
});

test('NHL pregame post and a recap that counts misses', () => {
  const now = at('2026-12-17T22:40:00Z'); // first puck drop 00:00Z
  const post = P.nhlTonight(nhl, now);
  checkPost(post);
  assert.equal(post.picks.length, 5);
  assert.equal(post.picks[0].chance, Math.max(...nhl.players.map(p => p.goalProbability)));
  const results = { snapshots: post.picks.map((p, i) => ({ gameId: p.gameId, playerId: p.playerId, status: i === 2 ? 'void' : 'graded', actual: { scored: i === 0 ? 1 : 0 } })) };
  const recap = P.nhlRecap(post, results);
  checkPost(recap);
  assert.match(recap.text, /1 of 4 scored/);
  assert.match(recap.text, /❌/);
  results.snapshots[1].status = 'pending';
  assert.equal(P.nhlRecap(post, results), null);
});

test("NFL Touchdown AI post uses today's games only and grades from box scores", () => {
  const now = at('2026-12-20T16:40:00Z'); // 1:00 pm ET kickoffs at 18:00Z
  const post = P.nflTouchdowns(td, now);
  checkPost(post);
  assert.ok(post.picks.every(p => P.easternDate(at(p.kickoff)) === '2026-12-20'));
  assert.ok(post.picks.every(p => p.gameId && p.reason));
  const history = { games: post.picks.map((p, i) => ({ gameId: p.gameId, players: i === 0 ? [{ playerId: p.playerId, rushingTds: 1 }] : [{ playerId: p.playerId, rushingTds: 0, receivingTds: 0 }] })) };
  const recap = P.nflRecap(post, history);
  checkPost(recap);
  assert.match(recap.text, /1 of 3 scored/);
  assert.equal(P.nflRecap(post, { games: [] }), null, 'waits for the box scores');
  assert.equal(P.nflTouchdowns({ ...td, probabilityModel: 'raw' }, now), null, 'never posts uncalibrated chances');
  // Window: opens 5 1/4 hours before the first kickoff (18:00Z here), closes an hour before.
  assert.ok(P.nflTouchdowns(td, at('2026-12-20T12:45:00Z')), '7:45 AM ET for a 1:00 PM kickoff');
  assert.equal(P.nflTouchdowns(td, at('2026-12-20T12:40:00Z')), null, 'too early');
  assert.equal(P.nflTouchdowns(td, at('2026-12-20T17:05:00Z')), null, 'under an hour to kickoff');
  assert.ok(post.picks[0].chance < 60);
});

test('weekly scoreboard only on Monday afternoon, from the track record', () => {
  const track = JSON.parse(fs.readFileSync(new URL('../website/data/track_record.json', import.meta.url), 'utf8'));
  assert.equal(P.weeklyScoreboard(track, at('2026-12-20T18:00:00Z')), null, 'Sunday');
  const post = P.weeklyScoreboard(track, at('2026-12-21T18:00:00Z'));
  checkPost({ ...post, image: { ...post.image, rows: post.image.rows.slice(0, 5) } });
  for (const s of track.sports.filter(s => s.headline?.value)) assert.ok(post.text.includes(s.headline.value));
});

test('runner: one post per id, recaps first and quoted, daily cap', () => {
  const data = { nbaPage: nba, nhlBoard: nhl }; // NFL left out: at 19:30Z its earlier window would win
  const now = at('2026-12-20T19:30:00Z');
  const first = choosePost({ ledger: { posts: [] }, data, now });
  assert.equal(first.id, 'nba-tonight:2026-12-20');
  const ledger = { posts: [{ ...first, tweetId: '111', postedAt: new Date(now).toISOString() }] };
  assert.equal(choosePost({ ledger, data, now }), null, 'never twice');
  const nbaHistory = { snapshots: first.picks.map((p, i) => ({ date: first.date, playerId: p.playerId, status: 'graded', actual: { points: 10 + i } })) };
  // X: recaps wait for the one daily receipts post at 10:30 AM ET (Dec 30 2026).
  assert.equal(choosePost({ ledger, data: { ...data, nbaHistory }, now: at('2026-12-21T14:00:00Z') }), null, '9:00 AM: receipts not yet');
  const receipts = choosePost({ ledger, data: { ...data, nbaHistory }, now: at('2026-12-21T15:45:00Z') });
  assert.equal(receipts.id, 'receipts:2026-12-21');
  assert.deepEqual(receipts.covers, ['nba-recap:2026-12-20']);
  assert.match(receipts.text, /^🧾 Last night's receipts\n\n🏀 NBA scoring projections: average miss [\d.]+ pts/);
  assert.equal(receipts.quote, undefined);
  const after = { posts: [...ledger.posts, { ...receipts, image: undefined, tweetId: '222', postedAt: '2026-12-21T15:45:00Z' }] };
  assert.equal(choosePost({ ledger: after, data: { ...data, nbaHistory }, now: at('2026-12-21T18:00:00Z') }), null, 'covered recaps never post again');
  // Discord: one post per recap, quoting the original, from 8 AM.
  const morning = choosePost({ ledger, data: { ...data, nbaHistory }, now: at('2026-12-21T14:00:00Z'), channel: 'Discord' });
  assert.equal(morning.id, 'nba-recap:2026-12-20');
  assert.equal(morning.quote, '111');
  assert.equal(choosePost({ ledger, data: { ...data, nbaHistory }, now: at('2026-12-21T06:00:00Z'), channel: 'Discord' }), null, 'no recaps overnight');
  const full = { posts: Array.from({ length: DAILY_LIMIT }, (_, i) => ({ id: `x${i}`, postedAt: new Date(now).toISOString() })) };
  assert.equal(choosePost({ ledger: full, data, now }), null);
});

test('a Thursday night game posts from 3:00 PM ET', () => {
  const td2 = { ...td, generatedAt: '2026-12-24T19:00:00Z', rows: td.rows.map(r => ({ ...r, kickoffUTC: '2026-12-25T01:15:00Z', kickoff: '2026-12-25T01:15:00Z' })) };
  assert.equal(P.nflTouchdowns(td2, at('2026-12-24T19:55:00Z')), null, '2:55 PM');
  const post = P.nflTouchdowns(td2, at('2026-12-24T20:02:00Z'));
  assert.ok(post, '3:02 PM');
  assert.equal(post.date, '2026-12-24');
});

test('posting time follows each day\'s first start, never before 7:30 AM ET', () => {
  // Christmas: noon NBA tip-off posts mid-morning.
  const xmas = { ...nba, date: '2026-12-25', projectionsAt: '2026-12-25T14:30:00Z', games: nba.games.map((g, i) => ({ ...g, start: i ? '2026-12-26T01:00:00Z' : '2026-12-25T17:00:00Z', status: 1 })) };
  assert.equal(P.nbaTonight(xmas, at('2026-12-25T15:10:00Z')), null, '10:10 AM');
  assert.ok(P.nbaTonight(xmas, at('2026-12-25T15:25:00Z')), '10:25 AM');
  // A 9:30 AM ET London kickoff: the window would open at 4:15 AM; it waits until 7:30.
  const london = { ...td, generatedAt: '2026-10-11T06:00:00Z', rows: td.rows.map(r => ({ ...r, kickoffUTC: '2026-10-11T13:30:00Z', kickoff: '2026-10-11T13:30:00Z' })) };
  assert.equal(P.nflTouchdowns(london, at('2026-10-11T08:20:00Z')), null, '4:20 AM EDT');
  assert.ok(P.nflTouchdowns(london, at('2026-10-11T11:31:00Z')), '7:31 AM EDT');
});

test('college basketball: 5 most confident validated picks, graded from the pick record', () => {
  const board = fx('ncaam_board.json');
  assert.equal(P.ncaamToday(board, at('2026-12-20T14:30:00Z')), null, '9:30 AM: before the window');
  const post = P.ncaamToday(board, at('2026-12-20T15:30:00Z')); // first tip 17:00Z
  checkPost(post);
  assert.equal(post.picks.length, 5);
  const chances = post.picks.map(p => p.chance);
  assert.deepEqual(chances, [...chances].sort((a, b) => b - a));
  const eligibleTop = board.games.filter(g => g.prediction.eligible).map(g => g.prediction.probability * 100).sort((a, b) => b - a)[0];
  assert.equal(chances[0], eligibleTop, 'only validated (eligible) picks');
  const record = { picks: post.picks.map((p, i) => ({ gameId: p.gameId, result: i === 3 ? 'loss' : 'win' })) };
  const recap = P.ncaamRecap(post, record);
  checkPost(recap);
  assert.match(recap.text, /4 of 5 right/);
  assert.match(recap.text, /❌/);
  record.picks[0].result = null;
  assert.equal(P.ncaamRecap(post, record), null, 'waits for every result');
});

test('college football: projected scores on the early window, graded on winners from final scores', () => {
  const board = fx('cfb_board.json');
  assert.equal(P.cfbToday(board, at('2026-12-26T11:30:00Z')), null, '6:30 AM: too early');
  const post = P.cfbToday(board, at('2026-12-26T12:35:00Z')); // first kickoff 17:00Z (noon ET)
  assert.ok(post);
  assert.ok(P.xLength(post.text) <= 280);
  assert.doesNotMatch(post.text, /https?:|\.com\b|%/);
  assert.equal(post.picks.length, 3);
  assert.match(post.text, /Texas 35, Boise State 19/);
  const finals = new Map(post.picks.map((p, i) => [p.gameId, { completed: true, homeScore: i === 1 ? 10 : 30, awayScore: 20 }]));
  const recap = P.cfbRecap(post, finals);
  assert.ok(P.xLength(recap.text) <= 280, recap.text);
  assert.match(recap.text, /2 of 3 winners right/);
  assert.match(recap.text, /✅ Texas: proj 35-19, final 30-20/);
  assert.match(recap.text, /❌ Tennessee: proj 23-14, final 10-20/);
  finals.set(post.picks[0].gameId, { completed: false });
  assert.equal(P.cfbRecap(post, finals), null);
});

test('X and Discord post independently: one failing never blocks the other', async () => {
  const { runChannels } = await import('../scripts/x/run.mjs');
  const data = { nbaPage: nba };
  const now = at('2026-12-20T19:30:00Z');
  const ledgers = { X: { posts: [] }, Discord: { posts: [] } };
  const channels = [
    { name: 'X', key: 'tweetId', send: async () => { throw new Error('Request failed with code 402'); } },
    { name: 'Discord', key: 'discordId', send: async (post, png) => { assert.equal(post.quote, undefined); assert.ok(png.length); return 'd1'; } }
  ];
  const out = await runChannels({ channels, ledgers, data, now, render: async () => Buffer.from('png'), log: () => {} });
  assert.deepEqual(out.changed, ['X', 'Discord'], 'X records the failure for the admin page');
  assert.match(out.failures[0], /X: Request failed with code 402/);
  assert.match(ledgers.X.problems[0].reason, /Send failed: Request failed with code 402/);
  assert.equal(ledgers.X.posts.length, 0, 'X will retry on the next run');
  assert.equal(ledgers.Discord.posts[0].discordId, 'd1');
  assert.equal(ledgers.Discord.posts[0].id, 'nba-tonight:2026-12-20');
  // Next run: Discord is done, X tries again.
  let xTried = false;
  channels[0].send = async () => { xTried = true; return 't1'; };
  const again = await runChannels({ channels, ledgers, data, now: now + 5 * 60e3, render: async () => Buffer.from('png'), log: () => {} });
  assert.ok(xTried);
  assert.deepEqual(again.changed, ['X']);
  assert.equal(ledgers.Discord.posts.length, 1, 'Discord not posted twice');
});

test('Discord webhook request carries the text, the image and no pings', async () => {
  const { sendDiscord, discordText } = await import('../scripts/x/run.mjs');
  const post = P.nbaTonight(nba, at('2026-12-20T19:30:00Z'));
  assert.doesNotMatch(discordText(post), /#NBA/);
  assert.match(discordText(post), /<https:\/\/www\.thesliplab\.com\/results\.html>$/);
  let url, form;
  const id = await sendDiscord(post, Buffer.from('png'), { DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/abc' }, async (u, init) => { url = u; form = init.body; return { ok: true, json: async () => ({ id: 'm9' }) }; });
  assert.equal(id, 'm9');
  assert.equal(url, 'https://discord.com/api/webhooks/1/abc?wait=true');
  const payload = JSON.parse(form.get('payload_json'));
  assert.deepEqual(payload.allowed_mentions, { parse: [] });
  assert.equal(form.get('files[0]').type, 'image/png');
  await assert.rejects(sendDiscord(post, Buffer.from('png'), { DISCORD_WEBHOOK_URL: 'https://evil.example/hook' }), /not a Discord webhook/);
});

test("NBA he's-out post: its own window before the top-scorers post, context only", () => {
  const ps = nba.players.slice(0, 4);
  const row = (p, i) => ({ out: { id: `o${i}`, name: ['Franz Wagner', 'Ty Jerome', 'Jalen Johnson', 'Scottie Barnes'][i], team: p.team }, player: { id: p.id, name: p.name, team: p.team }, with: 9.5 + i, without: 23.3 - i, gain: 13.8 - 2 * i, gamesWithout: 6 + i, gamesWith: 20 });
  const cards = { sport: 'NBA', date: '2026-12-20', generatedAt: '2026-12-20T15:00:00Z', availabilityAt: '2026-12-20T14:30:00Z', outImpact: { points: ps.map(row) } };
  // First tip 20:00Z: the window runs 15:30Z to 18:15Z.
  assert.equal(P.nbaWhosOut(cards, nba, at('2026-12-20T15:10:00Z')), null, 'too early');
  assert.equal(P.nbaWhosOut(cards, nba, at('2026-12-20T18:30:00Z')), null, 'that slot belongs to the top-scorers post');
  const post = P.nbaWhosOut(cards, nba, at('2026-12-20T16:00:00Z'));
  checkPost(post);
  assert.equal(post.id, 'nba-whos-out:2026-12-20');
  assert.equal(post.kind, 'context', 'never graded');
  assert.match(post.text, /^🏀 He's out\. Who gets the points\?\n\nWagner out: .+ 9\.5 → 23\n/);
  assert.match(post.text, /context, not picks/);
  assert.match(cardSvg(post.image), /He&#39;s out|He's out/i);
  assert.equal(P.nbaWhosOut({ ...cards, outImpact: { points: ps.slice(0, 2).map(row) } }, nba, at('2026-12-20T16:00:00Z')), null, 'needs three rows');
  assert.equal(P.nbaWhosOut({ ...cards, generatedAt: '2026-12-20T11:00:00Z' }, nba, at('2026-12-20T16:00:00Z')), null, 'stale cards');
  assert.equal(P.nbaWhosOut({ ...cards, date: '2026-12-19' }, nba, at('2026-12-20T16:00:00Z')), null, 'old slate');
});

test('too long for X: shortened to fit (Dec 27 recap was 289), never blocks the queue', async () => {
  const { fitForX, xLength } = await import('../scripts/x/posts.mjs');
  const rows = Array.from({ length: 8 }, (_, i) => `✅ Very Long University Name ${i}: proj 31-24, final 35-21`);
  const text = `🏈 Yesterday's college football projections: 7 of 8 winners right\n\n${rows.join('\n')}\n\n#CFB`;
  assert.ok(xLength(text) > 280);
  const fit = fitForX(text);
  assert.ok(xLength(fit) <= 280);
  assert.match(fit, /^🏈 Yesterday's college football projections: 7 of 8 winners right\n\n✅ Very Long University Name 0/);
  assert.match(fit, /\n\+\d+ more in the image$/);
  assert.doesNotMatch(fit, /#CFB/);
  assert.equal(fitForX('short'), 'short');
});

test('Playbook line: on posts with picks, before the hashtags, dropped if it would not fit', async () => {
  const P = await import('../scripts/x/posts.mjs');
  const pick = { id: 'nba-parlay:2026-12-27:1', text: '🚨 Rebounds Parlay\n\nA Under 5.5 reb\nB Under 9.5 reb\n\nLotto ticket #1.\n\n#NBA' };
  const out = P.xText(pick);
  assert.match(out, /Lotto ticket #1\.\n\nPut it on your slip: reply @Playbook \+ your sportsbook\n\n#NBA$/);
  assert.doesNotMatch(P.xText({ id: 'nba-tonight:2026-12-27', text: 'Top scoring projections\n\n#NBA' }), /@Playbook/, 'no bet in a projections post');
  assert.doesNotMatch(P.xText({ id: 'nba-parlay-recap:2026-12-27', text: 'Graded\n\n#NBA' }), /@Playbook/, 'not on recaps');
  const long = { id: 'nfl-td:2026-12-27', text: `Top\n\n${'x'.repeat(250)}\n\n#NFL` };
  assert.ok(P.xLength(P.xText(long)) <= 280);
  for (const id of ['nba-cheat:d', 'nba-first-basket:d', 'nhl-top-goals:d', 'nhl-tonight:d', 'vulnerable:NFL:d', 'ncaam-today:d'])
    assert.match(P.xText({ id, text: 'Picks\n\n#X' }), /@Playbook/, id);
});

test('X posts carry no link (Dec 30 2026), keep the Playbook line; postLink stays for replies', async () => {
  const P = await import('../scripts/x/posts.mjs');
  const out = P.xText({ id: 'nba-cheat:2026-12-29', sport: 'NBA', text: 'NBA Cheat Sheet\n\nA o5.5 reb\n\n#NBA' });
  assert.doesNotMatch(out, /Full board|thesliplab\.com/);
  assert.match(out, /Put it on your slip: reply @Playbook \+ your sportsbook\n\n#NBA$/);
  assert.equal(P.postLink({ id: 'nba-recap:d', sport: 'NBA' }), null, 'no link on recaps');
  assert.equal(P.postLink({ id: 'vulnerable:NHL:d', sport: 'NHL' }), 'https://www.thesliplab.com/nhl.html?utm_source=x&utm_campaign=vulnerable');
  assert.equal(P.xLength('a https://www.thesliplab.com/nba.html b'), P.xLength(`a ${'x'.repeat(23)} b`), 'a link counts as 23 characters');
  const long = { id: 'nfl-td:d', sport: 'NFL', text: `Top\n\n${'x'.repeat(240)}\n\n#NFL` };
  assert.ok(P.xLength(P.xText(long)) <= 280);
});

test('a recap that posts late names the day instead of "last night"', async () => {
  const P = await import('../scripts/x/posts.mjs');
  const recap = { id: 'nba-parlay-recap:2026-12-26', kind: 'recap', date: '2026-12-26', text: "Last night's lotto tickets, graded\n\n#NBA",
    image: [{ title: 'Ticket #1, graded' }, { title: 'Last night, graded', sections: [{ heading: 'Yesterday' }] }] };
  const late = P.datedRecap(recap, Date.parse('2026-12-29T17:00:00Z'));
  assert.match(late.text, /^Saturday's lotto tickets, graded/);
  assert.equal(late.image[1].title, 'Saturday, graded');
  assert.equal(late.image[1].sections[0].heading, 'Saturday');
  const onTime = P.datedRecap(recap, Date.parse('2026-12-27T14:00:00Z'));
  assert.match(onTime.text, /^Last night's/);
  assert.match(P.datedRecap({ ...recap, text: "Yesterday's picks" }, Date.parse('2027-01-09T14:00:00Z')).text, /^Dec 26's picks/);
});

test('receipts: one line per sport in order, dated when late, up to 4 images, fits X', async () => {
  const P = await import('../scripts/x/posts.mjs');
  const now = Date.parse('2026-12-30T16:00:00Z');
  const img = t => ({ title: t, rows: [] });
  const recaps = [
    { id: 'cfb-recap:2026-12-29', sport: 'CFB', date: '2026-12-29', text: '', image: img('3 of 3 winners right') },
    { id: 'nhl-recap:2026-12-29', sport: 'NHL', date: '2026-12-29', text: '', image: img('2 of 5 scored') },
    { id: 'nba-recap:2026-12-28', sport: 'NBA', date: '2026-12-28', text: 'Average miss: 8.2 points.', image: img('Last night, graded') },
    { id: 'nba-parlay-recap:2026-12-29', sport: 'NBA', date: '2026-12-29', text: 'Ticket #1 (6 legs, +1360): 5 of 6 hit\nTicket #2: 1 of 6 hit', image: [img('t1'), img('t2')] },
    { id: 'ncaam-recap:2026-12-29', sport: 'NCAAM', date: '2026-12-29', text: '', image: img('5 of 5 right') }
  ];
  const r = P.dailyReceipts(recaps, now);
  assert.equal(r.id, 'receipts:2026-12-30');
  assert.deepEqual(r.text.split('\n').slice(2, 7), [
    '🏀 NBA scoring projections (Dec 28): average miss 8.2 pts', '🏒 NHL top 5 goal picks: 2 of 5 scored',
    '🏀 College hoops top 5: 5 of 5 right', '🏈 College football: 3 of 3 winners right', '🎟️ Lotto tickets: 5 of 6, 1 of 6']);
  assert.equal(r.image.length, 4);
  assert.equal(r.covers.length, 5);
  assert.ok(P.xLength(P.xText(r)) <= 280);
  assert.doesNotMatch(P.xText(r), /thesliplab\.com|@Playbook/);
  assert.equal(P.dailyReceipts([], now), null);
});

test('college football: games far from the betting line are left out, named, and reported apart (Dec 30 2026)', async () => {
  const { farFromLine } = await import('../website/lib/model-line.mjs');
  // Louisville 29-27 projected at Auburn; Auburn -14.5. Auburn won 61-17.
  assert.equal(farFromLine(-2, -14.5), true);
  assert.equal(farFromLine(-1, 1.5), false, 'Penn State 26-25 at Kentucky -1.5: close to the line');
  assert.equal(farFromLine(0, -1.5), false, 'Miami 33-33 at Utah -1.5');
  assert.equal(farFromLine(-2, undefined), false, 'no line: nothing to compare');
  const board = fx('cfb_board.json');
  board.games[0].market = { homeSpread: 14.5 }; // Texas projected by 16, line has Boise State by 14.5
  const post = P.cfbToday(board, at('2026-12-26T12:35:00Z'));
  assert.equal(post.picks.length, 2);
  assert.equal(post.flagged.length, 1);
  assert.match(post.text, /Left out, too far from the betting line \(likely opt-outs our model can't see\): Boise State at Texas/);
  assert.doesNotMatch(post.text, /Texas 35/);
  assert.ok(P.xLength(P.xText(post)) <= 280, P.xText(post));
  assert.match(post.image.footer, /Left out: 1 game far from the betting line/);
  const finals = new Map([[post.picks[0].gameId, { completed: true, homeScore: 30, awayScore: 20 }], [post.picks[1].gameId, { completed: true, homeScore: 10, awayScore: 20 }],
    [post.flagged[0].gameId, { completed: true, homeScore: 17, awayScore: 61 }]]);
  const recap = P.cfbRecap(post, finals);
  assert.match(recap.text, /1 of 2 winners right/);
  assert.match(recap.text, /Left out yesterday \(far from the line\): Boise State 61-17, we had Texas/);
  assert.ok(P.xLength(recap.text) <= 280, recap.text);
  for (const g of board.games) g.market = { homeSpread: -g.projection.margin + 40 };
  assert.equal(P.cfbToday(board, at('2026-12-26T12:35:00Z')), null, 'every game flagged: no post');
});
