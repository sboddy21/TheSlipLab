// Live status of today's free picks and Beat the Model questions, by id
// (lib/live-tracker.mjs), for the pages to show while games are on. Each call
// (at most once a minute per server) also sends the "it hit" alert for any
// free pick that just won, once ever per pick, to devices with alerts on.
// The 15-minute GitHub job calls ?check=1 so alerts go out even when nobody
// has the site open. No new settings: Supabase, data key and VAPID keys.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { loadNhlLiveBoard } from '../lib/nhl-live.mjs';
import { loadNcaamLiveBoard } from '../lib/ncaam-live.mjs';
import { loadNflWorkspace } from '../lib/nfl-live.mjs';
import { easternDate } from '../lib/free-picks.mjs';
import { hitAlert, nflGameFor, questionTrack, trackStatus } from '../lib/live-tracker.mjs';
import { sendPush } from '../lib/web-push.mjs';
import { currentFreePicks } from './free-picks.mjs';
import { supabaseConfig } from './member-data.mjs';

const CHECK_EVERY = 60e3;

async function getJson(url, fetcher) {
  const r = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return r.json();
}

export async function gatherFeeds(tracks, { now, readerFactory, fetcher, loaders }) {
  const safe = p => Promise.resolve().then(p).catch(() => null);
  const started = tracks.filter(t => Date.parse(t.start) <= now);
  const kinds = new Set(started.map(t => t.track.kind));
  const read = readerFactory();
  const nbaIds = [...new Set(started.filter(t => t.track.kind === 'nba_stat').map(t => String(t.track.gameId)))].filter(id => /^\d+$/.test(id));
  const [nhlBoard, ncaamBoard, nflWorkspace, nbaBoxes] = await Promise.all([
    kinds.has('nhl_goal') ? safe(() => loaders.nhl({ now })) : null,
    kinds.has('ncaam_winner') ? safe(() => loaders.ncaam(() => read('ncaam_board.json'), { now })) : null,
    kinds.has('nfl_td') || kinds.has('nfl_prop') ? safe(() => loaders.nfl({ now })) : null,
    Promise.all(nbaIds.map(async id => [id, await safe(() => getJson(`https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${id}.json`, fetcher))]))
  ]);
  const nflGames = nflWorkspace?.games || [];
  const nflNeeded = [...new Set(started.filter(t => t.track.kind === 'nfl_td' || t.track.kind === 'nfl_prop').map(t => nflGameFor(t.track, nflGames)).filter(g => g && g.state !== 'pre').map(g => g.gameId))];
  const nflSummaries = new Map(await Promise.all(nflNeeded.map(async id => [id, await safe(() => getJson(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`, fetcher))])));
  return { nhlBoard, ncaamBoard, nflGames, nflSummaries, nbaBoxes: new Map(nbaBoxes.filter(([, box]) => box)) };
}

async function slateQuestions(config, date, fetcher) {
  const r = await fetcher(`${config.url.replace(/\/+$/, '')}/rest/v1/pickem_slates?date=eq.${date}&select=questions`, {
    headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json' } });
  if (!r.ok) return [];
  const [row] = await r.json();
  return row?.questions || [];
}

async function allUsers(config, fetcher) {
  const users = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetcher(`${config.url.replace(/\/+$/, '')}/auth/v1/admin/users?page=${page}&per_page=1000`, { headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}` } });
    if (!r.ok) break;
    const { users: batch = [] } = await r.json();
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

// Claims the alert for this pick (only one server ever wins the claim), then
// sends it to every device that turned alerts on.
export async function sendHitAlerts(alerts, { config, date, vapid, fetcher, send = sendPush }) {
  if (!alerts.length || !vapid) return { sent: 0 };
  const base = `${config.url.replace(/\/+$/, '')}`;
  const headers = { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  let users = null, sent = 0;
  for (const { sport, message } of alerts) {
    const claim = await fetcher(`${base}/rest/v1/free_pick_log?date=eq.${date}&sport=eq.${encodeURIComponent(sport)}&alerted_at=is.null`, {
      method: 'PATCH', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify({ alerted_at: new Date().toISOString() }) });
    if (!claim.ok || !(await claim.json()).length) continue;
    users ??= await allUsers(config, fetcher);
    for (const user of users) {
      for (const device of Array.isArray(user.user_metadata?.push_subscriptions) ? user.user_metadata.push_subscriptions : []) {
        try { if (await send(device, message, vapid) === 'sent') sent++; } catch { /* next device */ }
      }
    }
  }
  return { sent };
}

let lastCheck = 0;
export function createLiveHandler({ readerFactory = createReleaseBackedPublishedDataReader, fetcher = fetch, nowFn = Date.now, freePicks = currentFreePicks,
  loaders = { nhl: loadNhlLiveBoard, ncaam: loadNcaamLiveBoard, nfl: loadNflWorkspace }, send = sendPush } = {}) {
  return async function handler(request, response) {
    const forced = String(request.query?.check || '') === '1';
    response.setHeader('Cache-Control', forced ? 'no-store' : 'public, max-age=0, s-maxage=30, stale-while-revalidate=30');
    try {
      const now = nowFn(), date = easternDate(now), config = supabaseConfig();
      const [free, questions] = await Promise.all([
        freePicks({ now }).catch(() => ({ picks: [] })),
        config.url && config.serviceKey ? slateQuestions(config, date, fetcher).catch(() => []) : []
      ]);
      const tracks = [
        ...free.picks.filter(p => p.track).map(p => ({ id: p.id, start: p.start, track: p.track, pick: p })),
        ...questions.map(q => ({ id: q.id, start: q.start, track: questionTrack(q) })).filter(t => t.track)
      ];
      const feeds = await gatherFeeds(tracks, { now, readerFactory, fetcher, loaders });
      const statuses = {};
      for (const t of tracks) {
        if (Date.parse(t.start) > now) { statuses[t.id] = { state: 'pre' }; continue; }
        const status = trackStatus(t.track, feeds);
        if (status) statuses[t.id] = status;
      }
      let alerts = null;
      if (forced || now - lastCheck >= CHECK_EVERY) {
        lastCheck = now;
        const due = tracks.filter(t => t.pick && !t.pick.alerted).map(t => ({ sport: t.pick.sport, message: hitAlert(t.pick, statuses[t.id]) })).filter(a => a.message);
        const vapid = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT || 'mailto:support@thesliplab.com' } : null;
        if (due.length && config.url && config.serviceKey) alerts = await sendHitAlerts(due, { config, date, vapid, fetcher, send }).catch(error => ({ error: error.message }));
      }
      return response.status(200).json({ at: new Date(now).toISOString(), statuses, ...(forced ? { alerts } : {}) });
    } catch {
      return response.status(200).json({ at: new Date().toISOString(), statuses: {} });
    }
  };
}

export default createLiveHandler();
