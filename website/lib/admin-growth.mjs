// Referrals and alerts for the owner's admin page (Dec 29 2026), from the
// referrals table and each account's saved push devices.
const DAY = 86_400_000;
// Signups that came in through a tagged link (saved by the account client),
// by source and by the post type that brought them.
export function signupSources(users, now) {
  const tagged = users.filter(u => u.user_metadata?.signup_source?.source);
  const count = (list, key) => Object.entries(list.reduce((m, u) => { const k = u.user_metadata.signup_source[key] || 'other'; m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
  const fromX = tagged.filter(u => u.user_metadata.signup_source.source === 'x');
  return { fromX: fromX.length, fromX30: fromX.filter(u => Date.parse(u.created_at) > now - 30 * DAY).length,
    bySource: count(tagged, 'source').map(([source, signups]) => ({ source, signups })),
    byCampaign: count(fromX, 'campaign').map(([campaign, signups]) => ({ campaign, signups })).slice(0, 8) };
}

export function buildGrowth({ referrals = [], users = [], preferences = [], now = Date.now() }) {
  const email = new Map(users.map(u => [u.id, u.email]));
  const recent = r => Date.parse(r.created_at) > now - 30 * DAY;
  const by = new Map();
  for (const r of referrals) {
    const e = by.get(r.referrer_user_id) || { email: email.get(r.referrer_user_id) || 'Unknown account', joined: 0, subscribed: 0 };
    e.joined++; if (r.status === 'subscribed') e.subscribed++;
    by.set(r.referrer_user_id, e);
  }
  const devices = users.map(u => (Array.isArray(u.user_metadata?.push_subscriptions) ? u.user_metadata.push_subscriptions.length : 0));
  return {
    generatedAt: new Date(now).toISOString(),
    referrals: { joined: referrals.length, subscribed: referrals.filter(r => r.status === 'subscribed').length,
      joined30: referrals.filter(recent).length, subscribed30: referrals.filter(r => recent(r) && r.status === 'subscribed').length,
      top: [...by.values()].sort((a, b) => b.subscribed - a.subscribed || b.joined - a.joined).slice(0, 5) },
    alerts: { members: devices.filter(n => n > 0).length, devices: devices.reduce((a, n) => a + n, 0) },
    emails: { daily: preferences.filter(p => p.email_frequency && p.email_frequency !== 'off' && p.email_frequency !== 'never').length },
    sources: signupSources(users, now)
  };
}
