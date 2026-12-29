// Live NFL touchdowns for nfl-live-tds.html (Dec 27 2026). Owner only: the
// signed-in account's email must be in ADMIN_EMAILS (the same setting as the
// funnel report). Every TD this week from ESPN, with the chance we gave the
// scorer before kickoff. ESPN is read at most every 30 seconds per live game.
import { authenticatedUser } from './member-data.mjs';
import { isAdmin } from './funnel-report.mjs';
import { json } from '../lib/account-server.mjs';
import { loadNflWorkspace } from '../lib/nfl-live.mjs';
import { buildTdFeed } from '../lib/nfl-live-tds.mjs';
import { fetchPublishedDataset } from '../lib/published-data-core.mjs';

const summaries = new Map();
let snapCache = null, historyCache = null;
const HISTORY_URL = 'https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/data/nfl/current_usage_games.json';

async function summary(game, fetcher, now) {
  const hit = summaries.get(game.gameId), ttl = game.completed ? 10 * 60_000 : 30_000;
  if (hit && now - hit.at < ttl) return hit.data;
  const r = await fetcher(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${game.gameId}`, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`ESPN summary ${r.status}`);
  const data = await r.json();
  summaries.set(game.gameId, { at: now, data });
  return data;
}

// The pregame snapshots, read straight from the published (encrypted) file.
// The shared reader serves "*_results*" files only from the deployed copy,
// which is encrypted, so it found no snapshots and every scorer showed
// "Not on our board" (fixed Dec 29 2026).
async function snapshots(now, fetcher = fetch) {
  if (snapCache && now - snapCache.at < 5 * 60_000) return snapCache.data;
  const result = await fetchPublishedDataset('https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/website/data/', 'nfl_results_tracking.json',
    { fetcher, init: { query: `?t=${Math.floor(now / 300_000)}`, options: { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(10_000) } } });
  if (!result.ok) throw new Error('Pregame snapshots unavailable');
  const data = result.payload?.snapshots || [];
  snapCache = { at: now, data };
  return data;
}

async function history(fetcher, now) {
  if (historyCache && now - historyCache.at < 30 * 60_000) return historyCache.data;
  const r = await fetcher(HISTORY_URL, { signal: AbortSignal.timeout(10_000) });
  const data = r.ok ? (await r.json()).games || [] : [];
  historyCache = { at: now, data };
  return data;
}

async function ownerOnly(request) {
  const user = await authenticatedUser(request);
  if (!user?.id) return { allowed: false, status: 401, error: 'Sign in to open this page.' };
  if (!isAdmin(user.email)) return { allowed: false, status: 403, error: 'This page is only for the site owner.' };
  return { allowed: true };
}

export function createNflLiveTdsHandler({ fetcher = fetch, checkAccess = ownerOnly, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return json(response, 405, { error: 'Method not allowed' }); }
    try {
      const t = now();
      const access = await checkAccess(request).catch(() => ({ allowed: false, status: 401, error: 'Sign in to open this page.' }));
      if (!access.allowed) return json(response, access.status || 403, { error: access.error || 'This page is only for the site owner.' });
      const members = true;
      const workspace = await loadNflWorkspace({ fetcher, now: t });
      const started = workspace.games.filter(g => g.state !== 'pre');
      const got = await Promise.all(started.map(async g => [g.gameId, await summary(g, fetcher, t).catch(() => null)]));
      const [snaps, past] = await Promise.all([members ? snapshots(t, fetcher).catch(() => []) : [], history(fetcher, t).catch(() => [])]);
      const feed = buildTdFeed({ games: workspace.games, summaries: new Map(got.filter(([, s]) => s)), snapshots: snaps, history: past, members, now: t });
      return json(response, 200, feed);
    } catch (error) {
      console.error('nfl-live-tds', error);
      return json(response, 502, { error: `Live touchdowns are unavailable right now (${String(error?.message || error).slice(0, 120)}). Try again shortly.` });
    }
  };
}

export default createNflLiveTdsHandler();
