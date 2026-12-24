// Legs for the Slip builder (lib/slip.mjs): today's model chances for games
// that haven't started. Anyone gets the top few per sport; active members get
// every player and game.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { loadNhlLiveBoard } from '../lib/nhl-live.mjs';
import { loadNcaamLiveBoard } from '../lib/ncaam-live.mjs';
import { buildLegs, FREE_PER_SPORT, MAX_LEGS, publicLeg } from '../lib/slip.mjs';
import { activeSubscription, authenticatedUser } from './member-data.mjs';

const CACHE_MS = 2 * 60e3;
let cached = null;

export async function sources(now, readerFactory = createReleaseBackedPublishedDataReader) {
  if (cached && now - cached.at < CACHE_MS && now >= cached.at) return cached.data;
  const read = readerFactory();
  const safe = p => Promise.resolve().then(p).catch(() => null);
  const [nbaPage, nhlBoard, tdai, ncaamBoard, nflProps] = await Promise.all([
    safe(() => read('nba_page.json')), safe(() => loadNhlLiveBoard({ now })), safe(() => read('nfl_touchdown_ai.json')),
    safe(() => loadNcaamLiveBoard(() => read('ncaam_board.json'), { now })), safe(() => read('nfl_props.json'))
  ]);
  cached = { at: now, data: { nbaPage, nhlBoard, tdai, ncaamBoard, nflProps } };
  return cached.data;
}

export function createSlipLegsHandler({ readerFactory = createReleaseBackedPublishedDataReader, nowFn = Date.now, userFn = authenticatedUser, memberFn = activeSubscription } = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    response.setHeader('Vary', 'Authorization');
    try {
      const now = nowFn();
      const user = await userFn(request).catch(() => null);
      const member = user?.id ? await memberFn(user.id).catch(() => false) : false;
      const legs = buildLegs({ ...(await sources(now, readerFactory)), now, full: Boolean(member) });
      return response.status(200).json({ legs: legs.map(publicLeg), member: Boolean(member), signedIn: Boolean(user?.id), freePerSport: FREE_PER_SPORT, maxLegs: MAX_LEGS });
    } catch {
      return response.status(503).json({ error: 'The slip builder is unavailable right now' });
    }
  };
}

export default createSlipLegsHandler();
