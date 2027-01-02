// Posts to @TheSlip_Lab without approval. Run every 15 minutes by
// .github/workflows/x-posts.yml. Each run posts at most one thing:
//   1. graded recaps of earlier pregame posts (08:00–22:00 ET): on X one
//      "receipts" post a day covering them all; on Discord one post each,
//      quoting the original so people can see the pick came first;
//   2. otherwise a pregame post when a slate starts in 20–100 minutes;
//   3. otherwise the Monday scoreboard (12:00–15:00 ET, Discord only since Dec 31 2026).
// Before all of that, a live first basket from a game that tipped off in the
// last 45 minutes (scripts/x/live.mjs), outside the daily limit.
// data/x/ledger.json records every post. A post id is never sent twice.
// X_DRY_RUN=1 writes the text and image to tmp/x/ and posts nothing.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as P from './posts.mjs';
import * as S from './sheets.mjs';
import { altText, renderImages } from './render.mjs';
import { LIVE_LIMIT, liveFirstBasketPosts, loadLiveFirstBaskets, weeklyTool, goalieAlerts, GOALIE_ALERT_LIMIT } from './live.mjs';

// X: 12 a day (owner, Dec 31 2026: "cut down on posts that don't really matter";
// was 16). The sheets, tickets and other extras stop at 9 so the pregame picks
// posts always have room. Discord has no X-style
// cost, so it gets everything X gets plus the standout plays, up to 30 a day
// and 3 a run (owner: "post more in Discord, even single plays").
export const DAILY_LIMIT = 12, EXTRA_LIMIT = 9;
export const LIMITS = { X: { daily: DAILY_LIMIT, extras: EXTRA_LIMIT, perRun: 1 }, Discord: { daily: 30, extras: 30, perRun: 3 } };
const RECAP_DAYS = 3;
export const RECEIPTS_FROM = 10.5 * 60, RECEIPTS_LATEST = 12 * 60;
// Discord-only picks count in the X receipts from this slate on (earlier ones were never promised there).
const PICK_SOURCES_FROM = '2027-01-01';
const root = new URL('../../', import.meta.url);
const readJson = async (path, fallback = null) => { try { return JSON.parse(await fs.readFile(new URL(path, root), 'utf8')); } catch { return fallback; } };

