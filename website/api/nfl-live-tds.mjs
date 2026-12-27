// Live NFL touchdowns for nfl-live-tds.html (Dec 27 2026). Public: every TD
// this week from ESPN. Members also get the chance we gave the scorer before
// kickoff. ESPN is read on the server, at most every 30 seconds per live game.
import { readFile } from 'node:fs/promises';
import { authorize } from './member-data.mjs';
import { json } from '../lib/account-server.mjs';
import { loadNflWorkspace } from '../lib/nfl-live.mjs';
import { buildTdFeed } from '../lib/nfl-live-tds.mjs';
import { createPublishedDataReaderWithLocalLoader } from '../lib/published-data-core.mjs';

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

async function snapshots(now) {
  if (snapCache && now - snapCache.at < 5 * 60_000) return snapCache.data;
  const read = createPublishedDataReaderWithLocalLoader({ async loadLocal() {
    try { return JSON.parse(await readFile(new URL('../data/nfl_results_tracking.json', import.meta.url), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  } });
  const data = (await read('nfl_results_tracking.json'))?.snapshots || [];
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

export function createNflLiveTdsHandler({ fetcher = fetch, checkAccess = authorize, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return json(response, 405, { error: 'Method not allowed' }); }
    try {
      const t = now();
      const members = Boolean((await checkAccess(request).catch(() => ({ allowed: false }))).allowed);
      const workspace = await loadNflWorkspace({ fetcher, now: t });
      const started = workspace.games.filter(g => g.state !== 'pre');
      const got = await Promise.all(started.map(async g => [g.gameId, await summary(g, fetcher, t).catch(() => null)]));
      const [snaps, past] = await Promise.all([members ? snapshots(t).catch(() => []) : [], history(fetcher, t).catch(() => [])]);
      const feed = buildTdFeed({ games: workspace.games, summaries: new Map(got.filter(([, s]) => s)), snapshots: snaps, history: past, members, now: t });
      return json(response, 200, feed);
    } catch (error) {
      return json(response, 502, { error: 'Live touchdowns are unavailable right now. Try again shortly.' });
    }
  };
}

export default createNflLiveTdsHandler();
