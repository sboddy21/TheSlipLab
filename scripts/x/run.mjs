// Posts to @TheSlip_Lab without approval. Run every 15 minutes by
// .github/workflows/x-posts.yml. Each run posts at most one thing:
//   1. a recap of an earlier pregame post once its games are graded (08:00–22:00 ET),
//      quoting the original post so people can see the pick came first;
//   2. otherwise a pregame post when a slate starts in 20–100 minutes;
//   3. otherwise the Monday scoreboard (12:00–15:00 ET).
// data/x/ledger.json records every post. A post id is never sent twice.
// X_DRY_RUN=1 writes the text and image to tmp/x/ and posts nothing.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as P from './posts.mjs';
import { renderCard } from './render.mjs';

export const DAILY_LIMIT = 12;
const RECAP_DAYS = 3;
const root = new URL('../../', import.meta.url);
const readJson = async (path, fallback = null) => { try { return JSON.parse(await fs.readFile(new URL(path, root), 'utf8')); } catch { return fallback; } };

// Picks the one post that is due now, or null. Pure: tested without the network.
export function choosePost({ ledger, data, now }) {
  const posted = new Set(ledger.posts.map(p => p.id));
  const today = P.easternDate(now);
  if (ledger.posts.filter(p => P.easternDate(Date.parse(p.postedAt)) === today).length >= DAILY_LIMIT) return null;
  const fresh = post => (post && !posted.has(post.id) ? post : null);
  const { minutes } = P.easternParts(now);
  const candidates = [];
  if (minutes >= 8 * 60 && minutes <= 22 * 60) {
    const recent = ledger.posts.filter(p => p.kind === 'tonight' && Date.parse(p.postedAt) > now - RECAP_DAYS * 86_400_000);
    for (const original of recent) {
      const recap = original.sport === 'NBA' ? P.nbaRecap(original, data.nbaHistory)
        : original.sport === 'NHL' ? P.nhlRecap(original, data.nhlResults)
        : original.sport === 'NFL' ? P.nflRecap(original, data.nflHistory)
        : original.sport === 'NCAAM' ? P.ncaamRecap(original, data.ncaamPicks)
        : original.sport === 'CFB' ? P.cfbRecap(original, data.cfbFinals) : null;
      if (fresh(recap)) candidates.push({ ...recap, quote: original.tweetId });
    }
  }
  candidates.push(...[P.nflTouchdowns(data.nflTd, now), P.cfbToday(data.cfbBoard, now), P.nbaTonight(data.nbaPage, now), P.nhlTonight(data.nhlBoard, now), P.ncaamToday(data.ncaamBoard, now), P.weeklyScoreboard(data.track, now)].filter(fresh));
  return candidates[0] || null;
}

// Final scores for college football games we posted in the last few days (ESPN).
async function cfbFinals(ledger, now) {
  const open = ledger.posts.filter(p => p.sport === 'CFB' && p.kind === 'tonight' && Date.parse(p.postedAt) > now - 3 * 86_400_000);
  if (!open.length) return null;
  const { fetchScoreboardDay } = await import('../cfb/espn-scoreboard.mjs');
  const finals = new Map();
  // The post's date and the next one: ESPN can file a late kickoff under the following day.
  const nextDate = d => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  for (const date of new Set(open.flatMap(p => [p.date, nextDate(p.date)]))) {
    try {
      for (const event of await fetchScoreboardDay(new Date(`${date}T12:00:00Z`), { retries: 2 })) {
        const competitors = event.competitions?.[0]?.competitors || [];
        const side = s => Number(competitors.find(c => c.homeAway === s)?.score);
        finals.set(String(event.id), { completed: event.status?.type?.completed === true, homeScore: side('home'), awayScore: side('away') });
      }
    } catch (error) { console.log(`ESPN finals for ${date}: ${error.message}`); }
  }
  return finals;
}

