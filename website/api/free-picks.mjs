// Free picks for any signed-in account (no subscription needed): one pick per
// sport for today's games that haven't started, plus the season track record.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { loadNhlLiveBoard } from '../lib/nhl-live.mjs';
import { loadNcaamLiveBoard } from '../lib/ncaam-live.mjs';
import { buildFreePicks } from '../lib/free-picks.mjs';
import { activeSubscription, authenticatedUser } from './member-data.mjs';

const CACHE_MS = 2 * 60e3;
let cached = null;

export async function currentFreePicks({ now = Date.now(), readerFactory = createReleaseBackedPublishedDataReader } = {}) {
  if (cached && now - cached.at < CACHE_MS && now >= cached.at) return cached.payload;
  const read = readerFactory();
  const payload = await buildFreePicks({ read, readNhl: () => loadNhlLiveBoard({ now }), readNcaam: () => loadNcaamLiveBoard(() => read('ncaam_board.json'), { now }), now });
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
