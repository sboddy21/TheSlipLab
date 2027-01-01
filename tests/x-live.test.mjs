import test from 'node:test';
import assert from 'node:assert/strict';
import { liveFirstBasketPosts, weeklyTool, TOOLS, breakEven, LIVE_LIMIT, loadLiveFirstBaskets } from '../scripts/x/live.mjs';
import { choosePost, DAILY_LIMIT } from '../scripts/x/run.mjs';
import { xLength, xText } from '../scripts/x/posts.mjs';

const at = iso => Date.parse(iso);
const basket = (gameId, rank, chance = 18) => ({ gameId, team: 'OKC', shot: '18-foot pullup jump shot', when: '1st Q · 11:21',
  scorer: { id: '1', name: 'Shai Gilgeous-Alexander' }, score: { away: 'MIA', awayScore: 0, home: 'OKC', homeScore: 2 },
  board: rank ? { chance, rank, of: 10, top: { name: 'Bam Adebayo', team: 'MIA', chance: 17 } } : { chance: null, rank: null, of: null, top: { name: 'Bam Adebayo', team: 'MIA', chance: 17 } } });
const feed = { games: [{ gameId: 'g1', start: '2027-01-01T01:10:00Z' }, { gameId: 'g2', start: '2027-01-01T01:10:00Z' }], baskets: [basket('g1', 7, 4), basket('g2', 1)] };

test('live first baskets: right after tip-off, hits on our sheet first, then never again', () => {
  const now = at('2027-01-01T01:20:00Z');
  const posts = liveFirstBasketPosts(feed, now);
  assert.deepEqual(posts.map(p => p.id), ['nba-fb-live:g2', 'nba-fb-live:g1'], 'our top pick first');
  assert.match(posts[0].text, /Our top pick in this game at 18%/);
  assert.deepEqual(posts[0].image.sections[0].lines[1], { text: 'Our chance · No. 1 of 10 on our sheet', right: '18%' });
  assert.deepEqual(posts[1].image.sections[0].lines[1], { text: 'Long shot · No. 7 of 10 on our sheet', right: '4%' });
  // About 10% is not a long shot, whatever the rank; off the sheet, the % is our top pick's and says so.
  const more = { games: [{ gameId: 'g3', start: '2027-01-01T01:10:00Z' }, { gameId: 'g4', start: '2027-01-01T01:10:00Z' }], baskets: [basket('g3', 8, 10), basket('g4', null)] };
  const [ten, off] = ['g3', 'g4'].map(id => liveFirstBasketPosts(more, now).find(p => p.id === `nba-fb-live:${id}`));
  assert.deepEqual(ten.image.sections[0].lines[1], { text: 'Our chance · No. 8 of 10 on our sheet', right: '10%' });
  assert.match(ten.text, /We had him at 10% \(No\. 8 of 10\)/); assert.doesNotMatch(ten.text, /Long shot/);
  assert.deepEqual(off.image.sections[0].lines[1], { text: 'Our top pick was Bam Adebayo · Gilgeous-Alexander was not on our sheet', right: '17%' });
  assert.match(off.text, /Not on our sheet\. Our top pick was Bam Adebayo \(17%\)/);
  assert.equal(liveFirstBasketPosts(feed, at('2027-01-01T02:00:00Z')).length, 0, '50 minutes after tip-off: too late');
  for (const p of posts) assert.ok(xLength(xText(p)) <= 280);
  // The runner: live first, outside the daily limit, at most LIVE_LIMIT a day on X.
  const full = { posts: Array.from({ length: DAILY_LIMIT }, (_, i) => ({ id: `x${i}`, kind: 'sheet', postedAt: new Date(now).toISOString() })) };
  assert.equal(choosePost({ ledger: full, data: { nbaLive: feed }, now }).id, 'nba-fb-live:g2');
  const both = { posts: [...full.posts, { id: 'nba-fb-live:g2', kind: 'live', postedAt: new Date(now).toISOString() }] };
  assert.equal(choosePost({ ledger: both, data: { nbaLive: feed }, now }).id, 'nba-fb-live:g1');
  const capped = { posts: Array.from({ length: LIVE_LIMIT }, (_, i) => ({ id: `nba-fb-live:x${i}`, kind: 'live', postedAt: new Date(now).toISOString() })) };
  assert.notEqual(choosePost({ ledger: capped, data: { nbaLive: feed }, now })?.kind, 'live', `${LIVE_LIMIT} live posts a day on X`);
});

test('live loader: never throws, no fetch error stops the bot', async () => {
  assert.equal(await loadLiveFirstBaskets(at('2027-01-01T01:20:00Z'), { fetcher: async () => ({ ok: false, status: 503 }) }), null);
});

test('weekly tool card: Fridays at midday, rotating, math right', () => {
  assert.equal(weeklyTool({ posts: [] }, at('2027-01-07T18:00:00Z')), null, 'Thursday');
  assert.equal(weeklyTool({ posts: [] }, at('2027-01-08T15:00:00Z')), null, 'Friday 10 AM: too early');
  const first = weeklyTool({ posts: [] }, at('2027-01-08T18:00:00Z'));
  assert.equal(first.id, 'tool:2027-01-08'); assert.equal(first.image.title, 'What Does the Price Need?');
  assert.equal(weeklyTool({ posts: [{ kind: 'tool' }] }, at('2027-01-15T18:00:00Z')).image.title, 'Parlay Math');
  assert.equal(breakEven(-110).toFixed(4), '0.5238'); assert.equal(breakEven(500).toFixed(4), '0.1667');
  for (const t of TOOLS) assert.ok(xLength(t.text) <= 280, t.key);
  assert.deepEqual(TOOLS[1].sections[0].lines.map(l => l.right), ['64.0%', '51.2%', '41.0%', '32.8%', '26.2%']);
});
