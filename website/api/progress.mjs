// Your streak and badges (lib/badges.mjs), read from your Beat the Model
// answers, weekly wins and saved slips. Newly earned badges are kept in the
// account's app_metadata.badges (only the server can write it), so they stay
// earned. Used by /api/pickem and /api/my-slips; not a page of its own.
import { badgeList, earnedBadges, mergeBadges, streaks } from '../lib/badges.mjs';

const WINDOW_DAYS = 180;
const daysBefore = (date, n) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

export async function loadProgress({ db, userId, today }) {
  const since = daysBefore(today, WINDOW_DAYS);
  const safe = p => p.catch(() => []);
  const [entries, winners, slips, user] = await Promise.all([
    db(`/rest/v1/pickem_entries?user_id=eq.${userId}&date=gte.${since}&select=date,answers`),
    safe(db(`/rest/v1/pickem_winners?user_id=eq.${userId}&select=week_start`)),
    safe(db(`/rest/v1/my_slips?user_id=eq.${userId}&result=not.is.null&order=created_at.desc&limit=500&select=chance,result,legs`)),
    db(`/auth/v1/admin/users/${encodeURIComponent(userId)}`)
  ]);
  const dates = [...new Set((entries || []).map(e => e.date))];
  const slates = new Map();
  for (let i = 0; i < dates.length; i += 60) {
    const rows = await db(`/rest/v1/pickem_slates?date=in.(${dates.slice(i, i + 60).join(',')})&select=date,questions`);
    for (const r of rows || []) slates.set(r.date, r.questions);
  }
  const meta = user?.app_metadata || {};
  const stored = meta.badges || {};
  const merged = mergeBadges(stored, earnedBadges({ entries: entries || [], slates, winners: winners || [], slips: slips || [], today }));
  if (merged) {
    await db(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'PUT', body: { app_metadata: { ...meta, badges: merged } } }).catch(() => null);
  }
  const final = merged || stored;
  return {
    ...streaks(dates, today),
    badges: badgeList(final),
    newBadges: merged ? Object.keys(merged).filter(id => !stored[id]) : []
  };
}

// Current streaks for a set of players (the leaderboard), from the last 60 days.
export async function currentStreaks(db, userIds, today) {
  if (!userIds.length) return new Map();
  const rows = await db(`/rest/v1/pickem_entries?user_id=in.(${userIds.join(',')})&date=gte.${daysBefore(today, 60)}&select=user_id,date`);
  const by = new Map();
  for (const r of rows || []) by.set(r.user_id, [...(by.get(r.user_id) || []), r.date]);
  return new Map(userIds.map(id => [id, streaks(by.get(id) || [], today).current]));
}
