// Beat the Model (lib/pickem.mjs): GET the day's questions, your answers and
// the week's leaderboard (anyone can look); POST your answers (free account).
// Grading happens here too, a few hours after each game, from the site's own
// graded results; and once a week is over, its winner gets a $5 credit.
// Uses the existing Supabase, Stripe and data-key settings; the tables come
// from supabase/migrations/20261224180000_beat_the_model.sql.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { loadNhlLiveBoard } from '../lib/nhl-live.mjs';
import { loadNcaamLiveBoard } from '../lib/ncaam-live.mjs';
import { easternDate } from '../lib/free-picks.mjs';
import { grantCredit } from '../lib/referrals.mjs';
import * as P from '../lib/pickem.mjs';
import { authenticatedUser, supabaseConfig } from './member-data.mjs';
import { currentStreaks, loadProgress } from './progress.mjs';

const HOUR = 3600e3;
const GRADE_AFTER = 2.5 * HOUR;
const GRADE_EVERY = 10 * 60e3;

function database(config, fetcher = fetch) {
  return async (path, { method = 'GET', body, prefer } = {}) => {
    const response = await fetcher(`${config.url.replace(/\/+$/, '')}${path}`, {
      method,
      headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error(`Supabase ${method} ${path.split('?')[0]} answered ${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

const dayBefore = (date, n = 1) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

// ------------------------------------------------------------------ sources

let candidateCache = null;
async function candidates(now, readerFactory) {
  if (candidateCache && now - candidateCache.at < 2 * 60e3) return candidateCache.list;
  const read = readerFactory();
  const safe = p => Promise.resolve().then(p).catch(() => null);
  const [nbaPage, nhlBoard, tdai, ncaamBoard, nflProps] = await Promise.all([
    safe(() => read('nba_page.json')), safe(() => loadNhlLiveBoard({ now })), safe(() => read('nfl_touchdown_ai.json')),
    safe(() => loadNcaamLiveBoard(() => read('ncaam_board.json'), { now })), safe(() => read('nfl_props.json'))
  ]);
  const list = P.buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, nflProps, now });
  candidateCache = { at: now, list };
  return list;
}

// Final scores from ESPN's college basketball scoreboard, by game id.
export function parseFinals(payload) {
  const out = new Map();
  for (const event of payload?.events || []) {
    const c = event.competitions?.[0];
    const side = s => c?.competitors?.find(t => t.homeAway === s);
    const h = side('home'), a = side('away'), status = event.status?.type || c?.status?.type || {};
    if (!h || !a) continue;
    const n = v => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    out.set(String(event.id), { completed: status.completed === true, canceled: /CANCEL|POSTPON/.test(status.name || ''), homeScore: n(h.score), awayScore: n(a.score) });
  }
  return out;
}

export async function gradingSources(dates, readerFactory, fetcher) {
  const read = readerFactory();
  const safe = p => Promise.resolve().then(p).catch(() => null);
  const finals = new Map();
  await Promise.all(dates.map(async date => {
    const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${date.replaceAll('-', '')}&groups=50&limit=400`;
    const payload = await safe(async () => { const r = await fetcher(url); if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    for (const [id, f] of parseFinals(payload)) finals.set(id, f);
  }));
  const [nbaHistory, nhlResults, nflResults, nflProps] = await Promise.all([
    safe(() => read('nba_projection_history.json')), safe(() => read('nhl_results.json')), safe(() => read('nfl_results_tracking.json')), safe(() => read('nfl_props.json'))
  ]);
  return { nbaHistory, nhlResults, nflResults, nflProps, ncaamFinals: finals };
}

// ------------------------------------------------------------- maintenance

let lastGrading = 0;
// Grades every open question at least GRADE_AFTER past its start, rescores
// that day's entries, and pays out last week's prize once it's final.
export async function maintain({ config, now = Date.now(), readerFactory = createReleaseBackedPublishedDataReader, fetcher = fetch, stripeKey = process.env.STRIPE_SECRET_KEY, force = false } = {}) {
  if (!force && now - lastGrading < GRADE_EVERY) return { skipped: true };
  lastGrading = now;
  const db = database(config, fetcher);
  const today = easternDate(now);
  const open = await db(`/rest/v1/pickem_slates?graded_at=is.null&date=gte.${dayBefore(today, 9)}&select=date,questions,updated_at`) || [];
  const due = open.filter(s => s.questions.some(q => !q.result && Date.parse(q.start) + GRADE_AFTER <= now));
  let graded = 0;
  if (due.length) {
    const sources = await gradingSources(due.map(s => s.date), readerFactory, fetcher);
    for (const slate of due) {
      let changed = false;
      const questions = slate.questions.map(q => {
        if (q.result || Date.parse(q.start) + GRADE_AFTER > now) return q;
        const result = P.gradeQuestion(q, sources, now);
        if (!result) return q;
        changed = true; graded++;
        return { ...q, result, gradedAt: new Date(now).toISOString() };
      });
      if (!changed) continue;
      const done = questions.every(q => q.result) && slate.date < today;
      await db(`/rest/v1/pickem_slates?date=eq.${slate.date}`, { method: 'PATCH', prefer: 'return=minimal',
        body: { questions, updated_at: new Date(now).toISOString(), ...(done ? { graded_at: new Date(now).toISOString() } : {}) } });
      const entries = await db(`/rest/v1/pickem_entries?date=eq.${slate.date}&select=user_id,date,answers,score,submitted_at`) || [];
      const rescored = entries.map(e => ({ ...e, score: P.scoreAnswers(questions, e.answers).score })).filter((e, i) => e.score !== entries[i].score);
      if (rescored.length) {
        await db('/rest/v1/pickem_entries?on_conflict=user_id,date', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: rescored.map(e => ({ ...e, updated_at: new Date(now).toISOString() })) });
      }
    }
  }
  const prize = await payLastWeek({ db, config, today, now, stripeKey, fetcher }).catch(error => ({ error: error.message }));
  return { graded, prize };
}

async function payLastWeek({ db, config, today, now, stripeKey, fetcher }) {
  const start = P.weekStart(dayBefore(P.weekStart(today), 1));
  const [already] = await db(`/rest/v1/pickem_winners?week_start=eq.${start}&select=week_start,user_id,credited_at`) || [];
  if (already?.credited_at || (already && !already.user_id)) return { week: start, done: true };
  const dates = P.weekDates(start);
  const [slates, entries] = await Promise.all([
    db(`/rest/v1/pickem_slates?date=gte.${dates[0]}&date=lte.${dates[6]}&select=date,graded_at`),
    db(`/rest/v1/pickem_entries?date=gte.${dates[0]}&date=lte.${dates[6]}&select=user_id,date,score,submitted_at`)
  ]);
  if (!slates?.length) return { week: start, none: true };
  const winner = P.weekWinner({ start, slates, entries: entries || [], today });
  if (!winner) return { week: start, pending: true };
  if (!already) {
    const inserted = await db('/rest/v1/pickem_winners?on_conflict=week_start', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation',
      body: { week_start: start, user_id: winner.userId, score: winner.score } });
    if (!inserted?.length) return { week: start, done: true }; // another request got there first
  }
  const userId = already?.user_id || winner.userId;
  await grantCredit(userId, `pickem-${start}`, { config, stripeKey, fetcher, description: `Beat the Model winner, week of ${start}` });
  await db(`/rest/v1/pickem_winners?week_start=eq.${start}`, { method: 'PATCH', prefer: 'return=minimal', body: { credited_at: new Date(now).toISOString() } });
  return { week: start, winner: userId };
}

// ------------------------------------------------------------------- slates

async function todaysSlate(db, today, now, readerFactory) {
  let [slate] = await db(`/rest/v1/pickem_slates?date=eq.${today}&select=date,questions,updated_at`) || [];
  if (slate && slate.questions.length >= P.MAX_QUESTIONS) return slate;
  const list = await candidates(now, readerFactory).catch(() => []);
  const next = P.extendSlate(slate?.questions || [], list, now);
  if (slate && next.length === slate.questions.length) return slate;
  if (!slate) {
    if (!next.length) return { date: today, questions: [] };
    await db('/rest/v1/pickem_slates?on_conflict=date', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { date: today, questions: next } });
  } else {
    // Only if nobody else changed it since we read it.
    await db(`/rest/v1/pickem_slates?date=eq.${today}&updated_at=eq.${encodeURIComponent(slate.updated_at)}`, { method: 'PATCH', prefer: 'return=minimal',
      body: { questions: next, updated_at: new Date(now).toISOString() } });
  }
  [slate] = await db(`/rest/v1/pickem_slates?date=eq.${today}&select=date,questions,updated_at`) || [];
  return slate || { date: today, questions: [] };
}