// Picks the one post that is due now, or null. Pure: tested without the network.
// Standout plays go to Discord only; everything else goes to both.
export function choosePost({ ledger, data, now, channel = 'X', onSkip }) {
  const limit = LIMITS[channel] || LIMITS.X;
  const posted = new Set(ledger.posts.flatMap(p => [p.id, ...(p.covers || [])]));
  const today = P.easternDate(now);
  const todays = ledger.posts.filter(p => P.easternDate(Date.parse(p.postedAt)) === today);
  // Live first baskets go out right away and don't count against the daily
  // limit: they're only worth anything in the first minutes (Dec 31 2026).
  const liveToday = todays.filter(p => p.kind === 'live').length;
  const live = liveToday < (channel === 'X' ? LIVE_LIMIT : 30) ? liveFirstBasketPosts(data.nbaLive, now).find(p => !posted.has(p.id)) : null;
  if (live) return live;
  const postedToday = todays.length - liveToday;
  const fresh = post => (post && !posted.has(post.id) ? P.datedRecap(post, now) : null);
  // First Basket Cheatsheet: every NBA day, even past the daily limit. Dec 28
  // and 29 it waited behind the extras cap and its window closed (Jan 1 2027).
  const firstBasket = fresh(S.nbaFirstBasket(data.nbaFirstBasket, data.nbaPage, now));
  if (postedToday >= limit.daily) return firstBasket;
  const { minutes } = P.easternParts(now);
  const candidates = [], recaps = [];
  // Backup goalie confirmed: goes first, it only matters before puck drop (Jan 1 2027).
  const alertsToday = todays.filter(p => p.kind === 'alert').length;
  if (alertsToday < (channel === 'X' ? GOALIE_ALERT_LIMIT : 10)) candidates.push(...goalieAlerts(data.nhlBoard, now).filter(p => !posted.has(p.id)).slice(0, 1));
  if (firstBasket) candidates.push(firstBasket);
  // X receipts grade every sport's picks, including the ones posted only on
  // Discord (NHL and college hoops picks), so data.pickPosts holds both ledgers.
  const own = new Set(ledger.posts.map(p => p.id));
  const pickPosts = channel === 'X' && data.pickPosts ? [...ledger.posts, ...new Map(data.pickPosts.filter(p => !own.has(p.id) && p.date >= PICK_SOURCES_FROM).map(p => [p.id, p])).values()] : ledger.posts;
  const yesterday = P.easternDate(now - 86_400_000);
  let waiting = 0;
  if (minutes >= 8 * 60 && minutes <= 22 * 60) {
    const recent = pickPosts.filter(p => p.kind === 'tonight' && Date.parse(p.postedAt) > now - RECAP_DAYS * 86_400_000);
    for (const original of recent) {
      const recap = original.sport === 'NBA' ? P.nbaRecap(original, data.nbaHistory)
        : original.sport === 'NHL' ? P.nhlRecap(original, data.nhlResults)
        : original.sport === 'NFL' ? P.nflRecap(original, data.nflHistory)
        : original.sport === 'NCAAM' ? P.ncaamRecap(original, data.ncaamPicks)
        : original.sport === 'CFB' ? P.cfbRecap(original, data.cfbFinals) : null;
      const ready = fresh(recap);
      if (ready) recaps.push({ ...ready, quote: original.tweetId });
      else if (!recap && original.date === yesterday) waiting++;
    }
    const tickets = ledger.posts.filter(p => p.kind === 'parlay' && Date.parse(p.postedAt) > now - RECAP_DAYS * 86_400_000);
    for (const date of new Set(tickets.map(t => t.date))) {
      const recap = S.nbaParlayRecap(tickets.filter(t => t.date === date).sort((a, b) => a.number - b.number), data.nbaHistory);
      const ready = fresh(recap);
      if (ready) recaps.push(ready);
    }
    const plays = ledger.posts.filter(p => p.kind === 'standout' && Date.parse(p.postedAt) > now - RECAP_DAYS * 86_400_000);
    for (const date of new Set(plays.map(t => t.date))) {
      const recap = S.standoutRecap(plays.filter(t => t.date === date), data.nbaHistory, data.nhlResults);
      const ready = fresh(recap);
      if (ready) recaps.push(ready);
    }
  }
  // X: the graded recaps go out together as one "receipts" post a day, from
  // RECEIPTS_FROM ET (Dec 30 2026: single-sport recaps averaged about 70 views
  // each). If last night's picks aren't all graded yet it waits, until
  // RECEIPTS_LATEST at most (Jan 1 2027). A recap graded after that goes in
  // the next day's receipts, marked with its date. Discord keeps one post per recap.
  if (channel === 'X') {
    const due = minutes >= RECEIPTS_FROM && (!waiting || minutes >= RECEIPTS_LATEST);
    const receipts = due ? P.dailyReceipts(recaps, now) : null;
    if (receipts && !posted.has(receipts.id)) candidates.push(receipts);
  } else candidates.push(...recaps);
  // Discord only since Dec 31 2026 (X export, Dec 25-31): the college hoops
  // picks (about 110 views), the Monday scoreboard (59) and the "who gets the
  // points" roundup (about 105; the single-player "X is OUT" post does better).
  // The NHL goal-scorer post too since Jan 1 2027 (owner: no routine NHL goal posts on X).
  const xToo = channel === 'X' ? [] : [P.nbaWhosOut(data.nbaCards, data.nbaPage, now), P.ncaamToday(data.ncaamBoard, now), P.weeklyScoreboard(data.track, now), P.nhlTonight(data.nhlBoard, now)];
  candidates.push(...[P.nflTouchdowns(data.nflTd, now), P.cfbToday(data.cfbBoard, now), P.nbaTonight(data.nbaPage, now), ...xToo,
    // Fridays: a betting-math card worth saving (Dec 31 2026).
    weeklyTool(ledger, now)].filter(fresh));
  if (postedToday < limit.extras) {
    // Last 10 sheets and Board Bites: Discord only (about 40 views each on X, Dec 2026).
    const discordOnly = channel === 'Discord' ? [S.nbaLastTen(data.nbaCards, data.nbaPage, now), S.nbaBoardBites(data.nbaCards, data.nbaPage, data.nbaLines, now)] : [];
    const extras = [S.nbaDefenseSheet(data.nbaCards, data.nbaPage, now), ...discordOnly, S.nbaCheatSheet(data.nbaCards, data.nbaPage, data.nbaLines, now),
      S.nbaSits(data.nbaCards, data.nbaPage, now), ...S.nbaParlays(data.nbaCards, data.nbaPage, data.nbaLines, ledger, now),
      // X keeps NFL's vulnerable-defense post (587 views) and drops the NBA/NHL ones
      // (33-124) and the NHL top-15 image, which repeats the goal-chances post (42-86).
      ...(channel === 'X' ? [] : [S.nhlTopGoals(data.nhlBoard, now)]),
      S.nbaPlayerCards(data.nbaCards, data.nbaPage, data.nbaLines, now, data.nbaHeat), ...(channel === 'X' ? [] : [S.nhlPlayerCards(data.nhlCards, now, data.nhlHeat)]),
      ...(channel === 'X' ? ['NFL'] : ['NBA', 'NHL', 'NFL']).map(sport => S.vulnerablePost(sport, { NBA: data.nbaCards, NHL: data.nhlCards, NFL: data.nflCards }[sport], now)),
      ...(channel === 'Discord' ? S.standouts({ cards: data.nbaCards, page: data.nbaPage, lines: data.nbaLines, board: data.nhlBoard, ledger, now }) : [])].filter(fresh)
      // X: one lotto ticket a day, not two.
      .filter(post => channel !== 'X' || post.kind !== 'parlay' || !ledger.posts.some(p => p.kind === 'parlay' && P.easternDate(Date.parse(p.postedAt)) === today));
    // The one closing soonest goes first, so every window gets its turn.
    candidates.push(...extras.sort((a, b) => a.closesAt - b.closesAt));
  }
  // A post that can't fit X even shortened is skipped, never retried forever.
  const sendable = channel === 'X' ? candidates.filter(c => { const ok = P.xLength(P.xText(c)) <= 280; if (!ok) { console.log(`X: skipping ${c.id}, too long even shortened`); onSkip?.(c.id, 'Too long for X, even shortened'); } return ok; }) : candidates;
  return sendable[0] || null;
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
    nbaPage: await readJson('website/data/nba_page.json'), nbaLines: await readJson('website/data/nba_market_lines.json'), nbaFirstBasket: await readJson('website/data/nba_first_basket.json'), nbaCards: await readJson('website/data/nba_cards.json'), nbaHeat: await readJson('website/data/nba_heat.json'), nbaHistory: await readJson('website/data/nba_projection_history.json'),
    nhlBoard: await readJson('website/data/nhl_board.json'), nhlResults: await readJson('website/data/nhl_results.json'), nhlCards: await readJson('website/data/nhl_cards.json'), nhlHeat: await readJson('website/data/nhl_heat.json'), nflCards: await readJson('website/data/nfl_cards.json'),
    nflTd: await readJson('website/data/nfl_td_decision_center.json'), nflHistory: await readJson('data/nfl/current_usage_games.json'),
    track: await readJson('website/data/track_record.json'),
    nbaLive: await loadLiveFirstBaskets(now, { sheet: await readJson('website/data/nba_first_basket.json') })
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
  const pngs = (Array.isArray(png) ? png : [png]).slice(0, 4), images = Array.isArray(post.image) ? post.image : [post.image];
  const url = String(env.DISCORD_WEBHOOK_URL || '');
  if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(url)) throw new Error('DISCORD_WEBHOOK_URL is not a Discord webhook URL');
  const form = new FormData();
  form.append('payload_json', JSON.stringify({ content: discordText(post), allowed_mentions: { parse: [] }, attachments: pngs.map((_, i) => ({ id: i, filename: `the-slip-lab-${i + 1}.png`, description: String(images[i]?.title || '').slice(0, 200) })) }));
  pngs.forEach((b, i) => form.append(`files[${i}]`, new Blob([b], { type: 'image/png' }), `the-slip-lab-${i + 1}.png`));
  const response = await fetcher(`${url}${url.includes('?') ? '&' : '?'}wait=true`, { method: 'POST', body: form });
  if (!response.ok) throw new Error(`Discord answered ${response.status}`);
  return (await response.json()).id;
}

