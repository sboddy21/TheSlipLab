// Money and members for the owner's admin page (Dec 29 2026), from Stripe
// subscriptions and Supabase accounts. Pure: the API gathers the inputs.
const DAY = 86_400_000;
const PLAN = { week: 'Weekly', month: 'Monthly', year: 'Annual' };

// What one subscription brings in a month, in cents, after any coupon on it.
export function monthlyCents(sub) {
  const list = (sub.items?.data || []).reduce((sum, item) => {
    const price = item.price || item.plan || {}, r = price.recurring || { interval: price.interval, interval_count: price.interval_count };
    const amount = (Number(price.unit_amount ?? price.amount) || 0) * (Number(item.quantity) || 1), n = Number(r?.interval_count) || 1;
    if (r?.interval === 'week') return sum + amount * 52 / 12 / n;
    if (r?.interval === 'year') return sum + amount / 12 / n;
    if (r?.interval === 'day') return sum + amount * 365 / 12 / n;
    return sum + amount / n;
  }, 0);
  const coupon = sub.discount?.coupon || (Array.isArray(sub.discounts) ? sub.discounts.find(d => typeof d === 'object')?.coupon : null);
  if (coupon?.valid === false) return list;
  if (coupon?.percent_off) return list * (1 - coupon.percent_off / 100);
  if (coupon?.amount_off) return Math.max(0, list - coupon.amount_off);
  return list;
}
export const planOf = sub => {
  const price = sub.items?.data?.[0]?.price || sub.items?.data?.[0]?.plan || {};
  return PLAN[price.recurring?.interval || price.interval] || 'Other';
};
const email = sub => (typeof sub.customer === 'object' ? sub.customer?.email : null) || null;
const iso = s => (s ? new Date(s * 1000).toISOString() : null);
const LIVE = ['active', 'trialing'];

// skip: emails left out of the member and revenue counts (the owner's own account).
export function buildMoney({ subscriptions = [], users = [], now = Date.now(), skip = [] }) {
  const own = new Set(skip.map(e => String(e).trim().toLowerCase()).filter(Boolean));
  const live = subscriptions.filter(s => LIVE.includes(s.status) && !own.has(String(email(s) || '').toLowerCase()));
  const plans = ['Weekly', 'Monthly', 'Annual', 'Other'].map(name => {
    const subs = live.filter(s => planOf(s) === name);
    return { name, members: subs.length, monthlyCents: Math.round(subs.reduce((a, s) => a + monthlyCents(s), 0)) };
  }).filter(p => p.members || p.name !== 'Other');
  const since = days => now - days * DAY;
  const created = s => (s.created || 0) * 1000;
  return {
    generatedAt: new Date(now).toISOString(),
    excluded: subscriptions.filter(s => LIVE.includes(s.status) && own.has(String(email(s) || '').toLowerCase())).length,
    members: live.length,
    monthlyCents: plans.reduce((a, p) => a + p.monthlyCents, 0),
    plans,
    newWeek: live.filter(s => created(s) >= since(7)).length,
    newMonth: live.filter(s => created(s) >= since(30)).length,
    canceledWeek: subscriptions.filter(s => (s.canceled_at || s.ended_at || 0) * 1000 >= since(7) && !LIVE.includes(s.status)).length,
    canceledMonth: subscriptions.filter(s => (s.canceled_at || s.ended_at || 0) * 1000 >= since(30) && !LIVE.includes(s.status)).length,
    endingSoon: live.filter(s => s.cancel_at_period_end).map(s => ({ email: email(s), plan: planOf(s), endsAt: iso(s.current_period_end ?? s.items?.data?.[0]?.current_period_end) })),
    problems: subscriptions.filter(s => ['past_due', 'unpaid', 'incomplete'].includes(s.status)).map(s => ({ email: email(s), plan: planOf(s), status: s.status.replace('_', ' '), since: iso(s.created) })),
    accounts: users.length,
    accountsWeek: users.filter(u => Date.parse(u.created_at) >= since(7)).length
  };
}

// One member by email: account, plan and billing state.
export function memberLookup(query, { users = [], subscriptions = [] }) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const user = users.find(u => String(u.email || '').toLowerCase() === q) || null;
  const subs = subscriptions.filter(s => String(email(s) || '').toLowerCase() === q || (user && s.metadata?.user_id === user.id))
    .sort((a, b) => (b.created || 0) - (a.created || 0));
  if (!user && !subs.length) return { email: q, found: false };
  const s = subs[0];
  return {
    email: user?.email || email(s) || q, found: true,
    joined: user?.created_at || null, lastSignIn: user?.last_sign_in_at || null,
    subscription: s ? { status: s.status.replace('_', ' '), plan: planOf(s), monthlyCents: Math.round(monthlyCents(s)), since: iso(s.created),
      renewsAt: iso(s.current_period_end ?? s.items?.data?.[0]?.current_period_end), cancels: Boolean(s.cancel_at_period_end), canceledAt: iso(s.canceled_at) } : null,
    past: subs.length > 1 ? subs.length - 1 : 0
  };
}
