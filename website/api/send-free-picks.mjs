// Sends the daily free picks: the push alert to every device that turned it on,
// then the opt-in email (and any welcome emails still owed). Called by Vercel Cron once a day (vercel.json) with
// "Authorization: Bearer <CRON_SECRET>"; refuses anything else.
// Vercel env: CRON_SECRET and the existing Supabase/data-key settings; for the
// email RESEND_API_KEY and EMAIL_POSTAL_ADDRESS (your mailing address, required
// in marketing email); for alerts VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and
// VAPID_SUBJECT (scripts/push-vapid-keys.mjs). A part whose settings are
// missing is skipped. Sends nothing on a day with no picks.
import crypto from 'node:crypto';
import { currentFreePicks } from './free-picks.mjs';
import { supabaseConfig } from './member-data.mjs';
import { recipients, renderEmail, subject, unsubscribeUrl } from '../lib/free-picks-email.mjs';
import { sendPush } from '../lib/web-push.mjs';
import { sendWelcomes } from './welcome-email.mjs';
import { maintain as pickemMaintain } from './pickem.mjs';
import { currentStreaks } from './progress.mjs';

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

export function pushMessage(free) {
  const body = free.picks.slice(0, 3).map(p => `${p.sport}: ${p.headline}, ${p.stat}`).join(' · ');
  return { title: "Today's free picks are up", body: body.length > 170 ? `${body.slice(0, 169)}…` : body, url: '/free-picks.html', tag: `free-picks-${free.date}` };
}

// Alerts every device on every account that turned them on; drops expired devices.
// extra: Map(userId -> line) added to that person's alert (a streak reminder).
export async function sendAlerts(users, free, vapid, config, { send = sendPush, fetcher = fetch, extra = new Map() } = {}) {
  const base = pushMessage(free);
  let sent = 0, removed = 0;
  for (const user of users) {
    const devices = Array.isArray(user.user_metadata?.push_subscriptions) ? user.user_metadata.push_subscriptions : [];
    if (!devices.length) continue;
    const message = extra.has(user.id) ? { ...base, body: `${extra.get(user.id)} ${base.body}`.slice(0, 178) } : base;
    const keep = [];
    for (const device of devices) {
      let result = 'error';
      try { result = await send(device, message, vapid); } catch { /* keep it: may be a passing outage */ }
      if (result === 'gone') { removed++; continue; }
      if (result === 'sent') sent++;
      keep.push(device);
    }
    if (keep.length !== devices.length) {
      await fetcher(`${config.url.replace(/\/+$/, '')}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: 'PUT',
        headers: { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_metadata: { push_subscriptions: keep } }) }).catch(() => null);
    }
  }
  return { sent, removed };
}

// People with alerts on, a Beat the Model streak of 2+ days, and no answers
// yet today get "🔥 Keep your N-day streak alive." at the front of the alert.
async function streakReminders(users, config) {
  const ids = users.filter(u => Array.isArray(u.user_metadata?.push_subscriptions) && u.user_metadata.push_subscriptions.length).map(u => u.id);
  if (!ids.length) return new Map();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const db = async path => supabase(path, config);
  const [slate] = await db(`/rest/v1/pickem_slates?date=eq.${today}&select=questions`);
  if (!(slate?.questions || []).some(q => Date.parse(q.start) > Date.now() + 30 * 60e3)) return new Map();
  const streak = await currentStreaks(db, ids, today);
  const played = new Set((await db(`/rest/v1/pickem_entries?date=eq.${today}&select=user_id`)).map(r => r.user_id));
  return new Map(ids.filter(id => (streak.get(id) || 0) >= 2 && !played.has(id)).map(id => [id, `🔥 Keep your ${streak.get(id)}-day Beat the Model streak alive.`]));
}

export default async function handler(request, response) {
  const env = process.env;
  if (!authorized(request, env.CRON_SECRET)) return response.status(401).json({ error: 'unauthorized' });
  const config = supabaseConfig();
  if (!config.url || !config.serviceKey) return response.status(500).json({ error: 'Missing settings: SUPABASE_SERVICE_ROLE_KEY' });

  // Beat the Model: grade anything left and pay out last week's prize, even on
  // a day with no free picks.
  const pickem = await pickemMaintain({ config, force: true }).catch(error => ({ error: error.message }));
  // Only picks whose games haven't started go out (the day's pick is fixed
  // once shown, so an early game's pick may already be under way).
  const all = await currentFreePicks();
  const free = { ...all, picks: all.picks.filter(p => Date.parse(p.start) > Date.now()) };
  if (!free.picks.length) return response.status(200).json({ sent: 0, reason: 'No free picks today', pickem });
  const users = await allUsers(config);

  const vapid = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:support@thesliplab.com' } : null;
  const reminders = vapid ? await streakReminders(users, config).catch(() => new Map()) : new Map();
  const alerts = vapid ? await sendAlerts(users, free, vapid, config, { extra: reminders }) : { skipped: 'VAPID keys not set' };

  if (!env.RESEND_API_KEY || !env.EMAIL_POSTAL_ADDRESS) return response.status(200).json({ date: free.date, alerts, email: { skipped: 'RESEND_API_KEY or EMAIL_POSTAL_ADDRESS not set' } });
  const [preferences, subscribers] = await Promise.all([
    supabase('/rest/v1/member_preferences?select=user_id,email_frequency,communication_consent', config),
    supabase('/rest/v1/user_subscriptions?status=in.(active,trialing)&select=user_id', config)
  ]);
  // Catch-up for anyone who confirmed in the last few days without the
  // welcome landing sending theirs (it never sends twice).
  const welcome = await sendWelcomes(users, { config, preferences, subscribers }).catch(error => ({ error: error.message }));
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
    if (!result.ok) return response.status(502).json({ error: `Resend answered ${result.status}`, alerts, sent, details: (await result.text()).slice(0, 300) });
    sent += emails.length;
  }
  return response.status(200).json({ date: free.date, picks: free.picks.length, alerts, welcome, pickem, email: { sent } });
}