async function weekView(db, today, userId) {
  const start = P.weekStart(today), dates = P.weekDates(start);
  const [entries, slates, [lastWinner]] = await Promise.all([
    db(`/rest/v1/pickem_entries?date=gte.${dates[0]}&date=lte.${dates[6]}&select=user_id,date,score,submitted_at`),
    db(`/rest/v1/pickem_slates?date=gte.${dates[0]}&date=lte.${dates[6]}&select=date,questions`),
    db('/rest/v1/pickem_winners?user_id=not.is.null&order=week_start.desc&limit=1&select=week_start,user_id,score')
  ]);
  const ids = [...new Set([...(entries || []).map(e => e.user_id), lastWinner?.user_id].filter(Boolean))];
  const profiles = ids.length ? await db(`/rest/v1/user_profiles?user_id=in.(${ids.join(',')})&select=user_id,display_name`) : [];
  const names = new Map((profiles || []).map(p => [p.user_id, p.display_name]));
  const table = P.leaderboard(entries || [], names);
  const modelScore = (slates || []).reduce((sum, s) => sum + P.scoreAnswers(s.questions, P.modelAnswers(s.questions)).score, 0);
  const streak = await currentStreaks(db, table.slice(0, 10).map(r => r.userId), today).catch(() => new Map());
  const strip = ({ userId: rowUser, first, ...row }) => ({ ...row, streak: streak.get(rowUser) || 0, you: Boolean(userId) && rowUser === userId });
  return {
    start, end: dates[6], players: table.length, modelScore,
    top: table.slice(0, 10).map(strip),
    you: table.find(r => r.userId === userId) ? strip(table.find(r => r.userId === userId)) : null,
    lastWinner: lastWinner ? { week: lastWinner.week_start, score: lastWinner.score, name: P.playerName(lastWinner.user_id, names.get(lastWinner.user_id)) } : null
  };
}

