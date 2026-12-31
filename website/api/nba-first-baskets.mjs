// Live NBA first baskets for nba-live.html (Dec 30 2026). Owner only: the
// signed-in account's email must be in ADMIN_EMAILS, like Live TDs. Today's
// games from ESPN's scoreboard, the first made field goal of each game from its
// play-by-play, and the chance our first-basket sheet gave the scorer.
import { authenticatedUser } from './member-data.mjs';
import { isAdmin } from './funnel-report.mjs';
import { json } from '../lib/account-server.mjs';
import { scoreboardGames, firstBasket, buildFirstBasketFeed } from '../lib/nba-first-basket-live.mjs';
import { fetchPublishedDataset } from '../lib/published-data-core.mjs';
import { teamColor } from '../../scripts/x/teams.mjs';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const HEADERS = { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' };
const summaries = new Map();
let boardCache = null;

export const easternDay = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
// Last night's slate stays up until 6 AM ET, so late games aren't dropped at midnight (Dec 31 2026).
export const slateDay = now => easternDay(Number(now) - 6 * 3600_000);

async function getJson(fetcher, url) {
  const r = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`ESPN ${r.status}`);
  return r.json();
}

async function scoreboard(fetcher, now) {
  if (boardCache && now - boardCache.at < 30_000) return boardCache.data;
  const data = await getJson(fetcher, `${ESPN}/scoreboard?dates=${slateDay(now).replaceAll('-', '')}`);
  boardCache = { at: now, data };
  return data;
}

// Once a game's first basket is in, its summary is kept 10 minutes; until then 30 seconds.
async function summary(game, fetcher, now) {
  const hit = summaries.get(game.gameId);
  if (hit && now - hit.at < (hit.done ? 10 * 60_000 : 30_000)) return hit.data;
  const data = await getJson(fetcher, `${ESPN}/summary?event=${game.gameId}`);
  summaries.set(game.gameId, { at: now, data, done: Boolean(firstBasket(data, game)) });
  return data;
}

const published = new Map();
async function publishedFile(file, fetcher, now) {
  const hit = published.get(file);
  if (hit && now - hit.at < 5 * 60_000) return hit.data;
  const result = await fetchPublishedDataset('https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/website/data/', file,
    { fetcher, init: { query: `?t=${Math.floor(now / 300_000)}`, options: { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) } } });
  const data = result.ok ? result.payload : null;
  published.set(file, { at: now, data });
  return data;
}

async function ownerOnly(request) {
  const user = await authenticatedUser(request);
  if (!user?.id) return { allowed: false, status: 401, error: 'Sign in to open this page.' };
  if (!isAdmin(user.email)) return { allowed: false, status: 403, error: 'This page is only for the site owner.' };
  return { allowed: true };
}

export function createNbaLiveHandler({ fetcher = fetch, checkAccess = ownerOnly, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return json(response, 405, { error: 'Method not allowed' }); }
    try {
      const t = now();
      const access = await checkAccess(request).catch(() => ({ allowed: false, status: 401, error: 'Sign in to open this page.' }));
      if (!access.allowed) return json(response, access.status || 403, { error: access.error || 'This page is only for the site owner.' });
      const games = scoreboardGames(await scoreboard(fetcher, t));
      const started = games.filter(g => g.state !== 'pre');
      const [got, fb, record] = await Promise.all([
        Promise.all(started.map(async g => [g.gameId, await summary(g, fetcher, t).catch(() => null)])),
        publishedFile('nba_first_basket.json', fetcher, t).catch(() => null),
        publishedFile('nba_first_basket_record.json', fetcher, t).catch(() => null)
      ]);
      // Only today's sheet: an old one would put yesterday's chances on tonight's players.
      const today = fb?.date === slateDay(t) ? fb : null;
      return json(response, 200, buildFirstBasketFeed({ games, summaries: new Map(got.filter(([, s]) => s)), sheet: today, record, now: t, colorFor: abbr => teamColor('NBA', abbr) }));
    } catch (error) {
      console.error('nba-first-baskets', error);
      return json(response, 502, { error: `Live first baskets are unavailable right now (${String(error?.message || error).slice(0, 120)}). Try again shortly.` });
    }
  };
}

export default createNbaLiveHandler();
