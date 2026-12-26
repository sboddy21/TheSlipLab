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
import * as S from './sheets.mjs';
import { altText, renderImages } from './render.mjs';

// 16 a day (owner, Dec 26 2026). The sheets, tickets and other extras stop at
// 13 so the pregame picks posts always have room.
export const DAILY_LIMIT = 16, EXTRA_LIMIT = 13;
const RECAP_DAYS = 3;
const root = new URL('../../', import.meta.url);
const readJson = async (path, fallback = null) => { try { return JSON.parse(await fs.readFile(new URL(path, root), 'utf8')); } catch { return fallback; } };

// Picks the one post that is due now, or null. Pure: tested without the network.
// The extras (cheat sheets, defense sheet, tickets, first basket...) go to X only.
export function choosePost({ ledger, data, now, channel = 'X' }) {
  const posted = new Set(ledger.posts.map(p => p.id));
  const today = P.easternDate(now);
  const postedToday = ledger.posts.filter(p => P.easternDate(Date.parse(p.postedAt)) === today).length;
  if (postedToday >= DAILY_LIMIT) return null;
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
    const tickets = ledger.posts.filter(p => p.kind === 'parlay' && Date.parse(p.postedAt) > now - RECAP_DAYS * 86_400_000);
    for (const date of new Set(tickets.map(t => t.date))) {
      const recap = S.nbaParlayRecap(tickets.filter(t => t.date === date).sort((a, b) => a.number - b.number), data.nbaHistory);
      if (fresh(recap)) candidates.push(recap);
    }
  }
  candidates.push(...[P.nflTouchdowns(data.nflTd, now), P.cfbToday(data.cfbBoard, now), P.nbaTonight(data.nbaPage, now), P.nbaWhosOut(data.nbaCards, data.nbaPage, now), P.nhlTonight(data.nhlBoard, now), P.ncaamToday(data.ncaamBoard, now), P.weeklyScoreboard(data.track, now)].filter(fresh));
  if (channel === 'X' && postedToday < EXTRA_LIMIT) {
    const extras = [S.nbaDefenseSheet(data.nbaCards, data.nbaPage, now), S.nbaLastTen(data.nbaCards, data.nbaPage, now), S.nbaCheatSheet(data.nbaCards, data.nbaPage, data.nbaLines, now),
      S.nbaSits(data.nbaCards, data.nbaPage, now), S.nbaFirstBasket(data.nbaFirstBasket, data.nbaPage, now), ...S.nbaParlays(data.nbaCards, data.nbaPage, data.nbaLines, ledger, now),
      S.nbaBoardBites(data.nbaCards, data.nbaPage, data.nbaLines, now), S.nhlTopGoals(data.nhlBoard, now)].filter(fresh);
    // The one closing soonest goes first, so every window gets its turn.
    candidates.push(...extras.sort((a, b) => a.closesAt - b.closesAt));
  }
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
    nbaPage: await readJson('website/data/nba_page.json'), nbaLines: await readJson('website/data/nba_market_lines.json'), nbaFirstBasket: await readJson('website/data/nba_first_basket.json'), nbaCards: await readJson('website/data/nba_cards.json'), nbaHistory: await readJson('website/data/nba_projection_history.json'),
    nhlBoard: await readJson('website/data/nhl_board.json'), nhlResults: await readJson('website/data/nhl_results.json'),
    nflTd: await readJson('website/data/nfl_td_decision_center.json'), nflHistory: await readJson('data/nfl/current_usage_games.json'),
    track: await readJson('website/data/track_record.json')
  };
}

async function send(post, pngs) {
  const { TwitterApi } = await import('twitter-api-v2');
  const env = process.env;
  const missing = ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].filter(k => !env[k]);
  if (missing.length) throw new Error(`Missing secrets: ${missing.join(', ')}`);
  const client = new TwitterApi({ appKey: env.X_API_KEY, appSecret: env.X_API_SECRET, accessToken: env.X_ACCESS_TOKEN, accessSecret: env.X_ACCESS_SECRET });
  const images = Array.isArray(post.image) ? post.image : [post.image], mediaIds = [];
  for (const [i, png] of pngs.entries()) {
    let mediaId;
    try { mediaId = await client.v2.uploadMedia(png, { media_type: 'image/png', media_category: 'tweet_image' }); }
    catch (error) { console.log(`v2 media upload failed (${error.code || error.message}); trying v1.1`); mediaId = await client.v1.uploadMedia(png, { mimeType: 'image/png' }); }
    try { await client.v2.createMediaMetadata(mediaId, { alt_text: { text: altText(images[i]).slice(0, 1000) } }); } catch { /* alt text is optional */ }
    mediaIds.push(mediaId);
  }
  const body = { text: post.text, media: { media_ids: mediaIds } };
  if (post.quote) body.quote_tweet_id = post.quote;
  const { data } = await client.v2.tweet(body);
  return data.id;
}