async function sendX(post, png) {
  const pngs = Array.isArray(png) ? png : [png];
  // Long names can push a post over the limit: drop the hashtag, then rows (P.fitForX).
  post = { ...post, text: P.xText(post) };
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
  { name: 'Discord', key: 'discordId', ledger: 'data/x/discord-ledger.json', enabled: env => Boolean(env.DISCORD_WEBHOOK_URL), send: (post, png) => sendDiscord(post, png) }
];

// Skipped or failed posts, kept in the ledger for the admin page (once per post
// and reason a day, last 50), so problems show up without reading Actions logs.
export function noteProblem(ledger, id, reason, now) {
  const day = P.easternDate(now);
  ledger.problems ||= [];
  if (ledger.problems.some(p => p.id === id && p.reason === reason && p.day === day)) return false;
  ledger.problems.push({ id, reason: String(reason).slice(0, 200), day, at: new Date(now).toISOString() });
  ledger.problems = ledger.problems.slice(-50);
  return true;
}

export async function runChannels({ channels, ledgers, data, now, render, log = console.log }) {
  const failures = [], changed = [];
  for (const channel of channels) {
    const ledger = ledgers[channel.name];
    // X: one post a run. Discord: up to 3, so standouts don't queue for hours.
    for (let n = 0; n < (LIMITS[channel.name]?.perRun || 1); n++) {
    const post = choosePost({ ledger, data, now, channel: channel.name, onSkip: (id, reason) => { if (noteProblem(ledger, id, reason, now) && !changed.includes(channel.name)) changed.push(channel.name); } });
    if (!post) { if (!n) log(`${channel.name}: nothing due`); break; }
    try {
      const png = await render(post.image);
      const id = await channel.send(channel.name === 'X' ? post : { ...post, quote: undefined }, png);
      const { image, quote, ...rest } = post;
      ledger.posts.push({ ...rest, ...(channel.name === 'X' && quote ? { quote } : {}), [channel.key]: id, postedAt: new Date(now).toISOString() });
      if (!changed.includes(channel.name)) changed.push(channel.name);
      log(`${channel.name}: posted ${post.id}`);
    } catch (error) {
      failures.push(`${channel.name}: ${error.message}`);
      if (noteProblem(ledger, post.id, `Send failed: ${error.message}`, now) && !changed.includes(channel.name)) changed.push(channel.name);
      log(`${channel.name}: failed ${post.id}: ${error.message}`);
      break;
    }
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
  data.pickPosts = Object.values(ledgers).flatMap(l => l.posts);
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
