// Sends the one-time welcome email (lib/welcome-email.mjs) to the signed-in
// person, if they confirmed their address, asked for the free-picks email and
// haven't had one yet. The welcome landing page calls it; a repeat call sends
// nothing. Vercel env: RESEND_API_KEY and EMAIL_POSTAL_ADDRESS (same as the
// daily email); without them it does nothing.
import { authenticatedUser, supabaseConfig } from './member-data.mjs';
import { recipients, unsubscribeUrl } from '../lib/free-picks-email.mjs';
import { needsWelcome, renderWelcome, WELCOME_SUBJECT } from '../lib/welcome-email.mjs';

const FROM = 'The Slip Lab <picks@thesliplab.com>';

async function db(config, path, fetcher, init = {}) {
  const response = await fetcher(`${config.url.replace(/\/+$/, '')}${path}`, { ...init,
    headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!response.ok) throw new Error(`Supabase ${path.split('?')[0]} answered ${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

// Sends to each of `users` that needs one. Pass preferences and subscribers
// when you already have them (the daily job); otherwise they're looked up.
export async function sendWelcomes(users, { config, env = process.env, now = Date.now(), preferences, subscribers, fetcher = fetch } = {}) {
  if (!env.RESEND_API_KEY || !env.EMAIL_POSTAL_ADDRESS) return { sent: 0, skipped: 'RESEND_API_KEY or EMAIL_POSTAL_ADDRESS not set' };
  const due = users.filter(u => needsWelcome(u, now));
  if (!due.length) return { sent: 0 };
  const ids = due.map(u => u.id).join(',');
  preferences ??= await db(config, `/rest/v1/member_preferences?user_id=in.(${ids})&select=user_id,email_frequency,communication_consent`, fetcher);
  subscribers ??= await db(config, `/rest/v1/user_subscriptions?user_id=in.(${ids})&status=in.(active,trialing)&select=user_id`, fetcher);
  const list = recipients({ users: due, preferences, subscribers });
  const byId = new Map(due.map(u => [u.id, u]));
  let sent = 0;
  for (const person of list) {
    const unsubscribe = unsubscribeUrl(person.id, config.serviceKey);
    const { html, text } = renderWelcome({ userId: person.id, unsubscribe, address: env.EMAIL_POSTAL_ADDRESS });
    const result = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      // One welcome per person, even if two calls race.
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `welcome/${person.id}` },
      body: JSON.stringify({ from: FROM, to: [person.email], subject: WELCOME_SUBJECT, html, text,
        headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } })
    });
    if (!result.ok) continue;
    const meta = byId.get(person.id)?.app_metadata || {};
    await db(config, `/auth/v1/admin/users/${encodeURIComponent(person.id)}`, fetcher,
      { method: 'PUT', body: JSON.stringify({ app_metadata: { ...meta, welcome_sent_at: new Date(now).toISOString() } }) }).catch(() => null);
    sent++;
  }
  return { sent };
}

export default async function handler(request, response) {
  if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return response.status(405).json({ error: 'Method not allowed' }); }
  try {
    const user = await authenticatedUser(request);
    if (!user?.id) return response.status(401).json({ error: 'Sign in first' });
    const config = supabaseConfig();
    if (!config.url || !config.serviceKey) return response.status(200).json({ sent: 0 });
    // Read the account fresh with the server key: app_metadata says whether
    // a welcome already went out.
    const fresh = await db(config, `/auth/v1/admin/users/${encodeURIComponent(user.id)}`, fetch);
    return response.status(200).json(await sendWelcomes([fresh], { config }));
  } catch {
    return response.status(200).json({ sent: 0 });
  }
}
