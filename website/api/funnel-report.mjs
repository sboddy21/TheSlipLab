// Private signup funnel report for the site owner (website/admin.html).
// Only signed-in accounts whose email is listed in the ADMIN_EMAILS setting
// (Vercel env, comma-separated) can read it. Returns counts only, no emails.
import { authenticatedUser, supabaseConfig } from './member-data.mjs';
import { buildFunnel } from '../lib/funnel.mjs';

export async function supabase(path, { url, serviceKey }) {
  const response = await fetch(`${url.replace(/\/+$/, '')}${path}`, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Supabase answered ${response.status}`);
  return response.json();
}

export async function allUsers(config) {
  const users = [];
  for (let page = 1; page <= 20; page++) {
    const { users: batch = [] } = await supabase(`/auth/v1/admin/users?page=${page}&per_page=1000`, config);
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

// Checkout sessions from the last 120 days (who started paying, and who left).
async function checkoutSessions(secret, now) {
  if (!secret) return [];
  const out = []; let after = '';
  const since = Math.floor((now - 120 * 86_400_000) / 1000);
  for (let page = 0; page < 20; page++) {
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions?limit=100&created[gte]=${since}${after ? `&starting_after=${after}` : ''}`, { headers: { Authorization: `Bearer ${secret}` } });
    if (!response.ok) throw new Error(`Stripe answered ${response.status}`);
    const body = await response.json();
    out.push(...body.data.map(s => ({ client_reference_id: s.client_reference_id, status: s.status, created: s.created })));
    if (!body.has_more || !body.data.length) break;
    after = body.data.at(-1).id;
  }
  return out;
}

export const isAdmin = (email, list = process.env.ADMIN_EMAILS || '') => Boolean(email) && list.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(String(email).toLowerCase());

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'private, no-store');
  if (request.method !== 'GET') { response.setHeader('Allow', 'GET'); return response.status(405).json({ error: 'Method not allowed' }); }
  try {
    const user = await authenticatedUser(request);
    if (!user?.id) return response.status(401).json({ error: 'signed_out' });
    if (!process.env.ADMIN_EMAILS) return response.status(403).json({ error: 'Add ADMIN_EMAILS (your email) in Vercel to open this report.' });
    if (!isAdmin(user.email)) return response.status(403).json({ error: 'This report is only for the site owner.' });
    const config = supabaseConfig(), now = Date.now();
    const [users, subscriptions, preferences, sessions] = await Promise.all([
      allUsers(config),
      supabase('/rest/v1/user_subscriptions?select=user_id,status,stripe_subscription_id', config),
      supabase('/rest/v1/member_preferences?select=user_id,email_frequency,communication_consent', config),
      checkoutSessions(process.env.STRIPE_SECRET_KEY, now).catch(() => [])
    ]);
    return response.status(200).json(buildFunnel({ users, sessions, subscriptions, preferences, now }));
  } catch (error) {
    return response.status(503).json({ error: 'The report is unavailable right now.' });
  }
}
