// Free picks for any signed-in account (no subscription needed): one pick per
// sport for today (fixed once shown, so it can be followed live), plus the
// season track record.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { loadNhlLiveBoard } from '../lib/nhl-live.mjs';
import { loadNcaamLiveBoard } from '../lib/ncaam-live.mjs';
import { buildFreePicks } from '../lib/free-picks.mjs';
import { activeSubscription, authenticatedUser, supabaseConfig } from './member-data.mjs';

const CACHE_MS = 2 * 60e3;
let cached = null;

// The day's free pick in each sport is fixed the first time it's shown, so it
// can be followed live and graded (and alerted when it hits). Stored in
// free_pick_log (supabase/migrations/20261224190000_live_tracker.sql). Without
// the database, today's best picks are shown unlocked, as before.
export async function lockPicks(payload, { config = supabaseConfig(), fetcher = fetch, now = Date.now() } = {}) {
  if (!config.url || !config.serviceKey) return payload;
  const base = `${config.url.replace(/\/+$/, '')}/rest/v1/free_pick_log`;
  const headers = { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json' };
  const read = async () => { const r = await fetcher(`${base}?date=eq.${payload.date}&select=sport,pick,alerted_at`, { headers }); if (!r.ok) throw new Error(`free_pick_log ${r.status}`); return r.json(); };
  let rows = await read();
  const have = new Set(rows.map(r => r.sport));
  const add = payload.picks.filter(p => !have.has(p.sport));
  if (add.length) {
    await fetcher(`${base}?on_conflict=date,sport`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(add.map(pick => ({ date: payload.date, sport: pick.sport, pick }))) });
    rows = await read();
  }
  const picks = rows.map(r => ({ ...r.pick, alerted: Boolean(r.alerted_at), started: Date.parse(r.pick.start) <= now }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { ...payload, picks };
}

export async function currentFreePicks({ now = Date.now(), readerFactory = createReleaseBackedPublishedDataReader, lock = lockPicks } = {}) {
  if (cached && now - cached.at < CACHE_MS && now >= cached.at) return cached.payload;
  const read = readerFactory();
  let payload = await buildFreePicks({ read, readNhl: () => loadNhlLiveBoard({ now }), readNcaam: () => loadNcaamLiveBoard(() => read('ncaam_board.json'), { now }), now });
  payload = await lock(payload, { now }).catch(() => payload);
  cached = { at: now, payload };
  return payload;
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'private, no-store, max-age=0');
  response.setHeader('Vary', 'Authorization');
  if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return response.status(405).json({ error: 'Method not allowed' }); }
  try {
    const user = await authenticatedUser(request);
    if (!user?.id) return response.status(401).json({ error: 'signed_out' });
    const [payload, subscribed] = await Promise.all([currentFreePicks(), activeSubscription(user.id).catch(() => false)]);
    return response.status(200).json({ ...payload, subscribed, vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null });
  } catch (error) {
    return response.status(503).json({ error: 'Free picks are unavailable right now' });
  }
}
