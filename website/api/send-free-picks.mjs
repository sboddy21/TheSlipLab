// Sends the opt-in daily free-picks email. Called by Vercel Cron once a day
// (vercel.json) with "Authorization: Bearer <CRON_SECRET>"; refuses anything else.
// Needs Vercel env: CRON_SECRET, RESEND_API_KEY, EMAIL_POSTAL_ADDRESS (your
// mailing address, required in marketing email), plus the existing Supabase and
// data-key settings. Sends nothing on a day with no picks.
import crypto from 'node:crypto';
import { currentFreePicks } from './free-picks.mjs';
import { supabaseConfig } from './member-data.mjs';
import { recipients, renderEmail, subject, unsubscribeUrl } from '../lib/free-picks-email.mjs';

const FROM = 'The Slip Lab <picks@thesliplab.com>';
const BATCH = 100;

function authorized(request, secret) {
  const header = String(request.headers.authorization || '');
  if (!secret) return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function supabase(path, { url, serviceKey }) {
  const response = await fetch(`${url.replace(/\/+$/, '')}${path}`, { headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Supabase ${path.split('?')[0]} answered ${response.status}`);
  return response.json();
}

async function allUsers(config) {
  const users = [];
  for (let page = 1; page <= 20; page++) {
    const { users: batch = [] } = await supabase(`/auth/v1/admin/users?page=${page}&per_page=1000`, config);
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

export default async function handler(request, response) {
  const env = process.env;
  if (!authorized(request, env.CRON_SECRET)) return response.status(401).json({ error: 'unauthorized' });
  const missing = ['RESEND_API_KEY', 'EMAIL_POSTAL_ADDRESS'].filter(k => !env[k]);
  const config = supabaseConfig();
  if (!config.url || !config.serviceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) return response.status(500).json({ error: `Missing settings: ${missing.join(', ')}` });

  const free = await currentFreePicks();
  if (!free.picks.length) return response.status(200).json({ sent: 0, reason: 'No free picks today' });

  const [users, preferences, subscribers] = await Promise.all([
    allUsers(config),
    supabase('/rest/v1/member_preferences?select=user_id,email_frequency,communication_consent', config),
    supabase('/rest/v1/user_subscriptions?status=in.(active,trialing)&select=user_id', config)
  ]);
  const list = recipients({ users, preferences, subscribers });
  let sent = 0;
  for (let i = 0; i < list.length; i += BATCH) {
    const emails = list.slice(i, i + BATCH).map(user => {
      const unsubscribe = unsubscribeUrl(user.id, config.serviceKey);
      const { html, text } = renderEmail(free, { unsubscribe, address: env.EMAIL_POSTAL_ADDRESS });
      return { from: FROM, to: [user.email], subject: subject(free), html, text,
        headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
    });
    const result = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      // Same key if Vercel retries the cron: Resend won't send the batch twice.
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `free-picks/${free.date}/${i / BATCH}` },
      body: JSON.stringify(emails)
    });
    if (!result.ok) return response.status(502).json({ error: `Resend answered ${result.status}`, sent, details: (await result.text()).slice(0, 300) });
    sent += emails.length;
  }
  return response.status(200).json({ date: free.date, picks: free.picks.length, sent });
}
