// Streaks and badges, worked out from what people already do on the site:
// Beat the Model answers (with each day's graded questions), weekly wins, and
// slips saved to My record. Pure functions; /api/pickem and /api/my-slips call
// them and keep earned badges in the account (app_metadata.badges) so a badge
// stays earned even after its days fall out of the window that's re-read.
import { modelAnswers, scoreAnswers, weekDates, weekStart } from './pickem.mjs';

const dayAfter = (date, n = 1) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Days in a row with answers. Today counts once played; until then a streak
// through yesterday is still alive.
export function streaks(dates, today) {
  const days = [...new Set(dates)].sort();
  let best = 0, run = 0, prev = null;
  for (const d of days) { run = prev && dayAfter(prev) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  const set = new Set(days);
  let current = 0, cursor = set.has(today) ? today : dayAfter(today, -1);
  while (set.has(cursor)) { current++; cursor = dayAfter(cursor, -1); }
  return { current, best, playedToday: set.has(today) };
}

export const BADGES = [
  { id: 'first_pick', name: 'First pick', how: 'Answer your first Beat the Model question.' },
  { id: 'streak_3', name: '3-day streak', how: 'Play Beat the Model 3 days in a row.' },
  { id: 'streak_7', name: '7-day streak', how: 'Play 7 days in a row.' },
  { id: 'streak_30', name: '30-day streak', how: 'Play 30 days in a row.' },
  { id: 'beat_model_day', name: 'Beat the model', how: 'Score more than the model on a day with at least 3 graded questions.' },
  { id: 'perfect_day', name: 'Perfect day', how: 'Get every question right on a day with at least 4 graded.' },
  { id: 'beat_model_week', name: 'Beat it all week', how: 'Outscore the model over a full week, playing at least 4 days.' },
  { id: 'weekly_winner', name: 'Weekly winner', how: 'Finish a week top of the leaderboard.' },
  { id: 'goal_caller', name: 'Goal caller', how: 'Call 5 NHL goal scorers right ("Yes, he scores").' },
  { id: 'td_caller', name: 'TD caller', how: 'Call 3 NFL touchdown scorers right.' },
  { id: 'slip_hit', name: 'Slip hitter', how: 'Hit a saved slip with 3 or more legs.' },
  { id: 'long_shot', name: 'Long shot', how: 'Hit a saved slip the model gave less than a 15% chance.' },
  { id: 'sharp', name: 'Sharp', how: 'Hit more legs than the model expected, over at least 30 graded legs.' }
];

// entries: [{date, answers}] (this user's); slates: Map(date -> questions);
// winners: [{week_start}] they won; slips: [{chance, result, legs}]
export function earnedBadges({ entries = [], slates = new Map(), winners = [], slips = [], today }) {
  const earned = new Map();
  const add = (id, date) => { if (!earned.has(id) || (date && date < earned.get(id))) earned.set(id, date || today); };
  const played = entries.filter(e => Object.keys(e.answers || {}).length).sort((a, b) => a.date.localeCompare(b.date));
  if (played.length) add('first_pick', played[0].date);
  const { best } = streaks(played.map(e => e.date), today);
  if (best >= 3) add('streak_3'); if (best >= 7) add('streak_7'); if (best >= 30) add('streak_30');

  let goals = 0, tds = 0;
  const byWeek = new Map();
  for (const e of played) {
    const qs = slates.get(e.date) || [];
    const you = scoreAnswers(qs, e.answers), model = scoreAnswers(qs, modelAnswers(qs));
    if (you.graded >= 3 && you.score > model.score) add('beat_model_day', e.date);
    if (you.graded >= 4 && you.score === you.graded) add('perfect_day', e.date);
    for (const q of qs) {
      if (q.result === 'yes' && e.answers[q.id] === 'yes') { if (q.kind === 'nhl_goal') goals++; if (q.kind === 'nfl_td') tds++; }
    }
    const w = weekStart(e.date), row = byWeek.get(w) || { days: 0, you: 0, model: 0 };
    row.days++; row.you += you.score; byWeek.set(w, row);
  }
  for (const [w, row] of byWeek) {
    const dates = weekDates(w);
    if (dates[6] >= today || row.days < 4) continue;
    row.model = dates.reduce((sum, d) => { const qs = slates.get(d) || []; return sum + scoreAnswers(qs, modelAnswers(qs)).score; }, 0);
    if (row.you > row.model) add('beat_model_week', dates[6]);
  }
  if (goals >= 5) add('goal_caller');
  if (tds >= 3) add('td_caller');
  if (winners.length) add('weekly_winner', winners.map(w => weekDates(w.week_start)[6]).sort()[0]);

  const hit = slips.filter(s => s.result === 'hit');
  if (hit.some(s => s.legs.filter(l => l.result === 'hit').length >= 3)) add('slip_hit');
  if (hit.some(s => (s.chance ?? 1) < 0.15)) add('long_shot');
  const legs = slips.flatMap(s => s.legs).filter(l => l.result === 'hit' || l.result === 'miss');
  if (legs.length >= 30 && legs.filter(l => l.result === 'hit').length > legs.reduce((sum, l) => sum + l.chance, 0)) add('sharp');
  return earned;
}

// Stored badges (kept forever) plus anything newly earned; null if nothing new.
export function mergeBadges(stored = {}, earned = new Map()) {
  const out = { ...stored };
  let changed = false;
  for (const [id, date] of earned) if (!out[id]) { out[id] = date; changed = true; }
  return changed ? out : null;
}

// What the page shows: every badge, earned or not, earned first.
export function badgeList(stored = {}) {
  return BADGES.map(b => ({ ...b, earned: Boolean(stored[b.id]), on: stored[b.id] || null }))
    .sort((a, b) => Number(b.earned) - Number(a.earned));
}
