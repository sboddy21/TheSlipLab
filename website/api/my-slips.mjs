// My record: save a slip from the Slip builder (POST), see your slips and how
// they did (GET). Legs are graded like Beat the Model, from the site's own
// graded results, a few hours after each game; a slip hits only if every leg
// that could be settled hit. Table: supabase/migrations/20261224200000_my_slips.sql
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { easternDate } from '../lib/free-picks.mjs';
import { gradeQuestion } from '../lib/pickem.mjs';
import { buildLegs, recordSummary, slipFromSelection, slipResult } from '../lib/slip.mjs';
import { gradingSources } from './pickem.mjs';
import { sources } from './slip-legs.mjs';
import { loadProgress } from './progress.mjs';
import { activeSubscription, authenticatedUser, supabaseConfig } from './member-data.mjs';

const GRADE_AFTER = 2.5 * 3600e3;
const DAILY_LIMIT = 20;

function database(config, fetcher) {
  return async (path, { method = 'GET', body, prefer } = {}) => {
    const r = await fetcher(`${config.url.replace(/\/+$/, '')}${path}`, { method,
      headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!r.ok) throw new Error(`Supabase ${method} ${path.split('?')[0]} answered ${r.status}`);
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
}

// Grades this user's open slips whose games are far enough along.
export async function gradeSlips(slips, { db, now, readerFactory, fetcher }) {
  const due = slips.filter(s => !s.result && s.legs.some(l => !l.result && Date.parse(l.start) + GRADE_AFTER <= now));
  if (!due.length) return slips;
  const src = await gradingSources([...new Set(due.map(s => s.date))], readerFactory, fetcher);
  for (const slip of due) {
    let changed = false;
    slip.legs = slip.legs.map(leg => {
      if (leg.result || Date.parse(leg.start) + GRADE_AFTER > now) return leg;
      const outcome = gradeQuestion({ kind: leg.grade?.kind, grade: leg.grade, start: leg.start }, src, now);
      if (!outcome) return leg;
      changed = true;
      return { ...leg, result: outcome === 'void' ? 'void' : outcome === leg.side ? 'hit' : 'miss' };
    });
    if (!changed) continue;
    slip.result = slipResult(slip.legs);
    await db(`/rest/v1/my_slips?id=eq.${slip.id}`, { method: 'PATCH', prefer: 'return=minimal',
      body: { legs: slip.legs, result: slip.result, ...(slip.result ? { graded_at: new Date(now).toISOString() } : {}) } });
  }
  return slips;
}

const view = slip => ({ id: slip.id, date: slip.date, chance: slip.chance, result: slip.result, createdAt: slip.created_at,
  legs: slip.legs.map(({ grade, game, ...leg }) => leg) });

export function createMySlipsHandler({ readerFactory = createReleaseBackedPublishedDataReader, fetcher = fetch, nowFn = Date.now, userFn = authenticatedUser, memberFn = activeSubscription, legSources = sources } = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const config = supabaseConfig();
    if (!config.url || !config.serviceKey) return response.status(503).json({ error: 'My record is unavailable right now' });
    try {
      const user = await userFn(request).catch(() => null);
      if (!user?.id) return response.status(401).json({ error: 'Sign in to keep a record' });
      const db = database(config, fetcher), now = nowFn(), today = easternDate(now);
      if (request.method === 'POST') {
        const body = typeof request.body === 'object' && request.body ? request.body : JSON.parse(request.body || '{}');
        const member = await memberFn(user.id).catch(() => false);
        const legs = buildLegs({ ...(await legSources(now, readerFactory)), now, full: Boolean(member) });
        const slip = slipFromSelection(body.legs, legs);
        if (!slip) return response.status(400).json({ error: 'That slip has a leg that has started or is no longer offered. Rebuild it and save again.' });
        const saved = await db(`/rest/v1/my_slips?user_id=eq.${user.id}&date=eq.${today}&select=id`);
        if ((saved || []).length >= DAILY_LIMIT) return response.status(429).json({ error: `That's ${DAILY_LIMIT} slips today, the most you can save in a day.` });
        const [row] = await db('/rest/v1/my_slips', { method: 'POST', prefer: 'return=representation', body: { user_id: user.id, date: today, legs: slip.legs, chance: slip.chance } });
        return response.status(200).json({ saved: view(row) });
      }
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET, POST'); return response.status(405).json({ error: 'Method not allowed' }); }
      const slips = await db(`/rest/v1/my_slips?user_id=eq.${user.id}&order=created_at.desc&limit=200&select=id,date,legs,chance,result,created_at`) || [];
      await gradeSlips(slips, { db, now, readerFactory, fetcher }).catch(() => null);
      const progress = await loadProgress({ db, userId: user.id, today }).catch(() => null);
      return response.status(200).json({ summary: recordSummary(slips), slips: slips.slice(0, 50).map(view), progress });
    } catch {
      return response.status(503).json({ error: 'My record is unavailable right now' });
    }
  };
}

export default createMySlipsHandler();