// Discord: the same post and image, sent to a channel through a webhook
// (DISCORD_WEBHOOK_URL). Discord allows links, so it adds the track record link.
export function discordText(post) {
  return `${post.text.replace(/\n\n#\w+$/, '')}\n\nEvery pick, graded: <https://www.thesliplab.com/results.html>`;
}

export async function sendDiscord(post, png, env = process.env, fetcher = fetch) {
  const url = String(env.DISCORD_WEBHOOK_URL || '');
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(url)) throw new Error('DISCORD_WEBHOOK_URL is not a Discord webhook URL');
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ content: discordText(post), allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: 'the-slip-lab.png', description: post.image.title }] }));
  form.append('files[0]', new Blob([png], { type: 'image/png' }), 'the-slip-lab.png');
  const response = await fetcher(`${url}${url.includes('?') ? '&' : '?'}wait=true`, { method: 'POST', body: form });
  if (!response.ok) throw new Error(`Discord answered ${response.status}`);
  return (await response.json()).id;
}

async function sendX(post, png) {
  const pngs = Array.isArray(png) ? png : [png];
  // Long player names can push a post over the limit: drop the hashtag first.
  if (P.xLength(post.text) > 280) post = { ...post, text: post.text.replace(/\n\n#\w+$/, '') };
  if (P.xLength(post.text) > 280) throw new Error(`${post.id} is too long for X (${P.xLength(post.text)})`);
  try { return await send(post, pngs); }
  catch (error) {
    // Posted on an earlier run whose ledger commit failed: record it, don't retry forever.
    if (!/duplicate/i.test(JSON.stringify(error.data || error.message))) throw error;
    console.log('X: already posted (duplicate), recording it');
    return null;
  }
}

// Each channel keeps its own ledger and posts on its own: if X is down or out
// of credits, Discord still gets the post, and the other way round.
export const CHANNELS = [
  { name: 'X', key: 'tweetId', ledger: 'data/x/ledger.json', enabled: env => ['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_SECRET'].every(k => env[k]), send: (post, png) => sendX(post, png) },
  { name: 'Discord', key: 'discordId', ledger: 'data/x/discord-ledger.json', enabled: env => Boolean(env.DISCORD_WEBHOOK_URL), send: (post, png) => sendDiscord(post, Array.isArray(png) ? png[0] : png) }
];

export async function runChannels({ channels, ledgers, data, now, render, log = console.log }) {
  const failures = [], changed = [];
  for (const channel of channels) {
    const ledger = ledgers[channel.name];
    const post = choosePost({ ledger, data, now, channel: channel.name });
    if (!post) { log(`${channel.name}: nothing due`); continue; }
    try {
      const png = await render(post.image);
      const id = await channel.send(channel.name === 'X' ? post : { ...post, quote: undefined }, png);
      const { image, quote, ...rest } = post;
      ledger.posts.push({ ...rest, ...(channel.name === 'X' && quote ? { quote } : {}), [channel.key]: id, postedAt: new Date(now).toISOString() });
      changed.push(channel.name);
      log(`${channel.name}: posted ${post.id}`);
    } catch (error) {
      failures.push(`${channel.name}: ${error.message}`);
      log(`${channel.name}: failed ${post.id}: ${error.message}`);
    }
  }
  return { changed, failures };
}

async function main() {
  const now = Date.now();
  const env = process.env;
  const dry = /^(1|true|yes)$/i.test(env.X_DRY_RUN || '');
  const empty = () => ({ schemaVersion: 1, posts: [] });
  const ledgers = Object.fromEntries(await Promise.all(CHANNELS.map(async c => [c.name, await readJson(c.ledger, empty())])));
  const data = await loadData({ posts: Object.values(ledgers).flatMap(l => l.posts) }, now);
  if (dry) {
    const ledger = ledgers.X;
    let post = choosePost({ ledger, data, now });
    // Preview: the first post that would go out in the next 24 hours on today's data.
    for (let t = now + 15 * 60_000; !post && t < now + 86_400_000; t += 15 * 60_000) post = choosePost({ ledger, data, now: t });
    if (!post) { console.log('X_DRY_RUN: nothing due today'); return; }
    const pngs = await renderImages(post.image);
    await fs.mkdir(new URL('tmp/x/', root), { recursive: true });
    for (const [i, png] of pngs.entries()) await fs.writeFile(new URL(`tmp/x/${post.id.replace(/:/g, '_')}${pngs.length > 1 ? `_${i + 1}` : ''}.png`, root), png);
    console.log(`X_DRY_RUN preview: ${post.id}\n${post.text}\n\nDiscord version:\n${discordText(post)}\n\nNot posted.`);
    return;
  }
  const channels = CHANNELS.filter(c => c.enabled(env));
  if (!channels.length) throw new Error('No channel is set up (X keys or DISCORD_WEBHOOK_URL)');
  const { changed, failures } = await runChannels({ channels, ledgers, data, now, render: renderImages });
  await fs.mkdir(new URL('data/x/', root), { recursive: true });
  for (const c of channels.filter(c => changed.includes(c.name))) await fs.writeFile(new URL(c.ledger, root), `${JSON.stringify(ledgers[c.name], null, 1)}\n`);
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
