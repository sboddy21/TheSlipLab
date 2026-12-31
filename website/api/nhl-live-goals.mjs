// Live NHL goals for nhl-live-goals.html (Dec 30 2026). Owner only: the
// signed-in account's email must be in ADMIN_EMAILS, like Live TDs. Tonight's
// games from the NHL schedule, every goal from each started game's
// play-by-play, and the chance our board gave the scorer before puck drop.
import { authenticatedUser } from './member-data.mjs';
import { isAdmin } from './funnel-report.mjs';
import { json } from '../lib/account-server.mjs';
import { buildGoalFeed } from '../lib/nhl-live-goals.mjs';
import { fetchPublishedDataset } from '../lib/published-data-core.mjs';
import { NHL_API, easternDate, normalizeGame, isLive, isFinal } from '../../scripts/nhl/core.mjs';
import { teamColor } from '../../scripts/x/teams.mjs';

const HEADERS = { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' };
const pbpCache = new Map();
let scheduleCache = null, snapCache = null;

async function getJson(fetcher, url) {
  const r = await fetcher(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`NHL ${r.status}`);
  return r.json();
}

// Last night's slate stays up until 6 AM ET, so late games aren't dropped at midnight (Dec 31 2026).
export const SLATE_ROLLOVER_MS = 6 * 3600_000;
export const slateDate = now => easternDate(new Date(now - SLATE_ROLLOVER_MS));

async function tonight(fetcher, now) {
  const date = slateDate(now);
  if (scheduleCache && scheduleCache.date === date && now - scheduleCache.at < 60_000) return scheduleCache.games;
  const data = await getJson(fetcher, `${NHL_API}/schedule/${date}`);
  const games = ((data.gameWeek || []).find(d => d.date === date)?.games || []).map(normalizeGame).map(g => ({
    gameId: String(g.gameId), start: g.startTimeUTC, state: isLive(g.state) ? 'in' : isFinal(g.state) ? 'post' : 'pre', nhlState: g.state,
    away: { id: g.away.id, abbreviation: g.away.abbreviation }, home: { id: g.home.id, abbreviation: g.home.abbreviation },
    awayScore: g.away.score ?? 0, homeScore: g.home.score ?? 0 }));
  scheduleCache = { date, at: now, games };
  return games;
}

// Live games: play-by-play kept 30 seconds; finished games 10 minutes.
async function pbp(game, fetcher, now) {
  const hit = pbpCache.get(game.gameId);
  if (hit && now - hit.at < (game.state === 'post' ? 10 * 60_000 : 30_000)) return hit.data;
  const data = await getJson(fetcher, `${NHL_API}/gamecenter/${game.gameId}/play-by-play`);
  pbpCache.set(game.gameId, { at: now, data });
  return data;
}

// Frozen pregame goal chances, read straight from the published (encrypted) file.
async function snapshots(fetcher, now) {
  if (snapCache && now - snapCache.at < 5 * 60_000) return snapCache.data;
  const result = await fetchPublishedDataset('https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/website/data/', 'nhl_results.json',
    { fetcher, init: { query: `?t=${Math.floor(now / 300_000)}`, options: { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) } } });
  const data = result.ok ? (result.payload?.snapshots || []) : null;
  snapCache = { at: now, data };
  return data;
}

async function ownerOnly(request) {
  const user = await authenticatedUser(request);
  if (!user?.id) return { allowed: false, status: 401, error: 'Sign in to open this page.' };
  if (!isAdmin(user.email)) return { allowed: false, status: 403, error: 'This page is only for the site owner.' };
  return { allowed: true };
}

export function createNhlLiveGoalsHandler({ fetcher = fetch, checkAccess = ownerOnly, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return json(response, 405, { error: 'Method not allowed' }); }
    try {
      const t = now();
      const access = await checkAccess(request).catch(() => ({ allowed: false, status: 401, error: 'Sign in to open this page.' }));
      if (!access.allowed) return json(response, access.status || 403, { error: access.error || 'This page is only for the site owner.' });
      const games = await tonight(fetcher, t);
      const started = games.filter(g => g.state !== 'pre');
      const [got, snaps] = await Promise.all([
        Promise.all(started.map(async g => [g.gameId, await pbp(g, fetcher, t).catch(() => null)])),
        snapshots(fetcher, t).catch(() => null)
      ]);
      // Live scores from play-by-play when the schedule's are behind.
      const pbps = new Map(got.filter(([, d]) => d));
      for (const g of games) { const d = pbps.get(g.gameId); if (d?.awayTeam?.score != null) { g.awayScore = d.awayTeam.score; g.homeScore = d.homeTeam?.score ?? g.homeScore; }
        if (d?.periodDescriptor && g.state === 'in') g.status = `${['1st', '2nd', '3rd'][d.periodDescriptor.number - 1] || 'OT'}${d.clock?.timeRemaining ? ` · ${d.clock.timeRemaining}` : ''}${d.clock?.inIntermission ? ' · INT' : ''}`;
        if (g.state === 'post') g.status = 'Final'; }
      const today = snaps ? snaps.filter(s => games.some(g => g.gameId === String(s.gameId))) : null;
      return json(response, 200, buildGoalFeed({ games, pbps, snapshots: today, now: t, colorFor: abbr => teamColor('NHL', abbr) }));
    } catch (error) {
      console.error('nhl-live-goals', error);
      return json(response, 502, { error: `Live goals are unavailable right now (${String(error?.message || error).slice(0, 120)}). Try again shortly.` });
    }
  };
}

export default createNhlLiveGoalsHandler();
