// Signup funnel from records we own: accounts (Supabase), checkouts and
// subscriptions (Stripe). Each person is followed through the steps, grouped
// by the week they signed up, so it's clear where people stop.
export const STEPS = [
  { key: 'signedUp', label: 'Signed up' },
  { key: 'confirmed', label: 'Confirmed email' },
  { key: 'cameBack', label: 'Came back on a later day' },
  { key: 'startedCheckout', label: 'Started checkout' },
  { key: 'paid', label: 'Paid' },
  { key: 'payingNow', label: 'Paying now' }
];
const DAY = 86_400_000;
const PAID = new Set(['active', 'trialing', 'past_due', 'canceled', 'unpaid', 'paused']);

// Monday (UTC) of the week a time falls in, as YYYY-MM-DD.
export function weekOf(time) {
  const d = new Date(time); const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export function personSteps(user, { sessions = [], subscription = null, preference = null }) {
  const created = Date.parse(user.created_at);
  const lastIn = Date.parse(user.last_sign_in_at || 0);
  const paid = Boolean(subscription && (subscription.stripe_subscription_id || PAID.has(subscription.status)) && subscription.status !== 'inactive' && subscription.status !== 'incomplete' && subscription.status !== 'incomplete_expired');
  return {
    signedUp: true,
    confirmed: Boolean(user.email_confirmed_at),
    cameBack: Number.isFinite(lastIn) && lastIn - created > DAY,
    startedCheckout: sessions.length > 0 || paid,
    paid,
    payingNow: Boolean(subscription && ['active', 'trialing'].includes(subscription.status)),
    emailOptIn: preference ? preference.communication_consent === true && preference.email_frequency !== 'off' : user.user_metadata?.free_picks_email === true,
    alerts: (user.user_metadata?.push_subscriptions || []).length > 0,
    abandonedCheckout: sessions.some(s => s.status === 'expired') && !paid
  };
}

function tally(people) {
  const counts = Object.fromEntries([...STEPS.map(s => [s.key, 0]), ['emailOptIn', 0], ['alerts', 0], ['abandonedCheckout', 0]]);
  for (const p of people) for (const k of Object.keys(counts)) if (p[k]) counts[k]++;
  return counts;
}

// The step where the most people who reached the step before it stopped.
export function biggestDrop(counts) {
  let worst = null;
  for (let i = 1; i < STEPS.length - 1; i++) {
    const from = counts[STEPS[i - 1].key], to = counts[STEPS[i].key];
    if (!from) continue;
    const lost = 1 - to / from;
    if (!worst || lost > worst.lost) worst = { from: STEPS[i - 1].label, to: STEPS[i].label, lost, people: from - to };
  }
  return worst;
}

export function buildFunnel({ users, sessions = [], subscriptions = [], preferences = [], now = Date.now(), weeks = 8 }) {
  const byUser = new Map();
  for (const s of sessions) if (s.client_reference_id) (byUser.get(s.client_reference_id) || byUser.set(s.client_reference_id, []).get(s.client_reference_id)).push(s);
  const subs = new Map(subscriptions.map(s => [s.user_id, s]));
  const prefs = new Map(preferences.map(p => [p.user_id, p]));
  const people = users.filter(u => u?.id && u.created_at).map(u => ({ week: weekOf(Date.parse(u.created_at)), ...personSteps(u, { sessions: byUser.get(u.id) || [], subscription: subs.get(u.id), preference: prefs.get(u.id) }) }));
  const total = tally(people);
  const recentWeeks = [];
  for (let i = weeks - 1; i >= 0; i--) recentWeeks.push(weekOf(now - i * 7 * DAY));
  return {
    generatedAt: new Date(now).toISOString(), steps: STEPS, total, drop: biggestDrop(total),
    weeks: recentWeeks.map(week => ({ week, ...tally(people.filter(p => p.week === week)) }))
  };
}