export async function loadData(ledger = { posts: [] }, now = Date.now()) {
  return {
    ncaamBoard: await readJson('website/data/ncaam_board.json'), ncaamPicks: await readJson('website/data/ncaam_picks.json'),
    cfbBoard: await readJson('website/data/cfb_board.json'), cfbFinals: await cfbFinals(ledger, now),
    nbaPage: await readJson('website/data/nba_page.json'), nbaHistory: await readJson('website/data/nba_projection_history.json'),
    nhlBoard: await readJson('website/data/nhl_board.json'), nhlResults: await readJson('website/data/nhl_results.json'),
    nflTd: await readJson('website/data/nfl_td_decision_center.json'), nflHistory: await readJson('data/nfl/current_usage_games.json'),
    track: await readJson('website/data/track_record.json')
  };
}

async function send(post, png) {
  const { TwitterApi } = await import('twitter-api-v2');
  const env = process.env;
  const missing = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].filter(k => !env[k]);
  if (missing.length) throw new Error(`Missing secrets: ${missing.join(', ')}`);
  const client = new TwitterApi({ appKey: env.X_API_KEY, appSecret: env.X_API_SECRET, accessToken: env.X_ACCESS_TOKEN, accessSecret: env.X_ACCESS_SECRET });
  let mediaId;
  try { mediaId = await client.v2.uploadMedia(png, { media_type: 'image/png', media_category: 'tweet_image' }); }
  catch (error) { console.log(`v2 media upload failed (${error.code || error.message}); trying v1.1`); mediaId = await client.v1.uploadMedia(png, { mimeType: 'image/png' }); }
  try { await client.v2.createMediaMetadata(mediaId, { alt_text: { text: `${post.image.title}. ${post.image.rows.map(r => `${r.name}: ${r.values.join(', ')}`).join('. ')}`.slice(0, 1000) } }); } catch { /* alt text is optional */ }
  const body = { text: post.text, media: { media_ids: [mediaId] } };
  if (post.quote) body.quote_tweet_id = post.quote;
  const { data } = await client.v2.tweet(body);
  return data.id;
}

async function main() {
  const now = Date.now();
  const dry = /^(1|true|yes)$/i.test(process.env.X_DRY_RUN || '');
  const ledgerUrl = new URL('data/x/ledger.json', root);
  const ledger = await readJson('data/x/ledger.json', { schemaVersion: 1, posts: [] });
  const data = await loadData(ledger, now);
  let post = choosePost({ ledger, data, now });
  if (!post && dry) {
    // Preview: the first post that would go out in the next 24 hours on today's data.
    for (let t = now + 15 * 60_000; !post && t < now + 86_400_000; t += 15 * 60_000) post = choosePost({ ledger, data, now: t });
    if (post) console.log('X_DRY_RUN: nothing due now; previewing the next post due today');
  }
  if (!post) { console.log('X: nothing due'); return; }
  // Long player names can push a post over the limit: drop the hashtag first.
  if (P.xLength(post.text) > 280) post.text = post.text.replace(/\n\n#\w+$/, '');
  if (P.xLength(post.text) > 280) throw new Error(`${post.id} is too long for X (${P.xLength(post.text)})`);
  const png = await renderCard(post.image);
  console.log(`X: ${post.id} (${post.text.length} chars)\n${post.text}`);
  if (dry) {
    await fs.mkdir(new URL('tmp/x/', root), { recursive: true });
    await fs.writeFile(new URL(`tmp/x/${post.id.replace(/:/g, '_')}.png`, root), png);
    console.log('X_DRY_RUN: not posted');
    return;
  }
  let tweetId;
  try { tweetId = await send(post, png); }
  catch (error) {
    // Posted on an earlier run whose ledger commit failed: record it, don't retry forever.
    if (!/duplicate/i.test(JSON.stringify(error.data || error.message))) throw error;
    console.log('X: already posted (duplicate), recording it');
    tweetId = null;
  }
  const { image, ...rest } = post;
  ledger.posts.push({ ...rest, tweetId, postedAt: new Date(now).toISOString() });
  await fs.mkdir(new URL('data/x/', root), { recursive: true });
  await fs.writeFile(ledgerUrl, `${JSON.stringify(ledger, null, 1)}\n`);
  console.log(`X: posted https://x.com/TheSlip_Lab/status/${tweetId}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