function dayView(slate, entry, now) {
  const answers = entry?.answers || {};
  const questions = (slate?.questions || []).map(q => P.publicQuestion(q, answers[q.id], now));
  const you = P.scoreAnswers(slate?.questions || [], answers), model = P.scoreAnswers(slate?.questions || [], P.modelAnswers(slate?.questions || []));
  return { date: slate?.date || null, questions, you, model, played: Boolean(entry) };
}

// ------------------------------------------------------------------ handler

export function createPickemHandler({ readerFactory = createReleaseBackedPublishedDataReader, fetcher = fetch, nowFn = Date.now, userFn = authenticatedUser } = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    const config = supabaseConfig();
    if (!config.url || !config.serviceKey) return response.status(503).json({ error: 'Beat the Model is unavailable right now' });
    const db = database(config, fetcher), now = nowFn(), today = easternDate(now);
    try {
      const user = await userFn(request).catch(() => null);
      if (request.method === 'POST') {
        if (!user?.id) return response.status(401).json({ error: 'Create a free account to play' });
        const body = typeof request.body === 'object' && request.body ? request.body : JSON.parse(request.body || '{}');
        const slate = await todaysSlate(db, today, now, readerFactory);
        const [entry] = await db(`/rest/v1/pickem_entries?user_id=eq.${user.id}&date=eq.${today}&select=answers,submitted_at`) || [];
        const fresh = P.acceptAnswers(slate.questions, body.answers || {}, {}, now);
        const answers = { ...(entry?.answers || {}), ...fresh };
        if (!Object.keys(fresh).length) return response.status(400).json({ error: 'Those questions are locked. Pick from the ones still open.' });
        await db('/rest/v1/pickem_entries?on_conflict=user_id,date', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: { user_id: user.id, date: today, answers, score: P.scoreAnswers(slate.questions, answers).score, submitted_at: entry?.submitted_at || new Date(now).toISOString(), updated_at: new Date(now).toISOString() } });
        return response.status(200).json({ today: dayView(slate, { answers }, now) });
      }
      if (request.method !== 'GET') { response.setHeader('Allow', 'GET, POST'); return response.status(405).json({ error: 'Method not allowed' }); }
      await maintain({ config, now, readerFactory, fetcher }).catch(() => null);
      const yesterday = dayBefore(today);
      const [slate, [prev], entries] = await Promise.all([
        todaysSlate(db, today, now, readerFactory),
        db(`/rest/v1/pickem_slates?date=eq.${yesterday}&select=date,questions`),
        user?.id ? db(`/rest/v1/pickem_entries?user_id=eq.${user.id}&date=in.(${today},${yesterday})&select=date,answers`) : []
      ]);
      const mine = new Map((entries || []).map(e => [e.date, e]));
      return response.status(200).json({
        signedIn: Boolean(user?.id), today: dayView(slate, mine.get(today), now),
        yesterday: prev ? dayView(prev, mine.get(yesterday), now) : null,
        week: await weekView(db, today, user?.id || null), prize: `$${P.PRIZE_CENTS / 100}`,
        progress: user?.id ? await loadProgress({ db, userId: user.id, today }).catch(() => null) : null
      });
    } catch (error) {
      return response.status(503).json({ error: 'Beat the Model is unavailable right now' });
    }
  };
}

export default createPickemHandler();
